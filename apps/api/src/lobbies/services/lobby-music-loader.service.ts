import { InjectQueue } from '@nestjs/bullmq'
import { forwardRef, Inject, Injectable, InternalServerErrorException } from '@nestjs/common'
import type { Database, GameScreenshot, GameVideo } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import { Queue } from 'bullmq'
import { sql, type Kysely, type SelectQueryBuilder } from 'kysely'
import { Duration } from 'luxon'

import { GameToMusicType, type GameSummary, type Platform } from '../../games/game.types'
import { GameToMusicsRepository } from '../../games/repositories/game-to-musics.repository'
import { TaxonomiesRepository } from '../../games/repositories/taxonomies.repository'
import { buildCover } from '../../games/services/game-response.helpers'
import { LobbyGateway } from '../lobby.gateway'
import {
    LobbyDifficulties,
    LobbyStatuses,
    LobbyUserRole,
    RedisLobby,
    RedisLobbyCollectionFilter,
    RedisLobbyGenreFilter,
    RedisLobbyMusic,
    RedisLobbyThemeFilter,
} from '../redis/lobby-redis.types'
import { LobbyStateRepository } from '../redis/lobby-state.repository'
import { LobbyService } from './lobby.service'

const MAX_INFINITE_LOAD_RETRIES = 10

type NamedTaxonomyRef = { id: number; name: string }
type TrackFullRow = NonNullable<Awaited<ReturnType<GameToMusicsRepository['findByIdFull']>>>
type AnswerFamilyRow = Awaited<
    ReturnType<GameToMusicsRepository['findAnswerFamilyByRootId']>
>[number]

interface RoundTrackData {
    track: TrackFullRow
    platforms: Platform[]
    answerFamily: AnswerFamilyRow[]
}

@Injectable()
export class LobbyMusicLoaderService {
    constructor(
        private readonly lobbyStateRepository: LobbyStateRepository,
        @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
        private readonly gameToMusicsRepository: GameToMusicsRepository,
        @Inject(forwardRef(() => LobbyGateway)) private readonly lobbyGateway: LobbyGateway,
        @InjectQueue('lobby') private readonly lobbyQueue: Queue,
        @Inject(forwardRef(() => LobbyService)) private readonly lobbyService: LobbyService,
        private readonly taxonomiesRepository: TaxonomiesRepository,
    ) {}

    /**
     * Used for infinite lobbies
     */
    async loadMusic(lobby: RedisLobby, position: number, attempt = 0): Promise<RedisLobbyMusic> {
        if (attempt >= MAX_INFINITE_LOAD_RETRIES) {
            throw new InternalServerErrorException(
                `Could not load a music for lobby ${lobby.code} after ${MAX_INFINITE_LOAD_RETRIES} attempts`,
            )
        }

        let contributeMissingData = lobby.allowContributeToMissingData
            ? Math.random() > (await this.lobbyService.getMusicAccuracyRatio(lobby))
            : false

        let gameQuery = this.db
            .selectFrom('games')
            .innerJoin('game_to_musics as gtm', 'gtm.game_id', 'games.id')
            .innerJoin('musics as m', 'm.id', 'gtm.music_id')
            .select('games.id')
            .where('games.enabled', '=', true)
            .where('gtm.deleted', '=', false)
            .where('m.duration', '>=', lobby.guessTime)
            .groupBy('games.id')
            .orderBy(sql`random()`)

        // Fetch from the top 250 games for public lobbies EASY and MEDIUM
        if (['EASY', 'MEDIUM'].includes(lobby.code)) {
            const top250Games = await this.db
                .selectFrom('games')
                .select('id')
                .where('player_count', '>', 0)
                .orderBy('player_count', 'desc')
                .orderBy('id', 'desc')
                .limit(250)
                .execute()

            if (top250Games.length > 0) {
                gameQuery = gameQuery.where(
                    'games.id',
                    'in',
                    top250Games.map((game) => game.id),
                )
            }
        }

        const gameResult = await this.pickIdByDifficulty(gameQuery, lobby, contributeMissingData)
        contributeMissingData = gameResult.contributeMissingData
        const selectedGameId = gameResult.id
        if (selectedGameId === null) {
            return this.loadMusic(lobby, position, attempt + 1)
        }

        let gtmQuery = this.db
            .selectFrom('game_to_musics as gtm')
            .innerJoin('musics as m', 'm.id', 'gtm.music_id')
            .select('gtm.id')
            .where('gtm.game_id', '=', selectedGameId)
            .where('gtm.deleted', '=', false)
            .where('m.duration', '>=', lobby.guessTime)
            .orderBy(sql`random()`)

        const last100PickedIds = await this.lobbyStateRepository.getRecentMusicIds(lobby.code)
        if (last100PickedIds.length > 0) {
            gtmQuery = gtmQuery.where('gtm.id', 'not in', last100PickedIds)
        }

        const gtmResult = await this.pickIdByDifficulty(gtmQuery, lobby, contributeMissingData)
        contributeMissingData = gtmResult.contributeMissingData
        const gameToMusicId = gtmResult.id
        const roundTrackData =
            gameToMusicId === null ? null : await this.loadRoundTrackData(gameToMusicId)

        if (roundTrackData === null) {
            return this.loadMusic(lobby, position, attempt + 1)
        }

        const redisMusic = await this.buildRedisLobbyMusic({
            lobby,
            roundTrackData,
            position,
            contributeMissingData,
        })

        await this.lobbyStateRepository.appendMusic(lobby.code, redisMusic, lobby.custom)
        return redisMusic
    }

