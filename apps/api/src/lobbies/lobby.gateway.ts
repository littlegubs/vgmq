import { InjectQueue } from '@nestjs/bullmq'
import {
    forwardRef,
    Inject,
    Logger,
    NotFoundException,
    UnauthorizedException,
    UseFilters,
} from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { InjectRepository } from '@nestjs/typeorm'
import {
    ConnectedSocket,
    MessageBody,
    OnGatewayConnection,
    OnGatewayInit,
    SubscribeMessage,
    WebSocketGateway,
    WebSocketServer,
    WsException,
} from '@nestjs/websockets'
import { Queue } from 'bullmq'
import dayjs from 'dayjs'
import { randomUUID } from 'node:crypto'
import { Server } from 'socket.io'
import { Not, Repository } from 'typeorm'

import { WsNotFoundExceptionFilter } from '../auth/exception-filter/ws-not-found.exception-filter'
import { WsUnauthorizedExceptionFilter } from '../auth/exception-filter/ws-unauthorized.exception-filter'
import { GameToMusic } from '../games/entity/game-to-music.entity'
import { OauthPatreon } from '../oauth/entities/oauth-patreon.entity'
import { UsersService } from '../users/users.service'
import { shuffle } from '../utils/utils'
import { InvalidPasswordException } from './exceptions/invalid-password.exception'
import { MissingPasswordException } from './exceptions/missing-password.exception'
import {
    isAnswerCorrect,
    toLobbyAnswerDto,
    toLobbyDto,
    toLobbyUserDto,
} from './redis/lobby-redis.serializers'
import {
    LobbyHintMode,
    LobbyJobPayload,
    LobbyStatuses,
    LobbyUserRole,
    LobbyUserStatus,
    RedisLobby,
    RedisLobbyMessage,
    RedisLobbyMusic,
    RedisLobbyUser,
} from './redis/lobby-redis.types'
import { LobbyStateRepository } from './redis/lobby-state.repository'
import { LobbyMusicLoaderService } from './services/lobby-music-loader.service'
import { LobbyStatService } from './services/lobby-stat.service'
import { LobbyUserService } from './services/lobby-user.service'
import { LobbyService } from './services/lobby.service'
import { AuthenticatedSocket, WSAuthMiddleware } from './socket-middleware'

export function getHintModeGameNames(
    lobbyMusic: Pick<RedisLobbyMusic, 'hintModeGameNames'>,
): string[] {
    return shuffle([...lobbyMusic.hintModeGameNames])
}

@UseFilters(WsUnauthorizedExceptionFilter, WsNotFoundExceptionFilter)
@WebSocketGateway({
    cors: {
        origin: '*',
    },
})
export class LobbyGateway implements OnGatewayInit, OnGatewayConnection {
    @WebSocketServer()
    server: Server

    constructor(
        private readonly lobbyStateRepository: LobbyStateRepository,
        @InjectQueue('lobby') private readonly lobbyQueue: Queue,
        @Inject(forwardRef(() => LobbyMusicLoaderService))
        private readonly lobbyMusicLoaderService: LobbyMusicLoaderService,
        @Inject(forwardRef(() => LobbyUserService))
        private readonly lobbyUserService: LobbyUserService,
        @Inject(forwardRef(() => LobbyService))
        private readonly lobbyService: LobbyService,
        private readonly jwtService: JwtService,
        private readonly userService: UsersService,
        private readonly lobbyStatService: LobbyStatService,
        @InjectRepository(OauthPatreon)
        private readonly oAuthPatreonRepository: Repository<OauthPatreon>,
        @InjectRepository(GameToMusic)
        private readonly gameToMusicRepository: Repository<GameToMusic>,
    ) {}

    private readonly logger = new Logger(LobbyGateway.name)

    private personalRoom(code: string, userId: number): string {
        return `lobby:${code}:user:${userId}`
    }

