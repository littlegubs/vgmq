import { HttpErrorResponse } from '@angular/common/http'
import { Injectable, OnDestroy } from '@angular/core'
import { firstValueFrom } from 'rxjs'

import { GameHttpService } from '../http/game-http.service'
import {
  GameSearchEngine,
  GameSearchIndexDataset,
  GameSearchResult,
  GameSearchWorkerRequest,
  GameSearchWorkerResponse,
} from '../search/game-search-engine'
import {
  getManualSyncCooldownMs,
  readCachedGameSearchDataset,
  stampManualSyncTime,
  StoredGameSearchDataset,
  writeCachedGameSearchDataset,
} from '../search/game-search-storage'

const SWR_THROTTLE_MS = 60_000

export interface GameSearchCacheStats {
  gamesCount: number
  collectionsCount: number
  fetchedAt?: number
}

export type ManualRefreshResult =
  { status: 'done'; gamesCount: number; collectionsCount: number } | { status: 'cooldown'; retryInMs: number }

interface PendingWorkerRequest<T> {
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

@Injectable({
  providedIn: 'root',
})
export class GameSearchService implements OnDestroy {
  private worker: Worker | null = null
  private workerFailed = false
  private fallbackEngine: GameSearchEngine | null = null
  private nextRequestId = 1
  private pendingInit = new Map<number, PendingWorkerRequest<number>>()
  private pendingSearch = new Map<number, PendingWorkerRequest<GameSearchResult[]>>()

  private hydrated = false
  private hydratedEtag?: string
  private lastDataset: GameSearchIndexDataset | null = null
  private lastSyncedAt = 0
  private inFlightSync: Promise<void> | null = null
  private cachedStats: GameSearchCacheStats = {
    gamesCount: 0,
    collectionsCount: 0,
  }

  constructor(private gameHttpService: GameHttpService) {}

  ngOnDestroy(): void {
    this.terminateWorker()
  }

  getCachedStats(): GameSearchCacheStats {
    return { ...this.cachedStats }
  }

  async hydrateStatsFromCache(): Promise<GameSearchCacheStats> {
    const cached = await readCachedGameSearchDataset()
    if (cached) {
      this.updateStats(cached.dataset, cached.fetchedAt)
    }

    return this.getCachedStats()
  }

  async sync(options: { force?: boolean } = {}): Promise<void> {
    const force = options.force === true
    if (this.inFlightSync) {
      await this.inFlightSync
      if (!force) {
        return
      }
    }

    const syncPromise = this.performSync(force).finally((): void => {
      if (this.inFlightSync === syncPromise) {
        this.inFlightSync = null
      }
    })
    this.inFlightSync = syncPromise

    return syncPromise
  }

  async manualRefresh(): Promise<ManualRefreshResult> {
    const retryInMs = getManualSyncCooldownMs()
    if (retryInMs > 0) {
      return { status: 'cooldown', retryInMs }
    }

    try {
      await this.sync({ force: true })

      return {
        status: 'done',
        gamesCount: this.cachedStats.gamesCount,
        collectionsCount: this.cachedStats.collectionsCount,
      }
    } finally {
      stampManualSyncTime()
    }
  }

  async search(query: string, allowCollectionAnswer: boolean, limit = 20): Promise<GameSearchResult[]> {
    if (!query || query.trim().length === 0) {
      return []
    }

    await this.ensureHydrated()

    const worker = this.getOrCreateWorker()
    if (worker) {
      try {
        return await this.sendWorkerRequest<GameSearchResult[]>(
          worker,
          {
            type: 'search',
            id: 0,
            query,
            allowCollectionAnswer,
            limit,
          },
          this.pendingSearch,
        )
      } catch {
        // Worker failed at runtime; fall back transparently to in-memory engine
        this.workerFailed = true
      }
    }

    return this.searchFallback(query, allowCollectionAnswer, limit)
  }

  private searchFallback(query: string, allowCollectionAnswer: boolean, limit: number): GameSearchResult[] {
    if (!this.fallbackEngine) {
      if (!this.lastDataset) {
        return []
      }
      this.fallbackEngine = new GameSearchEngine()
      this.fallbackEngine.setDataset(this.lastDataset)
    }

    return this.fallbackEngine.search(query, allowCollectionAnswer, limit)
  }

  private async ensureHydrated(): Promise<void> {
    if (this.hydrated) {
      return
    }

    const cached = await readCachedGameSearchDataset()
    if (cached) {
      await this.hydrateEngine(cached.dataset, cached.etag, cached.fetchedAt)

      return
    }

    await this.sync({ force: true })
    if (!this.hydrated) {
      throw new Error('Failed to load game search index')
    }
  }

