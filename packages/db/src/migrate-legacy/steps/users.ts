import type { RowDataPacket } from 'mysql2'

import { sql } from 'drizzle-orm'

import type { UserRole } from '../../database.types.js'
import type { MysqlClient, PostgresClient } from '../clients.js'

import * as schema from '../../schema.js'
import { chunk, resetSequence, stripNullBytes } from '../utils.js'

interface LegacyUserRow extends RowDataPacket {
  banReason: null | string
  bannedById: null | number
  confirmationToken: null | string
  createdAt: Date
  currentHashedRefreshToken: null | string
  email: string
  enabled: number
  id: number
  password: null | string
  premium: number
  premiumCachedAt: Date | null
  resetPasswordToken: null | string
  resetPasswordTokenCreatedAt: Date | null
  roles: null | string
  updatedAt: Date
  username: string
  usernameUpdatedAt: Date | null
}

const VALID_ROLES = new Set<UserRole>(['user', 'admin', 'super_admin'])

function parseRoles(rawRoles: null | string): UserRole[] {
  if (!rawRoles) {
    return ['user']
  }
  const parsed = rawRoles
    .split(',')
    .map((role) => role.trim())
    .filter((role): role is UserRole => VALID_ROLES.has(role as UserRole))
  return parsed.length > 0 ? parsed : ['user']
}

export async function migrateUsers(mysql: MysqlClient, database: PostgresClient): Promise<Set<number>> {
  const [rows] = await mysql.query<LegacyUserRow[]>(
    `SELECT id, username, email, password, roles, enabled, confirmationToken,
            currentHashedRefreshToken, resetPasswordToken, resetPasswordTokenCreatedAt,
            banReason, bannedById, premium, premiumCachedAt, usernameUpdatedAt,
            createdAt, updatedAt
     FROM user ORDER BY id`,
  )

  const validUserIds = new Set(rows.map((row) => row.id))

  for (const batch of chunk(rows, 2000)) {
    await database.insert(schema.users).values(
      batch.map((row) => ({
        banReason: stripNullBytes(row.banReason),
        bannedById: null,
        confirmationToken: stripNullBytes(row.confirmationToken),
        createdAt: row.createdAt,
        currentHashedRefreshToken: stripNullBytes(row.currentHashedRefreshToken),
        email: stripNullBytes(row.email),
        enabled: Boolean(row.enabled),
        id: row.id,
        password: stripNullBytes(row.password),
        premium: Boolean(row.premium),
        premiumCachedAt: row.premiumCachedAt,
        resetPasswordToken: stripNullBytes(row.resetPasswordToken),
        resetPasswordTokenCreatedAt: row.resetPasswordTokenCreatedAt,
        roles: parseRoles(row.roles),
        updatedAt: row.updatedAt,
        username: stripNullBytes(row.username),
        usernameUpdatedAt: row.usernameUpdatedAt,
      })),
    )
  }

  const bannedByLinks = rows.filter(
    (row): row is LegacyUserRow & { bannedById: number } => row.bannedById !== null && validUserIds.has(row.bannedById),
  )

  for (const batch of chunk(bannedByLinks, 500)) {
    const cases = sql.join(
      batch.map((row) => sql`WHEN ${row.id}::integer THEN ${row.bannedById}::integer`),
      sql` `,
    )
    const ids = sql.join(
      batch.map((row) => sql`${row.id}::integer`),
      sql`, `,
    )
    await database.execute(sql`UPDATE users SET banned_by_id = CASE id ${cases} END WHERE id IN (${ids})`)
  }

  await resetSequence(database, 'users')
  console.log(`✅ Migrated ${rows.length} users (${bannedByLinks.length} bannedBy links)`)

  return validUserIds
}
