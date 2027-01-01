import { Inject, Injectable } from '@nestjs/common'
import type { Database, GameScreenshot, GameVideo } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import { sql, type Kysely } from 'kysely'

import { GameSearchSortBy } from '../dto/games-search.dto'
import type { GameRow, GameSummary } from '../game.types'
import { escapeLikePattern } from '../../utils/utils'
import { AlternativeNamesRepository } from './alternative-names.repository'

// Escaped in SQL after immutable_unaccent so expanded chars (e.g. "…" -> "...") stay literal.
const REGEX_META_PATTERN = String.raw`[.^$*+?()\[\]{}|\\]`
const REGEX_META_REPLACEMENT = String.raw`\\\&`

export interface UpsertImportedGameInput {
    igdbId: number
    name: string
    slug: string
    url: string
    firstReleaseDate: Date | string | null
    keepEnableAsIs: boolean
    addedById?: number | null
    typeId: number | null
    parentId: number | null
    versionParentId: number | null
    cover?: {
        imageId: string
        backgroundColorHex: string | null
        colorHex: string | null
    } | null
    videos: GameVideo[]
    screenshots: GameScreenshot[]
    platformIds: number[]
    genreIds: number[]
    themeIds: number[]
    collectionIds: number[]
    alternativeNames: Array<{ id: number; name: string }>
}

const GAME_COLUMNS = [
    'id',
    'igdb_id as igdbId',
    'first_release_date as firstReleaseDate',
    'name',
    'slug',
    'url',
    'nsfw',
    'enabled',
    'player_count as playerCount',
    'added_by_id as addedById',
    'type_id as typeId',
    'parent_id as parentId',
    'version_parent_id as versionParentId',
    'cover_image_id as coverImageId',
    'cover_background_color_hex as coverBackgroundColorHex',
    'cover_color_hex as coverColorHex',
    'videos',
    'screenshots',
    'created_at as createdAt',
    'updated_at as updatedAt',
] as const

@Injectable()
export class GamesRepository {
    constructor(
        @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
        private readonly alternativeNamesRepository: AlternativeNamesRepository,
    ) {}

    async findById(id: number): Promise<GameRow | null> {
        return (
            (await this.db
                .selectFrom('games')
                .select(GAME_COLUMNS)
                .where('id', '=', id)
                .executeTakeFirst()) ?? null
        )
    }

    async findBySlug(slug: string): Promise<GameRow | null> {
        return (
            (await this.db
                .selectFrom('games')
                .select(GAME_COLUMNS)
                .where('slug', '=', slug)
                .executeTakeFirst()) ?? null
        )
    }

    async findByIgdbId(
        igdbId: number,
        options: { enabledOnly?: boolean } = {},
    ): Promise<GameRow | null> {
        let query = this.db.selectFrom('games').select(GAME_COLUMNS).where('igdb_id', '=', igdbId)
        if (options.enabledOnly) {
            query = query.where('enabled', '=', true)
        }
        return (await query.executeTakeFirst()) ?? null
    }

    async findByIgdbIds(igdbIds: number[]): Promise<GameRow[]> {
        if (igdbIds.length === 0) {
            return []
        }
        return this.db
            .selectFrom('games')
            .select(GAME_COLUMNS)
            .where('igdb_id', 'in', igdbIds)
            .execute()
    }

    async findEnabledGamesAfterId(minId: number): Promise<GameRow[]> {
        return this.db
            .selectFrom('games')
            .select(GAME_COLUMNS)
            .where('enabled', '=', true)
            .where('id', '>', minId)
            .execute()
    }

    async findEnabledGameNames(): Promise<string[]> {
        const rows = await this.db
            .selectFrom('games')
            .select('name')
            .where('enabled', '=', true)
            .execute()

        return rows.map((row) => row.name)
    }

    async getUserGameIds(userId: number): Promise<number[]> {
        const rows = await this.db
            .selectFrom('user_games')
            .select('game_id')
            .where('user_id', '=', userId)
            .execute()

        return rows.map((row) => row.game_id)
    }

    async findUserGameIdsForGames(userId: number, gameIds: number[]): Promise<number[]> {
        if (gameIds.length === 0) {
            return []
        }

        const rows = await this.db
            .selectFrom('user_games')
            .select('game_id')
            .where('user_id', '=', userId)
            .where('game_id', 'in', gameIds)
            .execute()

        return rows.map((row) => row.game_id)
    }