    async loadMusics(lobby: RedisLobby): Promise<void> {
        const lobbyUsers = await this.lobbyStateRepository.getUsers(lobby.code)
        const players = lobbyUsers.filter(
            (user) => user.role === LobbyUserRole.Player || user.role === LobbyUserRole.Host,
        )

        if (players.length === 0) {
            await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
                ...current,
                status: LobbyStatuses.Waiting,
            }))
            await this.lobbyGateway.sendUpdateToRoom(lobby.code)
            await this.lobbyService.broadcastLobbyList()
            throw new InternalServerErrorException()
        }

        const playedMusics =
            lobby.playedMusics > lobby.musicNumber ? lobby.musicNumber : lobby.playedMusics

        let userIds: number[] = []
        let userIdsRandom: Array<number[] | undefined | 'unplayed' | 'random'> = []
        players.forEach((player) => {
            userIds = [...userIds, player.userId]
            userIdsRandom = [
                ...userIdsRandom,
                ...Array<number[]>(Math.floor(playedMusics / players.length)).fill([player.userId]),
            ]
        })

        if (playedMusics < lobby.musicNumber) {
            userIdsRandom = [
                ...userIdsRandom,
                ...Array<'random'>(lobby.musicNumber - playedMusics).fill('random'),
            ]
        }
        if (userIdsRandom.length < lobby.musicNumber) {
            userIdsRandom = [
                ...userIdsRandom,
                ...Array<number[]>(lobby.musicNumber - userIdsRandom.length)
                    .fill([])
                    .map(() => [userIds[Math.floor(Math.random() * userIds.length)]!]),
            ]
        }

        // Inline Fisher-Yates shuffle matching legacy shuffle()
        for (let idx = userIdsRandom.length - 1; idx > 0; idx--) {
            const swapIdx = Math.floor(Math.random() * (idx + 1))
            const tmp = userIdsRandom[idx]
            userIdsRandom[idx] = userIdsRandom[swapIdx]
            userIdsRandom[swapIdx] = tmp
        }

        let alreadyFetchedGameIds: number[] = []
        let alreadyFetchedCollectionIds: number[] = []
        let alreadyFetchedGenreIds: number[] = []
        let alreadyFetchedThemeIds: number[] = []
        let excludedGameIds: number[] = []
        let excludedCollectionIds: number[] = []
        let excludedGenreIds: number[] = []
        let excludedThemeIds: number[] = []
        const lobbyMusics: RedisLobbyMusic[] = []
        let position = 0

        const gameToMusicAccuracyRatio = await this.lobbyService.getMusicAccuracyRatio(lobby)
        let loadedMusic = 0

        while (userIdsRandom.some((userId) => userId !== undefined)) {
            for (const userId of userIdsRandom) {
                if (userId === undefined) {
                    continue
                }
                let contributeMissingData = lobby.allowContributeToMissingData
                    ? Math.random() > gameToMusicAccuracyRatio
                    : false
                const i = userIdsRandom.indexOf(userId)

                let gameQuery = this.db
                    .selectFrom('games')
                    .innerJoin('game_to_musics as gtm', 'gtm.game_id', 'games.id')
                    .innerJoin('musics as m', 'm.id', 'gtm.music_id')
                    .select('games.id')
                    .where('games.enabled', '=', true)
                    .where('gtm.deleted', '=', false)
                    .where('m.duration', '>=', lobby.guessTime)
                    .groupBy('games.id')
                    .orderBy(sql`random()`)

                if (Array.isArray(userId) && userId.length > 0) {
                    const targetUserIds = userId
                    gameQuery = gameQuery
                        .innerJoin('user_games as ug', 'ug.game_id', 'games.id')
                        .where('ug.user_id', 'in', targetUserIds)
                }

                if (!lobby.allowDuplicates && alreadyFetchedGameIds.length > 0) {
                    gameQuery = gameQuery.where('games.id', 'not in', alreadyFetchedGameIds)
                }
                if (excludedGameIds.length > 0) {
                    gameQuery = gameQuery.where('games.id', 'not in', excludedGameIds)
                }

                if (lobby.premium) {
                    if (lobby.filterByYear) {
                        gameQuery = gameQuery.where(
                            sql<boolean>`EXTRACT(YEAR FROM games.first_release_date)::integer BETWEEN ${lobby.filterMinYear} AND ${lobby.filterMaxYear}`,
                        )
                    }

                    const includeCollectionIds = lobby.collectionFilters
                        .filter((filter) => filter.type === 'inclusion')
                        .map((filter) => filter.collection.id)
                    if (includeCollectionIds.length > 0) {
                        gameQuery = gameQuery.where((eb) =>
                            eb.exists(
                                eb
                                    .selectFrom('games_collections as gc_inc')
                                    .select('gc_inc.collection_id')
                                    .whereRef('gc_inc.game_id', '=', 'games.id')
                                    .where('gc_inc.collection_id', 'in', includeCollectionIds),
                            ),
                        )
                    }

                    const includeGenreIds = lobby.genreFilters
                        .filter((filter) => filter.type === 'inclusion')
                        .map((filter) => filter.genre.id)
                    if (includeGenreIds.length > 0) {
                        gameQuery = gameQuery.where((eb) =>
                            eb.exists(
                                eb
                                    .selectFrom('games_genres as gg_inc')
                                    .select('gg_inc.genre_id')
                                    .whereRef('gg_inc.game_id', '=', 'games.id')
                                    .where('gg_inc.genre_id', 'in', includeGenreIds),
                            ),
                        )
                    }

                    const includeThemeIds = lobby.themeFilters
                        .filter((filter) => filter.type === 'inclusion')
                        .map((filter) => filter.theme.id)
                    if (includeThemeIds.length > 0) {
                        gameQuery = gameQuery.where((eb) =>
                            eb.exists(
                                eb
                                    .selectFrom('games_themes as gt_inc')
                                    .select('gt_inc.theme_id')
                                    .whereRef('gt_inc.game_id', '=', 'games.id')
                                    .where('gt_inc.theme_id', 'in', includeThemeIds),
                            ),
                        )
                    }

                    const excludeCollectionIds = [
                        ...lobby.collectionFilters
                            .filter((filter) => filter.type === 'exclusion')
                            .map((filter) => filter.collection.id),
                        ...excludedCollectionIds,
                    ]
                    if (excludeCollectionIds.length > 0) {
                        gameQuery = gameQuery.where((eb) =>
                            eb.not(
                                eb.exists(
                                    eb
                                        .selectFrom('games_collections as gc_exc')
                                        .select('gc_exc.collection_id')
                                        .whereRef('gc_exc.game_id', '=', 'games.id')
                                        .where('gc_exc.collection_id', 'in', excludeCollectionIds),
                                ),
                            ),
                        )
                    }

                    const excludeGenreIds = [
                        ...lobby.genreFilters
                            .filter((filter) => filter.type === 'exclusion')
                            .map((filter) => filter.genre.id),
                        ...excludedGenreIds,
                    ]
                    if (excludeGenreIds.length > 0) {
                        gameQuery = gameQuery.where((eb) =>
                            eb.not(
                                eb.exists(
                                    eb
                                        .selectFrom('games_genres as gg_exc')
                                        .select('gg_exc.genre_id')
                                        .whereRef('gg_exc.game_id', '=', 'games.id')
                                        .where('gg_exc.genre_id', 'in', excludeGenreIds),
                                ),
                            ),
                        )
                    }

                    const excludeThemeIds = [
                        ...lobby.themeFilters
                            .filter((filter) => filter.type === 'exclusion')
                            .map((filter) => filter.theme.id),
                        ...excludedThemeIds,
                    ]
                    if (excludeThemeIds.length > 0) {
                        gameQuery = gameQuery.where((eb) =>
                            eb.not(
                                eb.exists(
                                    eb
                                        .selectFrom('games_themes as gt_exc')
                                        .select('gt_exc.theme_id')
                                        .whereRef('gt_exc.game_id', '=', 'games.id')
                                        .where('gt_exc.theme_id', 'in', excludeThemeIds),
                                ),
                            ),
                        )
                    }
                }

                const gameResult = await this.pickIdByDifficulty(
                    gameQuery,
                    lobby,
                    contributeMissingData,
                )
                contributeMissingData = gameResult.contributeMissingData
                const selectedGameId = gameResult.id

                if (selectedGameId !== null) {
                    let gtmQuery = this.db
                        .selectFrom('game_to_musics as gtm')
                        .innerJoin('musics as m', 'm.id', 'gtm.music_id')
                        .select('gtm.id')
                        .where('gtm.game_id', '=', selectedGameId)
                        .where('m.duration', '>=', lobby.guessTime)
                        .where('gtm.deleted', '=', false)
                        .orderBy(sql`random()`)

                    if (lobbyMusics.length > 0) {
                        gtmQuery = gtmQuery.where(
                            'gtm.id',
                            'not in',
                            lobbyMusics.map((lobbyMusic) => lobbyMusic.gameToMusicId),
                        )
                    }

                    const gtmResult = await this.pickIdByDifficulty(
                        gtmQuery,
                        lobby,
                        contributeMissingData,
                    )
                    contributeMissingData = gtmResult.contributeMissingData
                    const gameToMusicId = gtmResult.id
                    const roundTrackData =
                        gameToMusicId === null ? null : await this.loadRoundTrackData(gameToMusicId)

                    if (!roundTrackData) {
                        excludedGameIds = [...excludedGameIds, selectedGameId]
                        continue
                    }

                    alreadyFetchedGameIds = [...alreadyFetchedGameIds, selectedGameId]

                    if (lobby.premium) {
                        const [gameCollections, gameGenres, gameThemes] = await Promise.all([
                            this.db
                                .selectFrom('games_collections as gc')
                                .innerJoin('collections as c', 'c.id', 'gc.collection_id')
                                .select(['c.id', 'c.name'])
                                .where('gc.game_id', '=', selectedGameId)
                                .execute(),
                            this.db
                                .selectFrom('games_genres as gg')
                                .innerJoin('genres as g', 'g.id', 'gg.genre_id')
                                .select(['g.id', 'g.name'])
                                .where('gg.game_id', '=', selectedGameId)
                                .execute(),
                            this.db
                                .selectFrom('games_themes as gt')
                                .innerJoin('themes as t', 't.id', 'gt.theme_id')
                                .select(['t.id', 't.name'])
                                .where('gt.game_id', '=', selectedGameId)
                                .execute(),
                        ])

                        alreadyFetchedCollectionIds = [
                            ...alreadyFetchedCollectionIds,
                            ...gameCollections.map((collection) => collection.id),
                        ]
                        if (lobby.limitAllCollectionsTo > 0) {
                            const collectionsReachedLimit = this.collectionsReachedLimit(
                                gameCollections,
                                alreadyFetchedCollectionIds,
                                lobby,
                            )
                            if (collectionsReachedLimit.length > 0) {
                                excludedCollectionIds = [
                                    ...excludedCollectionIds,
                                    ...collectionsReachedLimit,
                                ]
                            }
                        }
                        const collectionsReachedFineTunedLimit =
                            this.collectionsReachedFineTunedLimit(
                                gameCollections,
                                lobby.collectionFilters,
                                alreadyFetchedCollectionIds,
                            )
                        if (collectionsReachedFineTunedLimit.length > 0) {
                            excludedCollectionIds = [
                                ...excludedCollectionIds,
                                ...collectionsReachedFineTunedLimit,
                            ]
                        }

                        alreadyFetchedGenreIds = [
                            ...alreadyFetchedGenreIds,
                            ...gameGenres.map((genre) => genre.id),
                        ]
                        const genresReachedLimit = this.genresReachedLimit(
                            gameGenres,
                            lobby.genreFilters,
                            alreadyFetchedGenreIds,
                        )
                        if (genresReachedLimit.length > 0) {
                            excludedGenreIds = [...excludedGenreIds, ...genresReachedLimit]
                        }

                        alreadyFetchedThemeIds = [
                            ...alreadyFetchedThemeIds,
                            ...gameThemes.map((theme) => theme.id),
                        ]
                        const themesReachedLimit = this.themesReachedLimit(
                            gameThemes,
                            lobby.themeFilters,
                            alreadyFetchedThemeIds,
                        )
                        if (themesReachedLimit.length > 0) {
                            excludedThemeIds = [...excludedThemeIds, ...themesReachedLimit]
                        }
                    }

                    position += 1
                    const redisMusic = await this.buildRedisLobbyMusic({
                        lobby,
                        roundTrackData,
                        position,
                        contributeMissingData,
                        userIds: userId === 'unplayed' ? undefined : userIds,
                        previousGameIds: lobby.allowDuplicates ? [] : alreadyFetchedGameIds,
                    })
                    lobbyMusics.push(redisMusic)
                    userIdsRandom.splice(i, 1, undefined)
                    await this.gameToMusicsRepository.incrementPlayNumber(roundTrackData.track.id)
                    loadedMusic += 1
                    this.lobbyGateway.sendLobbyLoadProgress(
                        lobby.code,
                        Math.round((loadedMusic / lobby.musicNumber) * 100),
                    )
                } else {
                    if (Array.isArray(userId) && userId.length === userIds.length) {
                        userIdsRandom.splice(
                            i,
                            1,
                            playedMusics < lobby.musicNumber ? 'random' : undefined,
                        )
                        continue
                    }
                    if (userId === 'random') {
                        userIdsRandom.splice(i, 1, undefined)
                        continue
                    }
                    userIdsRandom = userIdsRandom.map((v) => {
                        if (Array.isArray(v) && v === userId) {
                            const userIdsFiltered = userIds.filter((uid) => !v.includes(uid))
                            const random =
                                userIdsFiltered[Math.floor(Math.random() * userIdsFiltered.length)]
                            if (random) {
                                return [...v, random]
                            }
                        }
                        return v
                    })
                }
            }
        }

        if (lobbyMusics.length === 0) {
            await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
                ...current,
                status: LobbyStatuses.Waiting,
            }))
            await this.lobbyGateway.sendUpdateToRoom(lobby.code)
            this.lobbyGateway.sendLobbyToast(lobby.code, 'No music were found!')
            await this.lobbyService.broadcastLobbyList()
            return
        }

        await this.lobbyStateRepository.saveMusics(lobby.code, lobbyMusics, lobby.custom)
        const updated = await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
            ...current,
            status: LobbyStatuses.Playing,
            gameSeq: (current.gameSeq ?? 0) + 1,
        }))
        await this.lobbyService.broadcastLobbyList()
        await this.lobbyQueue.add('bufferMusic', {
            lobbyCode: lobby.code,
            gameSeq: updated?.gameSeq ?? lobby.gameSeq + 1,
        })
    }

    private async loadRoundTrackData(gameToMusicId: number): Promise<RoundTrackData | null> {
        const track = await this.gameToMusicsRepository.findByIdFull(gameToMusicId)
        if (!track) {
            return null
        }

        const familyRootId =
            track.type === GameToMusicType.Original ? track.id : track.originalGameToMusicId
        const [platformsMap, answerFamily] = await Promise.all([
            this.taxonomiesRepository.findPlatformsByGameIds([track.gameId]),
            familyRootId !== null
                ? this.gameToMusicsRepository.findAnswerFamilyByRootId(familyRootId)
                : Promise.resolve([]),
        ])

        return {
            track,
            platforms: platformsMap.get(track.gameId) ?? [],
            answerFamily,
        }
    }

    private async buildRedisLobbyMusic(params: {
        lobby: RedisLobby
        roundTrackData: RoundTrackData
        position: number
        contributeMissingData: boolean
        userIds?: number[]
        previousGameIds?: number[]
    }): Promise<RedisLobbyMusic> {
        const { lobby, roundTrackData, position, contributeMissingData, userIds, previousGameIds } =
            params
        const { track, platforms, answerFamily } = roundTrackData

        const lobbyMusicDuration = lobby.playMusicOnAnswerReveal
            ? lobby.guessTime + 10
            : lobby.guessTime
        const endAt =
            lobbyMusicDuration > track.musicDuration
                ? track.musicDuration
                : this.getRandomFloat(lobbyMusicDuration, track.musicDuration, 4)
        const startAt = lobbyMusicDuration > track.musicDuration ? 0 : endAt - lobbyMusicDuration

        const expectedGames = this.getExpectedAnswers(track, answerFamily)
        const expectedGameIds = [...new Set(expectedGames.map((expectedGame) => expectedGame.id))]
        const { acceptedAnswers, acceptedCollectionAnswers } =
            await this.getAcceptedAnswerStrings(expectedGameIds)

        const hintModeGameNames = await this.getHintModeGames(
            track,
            answerFamily,
            userIds,
            previousGameIds ?? [],
        )
        const videos = Array.isArray(track.gameVideos) ? track.gameVideos : []
        const video = this.getVideo(videos)
        let startVideoAt = 0
        if (video) {
            startVideoAt = Math.floor(
                Math.random() * (Duration.fromISO(video.duration).as('seconds') - 10 + 1),
            )
        }
        const screenshots = this.getScreenshots(
            Array.isArray(track.gameScreenshots) ? track.gameScreenshots : [],
        )
        const cover = buildCover(
            track.gameCoverImageId,
            track.gameCoverBackgroundColorHex,
            track.gameCoverColorHex,
        )

        const allDifficultiesSelected = [
            LobbyDifficulties.Easy,
            LobbyDifficulties.Medium,
            LobbyDifficulties.Hard,
        ].every((value) => lobby.difficulty.includes(value))
        const effectiveContribute = allDifficultiesSelected ? false : contributeMissingData

        return {
            position,
            lobbyCode: lobby.code,
            gameToMusicId: track.id,
            gameId: track.gameId,
            musicFilePath: track.filePath,
            startAt,
            endAt,
            loaded: false,
            clipPath: null,
            contributeToMissingData: effectiveContribute,
            musicStartedPlayingAt: null,
            musicFinishPlayingAt: null,
            acceptedAnswers,
            acceptedCollectionAnswers,
            hintModeGameNames,
            revealData: {
                contributeToMissingData: effectiveContribute,
                startVideoAt,
                video: video ? { videoId: video.videoId } : null,
                screenshots: screenshots.map((screenshot) => ({ imageId: screenshot.imageId })),
                gameToMusic: {
                    title: track.title,
                    artist: track.artist,
                    music: {
                        title: track.musicTitle,
                        artist: track.musicArtist ?? '',
                    },
                    game: {
                        name: track.gameName,
                        slug: track.gameSlug,
                        cover: cover
                            ? {
                                  imageId: cover.imageId,
                                  colorPalette: cover.colorPalette
                                      ? {
                                            backgroundColorHex:
                                                cover.colorPalette.backgroundColorHex ?? '',
                                            colorHex: cover.colorPalette.colorHex ?? '',
                                        }
                                      : null,
                              }
                            : null,
                        platforms: platforms.map((platform) => ({
                            abbreviation: platform.abbreviation,
                            name: platform.name,
                        })),
                    },
                },
            },
        }
    }

    private async getAcceptedAnswerStrings(expectedGameIds: number[]): Promise<{
        acceptedAnswers: string[]
        acceptedCollectionAnswers: string[]
    }> {
        if (expectedGameIds.length === 0) {
            return { acceptedAnswers: [], acceptedCollectionAnswers: [] }
        }

        const enabledGames = await this.db
            .selectFrom('games')
            .select(['id', 'name'])
            .where('id', 'in', expectedGameIds)
            .where('enabled', '=', true)
            .execute()

        if (enabledGames.length === 0) {
            return { acceptedAnswers: [], acceptedCollectionAnswers: [] }
        }

        const enabledGameIds = enabledGames.map((game) => game.id)
        const [altRows, collectionRows] = await Promise.all([
            this.db
                .selectFrom('game_alternative_names')
                .select('name')
                .where('game_id', 'in', enabledGameIds)
                .where('enabled', '=', true)
                .execute(),
            this.db
                .selectFrom('games_collections as gc')
                .innerJoin('collections as c', 'c.id', 'gc.collection_id')
                .select('c.name')
                .where('gc.game_id', 'in', enabledGameIds)
                .execute(),
        ])

        const answerSet = new Set<string>(enabledGames.map((game) => game.name))
        for (const alt of altRows) {
            answerSet.add(alt.name)
        }

        const collectionSet = new Set<string>(collectionRows.map((row) => row.name))

        return {
            acceptedAnswers: [...answerSet],
            acceptedCollectionAnswers: [...collectionSet],
        }
    }

    private collectionsReachedLimit(
        collections: NamedTaxonomyRef[],
        alreadyFetchedCollectionIds: number[],
        lobby: RedisLobby,
    ): number[] {
        let collectionReachedLimit: number[] = []
        for (const collection of collections) {
            if (
                alreadyFetchedCollectionIds.filter((id) => id === collection.id).length >=
                lobby.limitAllCollectionsTo
            ) {
                collectionReachedLimit = [...collectionReachedLimit, collection.id]
            }
        }
        return collectionReachedLimit
    }

    private collectionsReachedFineTunedLimit(
        collections: NamedTaxonomyRef[],
        collectionFilters: RedisLobbyCollectionFilter[],
        alreadyFetchedCollectionIds: number[],
    ): number[] {
        const gameCollectionFilters = collectionFilters.filter(
            (collectionFilter) =>
                collectionFilter.type === 'limitation' &&
                collections
                    .map((collection) => collection.id)
                    .includes(collectionFilter.collection.id),
        )
        let collectionReachedLimit: number[] = []
        for (const collectionFilterLimitation of gameCollectionFilters) {
            if (
                alreadyFetchedCollectionIds.filter(
                    (id) => id === collectionFilterLimitation.collection.id,
                ).length >= collectionFilterLimitation.limitation
            ) {
                collectionReachedLimit = [
                    ...collectionReachedLimit,
                    collectionFilterLimitation.collection.id,
                ]
            }
        }
        return collectionReachedLimit
    }

    private genresReachedLimit(
        genres: NamedTaxonomyRef[],
        genreFilters: RedisLobbyGenreFilter[],
        alreadyFetchedGenreIds: number[],
    ): number[] {
        const gameGenreFilters = genreFilters.filter(
            (genreFilter) =>
                genreFilter.type === 'limitation' &&
                genres.map((genre) => genre.id).includes(genreFilter.genre.id),
        )
        let genreReachedLimit: number[] = []
        for (const genreFilter of gameGenreFilters) {
            if (
                alreadyFetchedGenreIds.filter((id) => id === genreFilter.genre.id).length >=
                genreFilter.limitation
            ) {
                genreReachedLimit = [...genreReachedLimit, genreFilter.genre.id]
            }
        }
        return genreReachedLimit
    }

    private themesReachedLimit(
        themes: NamedTaxonomyRef[],
        themeFilters: RedisLobbyThemeFilter[],
        alreadyFetchedThemeIds: number[],
    ): number[] {
        const gameThemeFilters = themeFilters.filter(
            (themeFilter) =>
                themeFilter.type === 'limitation' &&
                themes.map((theme) => theme.id).includes(themeFilter.theme.id),
        )
        let themeReachedLimit: number[] = []
        for (const themeFilter of gameThemeFilters) {
            if (
                alreadyFetchedThemeIds.filter((id) => id === themeFilter.theme.id).length >=
                themeFilter.limitation
            ) {
                themeReachedLimit = [...themeReachedLimit, themeFilter.theme.id]
            }
        }
        return themeReachedLimit
    }

    private getExpectedAnswers(
        track: TrackFullRow,
        answerFamily: AnswerFamilyRow[],
    ): GameSummary[] {
        if (track.type === GameToMusicType.Original) {
            return [
                {
                    id: track.gameId,
                    name: track.gameName,
                    slug: track.gameSlug,
                },
                ...answerFamily
                    .filter((item) => item.id !== track.id && !item.deleted)
                    .map((item) => ({
                        id: item.gameId,
                        name: item.gameName,
                        slug: item.gameSlug,
                    })),
            ]
        }

        return answerFamily
            .filter((item) => !item.deleted)
            .map((item) => ({
                id: item.gameId,
                name: item.gameName,
                slug: item.gameSlug,
            }))
    }

    private async pickIdByDifficulty(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        baseQuery: SelectQueryBuilder<any, any, { id: number }>,
        lobby: RedisLobby,
        initialContributeMissingData: boolean,
    ): Promise<{ id: number | null; contributeMissingData: boolean }> {
        let picked: { id: number } | undefined
        let contributeMissingData = initialContributeMissingData

        const qbGuessAccuracyIsNull = baseQuery.where('gtm.guess_accuracy', 'is', null)

        const qbGuessAccuracyReflectsLobbyDifficulty = baseQuery.where((eb) => {
            const branches = []
            if (lobby.difficulty.includes(LobbyDifficulties.Easy)) {
                branches.push(eb('gtm.guess_accuracy', '>', 0.66))
            }
            if (lobby.difficulty.includes(LobbyDifficulties.Medium)) {
                branches.push(
                    eb.and([
                        eb('gtm.guess_accuracy', '>=', 0.33),
                        eb('gtm.guess_accuracy', '<=', 0.66),
                    ]),
                )
            }
            if (lobby.difficulty.includes(LobbyDifficulties.Hard)) {
                branches.push(eb('gtm.guess_accuracy', '<', 0.33))
            }
            return branches.length > 0 ? eb.or(branches) : eb.val(false)
        })

        const allDifficultiesSelected = [
            LobbyDifficulties.Easy,
            LobbyDifficulties.Medium,
            LobbyDifficulties.Hard,
        ].every((value) => lobby.difficulty.includes(value))

        if (contributeMissingData) {
            if (allDifficultiesSelected) {
                picked = await baseQuery.limit(1).executeTakeFirst()
            } else {
                picked = await qbGuessAccuracyReflectsLobbyDifficulty.limit(1).executeTakeFirst()
                if (!picked) {
                    picked = await baseQuery.limit(1).executeTakeFirst()
                }
            }
        } else {
            if (allDifficultiesSelected) {
                picked = await baseQuery.limit(1).executeTakeFirst()
            } else {
                picked = await qbGuessAccuracyReflectsLobbyDifficulty.limit(1).executeTakeFirst()
                if (lobby.allowContributeToMissingData && !picked) {
                    contributeMissingData = true
                    picked = await qbGuessAccuracyIsNull.limit(1).executeTakeFirst()
                    if (!picked) {
                        picked = await baseQuery.limit(1).executeTakeFirst()
                    }
                }
            }
        }

        return { id: picked?.id ?? null, contributeMissingData }
    }

    private async getHintModeGames(
        track: TrackFullRow,
        answerFamily: AnswerFamilyRow[],
        userIds?: number[],
        previousGameIds: number[] = [],
    ): Promise<string[]> {
        let hintModeGames: Array<{ id: number; name: string }> = [
            { id: track.gameId, name: track.gameName },
        ]
        let excludedGamesIds = [
            track.gameId,
            ...answerFamily
                .filter((item) => item.originalGameToMusicId !== null)
                .map((item) => item.gameId),
            ...previousGameIds,
        ]

        if (userIds !== undefined && userIds.length > 0) {
            const similarPlayedGamesWithMusics = await this.db
                .selectFrom('games')
                .innerJoin('game_to_musics as gtm', 'gtm.game_id', 'games.id')
                .innerJoin('user_games as ug', 'ug.game_id', 'games.id')
                .innerJoin('games_similar_games as gsg', 'gsg.similar_game_id', 'games.id')
                .select(['games.id', 'games.name'])
                .where('gsg.game_id', '=', track.gameId)
                .where('games.enabled', '=', true)
                .where('ug.user_id', 'in', userIds)
                .where('games.id', 'not in', excludedGamesIds)
                .groupBy('games.id')
                .orderBy(sql`random()`)
                .limit(3)
                .execute()
            hintModeGames = [...hintModeGames, ...similarPlayedGamesWithMusics]
            if (hintModeGames.length === 4) return hintModeGames.map((game) => game.name)
            excludedGamesIds = [...excludedGamesIds, ...hintModeGames.map((game) => game.id)]

            const playedGamesWithMusics = await this.db
                .selectFrom('games')
                .innerJoin('game_to_musics as gtm', 'gtm.game_id', 'games.id')
                .innerJoin('user_games as ug', 'ug.game_id', 'games.id')
                .select(['games.id', 'games.name'])
                .where('games.enabled', '=', true)
                .where('ug.user_id', 'in', userIds)
                .where('games.id', 'not in', excludedGamesIds)
                .groupBy('games.id')
                .orderBy(sql`random()`)
                .limit(4 - hintModeGames.length)
                .execute()
            hintModeGames = [...hintModeGames, ...playedGamesWithMusics]
            if (hintModeGames.length === 4) return hintModeGames.map((game) => game.name)
            excludedGamesIds = [...excludedGamesIds, ...hintModeGames.map((game) => game.id)]

            const similarPlayedGames = await this.db
                .selectFrom('games')
                .innerJoin('user_games as ug', 'ug.game_id', 'games.id')
                .innerJoin('games_similar_games as gsg', 'gsg.similar_game_id', 'games.id')
                .select(['games.id', 'games.name'])
                .where('gsg.game_id', '=', track.gameId)
                .where('games.enabled', '=', true)
                .where('ug.user_id', 'in', userIds)
                .where('games.id', 'not in', excludedGamesIds)
                .groupBy('games.id')
                .orderBy(sql`random()`)
                .limit(4 - hintModeGames.length)
                .execute()
            hintModeGames = [...hintModeGames, ...similarPlayedGames]
            if (hintModeGames.length === 4) return hintModeGames.map((game) => game.name)
            excludedGamesIds = [...excludedGamesIds, ...hintModeGames.map((game) => game.id)]

            const playedGames = await this.db
                .selectFrom('games')
                .innerJoin('user_games as ug', 'ug.game_id', 'games.id')
                .select(['games.id', 'games.name'])
                .where('games.enabled', '=', true)
                .where('ug.user_id', 'in', userIds)
                .where('games.id', 'not in', excludedGamesIds)
                .groupBy('games.id')
                .orderBy(sql`random()`)
                .limit(4 - hintModeGames.length)
                .execute()
            hintModeGames = [...hintModeGames, ...playedGames]
            if (hintModeGames.length === 4) return hintModeGames.map((game) => game.name)
            excludedGamesIds = [...excludedGamesIds, ...hintModeGames.map((game) => game.id)]
        }

        const gamesWithMusics = await this.db
            .selectFrom('games')
            .innerJoin('game_to_musics as gtm', 'gtm.game_id', 'games.id')
            .select(['games.id', 'games.name'])
            .where('games.id', 'not in', excludedGamesIds)
            .groupBy('games.id')
            .orderBy(sql`random()`)
            .limit(4 - hintModeGames.length)
            .execute()
        hintModeGames = [...hintModeGames, ...gamesWithMusics]
        if (hintModeGames.length === 4) return hintModeGames.map((game) => game.name)
        excludedGamesIds = [...excludedGamesIds, ...hintModeGames.map((game) => game.id)]

        const games = await this.db
            .selectFrom('games')
            .select(['games.id', 'games.name'])
            .where('games.id', 'not in', excludedGamesIds)
            .orderBy(sql`random()`)
            .limit(4 - hintModeGames.length)
            .execute()
        hintModeGames = [...hintModeGames, ...games]
        if (hintModeGames.length === 4) return hintModeGames.map((game) => game.name)

        throw new InternalServerErrorException()
    }

    private getVideo(videos: GameVideo[]): GameVideo | null {
        if (videos.length === 0) {
            return null
        }
        return videos[Math.floor(Math.random() * videos.length)] ?? null
    }

    private getScreenshots(screenshots: GameScreenshot[]): GameScreenshot[] {
        if (screenshots.length <= 2) {
            return [...screenshots]
        }
        const copy = [...screenshots]
        for (let i = copy.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1))
            const tmp = copy[i]!
            copy[i] = copy[j]!
            copy[j] = tmp
        }
        return copy.slice(0, 2)
    }

    getRandomFloat(min: number, max: number, decimals: number): number {
        const str = (Math.random() * (max - min) + min).toFixed(decimals)

        return parseFloat(str)
    }
}
