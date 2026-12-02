import type { RowDataPacket } from 'mysql2'

import type { MysqlClient, PostgresClient } from '../clients.js'

import * as schema from '../../schema.js'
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
  validUserIds: Set<number>,
  validGameToMusicIds: Set<number>,
): Promise<void> {
  if (!(await mysqlTableExists(mysql, 'music_accuracy'))) {
    console.log('⏭️  Skipped music_accuracies (legacy table music_accuracy does not exist)')
    return
  }

  const [rows] = await mysql.query<LegacyMusicAccuracyRow[]>(
    `SELECT id, correctAnswer, playedTheGame, hintMode, gameToMusicId, userId, createdAt, updatedAt
     FROM music_accuracy ORDER BY id`,
  )

  const validRows = rows.filter(
    (row): row is LegacyMusicAccuracyRow & { gameToMusicId: number; userId: number } =>
      row.userId !== null &&
      row.gameToMusicId !== null &&
      validUserIds.has(row.userId) &&
      validGameToMusicIds.has(row.gameToMusicId),
  )
  const skipped = rows.length - validRows.length

  for (const batch of chunk(validRows, 5000)) {
    await database.insert(schema.musicAccuracies).values(
      batch.map((row) => ({
        correctAnswer: Boolean(row.correctAnswer),
        createdAt: row.createdAt,
        gameToMusicId: row.gameToMusicId,
        hintMode: Boolean(row.hintMode),
        id: row.id,
        playedTheGame: Boolean(row.playedTheGame),
        updatedAt: row.updatedAt,
        userId: row.userId,
      })),
    )
  }

  await resetSequence(database, 'music_accuracies')
  const skippedSuffix = skipped > 0 ? ` (${skipped} skipped, missing/invalid userId or gameToMusicId)` : ''
  console.log(`✅ Migrated ${validRows.length} music-accuracies${skippedSuffix}`)
}
