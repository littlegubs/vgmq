import type { RowDataPacket } from 'mysql2'

import { sql } from 'drizzle-orm'

import type { MysqlClient, PostgresClient } from '../clients.js'

import * as schema from '../../schema.js'
import { chunk } from '../utils.js'

interface LegacyUserGameRow extends RowDataPacket {
  gameId: number
  userId: number
}

export async function migrateUserGames(
  mysql: MysqlClient,
  database: PostgresClient,
  validUserIds: Set<number>,
  validGameIds: Set<number>,
): Promise<void> {
  const [rows] = await mysql.query<LegacyUserGameRow[]>('SELECT userId, gameId FROM user_games')

  const validRows = rows.filter((row) => validUserIds.has(row.userId) && validGameIds.has(row.gameId))
  const skipped = rows.length - validRows.length

  for (const batch of chunk(validRows, 5000)) {
    await database
      .insert(schema.userGames)
      .values(batch.map((row) => ({ gameId: row.gameId, userId: row.userId })))
      .onConflictDoNothing()
  }

  // `games.player_count` is denormalized and updated incrementally at runtime,
  // so bulk migration backfills it once at the end.
  await database.execute(sql`
    UPDATE games
    SET player_count = COALESCE(counts.total, 0)
    FROM (
      SELECT g.id, count(ug.game_id)::integer AS total
      FROM games g
      LEFT JOIN user_games ug ON ug.game_id = g.id
      GROUP BY g.id
    ) AS counts
    WHERE games.id = counts.id AND games.player_count IS DISTINCT FROM counts.total
  `)

  const skippedSuffix = skipped > 0 ? ` (${skipped} skipped, invalid userId/gameId)` : ''
  console.log(`✅ Migrated ${validRows.length} user-games links${skippedSuffix}`)
}
