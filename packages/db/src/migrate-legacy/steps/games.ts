import type { RowDataPacket } from 'mysql2'

import { sql } from 'drizzle-orm'

import type { GameScreenshot, GameVideo } from '../../database.types.js'
import type { MysqlClient, PostgresClient } from '../clients.js'

import * as schema from '../../schema.js'
import { chunk, resetSequence, stripNullBytes, toDateString } from '../utils.js'

interface LegacyCoverPaletteRow extends RowDataPacket {
  backgroundColorHex: null | string
  colorHex: null | string
  id: number
  imageId: string
}

interface LegacyGameRow extends RowDataPacket {
  addedById: null | number
  coverId: null | number
  createdAt: Date
  enabled: number
  firstReleaseDate: Date | null | string
  id: number
  igdbId: number
  name: string
  nsfw: number
  parentId: null | number
  slug: string
  typeId: null | number
  updatedAt: Date
  url: string
  versionParentId: null | number
}

interface LegacyScreenshotRow extends RowDataPacket {
  gameId: number
  igdbId: number
  imageId: string
}

interface LegacyVideoRow extends RowDataPacket {
  duration: string
  gameId: number
  igdbId: number
  videoId: string
}

export async function migrateGames(
  mysql: MysqlClient,
  database: PostgresClient,
  validUserIds: Set<number>,
  gameTypeIds: Set<number>,
): Promise<Set<number>> {
  const [[gameRows], [coverRows], [videoRows], [screenshotRows]] = await Promise.all([
    mysql.query<LegacyGameRow[]>(
      `SELECT id, igdbId, firstReleaseDate, name, slug, url, enabled, nsfw,
              coverId, parentId, versionParentId, addedById, typeId, createdAt, updatedAt
       FROM game ORDER BY id`,
    ),
    mysql.query<LegacyCoverPaletteRow[]>(
      `SELECT c.id, c.imageId, cp.backgroundColorHex, cp.colorHex
       FROM cover c
       LEFT JOIN color_palette cp ON cp.id = c.colorPaletteId`,
    ),
    mysql.query<LegacyVideoRow[]>(
      `SELECT igdbId, videoId, duration, gameId
       FROM video WHERE gameId IS NOT NULL ORDER BY id`,
    ),
    mysql.query<LegacyScreenshotRow[]>(
      `SELECT igdbId, imageId, gameId
       FROM screenshot WHERE gameId IS NOT NULL ORDER BY id`,
    ),
  ])

  const coverById = new Map(coverRows.map((row) => [row.id, row]))

  const videosByGameId = new Map<number, GameVideo[]>()
  for (const row of videoRows) {
    const list = videosByGameId.get(row.gameId) ?? []
    list.push({
      duration: stripNullBytes(row.duration),
      igdbId: row.igdbId,
      videoId: stripNullBytes(row.videoId),
    })
    videosByGameId.set(row.gameId, list)
  }

  const screenshotsByGameId = new Map<number, GameScreenshot[]>()
  for (const row of screenshotRows) {
    const list = screenshotsByGameId.get(row.gameId) ?? []
    list.push({
      igdbId: row.igdbId,
      imageId: stripNullBytes(row.imageId),
    })
    screenshotsByGameId.set(row.gameId, list)
  }

  const seenSlugs = new Set<string>()
  const slugById = new Map<number, string>()
  let dedupedSlugs = 0
  for (const row of gameRows) {
    const cleanSlug = stripNullBytes(row.slug)
    if (!seenSlugs.has(cleanSlug)) {
      seenSlugs.add(cleanSlug)
      slugById.set(row.id, cleanSlug)
      continue
    }
    const dedupedSlug = `${cleanSlug}-${row.igdbId}`
    seenSlugs.add(dedupedSlug)
    slugById.set(row.id, dedupedSlug)
    dedupedSlugs++
  }

  const validGameIds = new Set(gameRows.map((row) => row.id))

  for (const batch of chunk(gameRows, 1000)) {
    await database.insert(schema.games).values(
      batch.map((row) => {
        const cover = row.coverId !== null ? coverById.get(row.coverId) : undefined
        return {
          addedById: row.addedById !== null && validUserIds.has(row.addedById) ? row.addedById : null,
          coverBackgroundColorHex: cover?.backgroundColorHex ? stripNullBytes(cover.backgroundColorHex) : null,
          coverColorHex: cover?.colorHex ? stripNullBytes(cover.colorHex) : null,
          coverImageId: cover?.imageId ? stripNullBytes(cover.imageId) : null,
          createdAt: row.createdAt,
          enabled: Boolean(row.enabled),
          firstReleaseDate: toDateString(row.firstReleaseDate),
          id: row.id,
          igdbId: row.igdbId,
          name: stripNullBytes(row.name),
          nsfw: Boolean(row.nsfw),
          parentId: null,
          screenshots: screenshotsByGameId.get(row.id) ?? [],
          slug: slugById.get(row.id) ?? stripNullBytes(row.slug),
          typeId: row.typeId !== null && gameTypeIds.has(row.typeId) ? row.typeId : null,
          updatedAt: row.updatedAt,
          url: stripNullBytes(row.url),
          versionParentId: null,
          videos: videosByGameId.get(row.id) ?? [],
        }
      }),
    )
  }

  const parentLinks = gameRows.filter(
    (row): row is LegacyGameRow & { parentId: number } => row.parentId !== null && validGameIds.has(row.parentId),
  )
  for (const batch of chunk(parentLinks, 500)) {
    const cases = sql.join(
      batch.map((row) => sql`WHEN ${row.id}::integer THEN ${row.parentId}::integer`),
      sql` `,
    )
    const ids = sql.join(
      batch.map((row) => sql`${row.id}::integer`),
      sql`, `,
    )
    await database.execute(sql`UPDATE games SET parent_id = CASE id ${cases} END WHERE id IN (${ids})`)
  }

  const versionParentLinks = gameRows.filter(
    (row): row is LegacyGameRow & { versionParentId: number } =>
      row.versionParentId !== null && validGameIds.has(row.versionParentId),
  )
  for (const batch of chunk(versionParentLinks, 500)) {
    const cases = sql.join(
      batch.map((row) => sql`WHEN ${row.id}::integer THEN ${row.versionParentId}::integer`),
      sql` `,
    )
    const ids = sql.join(
      batch.map((row) => sql`${row.id}::integer`),
      sql`, `,
    )
    await database.execute(sql`UPDATE games SET version_parent_id = CASE id ${cases} END WHERE id IN (${ids})`)
  }

  await resetSequence(database, 'games')
  console.log(
    `✅ Migrated ${gameRows.length} games (${dedupedSlugs} slugs deduplicated, ${parentLinks.length} parent links, ${versionParentLinks.length} versionParent links)`,
  )

  return validGameIds
}
