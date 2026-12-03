import { Inject, Injectable } from '@nestjs/common'
import type { Database } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import type { Kysely, Transaction } from 'kysely'

import type { Collection, GameType, Genre, Platform, Theme } from '../game.types'

type DbExecutor = Kysely<Database> | Transaction<Database>

@Injectable()
export class TaxonomiesRepository {
    constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

    private mapPlatform(row: {
        id: number
        igdb_id: number
        name: string
        abbreviation: string
        created_at: Date
        updated_at: Date
    }): Platform {
        return {
            id: row.id,
            igdbId: row.igdb_id,
            name: row.name,
            abbreviation: row.abbreviation,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        }
    }

    private mapNamedTaxonomy(row: {
        id: number
        igdb_id: number
        name: string
        slug: string
        created_at: Date
        updated_at: Date
    }): Collection {
        return {
            id: row.id,
            igdbId: row.igdb_id,
            name: row.name,
            slug: row.slug,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        }
    }

    async searchCollections(query: string): Promise<Collection[]> {
        const rows = await this.db
            .selectFrom('collections')
            .selectAll()
            .where('name', 'ilike', `%${query}%`)
            .orderBy('name', 'asc')
            .execute()

        return rows.map((row) => this.mapNamedTaxonomy(row))
    }

    async searchGenres(query: string): Promise<Genre[]> {
        const rows = await this.db
            .selectFrom('genres')
            .selectAll()
            .where('name', 'ilike', `%${query}%`)
            .orderBy('name', 'asc')
            .execute()

        return rows.map((row) => this.mapNamedTaxonomy(row))
    }

    async searchThemes(query: string): Promise<Theme[]> {
        const rows = await this.db
            .selectFrom('themes')
            .selectAll()
            .where('name', 'ilike', `%${query}%`)
            .orderBy('name', 'asc')
            .execute()

        return rows.map((row) => this.mapNamedTaxonomy(row))
    }

    async findCollectionById(id: number): Promise<Collection | null> {
        const row = await this.db
            .selectFrom('collections')
            .selectAll()
            .where('id', '=', id)
            .executeTakeFirst()

        return row ? this.mapNamedTaxonomy(row) : null
    }

    async findGenreById(id: number): Promise<Genre | null> {
        const row = await this.db
            .selectFrom('genres')
            .selectAll()
            .where('id', '=', id)
            .executeTakeFirst()

        return row ? this.mapNamedTaxonomy(row) : null
    }

    async findThemeById(id: number): Promise<Theme | null> {
        const row = await this.db
            .selectFrom('themes')
            .selectAll()
            .where('id', '=', id)
            .executeTakeFirst()

        return row ? this.mapNamedTaxonomy(row) : null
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
                'gp.game_id',
                'p.id',
                'p.igdb_id',
                'p.name',
                'p.abbreviation',
                'p.created_at',
                'p.updated_at',
            ])
            .where('gp.game_id', 'in', gameIds)
            .execute()

        for (const row of rows) {
            const list = result.get(row.game_id) ?? []
            list.push(this.mapPlatform(row))
            result.set(row.game_id, list)
        }

        return result
    }

    async upsertGameType(
        igdbGameType: { id: number; type: string },
        trx?: DbExecutor,
    ): Promise<GameType> {
        const executor = trx ?? this.db
        const now = new Date()
        const row = await executor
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
            .returningAll()
            .executeTakeFirstOrThrow()

        return {
            id: row.id,
            igdbId: row.igdb_id,
            type: row.type,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        }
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
                .returningAll()
                .executeTakeFirstOrThrow()

            results.push(this.mapPlatform(row))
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
                .returningAll()
                .executeTakeFirstOrThrow()

            results.push(this.mapNamedTaxonomy(row))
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
                .returningAll()
                .executeTakeFirstOrThrow()

            results.push(this.mapNamedTaxonomy(row))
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
                .returningAll()
                .executeTakeFirstOrThrow()

            results.push(this.mapNamedTaxonomy(row))
        }

        return { collections: results, changed }
    }
}