    async hasAnyMusics(gameId: number): Promise<boolean> {
        const row = await this.db
            .selectFrom('game_to_musics')
            .select('id')
            .where('game_id', '=', gameId)
            .executeTakeFirst()

        return row !== undefined
    }

    async findByName(
        query: string,
        options?: {
            showDisabled?: boolean
            onlyShowWithoutMusics?: boolean
            filterByUserId?: number
            sortBy?: GameSearchSortBy
            limit?: number
            skip?: number
            nsfw?: boolean
        },
    ) {
        const trimmedQuery = query.trim()

        let baseQuery = this.db.selectFrom('games')

        if (trimmedQuery.length > 0) {
            const namePattern = `%${escapeLikePattern(trimmedQuery)}%`
            baseQuery = baseQuery.where((eb) =>
                eb.or([
                    sql<boolean>`lower(public.immutable_unaccent(games.name)) LIKE lower(public.immutable_unaccent(${namePattern}))`,
                    eb.exists(
                        eb
                            .selectFrom('game_alternative_names as an')
                            .select('an.id')
                            .whereRef('an.game_id', '=', 'games.id')
                            .where('an.enabled', '=', true)
                            .where(
                                sql<boolean>`lower(public.immutable_unaccent(an.name)) LIKE lower(public.immutable_unaccent(${namePattern}))`,
                            ),
                    ),
                ]),
            )
        }

        if (!options?.showDisabled) {
            baseQuery = baseQuery.where('games.enabled', '=', true)
        }

        if (options?.onlyShowWithoutMusics) {
            baseQuery = baseQuery.where((eb) =>
                eb.not(
                    eb.exists(
                        eb
                            .selectFrom('game_to_musics as gtm')
                            .select('gtm.id')
                            .whereRef('gtm.game_id', '=', 'games.id'),
                    ),
                ),
            )
        }

        if (options?.filterByUserId !== undefined) {
            const filterUserId = options.filterByUserId
            baseQuery = baseQuery.where((eb) =>
                eb.exists(
                    eb
                        .selectFrom('user_games as ug')
                        .select('ug.game_id')
                        .whereRef('ug.game_id', '=', 'games.id')
                        .where('ug.user_id', '=', filterUserId),
                ),
            )
        }

        if (!options?.nsfw) {
            baseQuery = baseQuery.where('games.nsfw', '=', false)
        }

        let itemsQuery = baseQuery.select([
            ...GAME_COLUMNS,
            sql<number>`(SELECT COUNT(*)::integer FROM game_to_musics gtm WHERE gtm.game_id = games.id AND gtm.deleted = false)`.as(
                'countMusics',
            ),
        ])

        if (trimmedQuery.length > 0) {
            const normQuery = sql`lower(public.immutable_unaccent(${trimmedQuery}))`
            const escapedNormQuery = sql`regexp_replace(${normQuery}, ${REGEX_META_PATTERN}, ${REGEX_META_REPLACEMENT}, 'g')`
            const wholeWordPattern = sql`'(^|[^[:alnum:]])' || ${escapedNormQuery} || '([^[:alnum:]]|$)'`
            const wordPrefixPattern = sql`'(^|[^[:alnum:]])' || ${escapedNormQuery}`

            const matchRank = sql<number>`CASE
                WHEN lower(public.immutable_unaccent(games.name)) = ${normQuery}
                    OR EXISTS (
                        SELECT 1
                        FROM game_alternative_names an
                        WHERE an.game_id = games.id
                            AND an.enabled = true
                            AND lower(public.immutable_unaccent(an.name)) = ${normQuery}
                    )
                    THEN 0
                WHEN lower(public.immutable_unaccent(games.name)) ~ (${wholeWordPattern})
                    OR EXISTS (
                        SELECT 1
                        FROM game_alternative_names an
                        WHERE an.game_id = games.id
                            AND an.enabled = true
                            AND lower(public.immutable_unaccent(an.name)) ~ (${wholeWordPattern})
                    )
                    THEN 1
                WHEN lower(public.immutable_unaccent(games.name)) ~ (${wordPrefixPattern})
                    OR EXISTS (
                        SELECT 1
                        FROM game_alternative_names an
                        WHERE an.game_id = games.id
                            AND an.enabled = true
                            AND lower(public.immutable_unaccent(an.name)) ~ (${wordPrefixPattern})
                    )
                    THEN 2
                ELSE 3
            END`

            itemsQuery = itemsQuery.orderBy(matchRank, 'asc')
        }

        switch (options?.sortBy) {
            case GameSearchSortBy.NameDesc:
                itemsQuery = itemsQuery.orderBy('games.name', 'desc')
                break
            case GameSearchSortBy.CountUsersAsc:
                itemsQuery = itemsQuery
                    .orderBy('games.player_count', 'asc')
                    .orderBy('games.name', 'asc')
                break
            case GameSearchSortBy.CountUsersDesc:
                itemsQuery = itemsQuery
                    .orderBy('games.player_count', 'desc')
                    .orderBy('games.name', 'asc')
                break
            case GameSearchSortBy.CountMusicsAsc:
                itemsQuery = itemsQuery.orderBy('countMusics', 'asc').orderBy('games.name', 'asc')
                break
            case GameSearchSortBy.CountMusicsDesc:
                itemsQuery = itemsQuery.orderBy('countMusics', 'desc').orderBy('games.name', 'asc')
                break
            default:
                itemsQuery = itemsQuery.orderBy('games.name', 'asc')
                break
        }

        if (options?.limit !== undefined) {
            itemsQuery = itemsQuery.limit(Number(options.limit))
        }
        if (options?.skip !== undefined) {
            itemsQuery = itemsQuery.offset(Number(options.skip))
        }

        const countQuery = baseQuery.select((eb) => eb.fn.count<number>('games.id').as('total'))

        const [rows, countRow] = await Promise.all([
            itemsQuery.execute(),
            countQuery.executeTakeFirst(),
        ])

        return {
            rows,
            total: Number(countRow?.total ?? 0),
        }
    }

