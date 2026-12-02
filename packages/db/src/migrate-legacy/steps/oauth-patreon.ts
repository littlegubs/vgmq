import type { RowDataPacket } from 'mysql2'

import type { MysqlClient, PostgresClient } from '../clients.js'

import * as schema from '../../schema.js'
import { chunk, resetSequence, stripNullBytes } from '../utils.js'

interface LegacyOauthPatreonRow extends RowDataPacket {
  accessToken: string
  campaignLifetimeSupportCents: number
  createdAt: Date
  currentlyEntitledTiers: string
  id: number
  patreonUserId: string
  refreshToken: string
  updatedAt: Date
  userId: null | number
}

export async function migrateOauthPatreon(
  mysql: MysqlClient,
  database: PostgresClient,
  validUserIds: Set<number>,
): Promise<void> {
  const [rows] = await mysql.query<LegacyOauthPatreonRow[]>(
    `SELECT id, accessToken, refreshToken, patreonUserId, userId,
            campaignLifetimeSupportCents, currentlyEntitledTiers, createdAt, updatedAt
     FROM oauth_patreon ORDER BY id`,
  )

  const validRows = rows.filter(
    (row): row is LegacyOauthPatreonRow & { userId: number } => row.userId !== null && validUserIds.has(row.userId),
  )
  const skipped = rows.length - validRows.length

  for (const batch of chunk(validRows, 500)) {
    await database.insert(schema.oauthPatreon).values(
      batch.map((row) => ({
        accessToken: stripNullBytes(row.accessToken),
        campaignLifetimeSupportCents: row.campaignLifetimeSupportCents,
        createdAt: row.createdAt,
        currentlyEntitledTiers: row.currentlyEntitledTiers
          ? row.currentlyEntitledTiers
              .split(',')
              .map((tier) => stripNullBytes(tier.trim()))
              .filter(Boolean)
          : [],
        id: row.id,
        patreonUserId: stripNullBytes(row.patreonUserId),
        refreshToken: stripNullBytes(row.refreshToken),
        updatedAt: row.updatedAt,
        userId: row.userId,
      })),
    )
  }

  await resetSequence(database, 'oauth_patreon')
  const skippedSuffix = skipped > 0 ? ` (${skipped} skipped, missing/invalid userId)` : ''
  console.log(`✅ Migrated ${validRows.length} oauth patreon links${skippedSuffix}`)
}
