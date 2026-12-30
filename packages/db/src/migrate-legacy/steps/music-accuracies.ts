import type { RowDataPacket } from 'mysql2'
import type { Pool } from 'pg'

import type { MysqlClient, PostgresClient } from '../clients.js'

import { chunk, mysqlTableExists, resetSequence } from '../utils.js'

interface LegacyMusicAccuracyRow extends RowDataPacket {
  correctAnswer: number
  createdAt: Date
  gameToMusicId: null | number
  hintMode: number
  id: number
  playedTheGame: number
  updatedAt: Date
  userId: null | number
}

export async function migrateMusicAccuracies(
  mysql: MysqlClient,
  database: PostgresClient,
  pool: Pool,
  validUserIds: Set<number>,
  validGameToMusicIds: Set<number>,
): Promise<void> {
  if (!(await mysqlTableExists(mysql, 'music_accuracy'))) {
    console.log('⏭️  Skipped music_accuracies (legacy table music_accuracy does not exist)')
    return
  }

  await pool.query('DROP INDEX IF EXISTS "music_accuracies_game_to_music_id_idx"')
  await pool.query('DROP INDEX IF EXISTS "music_accuracies_user_id_idx"')

  let lastId = -1
  let migrated = 0
  let skipped = 0
  let nextProgressLog = 500_000

  try {
    while (true) {
      const [rows] = await mysql.query<LegacyMusicAccuracyRow[]>(
        `SELECT id, correctAnswer, playedTheGame, hintMode, gameToMusicId, userId, createdAt, updatedAt
         FROM music_accuracy
         WHERE id > ?
         ORDER BY id
         LIMIT 50000`,
        [lastId],
      )
      if (rows.length === 0) {
        break
      }
      lastId = rows[rows.length - 1]!.id

      const validRows = rows.filter(
        (row): row is LegacyMusicAccuracyRow & { gameToMusicId: number; userId: number } =>
          row.userId !== null &&
          row.gameToMusicId !== null &&
          validUserIds.has(row.userId) &&
          validGameToMusicIds.has(row.gameToMusicId),
      )
      skipped += rows.length - validRows.length

      for (const batch of chunk(validRows, 25_000)) {
        await pool.query(
          `INSERT INTO music_accuracies (
            id, correct_answer, played_the_game, hint_mode,
            game_to_music_id, user_id, created_at, updated_at
          )
          SELECT * FROM unnest(
            $1::int4[], $2::bool[], $3::bool[], $4::bool[],
            $5::int4[], $6::int4[], $7::timestamp[], $8::timestamp[]
          )`,
          [
            batch.map((row) => row.id),
            batch.map((row) => Boolean(row.correctAnswer)),
            batch.map((row) => Boolean(row.playedTheGame)),
            batch.map((row) => Boolean(row.hintMode)),
            batch.map((row) => row.gameToMusicId),
            batch.map((row) => row.userId),
            batch.map((row) => row.createdAt.toISOString()),
            batch.map((row) => row.updatedAt.toISOString()),
          ],
        )
        migrated += batch.length
        if (migrated >= nextProgressLog) {
          console.log(`   … music_accuracies progress: ${migrated.toLocaleString()} migrated`)
          while (nextProgressLog <= migrated) {
            nextProgressLog += 500_000
          }
        }
      }
    }
  } finally {
    await pool.query(
      'CREATE INDEX IF NOT EXISTS "music_accuracies_game_to_music_id_idx" ON "music_accuracies" USING btree ("game_to_music_id")',
    )
    await pool.query(
      'CREATE INDEX IF NOT EXISTS "music_accuracies_user_id_idx" ON "music_accuracies" USING btree ("user_id")',
    )
  }

  await resetSequence(database, 'music_accuracies')
  const skippedSuffix = skipped > 0 ? ` (${skipped} skipped, missing/invalid userId or gameToMusicId)` : ''
  console.log(`✅ Migrated ${migrated} music-accuracies${skippedSuffix}`)
}
