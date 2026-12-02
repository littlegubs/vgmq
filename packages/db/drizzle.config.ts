import 'dotenv/config'
import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dbCredentials: {
    database: process.env.PG_DB_NAME || 'vgmq',
    host: process.env.PG_DB_HOST || 'localhost',
    password: process.env.PG_DB_PASSWORD || 'yoyo',
    port: Number(process.env.PG_DB_PORT) || 5433,
    ssl: false,
    user: process.env.PG_DB_USER || 'postgres',
  },
  dialect: 'postgresql',
  out: './src/migrations',
  schema: './src/schema.ts',
})
