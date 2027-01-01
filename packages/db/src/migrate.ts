import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Client } from 'pg'

const MIGRATION_ADVISORY_LOCK_ID = 847291042
const currentDir = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = resolve(currentDir, '../src/migrations')

async function runMigrations(): Promise<void> {
  const host = process.env.PG_DB_HOST || 'localhost'
  const port = Number(process.env.PG_DB_PORT || 5432)
  const database = process.env.PG_DB_NAME || 'vgmq'
  const user = process.env.PG_DB_USER || 'postgres'
  const password = process.env.PG_DB_PASSWORD || ''
  const ssl = process.env.PG_DB_SSL === 'true'

  const client = new Client({
    connectionTimeoutMillis: 15_000,
    database,
    host,
    password,
    port,
    ssl,
    user,
  })

  await client.connect()
  try {
    console.log(`Running Drizzle migrations from ${migrationsFolder} against ${host}:${port}/${database}`)
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_ADVISORY_LOCK_ID])
    await migrate(drizzle(client), { migrationsFolder })
    console.log('Drizzle migrations applied successfully')
  } finally {
    await client.end()
  }
}

runMigrations().catch((error: unknown) => {
  console.error('Failed to apply Drizzle migrations:', error)
  process.exitCode = 1
})
