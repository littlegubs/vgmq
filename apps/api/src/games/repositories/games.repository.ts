import { Inject, Injectable } from '@nestjs/common'
import type { Database, GameScreenshot, GameVideo } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import { sql, type Kysely } from 'kysely'

import { GameSearchSortBy } from '../dto/games-search.dto'
import {
    GameToMusicType,
    type AlternativeName,
    type Collection,
    type Game,
    type GameAlbum,
    type GameCover,
    type GameDetail,
    type GameListItem,
    type GameSummary,
    type GameToMusic,
    type GameToMusicLinkRef,
    type Genre,
    type Platform,
    type Theme,
} from '../game.types'
import { AlternativeNamesRepository } from './alternative-names.repository'
import { TaxonomiesRepository } from './taxonomies.repository'

export function toNullableDate(value: Date | string | null | undefined): Date | null {
    if (value === null || value === undefined) {
        return null
    }
    return value instanceof Date ? value : new Date(value)
}

export function buildCover(
    imageId: string | null,
    backgroundColorHex: string | null,
    colorHex: string | null,
): GameCover | null {
    if (!imageId) {
        return null
    }
    return {
        imageId,
        colorPalette:
            backgroundColorHex !== null || colorHex !== null
                ? {
                      backgroundColorHex,
                      colorHex,
                  }
                : null,
    }
}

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

export interface UnalbumedMusicGame {
    game: Game
    musics: GameToMusic[]
}

@Injectable()
export class GamesRepository {
    constructor(
        @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
        private readonly taxonomiesRepository: TaxonomiesRepository,
        private readonly alternativeNamesRepository: AlternativeNamesRepository,
    ) {}

    mapGameRow(row: {
        id: number
        igdb_id: number
        first_release_date: Date | string | null
        name: string
        slug: string
        url: string
        nsfw: boolean
        enabled: boolean
        player_count: number
        added_by_id: number | null
        type_id: number | null
        parent_id: number | null
        version_parent_id: number | null
        cover_image_id: string | null
        cover_background_color_hex: string | null
        cover_color_hex: string | null
        videos: GameVideo[]
        screenshots: GameScreenshot[]
        created_at: Date
        updated_at: Date
    }): Game {
        return {
            id: row.id,
            igdbId: row.igdb_id,
            firstReleaseDate: toNullableDate(row.first_release_date),
            name: row.name,
            slug: row.slug,
            url: row.url,
            nsfw: row.nsfw,
            enabled: row.enabled,
            playerCount: row.player_count,
            addedById: row.added_by_id,
            typeId: row.type_id,
            parentId: row.parent_id,
            versionParentId: row.version_parent_id,
            cover: buildCover(
                row.cover_image_id,
                row.cover_background_color_hex,
                row.cover_color_hex,
            ),
            videos: Array.isArray(row.videos) ? row.videos : [],
            screenshots: Array.isArray(row.screenshots) ? row.screenshots : [],
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        }
    }

    async findById(id: number): Promise<Game | null> {
        const row = await this.db
            .selectFrom('games')
            .selectAll()
            .where('id', '=', id)
            .executeTakeFirst()

        return row ? this.mapGameRow(row) : null
    }

    async findBySlug(slug: string): Promise<Game | null> {
        const row = await this.db
            .selectFrom('games')
            .selectAll()
            .where('slug', '=', slug)
            .executeTakeFirst()

        return row ? this.mapGameRow(row) : null
    }

    async findByIgdbId(
        igdbId: number,
        options: { enabledOnly?: boolean } = {},
    ): Promise<Game | null> {
        let query = this.db.selectFrom('games').selectAll().where('igdb_id', '=', igdbId)
        if (options.enabledOnly) {
            query = query.where('enabled', '=', true)
        }
        const row = await query.executeTakeFirst()
        return row ? this.mapGameRow(row) : null
    }

    async findByIgdbIds(igdbIds: number[]): Promise<Game[]> {
        if (igdbIds.length === 0) {
            return []
        }
        const rows = await this.db
            .selectFrom('games')
            .selectAll()
            .where('igdb_id', 'in', igdbIds)
            .execute()

        return rows.map((row) => this.mapGameRow(row))
    }

