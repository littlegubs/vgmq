import fuse, { type IFuseOptions, type RangeTuple } from 'fuse.js'

export interface GameSearchIndexDataset {
  games: string[]
  collections: string[]
}

export interface HighlightSegment {
  text: string
  matched: boolean
}

export interface GameSearchResult {
  name: string
  type: 'game_name' | 'collection_name'
  highlights: HighlightSegment[]
}

export type GameSearchWorkerRequest =
  | {
      type: 'init'
      id: number
      dataset: GameSearchIndexDataset
    }
  | {
      type: 'search'
      id: number
      query: string
      allowCollectionAnswer: boolean
      limit: number
    }

export type GameSearchWorkerResponse =
  | {
      type: 'init'
      id: number
      count: number
    }
  | {
      type: 'search'
      id: number
      results: GameSearchResult[]
    }

type CharRange = [number, number]

interface IndexedSearchEntry {
  idx: number
  name: string
  isGame: boolean
  isCollection: boolean
  norm: string
  normMap: CharRange[]
  slug: string
  slugMap: CharRange[]
}

const CHAR_FOLD_MAP = new Map<string, string>([
  ['æ', 'ae'],
  ['œ', 'oe'],
  ['ß', 'ss'],
  ['ł', 'l'],
  ['đ', 'd'],
  ['ø', 'o'],
  ['ħ', 'h'],
  ['ŧ', 't'],
  ['ı', 'i'],
  ['\u2019', "'"],
  ['\u2018', "'"],
  ['\u2013', '-'],
  ['\u2011', '-'],
  ['\uff1a', ':'],
  ['\uff5e', '~'],
])

const SLUG_PUNCTUATION = new Set([':', '.', ',', '-'])

const FUSE_OPTIONS: IFuseOptions<IndexedSearchEntry> = {
  keys: ['slug'],
  isCaseSensitive: true,
  ignoreDiacritics: false,
  ignoreLocation: true,
  includeMatches: true,
  includeScore: true,
  minMatchCharLength: 2,
  threshold: 0.18,
  useExtendedSearch: false,
}

const MIN_FUZZY_QUERY_LENGTH = 4

function foldChar(ch: string): string {
  if (ch === '\u200b') {
    return ''
  }
  if (ch === '²') {
    return '²'
  }

  const lower = ch.toLowerCase()
  const mapped = CHAR_FOLD_MAP.get(lower)
  if (mapped !== undefined) {
    return mapped
  }

  return lower.normalize('NFD').replace(/\p{Diacritic}/gu, '')
}

export function normalizeWithMap(raw: string, foldSlug: boolean): { text: string; map: CharRange[] } {
  let text = ''
  const map: CharRange[] = []
  let i = 0

  while (i < raw.length) {
    const rawChar = raw[i] ?? ''

    if (foldSlug) {
      const foldedPunct = CHAR_FOLD_MAP.get(rawChar) ?? rawChar
      if (SLUG_PUNCTUATION.has(foldedPunct)) {
        let j = i + 1
        while (j < raw.length && /\s/.test(raw[j] ?? '')) {
          j++
        }
        text += ' '
        map.push([i, j - 1])
        i = j
        continue
      }
    }

    const folded = foldChar(rawChar)
    for (const foldedChar of folded) {
      text += foldedChar
      map.push([i, i])
    }
    i++
  }

  return { text, map }
}

export function toHighlightSegments(text: string, indices: ReadonlyArray<CharRange> = []): HighlightSegment[] {
  if (text.length === 0) {
    return []
  }
  if (indices.length === 0) {
    return [{ text, matched: false }]
  }

  const flags = new Array<boolean>(text.length).fill(false)
  for (const [rawStart, rawEnd] of indices) {
    const start = Math.max(0, rawStart)
    const end = Math.min(text.length - 1, rawEnd)
    for (let idx = start; idx <= end; idx++) {
      flags[idx] = true
    }
  }

  const segments: HighlightSegment[] = []
  let start = 0
  for (let i = 1; i <= text.length; i++) {
    if (i < text.length && flags[i] === flags[start]) {
      continue
    }
    segments.push({
      text: text.slice(start, i),
      matched: flags[start] === true,
    })
    start = i
  }

  return segments
}

function mapNormalizedRange(map: CharRange[], startIdx: number, length: number): CharRange[] {
  if (length <= 0 || startIdx < 0 || startIdx + length - 1 >= map.length) {
    return []
  }
  const first = map[startIdx]
  const last = map[startIdx + length - 1]
  if (!first || !last) {
    return []
  }

  return [[first[0], last[1]]]
}

function mapFuseIndices(map: CharRange[], indices: ReadonlyArray<RangeTuple> | undefined): CharRange[] {
  if (!indices || indices.length === 0 || map.length === 0) {
    return []
  }

  const mapped: CharRange[] = []
  for (const [startIdx, endIdx] of indices) {
    const safeStart = Math.max(0, Math.min(map.length - 1, startIdx))
    const safeEnd = Math.max(safeStart, Math.min(map.length - 1, endIdx))
    const first = map[safeStart]
    const last = map[safeEnd]
    if (first && last) {
      mapped.push([first[0], last[1]])
    }
  }

  return mapped
}

export class GameSearchEngine {
  private allEntries: IndexedSearchEntry[] = []
  private gameEntries: IndexedSearchEntry[] = []
  private fuseAll: fuse<IndexedSearchEntry> | null = null
  private fuseGamesOnly: fuse<IndexedSearchEntry> | null = null

