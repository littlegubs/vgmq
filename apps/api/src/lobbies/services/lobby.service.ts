import { forwardRef, Inject, Injectable, InternalServerErrorException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'

import { Collection } from '../../games/entity/collection.entity'
import { GameToMusic } from '../../games/entity/game-to-music.entity'
import { Genre } from '../../games/entity/genre.entity'
import { Theme } from '../../games/entity/theme.entity'
import { User } from '../../users/user.entity'
import { LobbyCreateDto } from '../dto/lobby-create.dto'
import { LobbyGateway } from '../lobby.gateway'
import { LobbyListGateway } from '../lobby-list.gateway'
import { generateLobbySessionId, PUBLIC_LOBBY_CODES } from '../redis/lobby-redis.keys'
import { toLobbyDto, toLobbyListDto } from '../redis/lobby-redis.serializers'
import {
    LobbyDifficulties,
    LobbyDto,
    LobbyFilterType,
    LobbyListDto,
    LobbyStatuses,
    LobbyUserRole,
    RedisLobby,
    RedisLobbyCollectionFilter,
    RedisLobbyGenreFilter,
    RedisLobbyThemeFilter,
    RedisLobbyUser,
} from '../redis/lobby-redis.types'
import { LobbyStateRepository } from '../redis/lobby-state.repository'
import { LobbyUserService } from './lobby-user.service'

@Injectable()
export class LobbyService {
    constructor(
        private readonly lobbyStateRepository: LobbyStateRepository,
        private readonly lobbyListGateway: LobbyListGateway,
        @InjectRepository(GameToMusic) private gameToMusicRepository: Repository<GameToMusic>,
        @InjectRepository(Collection) private collectionRepository: Repository<Collection>,
        @InjectRepository(Genre) private genreRepository: Repository<Genre>,
        @InjectRepository(Theme) private themeRepository: Repository<Theme>,
        @Inject(forwardRef(() => LobbyGateway)) private lobbyGateway: LobbyGateway,
        @Inject(forwardRef(() => LobbyUserService)) private lobbyUserService: LobbyUserService,
    ) {}

    async getLobbyListDtos(query = ''): Promise<LobbyListDto[]> {
        const lobbies = await this.lobbyStateRepository.getAllLobbies()
        const normalizedQuery = query.trim().toLowerCase()
        const filtered =
            normalizedQuery === ''
                ? lobbies
                : lobbies.filter((lobby) => lobby.name.toLowerCase().includes(normalizedQuery))

        const dtos = await Promise.all(
            filtered.map(async (lobby) => {
                const [userCount, musicCount] = await Promise.all([
                    this.lobbyStateRepository.countUsers(lobby.code),
                    this.lobbyStateRepository.countMusics(lobby.code),
                ])
                return toLobbyListDto(lobby, userCount, musicCount)
            }),
        )

        const publicOrder = new Map<string, number>(
            PUBLIC_LOBBY_CODES.map((code, index) => [code, index]),
        )
        const createdAtByCode = new Map(filtered.map((lobby) => [lobby.code, lobby.createdAt]))

        return dtos.sort((a, b) => {
            const aPub = publicOrder.get(a.code)
            const bPub = publicOrder.get(b.code)
            if (aPub !== undefined && bPub !== undefined) {
                return aPub - bPub
            }
            if (aPub !== undefined) return -1
            if (bPub !== undefined) return 1
            return (createdAtByCode.get(a.code) ?? '').localeCompare(
                createdAtByCode.get(b.code) ?? '',
            )
        })
    }

    async findByName(query: string): Promise<LobbyListDto[]> {
        return this.getLobbyListDtos(query)
    }

    async broadcastLobbyList(): Promise<void> {
        const list = await this.getLobbyListDtos('')
        this.lobbyListGateway.sendLobbyList(list)
    }

    async create(data: LobbyCreateDto, user: User): Promise<LobbyDto> {
        const [code, collectionFilters, genreFilters, themeFilters] = await Promise.all([
            this.generateCode(),
            this.handleCollectionFilter(data.collectionFilters ?? []),
            this.handleGenreFilter(data.genreFilters ?? []),
            this.handleThemeFilter(data.themeFilters ?? []),
        ])

        const now = new Date().toISOString()
        const lobby: RedisLobby = {
            code,
            sessionId: generateLobbySessionId(),
            name: data.name,
            password: data.password ?? null,
            status: LobbyStatuses.Waiting,
            guessTime: data.guessTime,
            musicNumber: data.musicNumber,
            allowDuplicates: data.allowDuplicates,
            playMusicOnAnswerReveal: data.playMusicOnAnswerReveal,
            customDifficulty: false,
            minDifficulty: 0,
            maxDifficulty: 100,
            allowContributeToMissingData: data.allowContributeToMissingData,
            showCorrectAnswersDuringGuessTime: data.showCorrectAnswersDuringGuessTime,
            custom: true,
            loopsWithNoUsers: 0,
            playedMusics: data.playedMusics,
            difficulty: this.handleDifficulties(data.difficulty),
            gameMode: data.gameMode,
            premium: user.premium,
            filterByYear: Boolean(data.filterByYear),
            filterMinYear: data.filterMinYear ?? 0,
            filterMaxYear: data.filterMaxYear ?? 0,
            allowCollectionAnswer: Boolean(data.allowCollectionAnswer),
            limitAllCollectionsTo: data.limitAllCollectionsTo ?? 0,
            allowVoteSkipGuessing: data.allowVoteSkipGuessing,
            allowVoteSkipAnswerReveal: data.allowVoteSkipAnswerReveal,
            voteSkip: 0,
            isPaused: false,
            pausedJobName: null,
            pausedJobRemainingDelay: null,
            pausedJobData: null,
            activeJobId: null,
            gameSeq: 0,
            hintMode: data.hintMode,
            currentLobbyMusicPosition: null,
            collectionFilters,
            genreFilters,
            themeFilters,
            bannedUserIds: [],
            createdAt: now,
            updatedAt: now,
            rev: 1,
        }

        await this.lobbyStateRepository.createLobby(lobby)

        const existingLobbyUser = await this.lobbyStateRepository.getUserByUserId(user.id)
        if (existingLobbyUser) {
            await this.lobbyStateRepository.removeUser(existingLobbyUser.lobbyCode, user.id)
            await this.lobbyUserService.handlePlayerDisconnected(existingLobbyUser)
        }

        const hostUser: RedisLobbyUser = {
            userId: user.id,
            lobbyCode: lobby.code,
            username: user.username,
            premium: user.premium,
            role: LobbyUserRole.Host,
            points: 0,
            musicGuessedRight: 0,
            disconnected: false,
            toDisconnect: false,
            isReconnecting: false,
            status: null,
            answer: null,
            correctAnswer: null,
            tries: 0,
            playedTheGame: null,
            hintMode: false,
            keepHintMode: false,
            lastAnswerAt: now,
            voteSkip: false,
            createdAt: now,
            updatedAt: now,
            rev: 0,
        }
        await this.lobbyStateRepository.saveUser(hostUser, true)
        await this.broadcastLobbyList()

        return toLobbyDto(lobby, 0)
    }

    async update(lobby: RedisLobby, data: LobbyCreateDto): Promise<void> {
        const [collectionFilters, genreFilters, themeFilters] = await Promise.all([
            this.handleCollectionFilter(data.collectionFilters ?? []),
            this.handleGenreFilter(data.genreFilters ?? []),
            this.handleThemeFilter(data.themeFilters ?? []),
        ])

        await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
            ...current,
            name: data.name,
            password: data.password ?? null,
            musicNumber: data.musicNumber,
            playedMusics: data.playedMusics,
            guessTime: data.guessTime,
            allowDuplicates: data.allowDuplicates,
            difficulty: this.handleDifficulties(data.difficulty),
            allowContributeToMissingData: data.allowContributeToMissingData,
            gameMode: data.gameMode,
            playMusicOnAnswerReveal: data.playMusicOnAnswerReveal,
            showCorrectAnswersDuringGuessTime: data.showCorrectAnswersDuringGuessTime,
            allowVoteSkipGuessing: data.allowVoteSkipGuessing,
            allowVoteSkipAnswerReveal: data.allowVoteSkipAnswerReveal,
            hintMode: data.hintMode,
            filterByYear:
                data.filterByYear !== undefined ? data.filterByYear : current.filterByYear,
            filterMinYear:
                data.filterMinYear !== undefined ? data.filterMinYear : current.filterMinYear,
            filterMaxYear:
                data.filterMaxYear !== undefined ? data.filterMaxYear : current.filterMaxYear,
            allowCollectionAnswer:
                data.allowCollectionAnswer !== undefined
                    ? data.allowCollectionAnswer
                    : current.allowCollectionAnswer,
            limitAllCollectionsTo:
                data.limitAllCollectionsTo !== undefined
                    ? data.limitAllCollectionsTo
                    : current.limitAllCollectionsTo,
            collectionFilters,
            genreFilters,
            themeFilters,
        }))

        await this.lobbyGateway.sendUpdateToRoom(lobby.code)
        await this.broadcastLobbyList()
    }

    private handleDifficulties(data: LobbyCreateDto['difficulty']): LobbyDifficulties[] {
        if (data.length === 0) {
            return [LobbyDifficulties.Easy, LobbyDifficulties.Medium, LobbyDifficulties.Hard]
        }
        return data as unknown as LobbyDifficulties[]
    }

    private async handleCollectionFilter(
        data: LobbyCreateDto['collectionFilters'],
    ): Promise<RedisLobbyCollectionFilter[]> {
        return Promise.all(
            data.map(async (collectionFilter) => {
                const collection = await this.collectionRepository.findOneBy({
                    id: collectionFilter.id,
                })
                if (collection === null) {
                    throw new Error('Collection not found')
                }
                return {
                    id: collection.id,
                    type: collectionFilter.type as unknown as LobbyFilterType,
                    limitation: collectionFilter.limitation,
                    collection: {
                        id: collection.id,
                        name: collection.name,
                    },
                }
            }),
        )
    }

    private async handleGenreFilter(
        data: LobbyCreateDto['genreFilters'],
    ): Promise<RedisLobbyGenreFilter[]> {
        return Promise.all(
            data.map(async (genreFilter) => {
                const genre = await this.genreRepository.findOneBy({
                    id: genreFilter.id,
                })
                if (genre === null) {
                    throw new Error('Genre not found')
                }
                return {
                    id: genre.id,
                    type: genreFilter.type as unknown as LobbyFilterType,
                    limitation: genreFilter.limitation,
                    genre: {
                        id: genre.id,
                        name: genre.name,
                    },
                }
            }),
        )
    }

    private async handleThemeFilter(
        data: LobbyCreateDto['themeFilters'],
    ): Promise<RedisLobbyThemeFilter[]> {
        return Promise.all(
            data.map(async (themeFilter) => {
                const theme = await this.themeRepository.findOneBy({
                    id: themeFilter.id,
                })
                if (theme === null) {
                    throw new Error('Theme not found')
                }
                return {
                    id: theme.id,
                    type: themeFilter.type as unknown as LobbyFilterType,
                    limitation: themeFilter.limitation,
                    theme: {
                        id: theme.id,
                        name: theme.name,
                    },
                }
            }),
        )
    }

    async generateCode(): Promise<string> {
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
        let code = ''
        do {
            code = ''
            for (let i = 0; i < 4; i++) {
                code += chars[Math.floor(Math.random() * chars.length)]
            }
        } while (await this.lobbyStateRepository.lobbyExists(code))

        if (code === '') {
            throw new InternalServerErrorException()
        }
        return code
    }

    async getMusicAccuracyRatio(lobby?: Pick<RedisLobby, 'guessTime'>): Promise<number> {
        const minDuration = lobby ? lobby.guessTime : 5

        const counts: { totalCount: string; countWithAccuracy: string } | undefined =
            await this.gameToMusicRepository
                .createQueryBuilder('gameToMusic')
                .leftJoin('gameToMusic.music', 'music')
                .where('music.duration >= :duration', { duration: minDuration })
                .select('COUNT(gameToMusic.id)', 'totalCount')
                .addSelect(
                    'COUNT(CASE WHEN gameToMusic.guessAccuracy IS NOT NULL THEN 1 END)',
                    'countWithAccuracy',
                )
                .getRawOne()

        const countGameToMusic = parseInt(counts?.totalCount ?? '0', 10) || 0
        const countGameToMusicWithAccuracy = parseInt(counts?.countWithAccuracy ?? '0', 10) || 0

        if (countGameToMusic === 0) {
            return 0
        }

        let gameToMusicAccuracyRatio = countGameToMusicWithAccuracy / countGameToMusic
        // force at least a 10% chance of contributing missing data
        if (gameToMusicAccuracyRatio > 0.9) gameToMusicAccuracyRatio = 0.9

        return gameToMusicAccuracyRatio
    }

    getRandomFloat(min: number, max: number, decimals: number): number {
        const str = (Math.random() * (max - min) + min).toFixed(decimals)

        return parseFloat(str)
    }
}
