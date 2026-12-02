import type { RowDataPacket } from 'mysql2'

import type { MysqlClient, PostgresClient } from '../clients.js'

import * as schema from '../../schema.js'
import { chunk, resetSequence, stripNullBytes } from '../utils.js'

interface LegacyMusicRow extends RowDataPacket {
  artist: null | string
  createdAt: Date
  disk: null | number
  duration: number
  fileId: null | number
  id: number
  title: string
  track: null | number
  updatedAt: Date
}

export async function migrateMusics(
  mysql: MysqlClient,
  database: PostgresClient,
  fileIdMap: Map<number, number>,
): Promise<Set<number>> {
  const [rows] = await mysql.query<LegacyMusicRow[]>(
    'SELECT id, title, artist, duration, track, disk, fileId, createdAt, updatedAt FROM music ORDER BY id',
  )

  const validRows = rows.filter(
    (row): row is LegacyMusicRow & { fileId: number } => row.fileId !== null && fileIdMap.has(row.fileId),
  )
  const skipped = rows.length - validRows.length

  for (const batch of chunk(validRows, 2000)) {
    await database.insert(schema.musics).values(
      batch.map((row) => ({
        artist: stripNullBytes(row.artist),
        createdAt: row.createdAt,
        disk: row.disk,
        duration: row.duration,
        fileId: fileIdMap.get(row.fileId)!,
        id: row.id,
        title: stripNullBytes(row.title),
        track: row.track,
        updatedAt: row.updatedAt,
      })),
    )
  }

  await resetSequence(database, 'musics')
  const skippedSuffix = skipped > 0 ? ` (${skipped} skipped, missing/invalid fileId)` : ''
  console.log(`✅ Migrated ${validRows.length} musics${skippedSuffix}`)

  return new Set(validRows.map((row) => row.id))
}