  setDataset(dataset: GameSearchIndexDataset): number {
    const flagsByName = new Map<string, { isGame: boolean; isCollection: boolean }>()

    for (const name of dataset.games) {
      const existing = flagsByName.get(name)
      if (existing) {
        existing.isGame = true
      } else {
        flagsByName.set(name, { isGame: true, isCollection: false })
      }
    }

    for (const name of dataset.collections) {
      const existing = flagsByName.get(name)
      if (existing) {
        existing.isCollection = true
      } else {
        flagsByName.set(name, { isGame: false, isCollection: true })
      }
    }

    const sortedNames = Array.from(flagsByName.keys()).sort((a, b): number => a.localeCompare(b))
    const allEntries: IndexedSearchEntry[] = []
    const gameEntries: IndexedSearchEntry[] = []

    sortedNames.forEach((name, idx): void => {
      const flags = flagsByName.get(name)
      if (!flags) {
        return
      }
      const norm = normalizeWithMap(name, false)
      const slug = normalizeWithMap(name, true)
      const entry: IndexedSearchEntry = {
        idx,
        name,
        isGame: flags.isGame,
        isCollection: flags.isCollection,
        norm: norm.text,
        normMap: norm.map,
        slug: slug.text,
        slugMap: slug.map,
      }
      allEntries.push(entry)
      if (flags.isGame) {
        gameEntries.push(entry)
      }
    })

    this.allEntries = allEntries
    this.gameEntries = gameEntries
    this.fuseAll = new fuse(allEntries, FUSE_OPTIONS)
    this.fuseGamesOnly = new fuse(gameEntries, FUSE_OPTIONS)

    return allEntries.length
  }

  search(rawQuery: string, allowCollectionAnswer: boolean, limit = 20): GameSearchResult[] {
    const qNorm = normalizeWithMap(rawQuery, false).text
    const qSlug = normalizeWithMap(rawQuery, true).text
    const trimmedSlugQuery = qSlug.trim()
    if (qNorm.trim().length === 0 || trimmedSlugQuery.length === 0 || limit <= 0) {
      return []
    }

    const useSlug = true
    const pool = allowCollectionAnswer ? this.allEntries : this.gameEntries
    const exact: Array<{ entry: IndexedSearchEntry; ranges: CharRange[] }> = []
    const prefix: Array<{ entry: IndexedSearchEntry; ranges: CharRange[] }> = []
    const substr: Array<{ entry: IndexedSearchEntry; ranges: CharRange[] }> = []

    for (const entry of pool) {
      if (entry.norm === qNorm) {
        exact.push({ entry, ranges: mapNormalizedRange(entry.normMap, 0, qNorm.length) })
        continue
      }
      if (useSlug && entry.slug === qSlug) {
        exact.push({ entry, ranges: mapNormalizedRange(entry.slugMap, 0, qSlug.length) })
        continue
      }
      if (entry.slug === qNorm) {
        exact.push({ entry, ranges: mapNormalizedRange(entry.slugMap, 0, qNorm.length) })
        continue
      }

      if (entry.norm.startsWith(qNorm)) {
        if (exact.length + prefix.length < limit) {
          prefix.push({ entry, ranges: mapNormalizedRange(entry.normMap, 0, qNorm.length) })
        }
        continue
      }
      if (useSlug && entry.slug.startsWith(qSlug)) {
        if (exact.length + prefix.length < limit) {
          prefix.push({ entry, ranges: mapNormalizedRange(entry.slugMap, 0, qSlug.length) })
        }
        continue
      }
      if (entry.slug.startsWith(qNorm)) {
        if (exact.length + prefix.length < limit) {
          prefix.push({ entry, ranges: mapNormalizedRange(entry.slugMap, 0, qNorm.length) })
        }
        continue
      }

      if (exact.length + prefix.length + substr.length >= limit) {
        continue
      }

      const normIdx = entry.norm.indexOf(qNorm)
      if (normIdx >= 0) {
        substr.push({ entry, ranges: mapNormalizedRange(entry.normMap, normIdx, qNorm.length) })
        continue
      }

      if (useSlug) {
        const slugIdx = entry.slug.indexOf(qSlug)
        if (slugIdx >= 0) {
          substr.push({ entry, ranges: mapNormalizedRange(entry.slugMap, slugIdx, qSlug.length) })
          continue
        }
      }

      const slugNormIdx = entry.slug.indexOf(qNorm)
      if (slugNormIdx >= 0) {
        substr.push({ entry, ranges: mapNormalizedRange(entry.slugMap, slugNormIdx, qNorm.length) })
      }
    }

    const combined = [...exact, ...prefix, ...substr].slice(0, limit)
    if (combined.length > 0) {
      return combined.map(({ entry, ranges }): GameSearchResult => ({
        name: entry.name,
        type: allowCollectionAnswer && entry.isCollection ? 'collection_name' : 'game_name',
        highlights: toHighlightSegments(entry.name, ranges),
      }))
    }

    if (trimmedSlugQuery.length < MIN_FUZZY_QUERY_LENGTH) {
      return []
    }

    const fuseInstance = allowCollectionAnswer ? this.fuseAll : this.fuseGamesOnly
    if (!fuseInstance) {
      return []
    }

    return fuseInstance.search(trimmedSlugQuery, { limit }).map((hit): GameSearchResult => {
      const ranges = mapFuseIndices(hit.item.slugMap, hit.matches?.[0]?.indices)

      return {
        name: hit.item.name,
        type: allowCollectionAnswer && hit.item.isCollection ? 'collection_name' : 'game_name',
        highlights: toHighlightSegments(hit.item.name, ranges),
      }
    })
  }
}
