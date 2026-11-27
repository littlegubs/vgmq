import { IDBPDatabase, openDB } from 'idb'

import { GameSearchIndexDataset } from './game-search-engine'

export interface StoredGameSearchDataset {
  etag?: string
  fetchedAt: number
  dataset: GameSearchIndexDataset
}

const DB_NAME = 'vgmq-game-search'
const STORE_NAME = 'dataset'
const RECORD_KEY = 'v1'

export const MANUAL_SYNC_COOLDOWN_MS = 60_000
const MANUAL_SYNC_STORAGE_KEY = 'vgmq.game-search.manualSyncedAt'

async function getDatabase(): Promise<IDBPDatabase> {
  return openDB(DB_NAME, 1, {
    upgrade(database): void {
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME)
      }
    },
  })
}

export async function readCachedGameSearchDataset(): Promise<StoredGameSearchDataset | undefined> {
  try {
    const database = await getDatabase()
    const record = (await database.get(STORE_NAME, RECORD_KEY)) as StoredGameSearchDataset | undefined

    if (record && Array.isArray(record.dataset?.games) && Array.isArray(record.dataset?.collections)) {
      return record
    }

    return undefined
  } catch {
    return undefined
  }
}

export async function writeCachedGameSearchDataset(record: StoredGameSearchDataset): Promise<void> {
  try {
    const database = await getDatabase()
    await database.put(STORE_NAME, record, RECORD_KEY)
  } catch {
    // Best-effort cache; private browsing or quota errors degrade gracefully to in-memory
  }
}

export function getManualSyncCooldownMs(): number {
  try {
    const raw = globalThis.localStorage.getItem(MANUAL_SYNC_STORAGE_KEY)
    const lastSyncedAt = raw ? Number(raw) : Number.NaN
    if (Number.isNaN(lastSyncedAt)) {
      return 0
    }

    const elapsed = Date.now() - lastSyncedAt
    if (elapsed < 0) {
      return 0
    }

    return Math.max(0, MANUAL_SYNC_COOLDOWN_MS - elapsed)
  } catch {
    return 0
  }
}

export function stampManualSyncTime(): void {
  try {
    globalThis.localStorage.setItem(MANUAL_SYNC_STORAGE_KEY, String(Date.now()))
  } catch {
    // Ignore storage errors
  }
}
