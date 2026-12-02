import type { RowDataPacket } from 'mysql2'

import type { MysqlClient, PostgresClient } from '../clients.js'

import * as schema from '../../schema.js'
import { chunk, resetSequence, stripNullBytes } from '../utils.js'

interface LegacyCollectionRow extends RowDataPacket {
  createdAt: Date
  id: number
  igdbId: number
  name: string
  slug: string
  updatedAt: Date
}

interface LegacyGameTypeRow extends RowDataPacket {
  createdAt: Date
  id: number
  igdbId: number
  type: string
  updatedAt: Date
}

interface LegacyGenreRow extends RowDataPacket {
  createdAt: Date
  id: number
  igdbId: number
  name: string
  slug: string
  updatedAt: Date
}

interface LegacyPlatformRow extends RowDataPacket {
  abbreviation: string
  createdAt: Date
  id: number
  igdbId: number
  name: string
  updatedAt: Date
}

interface LegacyThemeRow extends RowDataPacket {
  createdAt: Date
  id: number
  igdbId: number
  name: string
  slug: string
  updatedAt: Date
}

export type TaxonomyIdSets = {
  collectionIds: Set<number>
  gameTypeIds: Set<number>
  genreIds: Set<number>
  platformIds: Set<number>
  themeIds: Set<number>
}

export async function migrateTaxonomies(mysql: MysqlClient, database: PostgresClient): Promise<TaxonomyIdSets> {
  const [[gameTypeRows], [platformRows], [genreRows], [themeRows], [collectionRows]] = await Promise.all([
    mysql.query<LegacyGameTypeRow[]>('SELECT id, igdbId, type, createdAt, updatedAt FROM game_type ORDER BY id'),
    mysql.query<LegacyPlatformRow[]>(
      'SELECT id, igdbId, name, abbreviation, createdAt, updatedAt FROM platform ORDER BY id',
    ),
    mysql.query<LegacyGenreRow[]>('SELECT id, igdbId, name, slug, createdAt, updatedAt FROM genre ORDER BY id'),
    mysql.query<LegacyThemeRow[]>('SELECT id, igdbId, name, slug, createdAt, updatedAt FROM theme ORDER BY id'),
    mysql.query<LegacyCollectionRow[]>(
      'SELECT id, igdbId, name, slug, createdAt, updatedAt FROM collection ORDER BY id',
    ),
  ])

  for (const batch of chunk(gameTypeRows, 1000)) {
    await database.insert(schema.gameTypes).values(
      batch.map((row) => ({
        createdAt: row.createdAt,
        id: row.id,
        igdbId: row.igdbId,
        type: stripNullBytes(row.type),
        updatedAt: row.updatedAt,
      })),
    )
  }

  for (const batch of chunk(platformRows, 1000)) {
    await database.insert(schema.platforms).values(
      batch.map((row) => ({
        abbreviation: stripNullBytes(row.abbreviation),
        createdAt: row.createdAt,
        id: row.id,
        igdbId: row.igdbId,
        name: stripNullBytes(row.name),
        updatedAt: row.updatedAt,
      })),
    )
  }

  for (const batch of chunk(genreRows, 1000)) {
    await database.insert(schema.genres).values(
      batch.map((row) => ({
        createdAt: row.createdAt,
        id: row.id,
        igdbId: row.igdbId,
        name: stripNullBytes(row.name),
        slug: stripNullBytes(row.slug),
        updatedAt: row.updatedAt,
      })),
    )
  }

  for (const batch of chunk(themeRows, 1000)) {
    await database.insert(schema.themes).values(
      batch.map((row) => ({
        createdAt: row.createdAt,
        id: row.id,
        igdbId: row.igdbId,
        name: stripNullBytes(row.name),
        slug: stripNullBytes(row.slug),
        updatedAt: row.updatedAt,
      })),
    )
  }

  for (const batch of chunk(collectionRows, 1000)) {
    await database.insert(schema.collections).values(
      batch.map((row) => ({
        createdAt: row.createdAt,
        id: row.id,
        igdbId: row.igdbId,
        name: stripNullBytes(row.name),
        slug: stripNullBytes(row.slug),
        updatedAt: row.updatedAt,
      })),
    )
  }

  await Promise.all([
    resetSequence(database, 'game_types'),
    resetSequence(database, 'platforms'),
    resetSequence(database, 'genres'),
    resetSequence(database, 'themes'),
    resetSequence(database, 'collections'),
  ])

  console.log(
    `✅ Migrated taxonomies (${gameTypeRows.length} game types, ${platformRows.length} platforms, ${genreRows.length} genres, ${themeRows.length} themes, ${collectionRows.length} collections)`,
  )

  return {
    collectionIds: new Set(collectionRows.map((row) => row.id)),
    gameTypeIds: new Set(gameTypeRows.map((row) => row.id)),
    genreIds: new Set(genreRows.map((row) => row.id)),
    platformIds: new Set(platformRows.map((row) => row.id)),
    themeIds: new Set(themeRows.map((row) => row.id)),
  }
}