  private async performSync(force: boolean): Promise<void> {
    const cached = await readCachedGameSearchDataset()
    if (cached && !this.hydrated) {
      await this.hydrateEngine(cached.dataset, cached.etag, cached.fetchedAt)
    }

    if (!force && cached && Date.now() - this.lastSyncedAt < SWR_THROTTLE_MS) {
      return
    }

    try {
      const response = await firstValueFrom(this.gameHttpService.getSearchIndex(cached?.etag))
      const dataset = response.body
      if (!dataset) {
        return
      }

      const etag = response.headers.get('etag') ?? undefined
      const fetchedAt = Date.now()
      const record: StoredGameSearchDataset = { etag, fetchedAt, dataset }

      await writeCachedGameSearchDataset(record)
      this.lastSyncedAt = fetchedAt

      if (!this.hydrated || etag === undefined || etag !== this.hydratedEtag) {
        await this.hydrateEngine(dataset, etag, fetchedAt)
      } else {
        this.updateStats(dataset, fetchedAt)
      }
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 304 && cached) {
        const fetchedAt = Date.now()
        this.lastSyncedAt = fetchedAt
        await writeCachedGameSearchDataset({
          etag: cached.etag,
          fetchedAt,
          dataset: cached.dataset,
        })
        this.updateStats(cached.dataset, fetchedAt)

        return
      }

      if (cached) {
        console.warn('[GameSearchService] Failed to revalidate search index; using cached copy', error)

        return
      }

      throw error
    }
  }

  private async hydrateEngine(
    dataset: GameSearchIndexDataset,
    etag: string | undefined,
    fetchedAt: number,
  ): Promise<void> {
    this.lastDataset = dataset
    this.updateStats(dataset, fetchedAt)

    const worker = this.getOrCreateWorker()
    if (worker) {
      try {
        await this.sendWorkerRequest<number>(
          worker,
          {
            type: 'init',
            id: 0,
            dataset,
          },
          this.pendingInit,
        )
        this.hydrated = true
        this.hydratedEtag = etag

        return
      } catch {
        this.workerFailed = true
        this.terminateWorker()
      }
    }

    if (!this.fallbackEngine) {
      this.fallbackEngine = new GameSearchEngine()
    }
    this.fallbackEngine.setDataset(dataset)
    this.hydrated = true
    this.hydratedEtag = etag
  }

  private updateStats(dataset: GameSearchIndexDataset, fetchedAt?: number): void {
    this.cachedStats = {
      gamesCount: dataset.games.length,
      collectionsCount: dataset.collections.length,
      fetchedAt,
    }
  }

  private getOrCreateWorker(): Worker | null {
    if (this.workerFailed || typeof Worker === 'undefined') {
      return null
    }
    if (this.worker) {
      return this.worker
    }

    try {
      const worker = new Worker(new URL('../search/game-search.worker', import.meta.url), {
        type: 'module',
      })
      worker.onmessage = (event: MessageEvent<GameSearchWorkerResponse>): void => {
        const message = event.data
        if (message.type === 'init') {
          const pending = this.pendingInit.get(message.id)
          if (pending) {
            this.pendingInit.delete(message.id)
            pending.resolve(message.count)
          }

          return
        }

        const pending = this.pendingSearch.get(message.id)
        if (pending) {
          this.pendingSearch.delete(message.id)
          pending.resolve(message.results)
        }
      }
      worker.onerror = (error: ErrorEvent): void => {
        this.workerFailed = true
        this.rejectAllPending(error)
        this.terminateWorker()
      }
      this.worker = worker

      return worker
    } catch {
      this.workerFailed = true

      return null
    }
  }

  private sendWorkerRequest<T>(
    worker: Worker,
    request: GameSearchWorkerRequest,
    pendingMap: Map<number, PendingWorkerRequest<T>>,
  ): Promise<T> {
    const id = this.nextRequestId++
    const payload = { ...request, id }

    return new Promise<T>((resolve, reject): void => {
      pendingMap.set(id, { resolve, reject })
      worker.postMessage(payload)
    })
  }

  private rejectAllPending(reason: unknown): void {
    for (const pending of this.pendingInit.values()) {
      pending.reject(reason)
    }
    this.pendingInit.clear()
    for (const pending of this.pendingSearch.values()) {
      pending.reject(reason)
    }
    this.pendingSearch.clear()
  }

  private terminateWorker(): void {
    if (this.worker) {
      this.worker.terminate()
      this.worker = null
    }
    this.rejectAllPending(new Error('Game search worker terminated'))
  }
}