    @SubscribeMessage('join')
    async join(
        @ConnectedSocket() client: AuthenticatedSocket,
        @MessageBody() body: { code: string; password: string | null },
    ): Promise<undefined> {
        let lobby = await this.lobbyStateRepository.getLobby(body.code)
        if (lobby === null) {
            throw new NotFoundException()
        }
        if (lobby.bannedUserIds.includes(client.user.id)) {
            throw new UnauthorizedException('Banned')
        }

        const existingLobbyUser = await this.lobbyStateRepository.getUserByUserId(client.user.id)
        let lobbyUser: RedisLobbyUser

        // if user was not connected or connected in another lobby, create a lobby user
        if (existingLobbyUser === null || existingLobbyUser.lobbyCode !== lobby.code) {
            if (lobby.password !== null) {
                if (body.password === null) {
                    throw new MissingPasswordException()
                }
                if (body.password !== lobby.password) {
                    throw new InvalidPasswordException()
                }
            }
            if (existingLobbyUser) {
                // remove user from previous lobby
                await this.lobbyStateRepository.removeUser(
                    existingLobbyUser.lobbyCode,
                    client.user.id,
                )
                await this.lobbyUserService.handlePlayerDisconnected(existingLobbyUser)
            }

            const now = new Date().toISOString()
            lobbyUser = await this.lobbyStateRepository.saveUser(
                {
                    userId: client.user.id,
                    lobbyCode: lobby.code,
                    username: client.user.username,
                    premium: client.user.premium,
                    role:
                        lobby.status === LobbyStatuses.Waiting || lobby.musicNumber === -1
                            ? LobbyUserRole.Player
                            : LobbyUserRole.Spectator,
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
                },
                lobby.custom,
            )
        } else {
            // if user was previously in this lobby, set them connected
            await this.lobbyQueue
                .remove(`disconnect-${lobby.code}-${client.user.id}`)
                .catch(() => undefined)
            lobbyUser =
                (await this.lobbyStateRepository.updateUser(lobby.code, client.user.id, {
                    disconnected: false,
                    isReconnecting: false,
                    toDisconnect: false,
                    username: client.user.username,
                    premium: client.user.premium,
                })) ?? existingLobbyUser
        }

        await this.lobbyUserService.handleUserJoinedPremium(lobby.code, client.user)

        // refresh lobby as it might be premium now
        lobby = (await this.lobbyStateRepository.getLobby(body.code)) ?? lobby
        const musicCount = await this.lobbyStateRepository.countMusics(lobby.code)

        await client.join(lobby.code)
        await client.join(this.personalRoom(lobby.code, client.user.id))
        client.emit('lobbyJoined', toLobbyDto(lobby, musicCount))

        if (lobby.hintMode === LobbyHintMode.Always || lobbyUser.hintMode) {
            await this.showHintModeGames(lobby, lobbyUser, client, false)
        }

        if (
            (lobby.status === LobbyStatuses.PlayingMusic ||
                lobby.status === LobbyStatuses.AnswerReveal) &&
            lobby.currentLobbyMusicPosition !== null
        ) {
            const lobbyMusic = await this.lobbyStateRepository.getMusic(
                lobby.code,
                lobby.currentLobbyMusicPosition,
            )
            if (lobbyMusic !== null) {
                if (lobby.status === LobbyStatuses.PlayingMusic) {
                    this.playMusic(lobbyMusic, client)
                }
                if (lobby.status === LobbyStatuses.AnswerReveal) {
                    this.sendAnswer(lobbyMusic, client)
                }
            }
        }

        if (!lobby.custom && lobby.musicNumber === -1 && lobby.status === LobbyStatuses.Waiting) {
            let startedPublic = false
            let nextGameSeq = lobby.gameSeq
            await this.lobbyStateRepository.updateLobby(lobby.code, (current) => {
                if (current.status !== LobbyStatuses.Waiting) {
                    startedPublic = false
                    return current
                }
                startedPublic = true
                nextGameSeq = (current.gameSeq ?? 0) + 1
                return {
                    ...current,
                    status: LobbyStatuses.Playing,
                    gameSeq: nextGameSeq,
                }
            })
            if (startedPublic) {
                await this.lobbyQueue.add('bufferMusic', {
                    lobbyCode: lobby.code,
                    gameSeq: nextGameSeq,
                })
            }
        }

        const lobbyUsers = await this.lobbyStateRepository.getUsers(lobby.code)
        if (lobby.status === LobbyStatuses.Result) {
            await this.lobbyStatService.retrieveResultData(lobby.code, lobbyUsers)
            await this.sendLobbyUsers(lobby.code, lobbyUsers, client)
            await this.sendResultData(lobby.code, client)
            lobbyUser = lobbyUsers.find((u) => u.userId === lobbyUser.userId) ?? lobbyUser
        } else {
            await this.sendLobbyUsers(lobby.code, lobbyUsers, client)
        }

        this.server.to(lobby.code).emit('lobbyUser', toLobbyUserDto(lobbyUser))
        await this.lobbyService.broadcastLobbyList()

        return
    }

    @SubscribeMessage('play')
    async play(
        @ConnectedSocket() _client: AuthenticatedSocket,
        @MessageBody() code: string,
    ): Promise<void> {
        const lobby = await this.lobbyStateRepository.updateLobby(code, (current) => ({
            ...current,
            status: LobbyStatuses.Loading,
        }))
        if (lobby === null) {
            throw new WsException('Not found')
        }
        await this.sendUpdateToRoom(lobby.code)
        await this.lobbyService.broadcastLobbyList()
        await this.lobbyMusicLoaderService.loadMusics(lobby)
    }

