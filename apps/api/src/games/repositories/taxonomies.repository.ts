import { Inject, Injectable } from '@nestjs/common'
import type { Database } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import { sql, type Kysely, type Transaction } from 'kysely'

import { escapeLikePattern } from '../../utils/utils'
import type { Collection, GameType, Genre, Platform, Theme } from '../game.types'

type DbExecutor = Kysely<Database> | Transaction<Database>

const NAMED_TAXONOMY_COLUMNS = [
    'id',
    'igdb_id as igdbId',
    'name',
    'slug',
    'created_at as createdAt',
    'updated_at as updatedAt',
] as const

const PLATFORM_COLUMNS = [
    'id',
    'igdb_id as igdbId',
    'name',
    'abbreviation',
    'created_at as createdAt',
    'updated_at as updatedAt',
] as const

const GAME_TYPE_COLUMNS = [
    'id',
    'igdb_id as igdbId',
    'type',
    'created_at as createdAt',
    'updated_at as updatedAt',
] as const

@Injectable()
export class TaxonomiesRepository {
    constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

    private async searchNamedTaxonomy(
        table: 'collections' | 'genres' | 'themes',
        query: string,
    ): Promise<Collection[]> {
        const trimmedQuery = query.trim()
        let builder = this.db.selectFrom(table).select(NAMED_TAXONOMY_COLUMNS)
        if (trimmedQuery.length > 0) {
            const namePattern = `%${escapeLikePattern(trimmedQuery)}%`
            builder = builder.where(
                sql<boolean>`lower(public.immutable_unaccent(name)) LIKE lower(public.immutable_unaccent(${namePattern}))`,
            )
        }
        return builder.orderBy('name', 'asc').execute()
    }

    async searchCollections(query: string): Promise<Collection[]> {
        return this.searchNamedTaxonomy('collections', query)
    }

    async searchGenres(query: string): Promise<Genre[]> {
        return this.searchNamedTaxonomy('genres', query)
    }

    async searchThemes(query: string): Promise<Theme[]> {
        return this.searchNamedTaxonomy('themes', query)
    }

    async findCollectionById(id: number): Promise<Collection | null> {
        return (
            (await this.db
                .selectFrom('collections')
                .select(NAMED_TAXONOMY_COLUMNS)
                .where('id', '=', id)
                .executeTakeFirst()) ?? null
        )
    }

    async findGenreById(id: number): Promise<Genre | null> {
        return (
            (await this.db
                .selectFrom('genres')
                .select(NAMED_TAXONOMY_COLUMNS)
                .where('id', '=', id)
                .executeTakeFirst()) ?? null
        )
    }

    async findThemeById(id: number): Promise<Theme | null> {
        return (
            (await this.db
                .selectFrom('themes')
                .select(NAMED_TAXONOMY_COLUMNS)
                .where('id', '=', id)
                .executeTakeFirst()) ?? null
        )
    }

    async findAllCollectionNames(): Promise<string[]> {
        const rows = await this.db.selectFrom('collections').select('name').execute()
        return rows.map((row) => row.name)
    }

    async findPlatformsByGameIds(gameIds: number[]): Promise<Map<number, Platform[]>> {
        const result = new Map<number, Platform[]>()
        if (gameIds.length === 0) {
            return result
        }

        const rows = await this.db
            .selectFrom('games_platforms as gp')
            .innerJoin('platforms as p', 'p.id', 'gp.platform_id')
            .select([
                'gp.game_id as gameId',
                'p.id',
                'p.igdb_id as igdbId',
                'p.name',
                'p.abbreviation',
                'p.created_at as createdAt',
                'p.updated_at as updatedAt',
            ])
            .where('gp.game_id', 'in', gameIds)
            .execute()

        for (const { gameId, ...platform } of rows) {
            const list = result.get(gameId) ?? []
            list.push(platform)
            result.set(gameId, list)
        }

        return result
    }

    async findPlatformsByGameId(gameId: number): Promise<Platform[]> {
        return this.db
            .selectFrom('games_platforms as gp')
            .innerJoin('platforms as p', 'p.id', 'gp.platform_id')
            .select([
                'p.id',
                'p.igdb_id as igdbId',
                'p.name',
                'p.abbreviation',
                'p.created_at as createdAt',
                'p.updated_at as updatedAt',
            ])
            .where('gp.game_id', '=', gameId)
            .execute()
    }

    async findCollectionsByGameId(gameId: number): Promise<Collection[]> {
        return this.db
            .selectFrom('games_collections as gc')
            .innerJoin('collections as c', 'c.id', 'gc.collection_id')
            .select([
                'c.id',
                'c.igdb_id as igdbId',
                'c.name',
                'c.slug',
                'c.created_at as createdAt',
                'c.updated_at as updatedAt',
            ])
            .where('gc.game_id', '=', gameId)
            .execute()
    }

    async findThemesByGameId(gameId: number): Promise<Theme[]> {
        return this.db
            .selectFrom('games_themes as gt')
            .innerJoin('themes as t', 't.id', 'gt.theme_id')
            .select([
                't.id',
                't.igdb_id as igdbId',
                't.name',
                't.slug',
                't.created_at as createdAt',
                't.updated_at as updatedAt',
            ])
            .where('gt.game_id', '=', gameId)
            .execute()
    }