    async findEnabledGamesAfterId(minId: number): Promise<Game[]> {
        const rows = await this.db
            .selectFrom('games')
            .selectAll()
            .where('enabled', '=', true)
            .where('id', '>', minId)
            .execute()

        return rows.map((row) => this.mapGameRow(row))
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
            currentUserId?: number
            sortBy?: GameSearchSortBy
            limit?: number
            skip?: number
            nsfw?: boolean
        },
    ): Promise<[GameListItem[], number]> {
        const namePattern = `%${query}%`

        let baseQuery = this.db.selectFrom('games').where((eb) =>
            eb.or([
                sql<boolean>`lower(games.name) LIKE lower(${namePattern})`,
                eb.exists(
                    eb
                        .selectFrom('game_alternative_names as an')
                        .select('an.id')
                        .whereRef('an.game_id', '=', 'games.id')
                        .where('an.enabled', '=', true)
                        .where(sql<boolean>`lower(an.name) LIKE lower(${namePattern})`),
                ),
            ]),
        )

        if (options?.showDisabled === false) {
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
            'games.id',
            'games.igdb_id',
            'games.first_release_date',
            'games.name',
            'games.slug',
            'games.url',
            'games.nsfw',
            'games.enabled',
            'games.player_count',
            'games.added_by_id',
            'games.type_id',
            'games.parent_id',
            'games.version_parent_id',
            'games.cover_image_id',
            'games.cover_background_color_hex',
            'games.cover_color_hex',
            'games.videos',
            'games.screenshots',
            'games.created_at',
            'games.updated_at',
            sql<number>`(SELECT COUNT(*)::integer FROM game_to_musics gtm WHERE gtm.game_id = games.id AND gtm.deleted = false)`.as(
                'count_musics',
            ),
        ])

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
                itemsQuery = itemsQuery.orderBy('count_musics', 'asc').orderBy('games.name', 'asc')
                break
            case GameSearchSortBy.CountMusicsDesc:
                itemsQuery = itemsQuery.orderBy('count_musics', 'desc').orderBy('games.name', 'asc')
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

        const total = Number(countRow?.total ?? 0)
        if (rows.length === 0) {
            return [[], total]
        }

        const gameIds = rows.map((row) => row.id)
        const [platformsMap, selectedRows] = await Promise.all([
            this.taxonomiesRepository.findPlatformsByGameIds(gameIds),
            options?.currentUserId !== undefined
                ? this.db
                      .selectFrom('user_games')
                      .select('game_id')
                      .where('user_id', '=', options.currentUserId)
                      .where('game_id', 'in', gameIds)
                      .execute()
                : Promise.resolve([]),
        ])

        const selectedSet = new Set(selectedRows.map((row) => row.game_id))

        const items: GameListItem[] = rows.map((row) => ({
            ...this.mapGameRow(row),
            countMusics: Number(row.count_musics ?? 0),
            countUsers: row.player_count,
            selectedByUser: selectedSet.has(row.id),
            platforms: platformsMap.get(row.id) ?? [],
        }))

        return [items, total]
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

    async toggleEnabled(slug: string): Promise<GameDetail | null> {
        const game = await this.findBySlug(slug)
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

        return this.getGameWithMusics(slug)
    }

    async getGameWithMusics(slug: string): Promise<GameDetail | null> {
        const game = await this.findBySlug(slug)
        if (!game) {
            return null
        }

        const [altRows, platformRows, collectionRows, themeRows, genreRows, albumRows, gtmRows] =
            await Promise.all([
                this.db
                    .selectFrom('game_alternative_names')
                    .selectAll()
                    .where('game_id', '=', game.id)
                    .orderBy('id', 'asc')
                    .execute(),
                this.db
                    .selectFrom('games_platforms as gp')
                    .innerJoin('platforms as p', 'p.id', 'gp.platform_id')
                    .select([
                        'p.id',
                        'p.igdb_id',
                        'p.name',
                        'p.abbreviation',
                        'p.created_at',
                        'p.updated_at',
                    ])
                    .where('gp.game_id', '=', game.id)
                    .execute(),
                this.db
                    .selectFrom('games_collections as gc')
                    .innerJoin('collections as c', 'c.id', 'gc.collection_id')
                    .select([
                        'c.id',
                        'c.igdb_id',
                        'c.name',
                        'c.slug',
                        'c.created_at',
                        'c.updated_at',
                    ])
                    .where('gc.game_id', '=', game.id)
                    .execute(),
                this.db
                    .selectFrom('games_themes as gt')
                    .innerJoin('themes as t', 't.id', 'gt.theme_id')
                    .select([
                        't.id',
                        't.igdb_id',
                        't.name',
                        't.slug',
                        't.created_at',
                        't.updated_at',
                    ])
                    .where('gt.game_id', '=', game.id)
                    .execute(),
                this.db
                    .selectFrom('games_genres as gg')
                    .innerJoin('genres as g', 'g.id', 'gg.genre_id')
                    .select([
                        'g.id',
                        'g.igdb_id',
                        'g.name',
                        'g.slug',
                        'g.created_at',
                        'g.updated_at',
                    ])
                    .where('gg.game_id', '=', game.id)
                    .execute(),
                this.db
                    .selectFrom('game_albums as ga')
                    .leftJoin('files as f', 'f.id', 'ga.cover_file_id')
                    .select([
                        'ga.id',
                        'ga.name',
                        'ga.date',
                        'ga.game_id',
                        'ga.cover_file_id',
                        'ga.created_by_id',
                        'ga.created_at',
                        'ga.updated_at',
                        'f.id as f_id',
                        'f.path as f_path',
                        'f.original_filename as f_original_filename',
                        'f.mime_type as f_mime_type',
                        'f.size as f_size',
                        'f.is_private as f_is_private',
                    ])
                    .where('ga.game_id', '=', game.id)
                    .orderBy('ga.date', 'desc')
                    .execute(),
                this.db
                    .selectFrom('game_to_musics as gtm')
                    .innerJoin('musics as m', 'm.id', 'gtm.music_id')
                    .select([
                        'gtm.id',
                        'gtm.type',
                        'gtm.title',
                        'gtm.artist',
                        'gtm.track',
                        'gtm.disk',
                        'gtm.deleted',
                        'gtm.guess_accuracy',
                        'gtm.play_number',
                        'gtm.added_by_id',
                        'gtm.album_id',
                        'gtm.game_id',
                        'gtm.music_id',
                        'gtm.original_game_to_music_id',
                        'gtm.created_at',
                        'gtm.updated_at',
                        'm.id as m_id',
                        'm.title as m_title',
                        'm.artist as m_artist',
                        'm.duration as m_duration',
                        'm.track as m_track',
                        'm.disk as m_disk',
                        'm.file_id as m_file_id',
                        'm.created_at as m_created_at',
                        'm.updated_at as m_updated_at',
                    ])
                    .where('gtm.game_id', '=', game.id)
                    .where('gtm.deleted', '=', false)
                    .orderBy(sql`gtm.disk ASC NULLS FIRST`)
                    .orderBy(sql`gtm.track ASC NULLS FIRST`)
                    .orderBy(sql`m.disk ASC NULLS FIRST`)
                    .orderBy(sql`m.track ASC NULLS FIRST`)
                    .execute(),
            ])

        const gtmIds = gtmRows.map((row) => row.id)
        const originalIds = Array.from(
            new Set(
                gtmRows
                    .map((row) => row.original_game_to_music_id)
                    .filter((id): id is number => id !== null),
            ),
        )

        const [derivedRows, originalRows] = await Promise.all([
            gtmIds.length > 0
                ? this.db
                      .selectFrom('game_to_musics as gtm')
                      .innerJoin('games as g', 'g.id', 'gtm.game_id')
                      .innerJoin('musics as m', 'm.id', 'gtm.music_id')
                      .select([
                          'gtm.id',
                          'gtm.type',
                          'gtm.title',
                          'gtm.artist',
                          'gtm.track',
                          'gtm.disk',
                          'gtm.deleted',
                          'gtm.guess_accuracy',
                          'gtm.play_number',
                          'gtm.game_id',
                          'gtm.music_id',
                          'gtm.album_id',
                          'gtm.original_game_to_music_id',
                          'g.id as g_id',
                          'g.name as g_name',
                          'g.slug as g_slug',
                          'm.id as m_id',
                          'm.title as m_title',
                          'm.artist as m_artist',
                          'm.duration as m_duration',
                          'm.track as m_track',
                          'm.disk as m_disk',
                          'm.file_id as m_file_id',
                          'm.created_at as m_created_at',
                          'm.updated_at as m_updated_at',
                      ])
                      .where('gtm.original_game_to_music_id', 'in', gtmIds)
                      .execute()
                : Promise.resolve([]),
            originalIds.length > 0
                ? this.db
                      .selectFrom('game_to_musics as gtm')
                      .innerJoin('games as g', 'g.id', 'gtm.game_id')
                      .innerJoin('musics as m', 'm.id', 'gtm.music_id')
                      .select([
                          'gtm.id',
                          'gtm.type',
                          'gtm.title',
                          'gtm.artist',
                          'gtm.track',
                          'gtm.disk',
                          'gtm.deleted',
                          'gtm.guess_accuracy',
                          'gtm.play_number',
                          'gtm.game_id',
                          'gtm.music_id',
                          'gtm.album_id',
                          'gtm.original_game_to_music_id',
                          'g.id as g_id',
                          'g.name as g_name',
                          'g.slug as g_slug',
                          'm.id as m_id',
                          'm.title as m_title',
                          'm.artist as m_artist',
                          'm.duration as m_duration',
                          'm.track as m_track',
                          'm.disk as m_disk',
                          'm.file_id as m_file_id',
                          'm.created_at as m_created_at',
                          'm.updated_at as m_updated_at',
                      ])
                      .where('gtm.id', 'in', originalIds)
                      .execute()
                : Promise.resolve([]),
        ])

        const mapLinkRef = (row: (typeof derivedRows)[number]): GameToMusicLinkRef => ({
            id: row.id,
            type: row.type as GameToMusicType,
            title: row.title,
            artist: row.artist,
            track: row.track,
            disk: row.disk,
            deleted: row.deleted,
            guessAccuracy: row.guess_accuracy,
            playNumber: row.play_number,
            gameId: row.game_id,
            musicId: row.music_id,
            albumId: row.album_id,
            originalGameToMusicId: row.original_game_to_music_id,
            game: {
                id: row.g_id,
                name: row.g_name,
                slug: row.g_slug,
            },
            music: {
                id: row.m_id,
                title: row.m_title,
                artist: row.m_artist,
                duration: row.m_duration,
                track: row.m_track,
                disk: row.m_disk,
                fileId: row.m_file_id,
                createdAt: row.m_created_at,
                updatedAt: row.m_updated_at,
            },
        })

        const derivedMap = new Map<number, GameToMusicLinkRef[]>()
        for (const row of derivedRows) {
            if (row.original_game_to_music_id === null) {
                continue
            }
            const list = derivedMap.get(row.original_game_to_music_id) ?? []
            list.push(mapLinkRef(row))
            derivedMap.set(row.original_game_to_music_id, list)
        }

        const originalMap = new Map<number, GameToMusicLinkRef>(
            originalRows.map((row) => [row.id, mapLinkRef(row)]),
        )

        const albumNameById = new Map(albumRows.map((row) => [row.id, row.name]))
        const albumMusicsMap = new Map<number, GameToMusic[]>()
        const unalbumedMusics: GameToMusic[] = []

        for (const row of gtmRows) {
            const albumName = row.album_id !== null ? albumNameById.get(row.album_id) : undefined
            const gtm: GameToMusic = {
                id: row.id,
                type: row.type as GameToMusicType,
                title: row.title,
                artist: row.artist,
                track: row.track,
                disk: row.disk,
                deleted: row.deleted,
                guessAccuracy: row.guess_accuracy,
                playNumber: row.play_number,
                addedById: row.added_by_id,
                albumId: row.album_id,
                gameId: row.game_id,
                musicId: row.music_id,
                originalGameToMusicId: row.original_game_to_music_id,
                createdAt: row.created_at,
                updatedAt: row.updated_at,
                album:
                    row.album_id !== null
                        ? {
                              id: row.album_id,
                              ...(albumName !== undefined ? { name: albumName } : {}),
                          }
                        : null,
                music: {
                    id: row.m_id,
                    title: row.m_title,
                    artist: row.m_artist,
                    duration: row.m_duration,
                    track: row.m_track,
                    disk: row.m_disk,
                    fileId: row.m_file_id,
                    createdAt: row.m_created_at,
                    updatedAt: row.m_updated_at,
                },
                derivedGameToMusics: derivedMap.get(row.id) ?? [],
                originalGameToMusic:
                    row.original_game_to_music_id !== null
                        ? (originalMap.get(row.original_game_to_music_id) ?? null)
                        : null,
            }

            if (row.album_id !== null) {
                const list = albumMusicsMap.get(row.album_id) ?? []
                list.push(gtm)
                albumMusicsMap.set(row.album_id, list)
            } else {
                unalbumedMusics.push(gtm)
            }
        }

        const albums: GameAlbum[] = albumRows.map((row) => ({
            id: row.id,
            name: row.name,
            date: row.date,
            gameId: row.game_id,
            coverFileId: row.cover_file_id,
            createdById: row.created_by_id,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            cover:
                row.f_id !== null &&
                row.f_path !== null &&
                row.f_original_filename !== null &&
                row.f_mime_type !== null &&
                row.f_size !== null &&
                row.f_is_private !== null
                    ? {
                          id: row.f_id,
                          path: row.f_path,
                          originalFilename: row.f_original_filename,
                          mimeType: row.f_mime_type,
                          size: row.f_size,
                          private: row.f_is_private,
                      }
                    : null,
            musics: albumMusicsMap.get(row.id) ?? [],
        }))

        const alternativeNames: AlternativeName[] = altRows.map((row) => ({
            id: row.id,
            igdbId: row.igdb_id,
            name: row.name,
            enabled: row.enabled,
            gameId: row.game_id,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        }))

        const platforms: Platform[] = platformRows.map((row) => ({
            id: row.id,
            igdbId: row.igdb_id,
            name: row.name,
            abbreviation: row.abbreviation,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        }))

        const collections: Collection[] = collectionRows.map((row) => ({
            id: row.id,
            igdbId: row.igdb_id,
            name: row.name,
            slug: row.slug,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        }))

        const themes: Theme[] = themeRows.map((row) => ({
            id: row.id,
            igdbId: row.igdb_id,
            name: row.name,
            slug: row.slug,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        }))

        const genres: Genre[] = genreRows.map((row) => ({
            id: row.id,
            igdbId: row.igdb_id,
            name: row.name,
            slug: row.slug,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        }))

        return {
            ...game,
            alternativeNames,
            platforms,
            collections,
            themes,
            genres,
            albums,
            musics: unalbumedMusics,
        }
    }

    async upsertImportedGame(params: UpsertImportedGameInput): Promise<{
        game: Game
        searchIndexDirty: boolean
    }> {
        return this.db.transaction().execute(async (trx) => {
            const existing = await trx
                .selectFrom('games')
                .selectAll()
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
            let savedRow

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
                    .returningAll()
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
                    .returningAll()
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
                game: this.mapGameRow(savedRow),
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
            .select(['id', 'cover_image_id'])
            .where('cover_image_id', 'is not', null)
            .execute()

        return rows
            .filter(
                (row): row is { id: number; cover_image_id: string } => row.cover_image_id !== null,
            )
            .map((row) => ({
                id: row.id,
                coverImageId: row.cover_image_id,
            }))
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

    async findGamesWithUnalbumedMusics(slug?: string): Promise<UnalbumedMusicGame[]> {
        let query = this.db
            .selectFrom('game_to_musics as gtm')
            .innerJoin('games as g', 'g.id', 'gtm.game_id')
            .innerJoin('musics as m', 'm.id', 'gtm.music_id')
            .innerJoin('files as f', 'f.id', 'm.file_id')
            .select([
                'g.id as g_id',
                'g.igdb_id as g_igdb_id',
                'g.first_release_date as g_first_release_date',
                'g.name as g_name',
                'g.slug as g_slug',
                'g.url as g_url',
                'g.nsfw as g_nsfw',
                'g.enabled as g_enabled',
                'g.player_count as g_player_count',
                'g.added_by_id as g_added_by_id',
                'g.type_id as g_type_id',
                'g.parent_id as g_parent_id',
                'g.version_parent_id as g_version_parent_id',
                'g.cover_image_id as g_cover_image_id',
                'g.cover_background_color_hex as g_cover_background_color_hex',
                'g.cover_color_hex as g_cover_color_hex',
                'g.videos as g_videos',
                'g.screenshots as g_screenshots',
                'g.created_at as g_created_at',
                'g.updated_at as g_updated_at',
                'gtm.id as gtm_id',
                'gtm.type as gtm_type',
                'gtm.title as gtm_title',
                'gtm.artist as gtm_artist',
                'gtm.track as gtm_track',
                'gtm.disk as gtm_disk',
                'gtm.deleted as gtm_deleted',
                'gtm.guess_accuracy as gtm_guess_accuracy',
                'gtm.play_number as gtm_play_number',
                'gtm.added_by_id as gtm_added_by_id',
                'gtm.album_id as gtm_album_id',
                'gtm.game_id as gtm_game_id',
                'gtm.music_id as gtm_music_id',
                'gtm.original_game_to_music_id as gtm_original_id',
                'gtm.created_at as gtm_created_at',
                'gtm.updated_at as gtm_updated_at',
                'm.id as m_id',
                'm.title as m_title',
                'm.artist as m_artist',
                'm.duration as m_duration',
                'm.track as m_track',
                'm.disk as m_disk',
                'm.file_id as m_file_id',
                'm.created_at as m_created_at',
                'm.updated_at as m_updated_at',
                'f.id as f_id',
                'f.path as f_path',
                'f.original_filename as f_original_filename',
                'f.mime_type as f_mime_type',
                'f.size as f_size',
                'f.is_private as f_is_private',
            ])
            .where('gtm.album_id', 'is', null)
            .orderBy('g.name', 'asc')

        if (slug !== undefined) {
            query = query.where('g.slug', '=', slug)
        }

        const rows = await query.execute()
        const grouped = new Map<number, UnalbumedMusicGame>()

        for (const row of rows) {
            let entry = grouped.get(row.g_id)
            if (!entry) {
                entry = {
                    game: this.mapGameRow({
                        id: row.g_id,
                        igdb_id: row.g_igdb_id,
                        first_release_date: row.g_first_release_date,
                        name: row.g_name,
                        slug: row.g_slug,
                        url: row.g_url,
                        nsfw: row.g_nsfw,
                        enabled: row.g_enabled,
                        player_count: row.g_player_count,
                        added_by_id: row.g_added_by_id,
                        type_id: row.g_type_id,
                        parent_id: row.g_parent_id,
                        version_parent_id: row.g_version_parent_id,
                        cover_image_id: row.g_cover_image_id,
                        cover_background_color_hex: row.g_cover_background_color_hex,
                        cover_color_hex: row.g_cover_color_hex,
                        videos: row.g_videos,
                        screenshots: row.g_screenshots,
                        created_at: row.g_created_at,
                        updated_at: row.g_updated_at,
                    }),
                    musics: [],
                }
                grouped.set(row.g_id, entry)
            }

            entry.musics.push({
                id: row.gtm_id,
                type: row.gtm_type as GameToMusicType,
                title: row.gtm_title,
                artist: row.gtm_artist,
                track: row.gtm_track,
                disk: row.gtm_disk,
                deleted: row.gtm_deleted,
                guessAccuracy: row.gtm_guess_accuracy,
                playNumber: row.gtm_play_number,
                addedById: row.gtm_added_by_id,
                albumId: row.gtm_album_id,
                gameId: row.gtm_game_id,
                musicId: row.gtm_music_id,
                originalGameToMusicId: row.gtm_original_id,
                createdAt: row.gtm_created_at,
                updatedAt: row.gtm_updated_at,
                album: null,
                music: {
                    id: row.m_id,
                    title: row.m_title,
                    artist: row.m_artist,
                    duration: row.m_duration,
                    track: row.m_track,
                    disk: row.m_disk,
                    fileId: row.m_file_id,
                    createdAt: row.m_created_at,
                    updatedAt: row.m_updated_at,
                    file: {
                        id: row.f_id,
                        path: row.f_path,
                        originalFilename: row.f_original_filename,
                        mimeType: row.f_mime_type,
                        size: row.f_size,
                        private: row.f_is_private,
                    },
                },
                derivedGameToMusics: [],
                originalGameToMusic: null,
            })
        }

        return Array.from(grouped.values())
    }

    async getMinMaxReleaseYears(): Promise<{ filterMinYear: number; filterMaxYear: number }> {
        const row = await this.db
            .selectFrom('games')
            .select([
                sql<number | null>`MIN(EXTRACT(YEAR FROM first_release_date)::integer)`.as(
                    'filter_min_year',
                ),
                sql<number | null>`MAX(EXTRACT(YEAR FROM first_release_date)::integer)`.as(
                    'filter_max_year',
                ),
            ])
            .executeTakeFirst()

        return {
            filterMinYear: Number(row?.filter_min_year ?? 0),
            filterMaxYear: Number(row?.filter_max_year ?? 0),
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
