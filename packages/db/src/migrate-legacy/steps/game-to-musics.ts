import type { RowDataPacket } from 'mysql2'

import { sql } from 'drizzle-orm'

import type { MysqlClient, PostgresClient } from '../clients.js'

import * as schema from '../../schema.js'
import { chunk, resetSequence, stripNullBytes } from '../utils.js'

interface LegacyGameToMusicRow extends RowDataPacket {
  addedById: null | number
  albumId: null | number
  artist: null | string
  createdAt: Date
  deleted: number
  disk: null | number
  gameId: null | number
  guessAccuracy: null | number
  id: number
  musicId: null | number
  originalGameToMusicId: null | number
  playNumber: number
  title: null | string
  track: null | number
  type: 'original' | 'reused'
  updatedAt: Date
}

/**
 * `originalGameToMusicId` is self-referential, so rows are inserted first with
 * it left null, then patched in a second pass once every row exists.
 */
export async function migrateGameToMusics(
  mysql: MysqlClient,
  database: PostgresClient,
  validGameIds: Set<number>,
  validMusicIds: Set<number>,
  validAlbumIds: Set<number>,
  validUserIds: Set<number>,
): Promise<Set<number>> {
  const [rows] = await mysql.query<LegacyGameToMusicRow[]>(
    `SELECT id, gameId, musicId, guessAccuracy, playNumber, type, originalGameToMusicId,
            title, artist, albumId, track, disk, deleted, addedById, createdAt, updatedAt
     FROM game_to_music ORDER BY id`,
  )

  const validRows = rows.filter(
    (row): row is LegacyGameToMusicRow & { gameId: number; musicId: number } =>
      row.gameId !== null && row.musicId !== null && validGameIds.has(row.gameId) && validMusicIds.has(row.musicId),
  )
  const skipped = rows.length - validRows.length
  const insertedIds = new Set(validRows.map((row) => row.id))

  for (const batch of chunk(validRows, 2000)) {
    await database.insert(schema.gameToMusics).values(
      batch.map((row) => ({
        addedById: row.addedById !== null && validUserIds.has(row.addedById) ? row.addedById : null,
        albumId: row.albumId !== null && validAlbumIds.has(row.albumId) ? row.albumId : null,
        artist: stripNullBytes(row.artist),
        createdAt: row.createdAt,
        deleted: Boolean(row.deleted),
        disk: row.disk,
        gameId: row.gameId,
        guessAccuracy: row.guessAccuracy,
        id: row.id,
        musicId: row.musicId,
        originalGameToMusicId: null,
        playNumber: row.playNumber,
        title: stripNullBytes(row.title),
        track: row.track,
        type: row.type === 'reused' ? ('reused' as const) : ('original' as const),
        updatedAt: row.updatedAt,
      })),
    )
  }

  await resetSequence(database, 'game_to_musics')

  const originalLinks = validRows.filter(
    (row): row is LegacyGameToMusicRow & { gameId: number; musicId: number; originalGameToMusicId: number } =>
      row.originalGameToMusicId !== null && insertedIds.has(row.originalGameToMusicId),
  )

  for (const batch of chunk(originalLinks, 500)) {
    const cases = sql.join(
      batch.map((row) => sql`WHEN ${row.id}::integer THEN ${row.originalGameToMusicId}::integer`),
      sql` `,
    )
    const ids = sql.join(
      batch.map((row) => sql`${row.id}::integer`),
      sql`, `,
    )

    await database.execute(
      sql`UPDATE game_to_musics SET original_game_to_music_id = CASE id ${cases} END WHERE id IN (${ids})`,
    )
  }

  console.log(
    `✅ Migrated ${validRows.length} game-to-musics (${skipped} skipped, missing/invalid gameId or musicId; ${originalLinks.length} original links)`,
  )

  return insertedIds
}