    async findGenresByGameId(gameId: number): Promise<Genre[]> {
        return this.db
            .selectFrom('games_genres as gg')
            .innerJoin('genres as g', 'g.id', 'gg.genre_id')
            .select([
                'g.id',
                'g.igdb_id as igdbId',
                'g.name',
                'g.slug',
                'g.created_at as createdAt',
                'g.updated_at as updatedAt',
            ])
            .where('gg.game_id', '=', gameId)
            .execute()
    }

    async upsertGameType(
        igdbGameType: { id: number; type: string },
        trx?: DbExecutor,
    ): Promise<GameType> {
        const executor = trx ?? this.db
        const now = new Date()
        return executor
            .insertInto('game_types')
            .values({
                igdb_id: igdbGameType.id,
                type: igdbGameType.type,
            })
            .onConflict((oc) =>
                oc.column('igdb_id').doUpdateSet({
                    type: igdbGameType.type,
                    updated_at: now,
                }),
            )
            .returning(GAME_TYPE_COLUMNS)
            .executeTakeFirstOrThrow()
    }

    async upsertPlatforms(
        items: Array<{ id: number; name: string; abbreviation?: string }>,
        trx?: DbExecutor,
    ): Promise<Platform[]> {
        if (items.length === 0) {
            return []
        }
        const executor = trx ?? this.db
        const now = new Date()
        const results: Platform[] = []

        for (const item of items) {
            const abbreviation = item.abbreviation ?? item.name
            const row = await executor
                .insertInto('platforms')
                .values({
                    igdb_id: item.id,
                    name: item.name,
                    abbreviation,
                })
                .onConflict((oc) =>
                    oc.column('igdb_id').doUpdateSet({
                        name: item.name,
                        abbreviation,
                        updated_at: now,
                    }),
                )
                .returning(PLATFORM_COLUMNS)
                .executeTakeFirstOrThrow()

            results.push(row)
        }

        return results
    }

    async upsertGenres(
        items: Array<{ id: number; name: string; slug: string }>,
        trx?: DbExecutor,
    ): Promise<Genre[]> {
        if (items.length === 0) {
            return []
        }
        const executor = trx ?? this.db
        const now = new Date()
        const results: Genre[] = []

        for (const item of items) {
            const row = await executor
                .insertInto('genres')
                .values({
                    igdb_id: item.id,
                    name: item.name,
                    slug: item.slug,
                })
                .onConflict((oc) =>
                    oc.column('igdb_id').doUpdateSet({
                        name: item.name,
                        slug: item.slug,
                        updated_at: now,
                    }),
                )
                .returning(NAMED_TAXONOMY_COLUMNS)
                .executeTakeFirstOrThrow()

            results.push(row)
        }

        return results
    }

    async upsertThemes(
        items: Array<{ id: number; name: string; slug: string }>,
        trx?: DbExecutor,
    ): Promise<Theme[]> {
        if (items.length === 0) {
            return []
        }
        const executor = trx ?? this.db
        const now = new Date()
        const results: Theme[] = []

        for (const item of items) {
            const row = await executor
                .insertInto('themes')
                .values({
                    igdb_id: item.id,
                    name: item.name,
                    slug: item.slug,
                })
                .onConflict((oc) =>
                    oc.column('igdb_id').doUpdateSet({
                        name: item.name,
                        slug: item.slug,
                        updated_at: now,
                    }),
                )
                .returning(NAMED_TAXONOMY_COLUMNS)
                .executeTakeFirstOrThrow()

            results.push(row)
        }

        return results
    }

    async upsertCollections(
        items: Array<{ id: number; name: string; slug: string }>,
        trx?: DbExecutor,
    ): Promise<{ collections: Collection[]; changed: boolean }> {
        if (items.length === 0) {
            return { collections: [], changed: false }
        }
        const executor = trx ?? this.db
        const igdbIds = items.map((item) => item.id)
        const existingRows = await executor
            .selectFrom('collections')
            .select(['igdb_id', 'name'])
            .where('igdb_id', 'in', igdbIds)
            .execute()
        const existingNameByIgdbId = new Map(existingRows.map((row) => [row.igdb_id, row.name]))

        const now = new Date()
        const results: Collection[] = []
        let changed = false

        for (const item of items) {
            const prevName = existingNameByIgdbId.get(item.id)
            if (prevName === undefined || prevName !== item.name) {
                changed = true
            }
            const row = await executor
                .insertInto('collections')
                .values({
                    igdb_id: item.id,
                    name: item.name,
                    slug: item.slug,
                })
                .onConflict((oc) =>
                    oc.column('igdb_id').doUpdateSet({
                        name: item.name,
                        slug: item.slug,
                        updated_at: now,
                    }),
                )
                .returning(NAMED_TAXONOMY_COLUMNS)
                .executeTakeFirstOrThrow()

            results.push(row)
        }

        return { collections: results, changed }
    }
}
