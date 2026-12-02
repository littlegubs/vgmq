import type { RowDataPacket } from 'mysql2'

import { sql } from 'drizzle-orm'

import type { MysqlClient, PostgresClient } from './clients.js'

export function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

export async function mysqlColumnExists(mysql: MysqlClient, tableName: string, columnName: string): Promise<boolean> {
  const [rows] = await mysql.query<(RowDataPacket & { count: number })[]>(
    `SELECT COUNT(*) AS count
     FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?`,
    [tableName, columnName],
  )
  return Number(rows[0]?.count ?? 0) > 0
}

export async function mysqlTableExists(mysql: MysqlClient, tableName: string): Promise<boolean> {
  const [rows] = await mysql.query<(RowDataPacket & { count: number })[]>(
    `SELECT COUNT(*) AS count
     FROM information_schema.tables
     WHERE table_schema = DATABASE() AND table_name = ?`,
    [tableName],
  )
  return Number(rows[0]?.count ?? 0) > 0
}

/**
 * IDs are inserted explicitly (copied from MySQL) to preserve primary keys
 * across the migration, leaving serial sequences behind MAX(id). Calling
 * `setval(..., MAX(id), MAX(id) IS NOT NULL)` handles both populated and
 * empty tables cleanly (if empty, nextval returns 1 instead of 2).
 */
export async function resetSequence(database: PostgresClient, table: string): Promise<void> {
  await database.execute(
    sql.raw(
      `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 1), (SELECT MAX(id) IS NOT NULL FROM ${table}))`,
    ),
  )
}

/**
 * MySQL text/varchar columns tolerate NUL bytes; Postgres rejects them
 * outright ("invalid byte sequence for encoding UTF8: 0x00"). Strip any
 * stray \u0000 before insert.
 */
export function stripNullBytes<T extends null | string | undefined>(value: T): T {
  if (typeof value !== 'string') {
    return value
  }
  return value.replaceAll('\u0000', '') as T
}

/** mysql2 returns DATE columns as JS Date objects; drizzle's pg `date()` column expects 'YYYY-MM-DD'. */
export function toDateString(value: Date | null | string): string | undefined {
  if (value === null) {
    return undefined
  }
  if (typeof value === 'string') {
    return value.slice(0, 10)
  }
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}
