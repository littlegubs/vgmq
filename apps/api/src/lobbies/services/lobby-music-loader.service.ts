import { InjectQueue } from '@nestjs/bullmq'
import { forwardRef, Inject, Injectable, InternalServerErrorException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Queue } from 'bullmq'
import { Duration } from 'luxon'
import { Brackets, DataSource, In, Repository, SelectQueryBuilder } from 'typeorm'

import { Collection } from '../../games/entity/collection.entity'
import { GameToMusic, GameToMusicType } from '../../games/entity/game-to-music.entity'
import { Game } from '../../games/entity/game.entity'
import { Genre } from '../../games/entity/genre.entity'
import { Screenshot } from '../../games/entity/screenshot.entity'
import { Theme } from '../../games/entity/theme.entity'
import { Video } from '../../games/entity/video.entity'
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

@Injectable()
export class LobbyMusicLoaderService {
    constructor(
        private readonly lobbyStateRepository: LobbyStateRepository,
        @InjectRepository(Game) private gameRepository: Repository<Game>,
        @InjectRepository(GameToMusic) private gameToMusicRepository: Repository<GameToMusic>,
        @InjectRepository(Video) private videoRepository: Repository<Video>,
        @InjectRepository(Screenshot) private screenshotRepository: Repository<Screenshot>,
        @Inject(forwardRef(() => LobbyGateway)) private lobbyGateway: LobbyGateway,
        @InjectQueue('lobby') private lobbyQueue: Queue,
        @Inject(forwardRef(() => LobbyService)) private lobbyService: LobbyService,
        private datasource: DataSource,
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
        // TODO refactor into more functions to prevent too much duplicates
        const gameQueryBuilder = this.gameRepository
            .createQueryBuilder('game')
            .select('game.id')
            .innerJoin('game.musics', 'gameToMusic')
            .innerJoin('gameToMusic.music', 'music')
            .andWhere('game.enabled = 1')
            .andWhere('gameToMusic.deleted = 0')
            .andWhere('music.duration >= :guessTime')
            .setParameter('guessTime', lobby.guessTime)
            .groupBy('game.id')
            .orderBy('RAND()')

        // Fetch from the top 250 games for public lobbies EASY and MEDIUM
        if (['EASY', 'MEDIUM'].includes(lobby.code)) {
            const top250Games: { count: number; gameId: number }[] = await this.datasource
                .createQueryBuilder()
                .select('COUNT(*)', 'count')
                .addSelect('gameId')
                .from('user_games', 'ug')
                .groupBy('ug.gameId')
                .orderBy('count', 'DESC')
                .limit(250)
                .getRawMany()

            if (top250Games.length > 0) {
                gameQueryBuilder.andWhere('game.id IN (:top250Games)', {
                    top250Games: top250Games.map((game) => game.gameId),
                })
            }
        }

        const gameResult = await this.getGameOrMusic(gameQueryBuilder, lobby, contributeMissingData)
        contributeMissingData = gameResult.contributeMissingData
        const game = gameResult.entity
        if (game === null) {
            return this.loadMusic(lobby, position, attempt + 1)
        }

        const qb = this.gameToMusicRepository
            .createQueryBuilder('gameToMusic')
            .leftJoinAndSelect('gameToMusic.music', 'music')
            .leftJoinAndSelect('gameToMusic.game', 'game')
            .andWhere('gameToMusic.game = :game')
            .andWhere('gameToMusic.deleted = 0')
            .andWhere('music.duration >= :guessTime')
            .setParameter('game', game.id)
            .setParameter('guessTime', lobby.guessTime)
            .orderBy('RAND()')

        const last100PickedIds = await this.lobbyStateRepository.getRecentMusicIds(lobby.code)
        if (last100PickedIds.length > 0) {
            qb.andWhere('gameToMusic.id NOT IN (:last100PickedMusics)', {
                last100PickedMusics: last100PickedIds,
            })
        }

        const gtmResult = await this.getGameOrMusic(qb, lobby, contributeMissingData)
        contributeMissingData = gtmResult.contributeMissingData
        const gameToMusicId = gtmResult.entity
        const gameToMusic =
            gameToMusicId === null
                ? null
                : await this.gameToMusicRepository.findOne({
                      relations: {
                          music: { file: true },
                          game: {
                              platforms: true,
                              cover: {
                                  colorPalette: true,
                              },
                          },
                          derivedGameToMusics: { game: true },
                          originalGameToMusic: {
                              game: true,
                              derivedGameToMusics: { game: true },
                          },
                      },
                      where: { id: gameToMusicId.id },
                  })

        if (gameToMusic === null) {
            return this.loadMusic(lobby, position, attempt + 1)
        }

        const redisMusic = await this.buildRedisLobbyMusic({
            lobby,
            gameToMusic,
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

        /**
         * If user manages to set lobby.playedMusics > lobby.musicNumber, set it back to musicNumber value
         * TODO don't be lazy and actually throw an error here src/lobbies/dto/lobby-create.dto.ts:35
         */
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

        // if the lobby allows random games, fill the rest of userIdsRandom with 'random'
        // todo The following commented line will be helpful once someone devs an "unplayed" slider
        // let playedGames: Game[] = [] // exclude theses played games from search if the game must be unplayed
        if (playedMusics < lobby.musicNumber) {
            userIdsRandom = [
                ...userIdsRandom,
                ...Array<'random'>(lobby.musicNumber - playedMusics).fill('random'),
            ]
            // playedGames = await this.gameRepository
            //     .createQueryBuilder('game')
            //     .select('game.id')
            //     .innerJoin('game.users', 'user')
            //     .andWhere('game.enabled = 1')
            //     .andWhere('user.id IN (:userIds)', { userIds: userIds })
            //     .getMany()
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
                const gameQueryBuilder = this.gameRepository
                    .createQueryBuilder('game')
                    .select('game.id')
                    .innerJoin('game.musics', 'gameToMusic')
                    .innerJoin('gameToMusic.music', 'music')
                    .andWhere('game.enabled = 1')
                    .andWhere('gameToMusic.deleted = 0')
                    .andWhere('music.duration >= :guessTime')
                    .setParameter('guessTime', lobby.guessTime)
                    .groupBy('game.id')
                    .orderBy('RAND()')

                if (userId === 'unplayed') {
                    // todo uncomment this once we implement "unplayed" slider
                    // gameQueryBuilder.andWhere(`game.id not in (:gamesPlayedIds)`, {
                    //     gamesPlayedIds: playedGames.map((g) => g.id),
                    // })
                } else if (userId !== 'random') {
                    gameQueryBuilder
                        .innerJoin('game.users', 'user')
                        .andWhere('user.id in (:userIds)', { userIds: userId })
                }

                if (!lobby.allowDuplicates && alreadyFetchedGameIds.length > 0) {
                    gameQueryBuilder.andWhere('game.id not in (:ids)', {
                        ids: alreadyFetchedGameIds,
                    })
                }
                if (excludedGameIds.length > 0) {
                    gameQueryBuilder.andWhere('game.id not in (:excludedGameIds)', {
                        excludedGameIds: excludedGameIds,
                    })
                }

                if (lobby.premium) {
                    gameQueryBuilder
                        .leftJoin('game.collections', 'collection')
                        .leftJoin('game.genres', 'genre')
                        .leftJoin('game.themes', 'theme')

                    if (lobby.filterByYear) {
                        gameQueryBuilder.andWhere(
                            'YEAR(game.firstReleaseDate) BETWEEN :minYear AND :maxYear',
                            { minYear: lobby.filterMinYear, maxYear: lobby.filterMaxYear },
                        )
                    }

                    const includeCollectionFilter = lobby.collectionFilters.filter(
                        (collectionFilter) => collectionFilter.type === 'inclusion',
                    )
                    if (includeCollectionFilter.length > 0) {
                        gameQueryBuilder.andWhere('collection.id in (:includedCollectionIds)', {
                            includedCollectionIds: includeCollectionFilter.map(
                                (collectionFilter) => collectionFilter.collection.id,
                            ),
                        })
                    }
                    const includeGenreFilter = lobby.genreFilters.filter(
                        (genreFilter) => genreFilter.type === 'inclusion',
                    )
                    if (includeGenreFilter.length > 0) {
                        gameQueryBuilder.andWhere('genre.id in (:includedGenreIds)', {
                            includedGenreIds: includeGenreFilter.map(
                                (genreFilter) => genreFilter.genre.id,
                            ),
                        })
                    }
                    const includeThemeFilter = lobby.themeFilters.filter(
                        (themeFilter) => themeFilter.type === 'inclusion',
                    )
                    if (includeThemeFilter.length > 0) {
                        gameQueryBuilder.andWhere('theme.id in (:includedThemeIds)', {
                            includedThemeIds: includeThemeFilter.map(
                                (themeFilter) => themeFilter.theme.id,
                            ),
                        })
                    }

                    // Exclude filter
                    const excludeCollectionFilter = lobby.collectionFilters.filter(
                        (collectionFilter) => collectionFilter.type === 'exclusion',
                    )
                    if (excludeCollectionFilter.length > 0 || excludedCollectionIds.length > 0) {
                        gameQueryBuilder.andWhere((qb) => {
                            const subQuery = qb
                                .subQuery()
                                .select('1')
                                .from('games_collections', 'gc_exclude')
                                .where('gc_exclude.gameId = game.id')
                                .andWhere('gc_exclude.collectionId in (:excludedCollectionIds)', {
                                    excludedCollectionIds: [
                                        ...excludeCollectionFilter.map(
                                            (collectionFilter) => collectionFilter.collection.id,
                                        ),
                                        ...excludedCollectionIds,
                                    ],
                                })
                                .getQuery()

                            return `NOT EXISTS (${subQuery})`
                        })
                    }
                    const excludeGenreFilter = lobby.genreFilters.filter(
                        (genreFilter) => genreFilter.type === 'exclusion',
                    )
                    if (excludeGenreFilter.length > 0 || excludedGenreIds.length > 0) {
                        gameQueryBuilder.andWhere((qb) => {
                            const subQuery = qb
                                .subQuery()
                                .select('1')
                                .from('games_genres', 'gg_exclude')
                                .where('gg_exclude.gameId = game.id')
                                .andWhere('gg_exclude.genreId in (:excludedGenreIds)', {
                                    excludedGenreIds: [
                                        ...excludeGenreFilter.map(
                                            (genreFilter) => genreFilter.genre.id,
                                        ),
                                        ...excludedGenreIds,
                                    ],
                                })
                                .getQuery()

                            return `NOT EXISTS (${subQuery})`
                        })
                    }
                    const excludeThemeFilter = lobby.themeFilters.filter(
                        (themeFilter) => themeFilter.type === 'exclusion',
                    )
                    if (excludeThemeFilter.length > 0 || excludedThemeIds.length > 0) {
                        gameQueryBuilder.andWhere((qb) => {
                            const subQuery = qb
                                .subQuery()
                                .select('1')
                                .from('games_themes', 'gt_exclude')
                                .where('gt_exclude.gameId = game.id')
                                .andWhere('gt_exclude.themeId in (:excludedThemeIds)', {
                                    excludedThemeIds: [
                                        ...excludeThemeFilter.map(
                                            (themeFilter) => themeFilter.theme.id,
                                        ),
                                        ...excludedThemeIds,
                                    ],
                                })
                                .getQuery()

                            return `NOT EXISTS (${subQuery})`
                        })
                    }
                }

                const gameResult = await this.getGameOrMusic(
                    gameQueryBuilder,
                    lobby,
                    contributeMissingData,
                )
                contributeMissingData = gameResult.contributeMissingData
                const gameId = gameResult.entity
                const game =
                    gameId === null
                        ? null
                        : await this.gameRepository.findOne({
                              relations: { collections: true, genres: true, themes: true },
                              where: { id: gameId.id },
                          })

                if (game !== null) {
                    const qb = this.gameToMusicRepository
                        .createQueryBuilder('gameToMusic')
                        .select('gameToMusic.id')
                        .leftJoinAndSelect('gameToMusic.music', 'music')
                        .andWhere('gameToMusic.game = :game')
                        .andWhere('music.duration >= :guessTime')
                        .andWhere('gameToMusic.deleted = 0')
                        .setParameter('game', game.id)
                        .setParameter('guessTime', lobby.guessTime)
                        .orderBy('RAND()')

                    if (lobbyMusics.length > 0) {
                        qb.andWhere('gameToMusic.id NOT IN (:musicIds)', {
                            musicIds: lobbyMusics.map((lobbyMusic) => lobbyMusic.gameToMusicId),
                        })
                    }

                    const gtmResult = await this.getGameOrMusic(qb, lobby, contributeMissingData)
                    contributeMissingData = gtmResult.contributeMissingData
                    const gameToMusicId = gtmResult.entity
                    const gameToMusic =
                        gameToMusicId === null
                            ? null
                            : await this.gameToMusicRepository.findOne({
                                  relations: {
                                      music: { file: true },
                                      game: {
                                          platforms: true,
                                          cover: {
                                              colorPalette: true,
                                          },
                                      },
                                      derivedGameToMusics: { game: true },
                                      originalGameToMusic: {
                                          game: true,
                                          derivedGameToMusics: { game: true },
                                      },
                                  },
                                  where: { id: gameToMusicId.id },
                              })

                    if (!gameToMusic) {
                        excludedGameIds = [...excludedGameIds, game.id]
                        continue
                    }

                    // store already fetched games to prevent duplicates
                    alreadyFetchedGameIds = [...alreadyFetchedGameIds, game.id]

                    if (lobby.premium) {
                        alreadyFetchedCollectionIds = [
                            ...alreadyFetchedCollectionIds,
                            ...game.collections.map((collection) => collection.id),
                        ]
                        // Check if game collections have to be banned since it reached the filter limitation
                        if (lobby.limitAllCollectionsTo > 0) {
                            const collectionsReachedLimit = this.collectionsReachedLimit(
                                game.collections,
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
                                game.collections,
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
                            ...game.genres.map((genre) => genre.id),
                        ]
                        // Check if game genres have to be banned since it reached the filter limitation
                        const genresReachedLimit = this.genresReachedLimit(
                            game.genres,
                            lobby.genreFilters,
                            alreadyFetchedGenreIds,
                        )
                        if (genresReachedLimit.length > 0) {
                            excludedGenreIds = [...excludedGenreIds, ...genresReachedLimit]
                        }

                        alreadyFetchedThemeIds = [
                            ...alreadyFetchedThemeIds,
                            ...game.themes.map((theme) => theme.id),
                        ]
                        // Check if game themes have to be banned since it reached the filter limitation
                        const themesReachedLimit = this.themesReachedLimit(
                            game.themes,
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
                        gameToMusic,
                        position,
                        contributeMissingData,
                        userIds: userId === 'unplayed' ? undefined : userIds,
                        previousGameIds: lobby.allowDuplicates ? [] : alreadyFetchedGameIds,
                    })
                    lobbyMusics.push(redisMusic)
                    userIdsRandom.splice(i, 1, undefined)
                    await this.gameToMusicRepository.increment(
                        { id: gameToMusic.id },
                        'playNumber',
                        1,
                    )
                    loadedMusic += 1
                    this.lobbyGateway.sendLobbyLoadProgress(
                        lobby.code,
                        Math.round((loadedMusic / lobby.musicNumber) * 100),
                    )
                } else {
                    /**
                     * if we can't find a game with all users in lobby,
                     * retry with a random game if lobby allows it
                     */
                    if (Array.isArray(userId) && userId.length === userIds.length) {
                        userIdsRandom.splice(
                            i,
                            1,
                            playedMusics < lobby.musicNumber ? 'random' : undefined,
                        )
                        continue
                    }
                    // If we can't find a random game, stop trying
                    if (userId === 'random') {
                        userIdsRandom.splice(i, 1, undefined)
                        continue
                    }
                    // If we can't find a game for this player, add a random player in the query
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

    private async buildRedisLobbyMusic(params: {
        lobby: RedisLobby
        gameToMusic: GameToMusic
        position: number
        contributeMissingData: boolean
        userIds?: number[]
        previousGameIds?: number[]
    }): Promise<RedisLobbyMusic> {
        const { lobby, gameToMusic, position, contributeMissingData, userIds, previousGameIds } =
            params

        const music = gameToMusic.music
        const lobbyMusicDuration = lobby.playMusicOnAnswerReveal
            ? lobby.guessTime + 10
            : lobby.guessTime
        const endAt =
            lobbyMusicDuration > music.duration
                ? music.duration
                : this.getRandomFloat(lobbyMusicDuration, music.duration, 4)
        const startAt = lobbyMusicDuration > music.duration ? 0 : endAt - lobbyMusicDuration

        const expectedGames = this.getExpectedAnswers(gameToMusic)
        const expectedGameIds = [...new Set(expectedGames.map((game) => game.id))]
        const { acceptedAnswers, acceptedCollectionAnswers } =
            await this.getAcceptedAnswerStrings(expectedGameIds)

        const hintModeGameNames = await this.getHintModeGames(
            gameToMusic,
            userIds,
            previousGameIds ?? [],
        )
        const video = await this.getVideo(gameToMusic)
        let startVideoAt = 0
        if (video) {
            startVideoAt = Math.floor(
                Math.random() * (Duration.fromISO(video.duration).as('seconds') - 10 + 1),
            )
        }
        const screenshots = await this.getScreenshots(gameToMusic)

        const allDifficultiesSelected = [
            LobbyDifficulties.Easy,
            LobbyDifficulties.Medium,
            LobbyDifficulties.Hard,
        ].every((value) => lobby.difficulty.includes(value))
        const effectiveContribute = allDifficultiesSelected ? false : contributeMissingData

        return {
            position,
            lobbyCode: lobby.code,
            gameToMusicId: gameToMusic.id,
            gameId: gameToMusic.game.id,
            musicFilePath: gameToMusic.music.file.path,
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
                    title: gameToMusic.title,
                    artist: gameToMusic.artist,
                    music: {
                        title: gameToMusic.music.title,
                        artist: gameToMusic.music.artist,
                    },
                    game: {
                        name: gameToMusic.game.name,
                        slug: gameToMusic.game.slug,
                        cover: gameToMusic.game.cover
                            ? {
                                  imageId: gameToMusic.game.cover.imageId,
                                  colorPalette: gameToMusic.game.cover.colorPalette
                                      ? {
                                            backgroundColorHex:
                                                gameToMusic.game.cover.colorPalette
                                                    .backgroundColorHex,
                                            colorHex: gameToMusic.game.cover.colorPalette.colorHex,
                                        }
                                      : null,
                              }
                            : null,
                        platforms: (gameToMusic.game.platforms ?? []).map((platform) => ({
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

        const games = await this.gameRepository.find({
            relations: {
                alternativeNames: true,
                collections: true,
            },
            where: {
                id: In(expectedGameIds),
                enabled: true,
            },
        })

        const answerSet = new Set<string>()
        const collectionSet = new Set<string>()
        for (const game of games) {
            answerSet.add(game.name)
            for (const alt of game.alternativeNames ?? []) {
                if (alt.enabled) {
                    answerSet.add(alt.name)
                }
            }
            for (const collection of game.collections ?? []) {
                collectionSet.add(collection.name)
            }
        }

        return {
            acceptedAnswers: [...answerSet],
            acceptedCollectionAnswers: [...collectionSet],
        }
    }

    private collectionsReachedLimit(
        collections: Collection[],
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
        collections: Collection[],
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
        genres: Genre[],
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
        themes: Theme[],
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

    private getExpectedAnswers(gameToMusic: GameToMusic): Game[] {
        let expectedAnswers: Game[] = []
        if (gameToMusic.type === GameToMusicType.Original) {
            expectedAnswers = [gameToMusic.game]
            if (gameToMusic.derivedGameToMusics) {
                expectedAnswers = [
                    ...expectedAnswers,
                    ...gameToMusic.derivedGameToMusics
                        .filter((derivedGameMusic) => !derivedGameMusic.deleted)
                        .map((derivedGameMusic) => derivedGameMusic.game),
                ]
            }
        } else {
            const originalGameToMusic = gameToMusic.originalGameToMusic
            if (originalGameToMusic !== null) {
                if (!originalGameToMusic.deleted) {
                    expectedAnswers = [originalGameToMusic.game]
                }
                if (originalGameToMusic.derivedGameToMusics) {
                    expectedAnswers = [
                        ...expectedAnswers,
                        ...originalGameToMusic.derivedGameToMusics
                            .filter((derivedGameMusic) => !derivedGameMusic.deleted)
                            .map((derivedGameMusic) => derivedGameMusic.game),
                    ]
                }
            }
        }
        return expectedAnswers
    }

    private async getGameOrMusic<T extends Game | GameToMusic>(
        baseQueryBuilder: SelectQueryBuilder<T>,
        lobby: RedisLobby,
        initialContributeMissingData: boolean,
    ): Promise<{ entity: Pick<T, 'id'> | null; contributeMissingData: boolean }> {
        let gameOrGameMusic: T | null
        let contributeMissingData = initialContributeMissingData

        const qbGuessAccuracyIsNull = baseQueryBuilder.clone()
        qbGuessAccuracyIsNull.andWhere('gameToMusic.guessAccuracy IS NULL')

        const qbGuessAccuracyReflectsLobbyDifficulty = baseQueryBuilder.clone()
        qbGuessAccuracyReflectsLobbyDifficulty.andWhere(
            new Brackets((difficultyQb) => {
                if (lobby.difficulty.includes(LobbyDifficulties.Easy))
                    difficultyQb.orWhere('gameToMusic.guessAccuracy > 0.66')
                if (lobby.difficulty.includes(LobbyDifficulties.Medium))
                    difficultyQb.orWhere('gameToMusic.guessAccuracy BETWEEN 0.33 AND 0.66')
                if (lobby.difficulty.includes(LobbyDifficulties.Hard))
                    difficultyQb.orWhere('gameToMusic.guessAccuracy < 0.33')
            }),
        )

        const allDifficultiesSelected = [
            LobbyDifficulties.Easy,
            LobbyDifficulties.Medium,
            LobbyDifficulties.Hard,
        ].every((value) => lobby.difficulty.includes(value))

        if (contributeMissingData) {
            if (allDifficultiesSelected) {
                gameOrGameMusic = await baseQueryBuilder.getOne()
            } else {
                gameOrGameMusic = await qbGuessAccuracyReflectsLobbyDifficulty.getOne()
                if (!gameOrGameMusic) {
                    gameOrGameMusic = await baseQueryBuilder.getOne()
                }
            }
        } else {
            if (allDifficultiesSelected) {
                gameOrGameMusic = await baseQueryBuilder.getOne()
            } else {
                gameOrGameMusic = await qbGuessAccuracyReflectsLobbyDifficulty.getOne()
                if (lobby.allowContributeToMissingData && !gameOrGameMusic) {
                    contributeMissingData = true
                    gameOrGameMusic = await qbGuessAccuracyIsNull.getOne()
                    if (!gameOrGameMusic) {
                        gameOrGameMusic = await baseQueryBuilder.getOne()
                    }
                }
            }
        }

        return { entity: gameOrGameMusic, contributeMissingData }
    }

    private async getHintModeGames(
        gameToMusic: GameToMusic,
        userIds?: number[],
        previousGameIds: number[] = [],
    ): Promise<string[]> {
        let hintModeGames: Game[] = [gameToMusic.game]
        let excludedGamesIds = [gameToMusic.game.id, ...previousGameIds]
        if (gameToMusic.type === GameToMusicType.Original) {
            if (gameToMusic.derivedGameToMusics) {
                excludedGamesIds = [
                    ...excludedGamesIds,
                    ...gameToMusic.derivedGameToMusics.map(
                        (derivedGameMusic) => derivedGameMusic.game.id,
                    ),
                ]
            }
        } else {
            const originalGameToMusic = gameToMusic.originalGameToMusic
            if (originalGameToMusic !== null) {
                if (originalGameToMusic.derivedGameToMusics) {
                    excludedGamesIds = [
                        ...excludedGamesIds,
                        ...originalGameToMusic.derivedGameToMusics.map(
                            (derivedGameMusic) => derivedGameMusic.game.id,
                        ),
                    ]
                }
            }
        }
        if (userIds !== undefined && userIds.length > 0) {
            const similarPlayedGamesWithMusics = await this.gameRepository
                .createQueryBuilder('game')
                .select(['game.id', 'game.name'])
                .innerJoin('game.musics', 'gameToMusic')
                .innerJoin('game.users', 'user')
                .innerJoin('game.isSimilarTo', 'similarGame')
                .andWhere('similarGame.id = :id', { id: gameToMusic.game.id })
                .andWhere('game.enabled = 1')
                .andWhere('user.id in (:userIds)', { userIds })
                .andWhere('game.id not in (:ids)', { ids: excludedGamesIds })
                .groupBy('game.id')
                .limit(3)
                .orderBy('RAND()')
                .getMany()
            hintModeGames = [...hintModeGames, ...similarPlayedGamesWithMusics]
            if (hintModeGames.length === 4) return hintModeGames.map((game) => game.name)
            excludedGamesIds = [...excludedGamesIds, ...hintModeGames.map((game) => game.id)]

            const playedGamesWithMusics = await this.gameRepository
                .createQueryBuilder('game')
                .select(['game.id', 'game.name'])
                .innerJoin('game.musics', 'gameToMusic')
                .innerJoin('game.users', 'user')
                .andWhere('game.enabled = 1')
                .andWhere('user.id in (:userIds)', { userIds })
                .andWhere('game.id not in (:ids)', { ids: excludedGamesIds })
                .groupBy('game.id')
                .limit(4 - hintModeGames.length)
                .orderBy('RAND()')
                .getMany()
            hintModeGames = [...hintModeGames, ...playedGamesWithMusics]
            if (hintModeGames.length === 4) return hintModeGames.map((game) => game.name)
            excludedGamesIds = [...excludedGamesIds, ...hintModeGames.map((game) => game.id)]

            const similarPlayedGames = await this.gameRepository
                .createQueryBuilder('game')
                .select(['game.id', 'game.name'])
                .innerJoin('game.users', 'user')
                .innerJoin('game.isSimilarTo', 'similarGame')
                .andWhere('similarGame.id = :id', { id: gameToMusic.game.id })
                .andWhere('game.enabled = 1')
                .andWhere('user.id in (:userIds)', { userIds })
                .andWhere('game.id not in (:ids)', { ids: excludedGamesIds })
                .groupBy('game.id')
                .limit(4 - hintModeGames.length)
                .orderBy('RAND()')
                .getMany()
            hintModeGames = [...hintModeGames, ...similarPlayedGames]
            if (hintModeGames.length === 4) return hintModeGames.map((game) => game.name)
            excludedGamesIds = [...excludedGamesIds, ...hintModeGames.map((game) => game.id)]

            const playedGames = await this.gameRepository
                .createQueryBuilder('game')
                .select(['game.id', 'game.name'])
                .innerJoin('game.users', 'user')
                .andWhere('game.enabled = 1')
                .andWhere('user.id in (:userIds)', { userIds })
                .andWhere('game.id not in (:ids)', { ids: excludedGamesIds })
                .groupBy('game.id')
                .limit(4 - hintModeGames.length)
                .orderBy('RAND()')
                .getMany()
            hintModeGames = [...hintModeGames, ...playedGames]
            if (hintModeGames.length === 4) return hintModeGames.map((game) => game.name)
            excludedGamesIds = [...excludedGamesIds, ...hintModeGames.map((game) => game.id)]
        }

        const gamesWithMusics = await this.gameRepository
            .createQueryBuilder('game')
            .select(['game.id', 'game.name'])
            .innerJoin('game.musics', 'gameToMusic')
            .andWhere('game.id not in (:ids)', { ids: excludedGamesIds })
            .groupBy('game.id')
            .limit(4 - hintModeGames.length)
            .orderBy('RAND()')
            .getMany()
        hintModeGames = [...hintModeGames, ...gamesWithMusics]
        if (hintModeGames.length === 4) return hintModeGames.map((game) => game.name)
        excludedGamesIds = [...excludedGamesIds, ...hintModeGames.map((game) => game.id)]

        const games = await this.gameRepository
            .createQueryBuilder('game')
            .select(['game.id', 'game.name'])
            .andWhere('game.id not in (:ids)', { ids: excludedGamesIds })
            .groupBy('game.id')
            .limit(4 - hintModeGames.length)
            .orderBy('RAND()')
            .getMany()
        hintModeGames = [...hintModeGames, ...games]
        if (hintModeGames.length === 4) return hintModeGames.map((game) => game.name)

        throw new InternalServerErrorException()
    }

    private async getVideo(gameToMusic: GameToMusic): Promise<Video | null> {
        return this.videoRepository
            .createQueryBuilder('video')
            .andWhere('video.game = :game', { game: gameToMusic.game.id })
            .orderBy('RAND()')
            .getOne()
    }

    private getScreenshots(gameToMusic: GameToMusic): Promise<Screenshot[]> {
        return this.screenshotRepository
            .createQueryBuilder('screenshot')
            .andWhere('screenshot.game = :game', { game: gameToMusic.game.id })
            .orderBy('RAND()')
            .limit(2)
            .getMany()
    }

    getRandomFloat(min: number, max: number, decimals: number): number {
        const str = (Math.random() * (max - min) + min).toFixed(decimals)

        return parseFloat(str)
    }
}
