import { drizzle } from 'drizzle-orm/node-postgres'
import mysql from 'mysql2/promise'
import { Pool } from 'pg'

import * as schema from '../schema.js'

export type MysqlClient = ReturnType<typeof createLegacyMysqlClient>

export type PostgresClient = ReturnType<typeof createPostgresClient>['database']

export function createLegacyMysqlClient() {
  return mysql.createPool({
    database: process.env.LEGACY_DB_NAME || 'vgmq',
    host: process.env.LEGACY_DB_HOST || 'localhost',
    password: process.env.LEGACY_DB_PASSWORD || 'yoyo',
    port: Number(process.env.LEGACY_DB_PORT) || 3306,
    user: process.env.LEGACY_DB_USER || 'root',
  })
}

export function createPostgresClient() {
  const pool = new Pool({
    database: process.env.PG_DB_NAME || 'vgmq',
    host: process.env.PG_DB_HOST || 'localhost',
    options: '-c synchronous_commit=off',
    password: process.env.PG_DB_PASSWORD || 'yoyo',
    port: Number(process.env.PG_DB_PORT) || 5433,
    ssl: false,
    user: process.env.PG_DB_USER || 'postgres',
  })

  return {
    database: drizzle(pool, { schema }),
    pool,
  }
}
