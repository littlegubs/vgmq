import type { RowDataPacket } from 'mysql2'

import type { MysqlClient, PostgresClient } from '../clients.js'
import type { TaxonomyIdSets } from './taxonomies.js'

import * as schema from '../../schema.js'
import { chunk } from '../utils.js'

interface LegacyGameCollectionRow extends RowDataPacket {
  collectionId: number
  gameId: number
}

interface LegacyGameGenreRow extends RowDataPacket {
  gameId: number
  genreId: number
}

interface LegacyGamePlatformRow extends RowDataPacket {
  gameId: number
  platformId: number
}

interface LegacyGameThemeRow extends RowDataPacket {
  gameId: number
  themeId: number
}

interface LegacySimilarGameRow extends RowDataPacket {
  gameId: number
  similarGameId: number
}

export async function migrateGameTaxonomies(
  mysql: MysqlClient,
  database: PostgresClient,
  validGameIds: Set<number>,
  taxonomies: TaxonomyIdSets,
): Promise<void> {
  const [[platformLinks], [genreLinks], [themeLinks], [collectionLinks], [similarLinks]] = await Promise.all([
    mysql.query<LegacyGamePlatformRow[]>('SELECT gameId, platformId FROM games_platforms'),
    mysql.query<LegacyGameGenreRow[]>('SELECT gameId, genreId FROM games_genres'),
    mysql.query<LegacyGameThemeRow[]>('SELECT gameId, themeId FROM games_themes'),
    mysql.query<LegacyGameCollectionRow[]>('SELECT gameId, collectionId FROM games_collections'),
    mysql.query<LegacySimilarGameRow[]>('SELECT gameId, similarGameId FROM games_similar_games'),
  ])

  const validPlatforms = platformLinks.filter(
    (row) => validGameIds.has(row.gameId) && taxonomies.platformIds.has(row.platformId),
  )
  for (const batch of chunk(validPlatforms, 5000)) {
    await database
      .insert(schema.gamesPlatforms)
      .values(batch.map((row) => ({ gameId: row.gameId, platformId: row.platformId })))
      .onConflictDoNothing()
  }

  const validGenres = genreLinks.filter((row) => validGameIds.has(row.gameId) && taxonomies.genreIds.has(row.genreId))
  for (const batch of chunk(validGenres, 5000)) {
    await database
      .insert(schema.gamesGenres)
      .values(batch.map((row) => ({ gameId: row.gameId, genreId: row.genreId })))
      .onConflictDoNothing()
  }

  const validThemes = themeLinks.filter((row) => validGameIds.has(row.gameId) && taxonomies.themeIds.has(row.themeId))
  for (const batch of chunk(validThemes, 5000)) {
    await database
      .insert(schema.gamesThemes)
      .values(batch.map((row) => ({ gameId: row.gameId, themeId: row.themeId })))
      .onConflictDoNothing()
  }

  const validCollections = collectionLinks.filter(
    (row) => validGameIds.has(row.gameId) && taxonomies.collectionIds.has(row.collectionId),
  )
  for (const batch of chunk(validCollections, 5000)) {
    await database
      .insert(schema.gamesCollections)
      .values(batch.map((row) => ({ collectionId: row.collectionId, gameId: row.gameId })))
      .onConflictDoNothing()
  }

  const validSimilar = similarLinks.filter((row) => validGameIds.has(row.gameId) && validGameIds.has(row.similarGameId))
  for (const batch of chunk(validSimilar, 5000)) {
    await database
      .insert(schema.gamesSimilarGames)
      .values(batch.map((row) => ({ gameId: row.gameId, similarGameId: row.similarGameId })))
      .onConflictDoNothing()
  }

  console.log(
    `✅ Migrated game joins (${validPlatforms.length} platforms, ${validGenres.length} genres, ${validThemes.length} themes, ${validCollections.length} collections, ${validSimilar.length} similar games)`,
  )
}
