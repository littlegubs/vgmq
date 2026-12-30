import 'dotenv/config'

import { createLegacyMysqlClient, createPostgresClient } from './clients.js'
import { migrateFiles } from './steps/files.js'
import { migrateGameAlbums } from './steps/game-albums.js'
import { migrateGameAlternativeNames } from './steps/game-alternative-names.js'
import { migrateGameTaxonomies } from './steps/game-taxonomies.js'
import { migrateGameToMusics } from './steps/game-to-musics.js'
import { migrateGames } from './steps/games.js'
import { migrateLobbyReports } from './steps/lobby-reports.js'
import { migrateMusicAccuracies } from './steps/music-accuracies.js'
import { migrateMusics } from './steps/musics.js'
import { migrateOauthPatreon } from './steps/oauth-patreon.js'
import { migrateTaxonomies } from './steps/taxonomies.js'
import { migrateUserGames } from './steps/user-games.js'
import { migrateUsers } from './steps/users.js'
import { wipePostgres } from './wipe.js'

/**
 * One-shot v1 (MySQL/TypeORM) -> v2 (Postgres/Drizzle+Kysely) data migration.
 * Steps run in strict FK-dependency order.
 */
async function migrate(): Promise<void> {
  const mysql = createLegacyMysqlClient()
  const { database, pool } = createPostgresClient()

  try {
    await wipePostgres(database)

    const fileIdMap = await migrateFiles(mysql, database)
    const validUserIds = await migrateUsers(mysql, database)
    await migrateOauthPatreon(mysql, database, validUserIds)
    await migrateLobbyReports(mysql, database, validUserIds)
    const taxonomyIds = await migrateTaxonomies(mysql, database)
    const validGameIds = await migrateGames(mysql, database, validUserIds, taxonomyIds.gameTypeIds)
    await migrateGameTaxonomies(mysql, database, validGameIds, taxonomyIds)
    await migrateGameAlternativeNames(mysql, database, validGameIds)
    const validAlbumIds = await migrateGameAlbums(mysql, database, fileIdMap, validGameIds, validUserIds)
    const validMusicIds = await migrateMusics(mysql, database, fileIdMap)
    const validGameToMusicIds = await migrateGameToMusics(
      mysql,
      database,
      validGameIds,
      validMusicIds,
      validAlbumIds,
      validUserIds,
    )
    await migrateMusicAccuracies(mysql, database, pool, validUserIds, validGameToMusicIds)
    await migrateUserGames(mysql, database, pool, validUserIds, validGameIds)
    await pool.query('BEGIN; SET LOCAL synchronous_commit = on; SELECT txid_current(); COMMIT;')
  } finally {
    await Promise.all([mysql.end(), pool.end()])
  }
}

try {
  console.log('🚚 Migrating legacy database...')
  await migrate()
  console.log('🎉 Migration completed successfully!')
} catch (error) {
  console.error('❌ Migration failed:', error)
  process.exitCode = 1
}