    async addUserGame(userId: number, gameId: number): Promise<void> {
        await this.db.transaction().execute(async (trx) => {
            const inserted = await trx
                .insertInto('user_games')
                .values({
                    user_id: userId,
                    game_id: gameId,
                })
                .onConflict((oc) => oc.columns(['user_id', 'game_id']).doNothing())
                .returning('game_id')
                .executeTakeFirst()

            if (inserted) {
                await trx
                    .updateTable('games')
                    .set({
                        player_count: sql`player_count + 1`,
                        updated_at: new Date(),
                    })
                    .where('id', '=', gameId)
                    .execute()
            }
        })
    }

    async removeUserGame(userId: number, gameId: number): Promise<void> {
        await this.db.transaction().execute(async (trx) => {
            const deleted = await trx
                .deleteFrom('user_games')
                .where('user_id', '=', userId)
                .where('game_id', '=', gameId)
                .returning('game_id')
                .executeTakeFirst()

            if (deleted) {
                await trx
                    .updateTable('games')
                    .set({
                        player_count: sql`GREATEST(player_count - 1, 0)`,
                        updated_at: new Date(),
                    })
                    .where('id', '=', gameId)
                    .execute()
            }
        })
    }

    async toggleEnabled(
        slug: string,
    ): Promise<{ id: number; slug: string; enabled: boolean } | null> {
        const game = await this.db
            .selectFrom('games')
            .select(['id', 'slug', 'enabled'])
            .where('slug', '=', slug)
            .executeTakeFirst()

        if (!game) {
            return null
        }

        const nextEnabled = !game.enabled
        await this.db.transaction().execute(async (trx) => {
            await trx
                .updateTable('games')
                .set({
                    enabled: nextEnabled,
                    updated_at: new Date(),
                })
                .where('id', '=', game.id)
                .execute()

            if (!nextEnabled) {
                await this.alternativeNamesRepository.disableByGameId(game.id, trx)
            }
        })

        return { id: game.id, slug: game.slug, enabled: nextEnabled }
    }