    @SubscribeMessage('chat')
    async chat(
        @ConnectedSocket() client: AuthenticatedSocket,
        @MessageBody() message: string,
    ): Promise<void> {
        const lobbyUser = await this.lobbyUserService.getLobbyUserByUserId(client.user.id)
        if (lobbyUser === null) {
            throw new WsException('Not found')
        }
        const trimmed = typeof message === 'string' ? message.trim() : ''
        if (trimmed !== '') {
            const lobby = await this.lobbyStateRepository.getLobby(lobbyUser.lobbyCode)
            if (lobby) {
                const entry: RedisLobbyMessage = {
                    id: randomUUID(),
                    content: trimmed,
                    user: {
                        id: client.user.id,
                        username: lobbyUser.username,
                    },
                    createdAt: new Date().toISOString(),
                }
                await this.lobbyStateRepository.appendMessage(lobby.sessionId, entry, lobby.custom)
            }
            this.emitChat(lobbyUser.lobbyCode, lobbyUser.username, trimmed)
        }
    }

    public emitChat(lobbyCode: string, username: string | null, message: string): void {
        this.server.to(lobbyCode).emit('chat', { username, message })
    }

    @SubscribeMessage('answer')
    async answer(
        @ConnectedSocket() client: AuthenticatedSocket,
        @MessageBody() answer: string,
    ): Promise<undefined> {
        let lobbyUser = await this.lobbyUserService.getLobbyUserByUserId(client.user.id)
        if (!lobbyUser || lobbyUser.role === LobbyUserRole.Spectator || lobbyUser.correctAnswer) {
            throw new WsException('Not found')
        }
        const lobby = await this.lobbyStateRepository.getLobby(lobbyUser.lobbyCode)
        if (!lobby || lobby.status !== LobbyStatuses.PlayingMusic) {
            throw new WsException('Not found')
        }

        const safeAnswer = typeof answer === 'string' ? answer : ''

        if (lobbyUser.hintMode) {
            lobbyUser = (await this.lobbyStateRepository.updateUser(lobby.code, lobbyUser.userId, {
                answer: safeAnswer,
            })) ?? { ...lobbyUser, answer: safeAnswer }
            this.server.to(lobby.code).emit('lobbyUser', toLobbyUserDto(lobbyUser))
            return
        }

        lobbyUser = await this.verifyAnswer(lobby, safeAnswer, lobbyUser)
        if (lobbyUser.correctAnswer && !lobby.showCorrectAnswersDuringGuessTime) {
            client.emit('lobbyUser', toLobbyUserDto(lobbyUser))
        } else {
            this.server.to(lobby.code).emit('lobbyUser', toLobbyUserDto(lobbyUser))
        }

        if (!lobbyUser.correctAnswer) {
            // set correct answer to null to prevent bugs
            await this.lobbyStateRepository.updateUser(lobby.code, lobbyUser.userId, {
                correctAnswer: null,
            })
        }

        return
    }

    public async verifyAnswer(
        lobby: RedisLobby,
        answer: string,
        lobbyUser: RedisLobbyUser,
        preloadedMusic?: RedisLobbyMusic,
    ): Promise<RedisLobbyUser> {
        const lobbyMusic =
            preloadedMusic ??
            (lobby.currentLobbyMusicPosition !== null
                ? await this.lobbyStateRepository.getMusic(
                      lobby.code,
                      lobby.currentLobbyMusicPosition,
                  )
                : null)

        const isCorrect = lobbyMusic
            ? isAnswerCorrect(lobbyMusic, answer, lobby.allowCollectionAnswer)
            : false
        const tries = lobbyUser.tries + 1
        const lastAnswerAt = new Date().toISOString()

        let pointsToWin = 0
        if (isCorrect) {
            pointsToWin = lobbyUser.hintMode ? 5 : 10 + (tries === 1 ? 5 : 0)
        }

        const updatedUser = (await this.lobbyStateRepository.updateUser(
            lobby.code,
            lobbyUser.userId,
            (current) => ({
                ...current,
                correctAnswer: isCorrect,
                tries,
                lastAnswerAt,
                ...(isCorrect
                    ? {
                          points: current.points + pointsToWin,
                          musicGuessedRight: current.musicGuessedRight + 1,
                      }
                    : {}),
            }),
        )) ?? {
            ...lobbyUser,
            correctAnswer: isCorrect,
            tries,
            lastAnswerAt,
            points: lobbyUser.points + pointsToWin,
            musicGuessedRight: lobbyUser.musicGuessedRight + (isCorrect ? 1 : 0),
        }

        if (lobby.custom) {
            // Stats
            const statsKey = `lobby${lobby.code}:stats:user:${lobbyUser.userId}`
            void this.lobbyStatService.increment(statsKey, isCorrect ? 'correct' : 'wrong')
            void this.lobbyStatService.increment(statsKey, 'tries')

            if (!lobbyUser.hintMode && isCorrect && lobbyMusic?.musicStartedPlayingAt) {
                const timeToAnswer = Math.max(0, Date.now() - lobbyMusic.musicStartedPlayingAt)
                void this.lobbyStatService.rpush(`${statsKey}:time`, timeToAnswer)

                if (tries === 1) {
                    void this.lobbyStatService.increment(statsKey, 'firstTry')
                }
            }
        }

        return updatedUser
    }

