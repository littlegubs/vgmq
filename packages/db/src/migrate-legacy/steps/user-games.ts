import type { RowDataPacket } from 'mysql2'
import type { Pool } from 'pg'

import { sql } from 'drizzle-orm'

import type { MysqlClient, PostgresClient } from '../clients.js'

import { chunk } from '../utils.js'

interface LegacyUserGameRow extends RowDataPacket {
  gameId: number
  userId: number
}

export async function migrateUserGames(
  mysql: MysqlClient,
  database: PostgresClient,
  pool: Pool,
  validUserIds: Set<number>,
  validGameIds: Set<number>,
): Promise<void> {
  const [rows] = await mysql.query<LegacyUserGameRow[]>('SELECT userId, gameId FROM user_games')

  const validRows = rows.filter((row) => validUserIds.has(row.userId) && validGameIds.has(row.gameId))
  const skipped = rows.length - validRows.length

  await pool.query('DROP INDEX IF EXISTS "user_games_game_id_idx"')
  await pool.query('DROP INDEX IF EXISTS "user_games_user_id_idx"')

  try {
    for (const batch of chunk(validRows, 50_000)) {
      await pool.query(
        `INSERT INTO user_games (user_id, game_id)
         SELECT * FROM unnest($1::int4[], $2::int4[])
         ON CONFLICT DO NOTHING`,
        [batch.map((row) => row.userId), batch.map((row) => row.gameId)],
      )
    }
  } finally {
    await pool.query('CREATE INDEX IF NOT EXISTS "user_games_game_id_idx" ON "user_games" USING btree ("game_id")')
    await pool.query('CREATE INDEX IF NOT EXISTS "user_games_user_id_idx" ON "user_games" USING btree ("user_id")')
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
