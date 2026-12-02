import type { RowDataPacket } from 'mysql2'

import type { MysqlClient, PostgresClient } from '../clients.js'

import * as schema from '../../schema.js'
import { chunk, resetSequence, stripNullBytes } from '../utils.js'

interface LegacyAlternativeNameRow extends RowDataPacket {
  createdAt: Date
  enabled: number
  gameId: null | number
  id: number
  igdbId: null | number
  name: string
  updatedAt: Date
}

export async function migrateGameAlternativeNames(
  mysql: MysqlClient,
  database: PostgresClient,
  validGameIds: Set<number>,
): Promise<void> {
  const [rows] = await mysql.query<LegacyAlternativeNameRow[]>(
    'SELECT id, igdbId, name, enabled, gameId, createdAt, updatedAt FROM alternative_name ORDER BY id',
  )

  const validRows = rows.filter(
    (row): row is LegacyAlternativeNameRow & { gameId: number } => row.gameId !== null && validGameIds.has(row.gameId),
  )
  const skipped = rows.length - validRows.length

  for (const batch of chunk(validRows, 2000)) {
    await database.insert(schema.gameAlternativeNames).values(
      batch.map((row) => ({
        createdAt: row.createdAt,
        enabled: Boolean(row.enabled),
        gameId: row.gameId,
        id: row.id,
        igdbId: row.igdbId,
        name: stripNullBytes(row.name),
        updatedAt: row.updatedAt,
      })),
    )
  }

  await resetSequence(database, 'game_alternative_names')
  const skippedSuffix = skipped > 0 ? ` (${skipped} skipped, missing/invalid gameId)` : ''
  console.log(`✅ Migrated ${validRows.length} game alternative names${skippedSuffix}`)
}
