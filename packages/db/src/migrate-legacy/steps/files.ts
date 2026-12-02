import type { RowDataPacket } from 'mysql2'

import type { MysqlClient, PostgresClient } from '../clients.js'

import * as schema from '../../schema.js'
import { chunk, resetSequence, stripNullBytes } from '../utils.js'

interface LegacyFileRow extends RowDataPacket {
  id: number
  mimeType: string
  originalFilename: string
  path: string
  private: number
  size: string
}

/**
 * Some v1 file rows share the exact same `path` (e.g. a legacy bug where
 * album covers were saved under `album-undefined.<ext>`). Postgres enforces
 * uniqueness on `files.path`, so duplicates collapse onto the lowest legacy id
 * sharing that path and the returned map redirects downstream FKs.
 */
export async function migrateFiles(mysql: MysqlClient, database: PostgresClient): Promise<Map<number, number>> {
  const [rows] = await mysql.query<LegacyFileRow[]>(
    'SELECT id, path, originalFilename, mimeType, size, private FROM file ORDER BY id',
  )

  const canonicalIdByPath = new Map<string, number>()
  const fileIdMap = new Map<number, number>()

  for (const row of rows) {
    const filePath = stripNullBytes(row.path)
    const canonicalId = canonicalIdByPath.get(filePath)
    if (canonicalId === undefined) {
      canonicalIdByPath.set(filePath, row.id)
      fileIdMap.set(row.id, row.id)
    } else {
      fileIdMap.set(row.id, canonicalId)
    }
  }

  const canonicalRows = rows.filter((row) => fileIdMap.get(row.id) === row.id)

  for (const batch of chunk(canonicalRows, 2000)) {
    await database.insert(schema.files).values(
      batch.map((row) => ({
        id: row.id,
        isPrivate: Boolean(row.private),
        mimeType: stripNullBytes(row.mimeType),
        originalFilename: stripNullBytes(row.originalFilename),
        path: stripNullBytes(row.path),
        size: Number(row.size),
      })),
    )
  }

  await resetSequence(database, 'files')
  console.log(
    `✅ Migrated ${canonicalRows.length} files (${rows.length - canonicalRows.length} duplicate paths collapsed)`,
  )

  return fileIdMap
}