    async upsertImportedGame(params: UpsertImportedGameInput): Promise<{
        game: GameRow
        searchIndexDirty: boolean
    }> {
        return this.db.transaction().execute(async (trx) => {
            const existing = await trx
                .selectFrom('games')
                .select(['id', 'enabled', 'name'])
                .where('igdb_id', '=', params.igdbId)
                .executeTakeFirst()

            let resolvedSlug = params.slug
            const slugConflict = await trx
                .selectFrom('games')
                .select(['id', 'igdb_id'])
                .where('slug', '=', resolvedSlug)
                .executeTakeFirst()
            if (slugConflict && slugConflict.igdb_id !== params.igdbId) {
                resolvedSlug = `${params.slug}-${params.igdbId}`
            }

            const finalEnabled = existing ? (params.keepEnableAsIs ? existing.enabled : true) : true

            const now = new Date()
            let savedRow: GameRow

            if (existing) {
                savedRow = await trx
                    .updateTable('games')
                    .set({
                        name: params.name,
                        slug: resolvedSlug,
                        url: params.url,
                        first_release_date: params.firstReleaseDate,
                        enabled: finalEnabled,
                        type_id: params.typeId,
                        parent_id: params.parentId,
                        version_parent_id: params.versionParentId,
                        ...(params.cover !== undefined
                            ? {
                                  cover_image_id: params.cover?.imageId ?? null,
                                  cover_background_color_hex:
                                      params.cover?.backgroundColorHex ?? null,
                                  cover_color_hex: params.cover?.colorHex ?? null,
                              }
                            : {}),
                        videos: JSON.stringify(params.videos),
                        screenshots: JSON.stringify(params.screenshots),
                        updated_at: now,
                    })
                    .where('id', '=', existing.id)
                    .returning(GAME_COLUMNS)
                    .executeTakeFirstOrThrow()
            } else {
                savedRow = await trx
                    .insertInto('games')
                    .values({
                        igdb_id: params.igdbId,
                        name: params.name,
                        slug: resolvedSlug,
                        url: params.url,
                        first_release_date: params.firstReleaseDate,
                        enabled: finalEnabled,
                        added_by_id: params.addedById ?? null,
                        type_id: params.typeId,
                        parent_id: params.parentId,
                        version_parent_id: params.versionParentId,
                        cover_image_id: params.cover?.imageId ?? null,
                        cover_background_color_hex: params.cover?.backgroundColorHex ?? null,
                        cover_color_hex: params.cover?.colorHex ?? null,
                        videos: JSON.stringify(params.videos),
                        screenshots: JSON.stringify(params.screenshots),
                    })
                    .returning(GAME_COLUMNS)
                    .executeTakeFirstOrThrow()
            }

            const gameId = savedRow.id

            // Sync M:N taxonomies cleanly inside the same transaction
            const uniquePlatformIds = Array.from(new Set(params.platformIds))
            await trx.deleteFrom('games_platforms').where('game_id', '=', gameId).execute()
            if (uniquePlatformIds.length > 0) {
                await trx
                    .insertInto('games_platforms')
                    .values(
                        uniquePlatformIds.map((platformId) => ({
                            game_id: gameId,
                            platform_id: platformId,
                        })),
                    )
                    .onConflict((oc) => oc.doNothing())
                    .execute()
            }

            const uniqueGenreIds = Array.from(new Set(params.genreIds))
            await trx.deleteFrom('games_genres').where('game_id', '=', gameId).execute()
            if (uniqueGenreIds.length > 0) {
                await trx
                    .insertInto('games_genres')
                    .values(
                        uniqueGenreIds.map((genreId) => ({
                            game_id: gameId,
                            genre_id: genreId,
                        })),
                    )
                    .onConflict((oc) => oc.doNothing())
                    .execute()
            }

            const uniqueThemeIds = Array.from(new Set(params.themeIds))
            await trx.deleteFrom('games_themes').where('game_id', '=', gameId).execute()
            if (uniqueThemeIds.length > 0) {
                await trx
                    .insertInto('games_themes')
                    .values(
                        uniqueThemeIds.map((themeId) => ({
                            game_id: gameId,
                            theme_id: themeId,
                        })),
                    )
                    .onConflict((oc) => oc.doNothing())
                    .execute()
            }

            const uniqueCollectionIds = Array.from(new Set(params.collectionIds))
            await trx.deleteFrom('games_collections').where('game_id', '=', gameId).execute()
            if (uniqueCollectionIds.length > 0) {
                await trx
                    .insertInto('games_collections')
                    .values(
                        uniqueCollectionIds.map((collectionId) => ({
                            game_id: gameId,
                            collection_id: collectionId,
                        })),
                    )
                    .onConflict((oc) => oc.doNothing())
                    .execute()
            }

            const altSync = await this.alternativeNamesRepository.syncForGame(
                gameId,
                params.alternativeNames,
                trx,
            )

            let disabledChildAltNames = false
            if (existing && existing.enabled && !finalEnabled) {
                disabledChildAltNames = await this.alternativeNamesRepository.disableByGameId(
                    gameId,
                    trx,
                )
            } else if (!finalEnabled) {
                disabledChildAltNames = await this.alternativeNamesRepository.disableByGameId(
                    gameId,
                    trx,
                )
            }

            const searchIndexDirty = existing
                ? existing.name !== params.name ||
                  existing.enabled !== finalEnabled ||
                  altSync.changedEnabled ||
                  disabledChildAltNames
                : finalEnabled

            return {
                game: savedRow,
                searchIndexDirty,
            }
        })
    }