    @SubscribeMessage('restart')
    async restart(@ConnectedSocket() client: AuthenticatedSocket): Promise<void> {
        const lobbyUser = await this.lobbyUserService.getLobbyHostByUserId(client.user.id)
        if (lobbyUser === null) {
            return
        }
        await this.lobbyQueue.add(
            'restart',
            { lobbyCode: lobbyUser.lobbyCode },
            {
                jobId: `lobby-${lobbyUser.lobbyCode}-restartManual-${Date.now()}`,
            },
        )
    }

    @SubscribeMessage('kick')
    async kick(
        @ConnectedSocket() client: AuthenticatedSocket,
        @MessageBody() username: string,
    ): Promise<void> {
        const lobbyHost = await this.lobbyUserService.getLobbyHostByUserId(client.user.id)
        if (lobbyHost === null) {
            return
        }
        const lobbyUser = await this.lobbyUserService.getLobbyUserByUsername(
            username,
            lobbyHost.lobbyCode,
        )
        if (!lobbyUser) {
            throw new WsException('Not found')
        }
        await this.lobbyStateRepository.removeUser(lobbyHost.lobbyCode, lobbyUser.userId)
        await this.lobbyUserService.handlePlayerDisconnected(lobbyUser)
        this.emitChat(lobbyHost.lobbyCode, null, `${username} has been kicked.`)
    }

    @SubscribeMessage('ban')
    async ban(
        @ConnectedSocket() client: AuthenticatedSocket,
        @MessageBody() username: string,
    ): Promise<void> {
        const lobbyHost = await this.lobbyUserService.getLobbyHostByUserId(client.user.id)
        if (lobbyHost === null) {
            return
        }
        const lobbyUser = await this.lobbyUserService.getLobbyUserByUsername(
            username,
            lobbyHost.lobbyCode,
        )
        if (!lobbyUser) {
            throw new WsException('Not found')
        }

        await this.lobbyStateRepository.updateLobby(lobbyHost.lobbyCode, (current) => ({
            ...current,
            bannedUserIds: current.bannedUserIds.includes(lobbyUser.userId)
                ? current.bannedUserIds
                : [...current.bannedUserIds, lobbyUser.userId],
        }))

        await this.lobbyStateRepository.removeUser(lobbyHost.lobbyCode, lobbyUser.userId)
        await this.lobbyUserService.handlePlayerDisconnected(lobbyUser)
        this.emitChat(lobbyHost.lobbyCode, null, `${username} has been banned.`)
    }

    @SubscribeMessage('leave')
    async leave(@ConnectedSocket() client: AuthenticatedSocket): Promise<void> {
        const lobbyUser = await this.lobbyUserService.getLobbyUserByUserId(client.user.id)
        if (lobbyUser === null) {
            return
        }
        await this.lobbyStateRepository.updateUser(lobbyUser.lobbyCode, client.user.id, {
            toDisconnect: true,
        })
        await this.lobbyQueue.add(
            'disconnectUser',
            { lobbyCode: lobbyUser.lobbyCode, userId: client.user.id },
            {
                jobId: `disconnect-now-${lobbyUser.lobbyCode}-${client.user.id}-${Date.now()}`,
                removeOnComplete: true,
            },
        )
    }

    @SubscribeMessage('readyToPlayMusic')
    async readyToPlayMusic(@ConnectedSocket() client: AuthenticatedSocket): Promise<void> {
        const lobbyUser = await this.lobbyUserService.getLobbyUserByUserId(client.user.id)
        if (lobbyUser === null) {
            return
        }
        const lobby = await this.lobbyStateRepository.getLobby(lobbyUser.lobbyCode)
        if (lobby === null) {
            return
        }

        // We do not care if the user is ready or not
        if (lobby.status === LobbyStatuses.PlayingMusic) {
            const updatedUser = (await this.lobbyStateRepository.updateUser(
                lobby.code,
                lobbyUser.userId,
                {
                    status: null,
                },
            )) ?? { ...lobbyUser, status: null }
            this.server.to(lobby.code).emit('lobbyUser', toLobbyUserDto(updatedUser))
            return
        }

        const updatedUser = (await this.lobbyStateRepository.updateUser(
            lobby.code,
            lobbyUser.userId,
            {
                status: LobbyUserStatus.ReadyToPlayMusic,
            },
        )) ?? { ...lobbyUser, status: LobbyUserStatus.ReadyToPlayMusic }
        this.server.to(lobby.code).emit('lobbyUser', toLobbyUserDto(updatedUser))

        if (lobby.status === LobbyStatuses.Buffering) {
            if (await this.lobbyUserService.areAllUsersReadyToPlay(lobby.code)) {
                if (lobby.activeJobId) {
                    await this.lobbyQueue.remove(lobby.activeJobId).catch(() => undefined)
                }
                const jobId = `lobby-${lobby.code}-playMusicEveryoneReady-${lobby.gameSeq}-${lobby.currentLobbyMusicPosition ?? 0}`
                await this.lobbyQueue.add(
                    'playMusic',
                    { lobbyCode: lobby.code, gameSeq: lobby.gameSeq },
                    { jobId },
                )
            }
        }
    }

