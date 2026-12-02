import type { RowDataPacket } from 'mysql2'

import type { MysqlClient, PostgresClient } from '../clients.js'

import * as schema from '../../schema.js'
import { chunk, resetSequence, stripNullBytes } from '../utils.js'

interface LegacyGameAlbumRow extends RowDataPacket {
  coverId: null | number
  createdAt: Date
  createdById: null | number
  date: string
  gameId: null | number
  id: number
  name: string
  updatedAt: Date
}

export async function migrateGameAlbums(
  mysql: MysqlClient,
  database: PostgresClient,
  fileIdMap: Map<number, number>,
  validGameIds: Set<number>,
  validUserIds: Set<number>,
): Promise<Set<number>> {
  const [rows] = await mysql.query<LegacyGameAlbumRow[]>(
    'SELECT id, name, date, gameId, coverId, createdById, createdAt, updatedAt FROM game_album ORDER BY id',
  )

  const validRows = rows.filter(
    (row): row is LegacyGameAlbumRow & { gameId: number } => row.gameId !== null && validGameIds.has(row.gameId),
  )
  const skipped = rows.length - validRows.length

  // File dedup collapses duplicate paths (e.g. `album-undefined.*`), and
  // game_albums.cover_file_id has a 1:1 unique index, so only the first album
  // referencing a collapsed canonical file keeps that cover FK.
  const claimedFileIds = new Set<number>()

  for (const batch of chunk(validRows, 2000)) {
    await database.insert(schema.gameAlbums).values(
      batch.map((row) => {
        const resolvedFileId = row.coverId !== null ? fileIdMap.get(row.coverId) : undefined
        const coverFileId = resolvedFileId !== undefined && !claimedFileIds.has(resolvedFileId) ? resolvedFileId : null
        if (coverFileId !== null) {
          claimedFileIds.add(coverFileId)
        }

        return {
          coverFileId,
          createdAt: row.createdAt,
          createdById: row.createdById !== null && validUserIds.has(row.createdById) ? row.createdById : null,
          date: stripNullBytes(row.date),
          gameId: row.gameId,
          id: row.id,
          name: stripNullBytes(row.name),
          updatedAt: row.updatedAt,
        }
      }),
    )
  }

  await resetSequence(database, 'game_albums')
  const skippedSuffix = skipped > 0 ? ` (${skipped} skipped, missing/invalid gameId)` : ''
  console.log(`✅ Migrated ${validRows.length} game albums${skippedSuffix}`)

  return new Set(validRows.map((row) => row.id))
}