    async replaceSimilarGames(gameId: number, similarGameIds: number[]): Promise<void> {
        const uniqueIds = Array.from(new Set(similarGameIds))
        await this.db.transaction().execute(async (trx) => {
            await trx.deleteFrom('games_similar_games').where('game_id', '=', gameId).execute()
            if (uniqueIds.length > 0) {
                await trx
                    .insertInto('games_similar_games')
                    .values(
                        uniqueIds.map((similarGameId) => ({
                            game_id: gameId,
                            similar_game_id: similarGameId,
                        })),
                    )
                    .onConflict((oc) => oc.doNothing())
                    .execute()
            }
        })
    }

    async deleteGameIfNoMusicsByIgdbId(
        igdbId: number,
    ): Promise<{ id: number; enabled: boolean } | null> {
        const deleted = await this.db
            .deleteFrom('games')
            .where('igdb_id', '=', igdbId)
            .where((eb) =>
                eb.not(
                    eb.exists(
                        eb
                            .selectFrom('game_to_musics as gtm')
                            .select('gtm.id')
                            .whereRef('gtm.game_id', '=', 'games.id'),
                    ),
                ),
            )
            .returning(['id', 'enabled'])
            .executeTakeFirst()

        return deleted ?? null
    }

    async findGamesWithCover(): Promise<Array<{ id: number; coverImageId: string }>> {
        const rows = await this.db
            .selectFrom('games')
            .select(['id', 'cover_image_id as coverImageId'])
            .where('cover_image_id', 'is not', null)
            .execute()

        return rows.filter(
            (row): row is { id: number; coverImageId: string } => row.coverImageId !== null,
        )
    }

    async updateCoverPalette(
        gameId: number,
        backgroundColorHex: string | null,
        colorHex: string | null,
    ): Promise<void> {
        await this.db
            .updateTable('games')
            .set({
                cover_background_color_hex: backgroundColorHex,
                cover_color_hex: colorHex,
                updated_at: new Date(),
            })
            .where('id', '=', gameId)
            .execute()
    }

    async findUnalbumedMusics(slug?: string) {
        let query = this.db
            .selectFrom('game_to_musics as gtm')
            .innerJoin('games as g', 'g.id', 'gtm.game_id')
            .innerJoin('musics as m', 'm.id', 'gtm.music_id')
            .innerJoin('files as f', 'f.id', 'm.file_id')
            .select([
                'g.id as gameId',
                'g.name as gameName',
                'g.slug as gameSlug',
                'gtm.id as gameToMusicId',
                'm.id as musicId',
                'f.path as filePath',
                'f.mime_type as fileMimeType',
            ])
            .where('gtm.album_id', 'is', null)
            .orderBy('g.name', 'asc')

        if (slug !== undefined) {
            query = query.where('g.slug', '=', slug)
        }

        return query.execute()
    }

    async getMinMaxReleaseYears(): Promise<{ filterMinYear: number; filterMaxYear: number }> {
        const row = await this.db
            .selectFrom('games')
            .select([
                sql<number | null>`MIN(EXTRACT(YEAR FROM first_release_date)::integer)`.as(
                    'filterMinYear',
                ),
                sql<number | null>`MAX(EXTRACT(YEAR FROM first_release_date)::integer)`.as(
                    'filterMaxYear',
                ),
            ])
            .executeTakeFirst()

        return {
            filterMinYear: Number(row?.filterMinYear ?? 0),
            filterMaxYear: Number(row?.filterMaxYear ?? 0),
        }
    }

    async findSummaryById(id: number): Promise<GameSummary | null> {
        const row = await this.db
            .selectFrom('games')
            .select(['id', 'name', 'slug'])
            .where('id', '=', id)
            .executeTakeFirst()

        return row ?? null
    }
}