    @SubscribeMessage('enableHintMode')
    async enableHintMode(@ConnectedSocket() client: AuthenticatedSocket): Promise<void> {
        const lobbyUser = await this.lobbyUserService.getLobbyUserByUserId(client.user.id)
        if (lobbyUser === null) {
            throw new WsException('Not found')
        }
        const lobby = await this.lobbyStateRepository.getLobby(lobbyUser.lobbyCode)
        if (lobby === null) {
            throw new WsException('Not found')
        }
        if (lobby.hintMode === LobbyHintMode.Disabled) {
            throw new WsException('')
        }
        if (!lobbyUser.correctAnswer) {
            const updatedUser = (await this.lobbyStateRepository.updateUser(
                lobby.code,
                lobbyUser.userId,
                {
                    hintMode: true,
                },
            )) ?? { ...lobbyUser, hintMode: true }
            await this.showHintModeGames(lobby, updatedUser, client, true)
            void this.lobbyStatService.increment(
                `lobby${lobby.code}:stats:user:${lobbyUser.userId}`,
                'hint',
            )
        } else {
            await this.showHintModeGames(lobby, lobbyUser, client, false)
        }
    }

    @SubscribeMessage('voteSkip')
    async voteSkip(@ConnectedSocket() client: AuthenticatedSocket): Promise<void> {
        const lobbyUser = await this.lobbyUserService.getLobbyUserByUserId(client.user.id)
        if (lobbyUser === null) {
            throw new WsException('Not found')
        }
        if (lobbyUser.voteSkip) return

        const lobby = await this.lobbyStateRepository.getLobby(lobbyUser.lobbyCode)
        if (lobby === null) {
            throw new WsException('Not found')
        }
        if (!this.canVoteSkip(lobby, lobbyUser) || lobby.isPaused) return

        await this.lobbyStateRepository.updateUser(lobby.code, lobbyUser.userId, { voteSkip: true })
        const lobbyUsers = await this.lobbyStateRepository.getUsers(lobby.code)
        const activePlayers = this.getActiveVoteSkipPlayers(lobbyUsers)
        const voteSkipCount = activePlayers.filter((user) => user.voteSkip).length

        await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
            ...current,
            voteSkip: voteSkipCount,
        }))
        await this.sendLobbyUsers(lobby.code, lobbyUsers)
        await this.sendUpdateToRoom(lobby.code)

        if (activePlayers.length > 0 && voteSkipCount > activePlayers.length / 2) {
            const { acquired } = await this.lobbyStateRepository.withVoteSkipLock(
                lobby.code,
                async () => {
                    const freshLobby = await this.lobbyStateRepository.getLobby(lobby.code)
                    if (!freshLobby || freshLobby.isPaused) {
                        return
                    }
                    const freshUsers = await this.lobbyStateRepository.getUsers(freshLobby.code)
                    const freshActivePlayers = this.getActiveVoteSkipPlayers(freshUsers)
                    const freshVotes = freshActivePlayers.filter((user) => user.voteSkip).length
                    if (
                        freshActivePlayers.length === 0 ||
                        freshVotes <= freshActivePlayers.length / 2
                    ) {
                        return
                    }

                    await this.lobbyStateRepository.updateLobby(freshLobby.code, (current) => ({
                        ...current,
                        voteSkip: 0,
                        activeJobId: null,
                    }))
                    await this.lobbyStateRepository.updateAllUsers(freshLobby.code, (user) =>
                        user.voteSkip ? { ...user, voteSkip: false } : null,
                    )

                    const jobsToRemove = await this.findDelayedJobsForLobby(freshLobby)
                    if (jobsToRemove.length > 0) {
                        for (const job of jobsToRemove) {
                            await job.remove().catch(() => undefined)
                        }
                        const targetJobName =
                            freshLobby.status === LobbyStatuses.PlayingMusic
                                ? 'revealAnswer'
                                : jobsToRemove[0]!.name
                        this.logger.log(
                            `Skipped waiting for ${targetJobName} in lobby ${freshLobby.code}`,
                        )
                        await this.lobbyQueue.add(
                            targetJobName,
                            {
                                lobbyCode: freshLobby.code,
                                skipped: true,
                                gameSeq: freshLobby.gameSeq,
                            },
                            {
                                jobId: `lobby-${freshLobby.code}-${targetJobName}Skipped-${Date.now()}`,
                            },
                        )
                    } else {
                        await this.sendLobbyUsers(freshLobby.code)
                        await this.sendUpdateToRoom(freshLobby.code)
                    }
                },
            )
            if (!acquired) {
                this.logger.debug(`Lobby ${lobby.code} already skipping...`)
            }
        }
    }

    @SubscribeMessage('unvoteSkip')
    async unvoteSkip(@ConnectedSocket() client: AuthenticatedSocket): Promise<void> {
        const lobbyUser = await this.lobbyUserService.getLobbyUserByUserId(client.user.id)
        if (lobbyUser === null) {
            throw new WsException('Not found')
        }
        if (!lobbyUser.voteSkip) return

        const lobby = await this.lobbyStateRepository.getLobby(lobbyUser.lobbyCode)
        if (lobby === null) {
            throw new WsException('Not found')
        }
        if (!this.canVoteSkip(lobby, lobbyUser)) return

        await this.lobbyStateRepository.updateUser(lobby.code, lobbyUser.userId, {
            voteSkip: false,
        })
        const lobbyUsers = await this.lobbyStateRepository.getUsers(lobby.code)
        const voteSkipCount = this.getActiveVoteSkipPlayers(lobbyUsers).filter(
            (user) => user.voteSkip,
        ).length

        await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
            ...current,
            voteSkip: voteSkipCount,
        }))
        await this.sendLobbyUsers(lobby.code, lobbyUsers)
        await this.sendUpdateToRoom(lobby.code)
    }

    @SubscribeMessage('pauseResume')
    async pause(@ConnectedSocket() client: AuthenticatedSocket): Promise<void> {
        const lobbyUser = await this.lobbyUserService.getLobbyHostByUserId(client.user.id)
        if (lobbyUser === null) {
            throw new WsException('Not found')
        }
        const lobby = await this.lobbyStateRepository.getLobby(lobbyUser.lobbyCode)
        if (lobby === null) {
            throw new WsException('Not found')
        }

        const nextPaused = !lobby.isPaused
        if (nextPaused) {
            // 1. Fetch delayed job for this lobby
            const delayedJobs = await this.findDelayedJobsForLobby(lobby)
            const nextLobbyDelayedJob = delayedJobs[0]

            if (!nextLobbyDelayedJob) {
                throw new Error(`Could not find delayed job, couldn't pause lobby ${lobby.code}`)
            }

            // 2. Calculate the remaining delay
            const expectedExecutionTime =
                nextLobbyDelayedJob.timestamp +
                (nextLobbyDelayedJob.delay || nextLobbyDelayedJob.opts.delay || 0)
            const remainingTime = Math.max(expectedExecutionTime - Date.now(), 0)

            // 3. Remove the specific delayed job so it doesn't fire
            await nextLobbyDelayedJob.remove()
            this.logger.debug(`Saved ${remainingTime}ms delay for job ${nextLobbyDelayedJob.name}`)

            const jobData: LobbyJobPayload =
                typeof nextLobbyDelayedJob.data === 'object' && nextLobbyDelayedJob.data !== null
                    ? (nextLobbyDelayedJob.data as LobbyJobPayload)
                    : { lobbyCode: lobby.code, gameSeq: lobby.gameSeq }

            // 4. Save the job info to the lobby
            await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
                ...current,
                isPaused: true,
                pausedJobName: nextLobbyDelayedJob.name,
                pausedJobRemainingDelay: remainingTime,
                pausedJobData: jobData,
                activeJobId: null,
            }))
        } else {
            let resumedJobId: string | null = null
            if (lobby.pausedJobName && lobby.pausedJobRemainingDelay !== null) {
                resumedJobId = `lobby-${lobby.code}-${lobby.pausedJobName}-resumed-${Date.now()}`
                const payload: LobbyJobPayload = lobby.pausedJobData ?? {
                    lobbyCode: lobby.code,
                    gameSeq: lobby.gameSeq,
                }
                await this.lobbyQueue.add(lobby.pausedJobName, payload, {
                    delay: lobby.pausedJobRemainingDelay,
                    jobId: resumedJobId,
                })
                this.logger.debug(
                    `Resuming ${lobby.pausedJobName} with ${lobby.pausedJobRemainingDelay}ms left.`,
                )
            }

            await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
                ...current,
                isPaused: false,
                pausedJobName: null,
                pausedJobRemainingDelay: null,
                pausedJobData: null,
                activeJobId: resumedJobId,
            }))
        }

        await this.sendUpdateToRoom(lobby.code)
    }

    private getActiveVoteSkipPlayers(lobbyUsers: RedisLobbyUser[]): RedisLobbyUser[] {
        return lobbyUsers.filter(
            (user) =>
                user.role !== LobbyUserRole.Spectator && !user.disconnected && !user.toDisconnect,
        )
    }

    private async findDelayedJobsForLobby(lobby: RedisLobby) {
        if (lobby.activeJobId) {
            const job = await this.lobbyQueue.getJob(lobby.activeJobId)
            if (job && (await job.isDelayed())) {
                return [job]
            }
        }

        const delayedJobs = await this.lobbyQueue.getDelayed()
        return delayedJobs.filter((j) => {
            const jobId = j.id ?? j.opts.jobId
            if (
                jobId?.startsWith(`lobby-${lobby.code}-`) ||
                jobId?.startsWith(`publicLobby-${lobby.code}-`) ||
                jobId?.startsWith(`lobby${lobby.code}`)
            ) {
                return true
            }
            return (
                j.data === lobby.code ||
                (typeof j.data === 'object' &&
                    j.data !== null &&
                    (j.data as { lobbyCode?: string }).lobbyCode === lobby.code)
            )
        })
    }

    private canVoteSkip(lobby: RedisLobby, lobbyUser: RedisLobbyUser): boolean {
        if (lobbyUser.role === LobbyUserRole.Spectator) return false
        if (lobbyUser.disconnected || lobbyUser.toDisconnect) return false
        if (
            lobby.status !== LobbyStatuses.PlayingMusic &&
            lobby.status !== LobbyStatuses.AnswerReveal
        ) {
            return false
        }
        if (lobby.status === LobbyStatuses.PlayingMusic && !lobby.allowVoteSkipGuessing) {
            return false
        }
        if (lobby.status === LobbyStatuses.AnswerReveal && !lobby.allowVoteSkipAnswerReveal) {
            return false
        }

        return true
    }

    private async showHintModeGames(
        lobby: RedisLobby,
        lobbyUser: RedisLobbyUser,
        client: AuthenticatedSocket,
        emitToLobby = true,
    ): Promise<void> {
        if (lobby.currentLobbyMusicPosition === null) {
            return
        }
        const lobbyMusic = await this.lobbyStateRepository.getMusic(
            lobby.code,
            lobby.currentLobbyMusicPosition,
        )
        if (lobbyMusic) {
            client.emit('hintModeGames', getHintModeGameNames(lobbyMusic))
            if (emitToLobby) {
                this.server.to(lobby.code).emit('lobbyUser', toLobbyUserDto(lobbyUser))
            }
        }
    }

    public async showHintModeGamesToHintModeUsers(
        lobbyMusic: RedisLobbyMusic,
        lobbyCode: string,
    ): Promise<void> {
        const lobbyUsers = await this.lobbyStateRepository.getUsers(lobbyCode)
        const hintUsers = lobbyUsers.filter((user) => user.hintMode)
        if (hintUsers.length > 0) {
            this.server
                .to(hintUsers.map((lobbyUser) => this.personalRoom(lobbyCode, lobbyUser.userId)))
                .emit('hintModeGames', getHintModeGameNames(lobbyMusic))
        }
    }

    @SubscribeMessage('toggleKeepHintMode')
    async toggleKeepHintMode(
        @ConnectedSocket() client: AuthenticatedSocket,
        @MessageBody() bool: boolean,
    ): Promise<void> {
        const lobbyUser = await this.lobbyUserService.getLobbyUserByUserId(client.user.id)
        if (lobbyUser === null) {
            throw new WsException('Not found')
        }
        const lobby = await this.lobbyStateRepository.getLobby(lobbyUser.lobbyCode)
        if (lobby === null) {
            throw new WsException('Not found')
        }
        if (lobby.hintMode === LobbyHintMode.Disabled) {
            throw new WsException('')
        }
        await this.lobbyStateRepository.updateUser(lobby.code, lobbyUser.userId, {
            keepHintMode: bool,
        })
    }

    afterInit(): void {
        const middle = WSAuthMiddleware(
            this.jwtService,
            this.userService,
            this.lobbyStateRepository,
        )
        this.server.use(middle)
    }

    handleConnection(client: AuthenticatedSocket): void {
        client.on('disconnecting', async (reason) => {
            if (reason === 'server namespace disconnect') {
                return
            }
            if (client.user === undefined) {
                return
            }
            const lobbyUser = await this.lobbyStateRepository.getUserByUserId(client.user.id)
            if (lobbyUser === null) {
                return
            }
            if (lobbyUser.isReconnecting) {
                // don't disconnect if reconnecting
                return
            }
            await this.lobbyStateRepository.updateUser(lobbyUser.lobbyCode, client.user.id, {
                toDisconnect: true,
            })
            await this.lobbyQueue.add(
                'disconnectUser',
                { lobbyCode: lobbyUser.lobbyCode, userId: client.user.id },
                {
                    delay: 30 * 1000, // 30 seconds
                    jobId: `disconnect-${lobbyUser.lobbyCode}-${client.user.id}`,
                },
            )
        })
    }

    async sendUpdateToRoom(code: string): Promise<void> {
        const lobby = await this.lobbyStateRepository.getLobby(code)
        if (!lobby) return
        const musicCount = await this.lobbyStateRepository.countMusics(code)
        this.server.to(lobby.code).emit('lobby', toLobbyDto(lobby, musicCount))
    }

    sendLobbyError(lobbyCode: string, message: string): void {
        this.server.to(lobbyCode).emit('error', message)
    }

    sendCurrentLobbyMusicToLoad(lobbyCode: string): void {
        this.server.to(lobbyCode).emit('currentRoundBufferReady')
    }

    playMusic(lobbyMusic: RedisLobbyMusic, client?: AuthenticatedSocket): void {
        if (client) {
            const musicFinishesIn =
                lobbyMusic.musicFinishPlayingAt !== null
                    ? dayjs(lobbyMusic.musicFinishPlayingAt).diff(dayjs(), 'seconds')
                    : 0
            client.emit('currentLobbyMusic', {
                contributeToMissingData: lobbyMusic.contributeToMissingData,
                musicFinishesIn,
            })
        } else {
            this.server.to(lobbyMusic.lobbyCode).emit('currentLobbyMusic', {
                contributeToMissingData: lobbyMusic.contributeToMissingData,
            })
        }
    }

    sendLobbyClosed(lobbyCode: string): void {
        this.server.in(lobbyCode).disconnectSockets()
    }

    sendLobbyStartBuffer(lobbyCode: string): void {
        this.server.to(lobbyCode).emit('lobbyStartBuffer')
    }

    sendLobbyBufferEnd(lobbyCode: string): void {
        this.server.to(lobbyCode).emit('lobbyBufferEnd')
    }

    async sendLobbyUsers(
        lobbyCode: string,
        lobbyUsers?: RedisLobbyUser[],
        client?: AuthenticatedSocket,
    ): Promise<void> {
        const users = lobbyUsers ?? (await this.lobbyStateRepository.getUsers(lobbyCode))
        const receiver = client ?? this.server.to(lobbyCode)
        receiver.emit(
            'lobbyUsers',
            users.map((user) => toLobbyUserDto(user)),
        )
    }

    sendAnswer(lobbyMusic: RedisLobbyMusic, client?: AuthenticatedSocket): void {
        const data = toLobbyAnswerDto(lobbyMusic)
        if (client) {
            client.emit('lobbyAnswer', data)
        } else {
            this.server.to(lobbyMusic.lobbyCode).emit('lobbyAnswer', data)
        }
    }

    sendLobbyReset(lobby: RedisLobby, musicCount = 0): void {
        this.server.to(lobby.code).emit('lobbyReset', toLobbyDto(lobby, musicCount))
    }

    sendLobbyToast(lobbyCode: string, message: string): void {
        this.server.to(lobbyCode).emit('lobbyToast', message)
    }

    sendLobbyLoadProgress(lobbyCode: string, message: number | string | undefined): void {
        this.server.to(lobbyCode).emit('lobbyLoadProgress', message)
    }

    async sendResultData(lobbyCode: string, client?: AuthenticatedSocket): Promise<void> {
        const patreons = await this.oAuthPatreonRepository.find({
            relations: { user: true },
            where: { currentlyEntitledTiers: Not('') },
            order: { campaignLifetimeSupportCents: 'DESC' },
        })

        const databaseContributors = await this.gameToMusicRepository
            .createQueryBuilder('gtm')
            .select('user.username', 'username')
            .addSelect('count(gtm.id)', 'contributions')
            .innerJoin('gtm.addedBy', 'user')
            .groupBy('user.username')
            .orderBy('contributions', 'DESC')
            .getRawMany<{ username: string }>()

        // SELECT count(*), addedById, username FROM vgmq.game_to_music join vgmq.user on user.id = addedById group by addedById;
        const data = {
            patreons: patreons.map((patreon) => patreon.user.username),
            databaseContributors: databaseContributors.map((contributor) => contributor.username),
        }

        const receiver = client ?? this.server.to(lobbyCode)
        receiver.emit('result', data)
    }
}
