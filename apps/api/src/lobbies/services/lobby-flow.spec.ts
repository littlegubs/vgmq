import { JwtService } from '@nestjs/jwt'
import { Queue } from 'bullmq'
import type { Request } from 'express'

import { ReportsRetentionService } from '../../admin/reports-retention.service'
import { ReportsController } from '../../admin/reports.controller'
import { GameToMusicsRepository } from '../../games/repositories/game-to-musics.repository'
import { OauthPatreonRepository } from '../../oauth/oauth-patreon.repository'
import { Role } from '../../users/role.enum'
import type { User } from '../../users/user.types'
import { UsersRepository } from '../../users/users.repository'
import { UsersService } from '../../users/users.service'
import { LobbyEmitterService } from '../lobby-emitter.service'
import { LobbyReport, LobbyReportMessage, ReportStatus } from '../lobby-report.types'
import { LobbyReportsRepository } from '../lobby-reports.repository'
import { LobbyGateway } from '../lobby.gateway'
import {
    LobbyDifficulties,
    LobbyGameModes,
    LobbyHintMode,
    LobbyStatuses,
    LobbyUserRole,
    RedisLobby,
    RedisLobbyUser,
} from '../redis/lobby-redis.types'
import { LobbyStateRepository } from '../redis/lobby-state.repository'
import { AuthenticatedSocket } from '../socket-middleware'
import { LobbyMusicLoaderService } from './lobby-music-loader.service'
import { LobbyStatService } from './lobby-stat.service'
import { LobbyUserService } from './lobby-user.service'

function makeLobby(overrides: Partial<RedisLobby> = {}): RedisLobby {
    return {
        code: 'ABCD',
        sessionId: 777,
        name: 'Test',
        password: null,
        status: LobbyStatuses.PlayingMusic,
        guessTime: 20,
        musicNumber: 5,
        allowDuplicates: false,
        playMusicOnAnswerReveal: true,
        customDifficulty: false,
        minDifficulty: 0,
        maxDifficulty: 100,
        allowContributeToMissingData: true,
        showCorrectAnswersDuringGuessTime: false,
        custom: true,
        loopsWithNoUsers: 0,
        playedMusics: 5,
        difficulty: [LobbyDifficulties.Easy],
        gameMode: LobbyGameModes.Standard,
        premium: false,
        filterByYear: false,
        filterMinYear: 0,
        filterMaxYear: 0,
        allowCollectionAnswer: false,
        limitAllCollectionsTo: 0,
        allowVoteSkipGuessing: true,
        allowVoteSkipAnswerReveal: true,
        voteSkip: 0,
        isPaused: false,
        pausedJobName: null,
        pausedJobRemainingDelay: null,
        pausedJobData: null,
        activeJobId: 'lobby-ABCD-revealAnswer-1-1-100',
        gameSeq: 1,
        hintMode: LobbyHintMode.Allowed,
        currentLobbyMusicPosition: 1,
        collectionFilters: [],
        genreFilters: [],
        themeFilters: [],
        bannedUserIds: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        rev: 1,
        ...overrides,
    }
}

function makeUser(overrides: Partial<RedisLobbyUser> = {}): RedisLobbyUser {
    return {
        userId: 1,
        lobbyCode: 'ABCD',
        username: 'hostUser',
        premium: false,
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
        lastAnswerAt: '2026-01-01T00:00:00.000Z',
        voteSkip: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        rev: 1,
        ...overrides,
    }
}

describe('Phase 3.1 Lobby Flows & Moderation', () => {
    describe('LobbyUserService', () => {
        it('transfers Host to a connected player when the host disconnects', async () => {
            const lobby = makeLobby()
            const leavingHost = makeUser({ userId: 1, role: LobbyUserRole.Host })
            const player2 = makeUser({ userId: 2, username: 'p2', role: LobbyUserRole.Player })
            const spectator = makeUser({
                userId: 3,
                username: 'spec',
                role: LobbyUserRole.Spectator,
            })

            const stateRepo = {
                getLobby: vi.fn().mockResolvedValue(lobby),
                getUsers: vi.fn().mockResolvedValue([player2, spectator]),
                updateUser: vi.fn().mockResolvedValue({ ...player2, role: LobbyUserRole.Host }),
            } as unknown as LobbyStateRepository

            const lobbyEmitter = {
                sendLobbyUsers: vi.fn().mockResolvedValue(undefined),
                sendUpdateToRoom: vi.fn().mockResolvedValue(undefined),
                emitChat: vi.fn(),
                sendLobbyClosed: vi.fn(),
                disconnectUser: vi.fn(),
            } as unknown as LobbyEmitterService

            const service = new LobbyUserService(
                stateRepo,
                {} as LobbyStatService,
                { getJobs: vi.fn().mockResolvedValue([]) } as unknown as Queue,
                {} as LobbyReportsRepository,
                lobbyEmitter,
            )

            await service.handlePlayerDisconnected(leavingHost)

            expect(stateRepo.updateUser).toHaveBeenCalledWith('ABCD', 2, {
                role: LobbyUserRole.Host,
            })
            expect(lobbyEmitter.sendLobbyClosed).not.toHaveBeenCalled()
            expect(lobbyEmitter.sendLobbyUsers).toHaveBeenCalled()
        })

        it('destroys custom lobby, snapshots pending reports, cleans clips/stats/chat when last host leaves', async () => {
            const lobby = makeLobby({ sessionId: 777, premium: true })
            const leavingHost = makeUser({ userId: 1, role: LobbyUserRole.Host, premium: true })
            const sampleMessages: LobbyReportMessage[] = [
                {
                    id: 'm1',
                    content: 'bad words',
                    user: { id: 9, username: 'troll' },
                    createdAt: '2026-01-01T00:00:00.000Z',
                },
            ]
            const pendingReport = {
                id: 10,
                lobbyId: 777,
                status: ReportStatus.Pending,
                messages: [],
            }

            const fakeJob = {
                id: 'lobby:ABCD:revealAnswer:1',
                data: { lobbyCode: 'ABCD' },
                remove: vi.fn().mockResolvedValue(undefined),
            }

            const stateRepo = {
                getLobby: vi.fn().mockResolvedValue(lobby),
                getUsers: vi.fn().mockResolvedValue([]),
                updateLobby: vi.fn().mockResolvedValue({ ...lobby, premium: false }),
                getMessages: vi.fn().mockResolvedValue(sampleMessages),
                deleteLobby: vi.fn().mockResolvedValue({
                    clipPaths: ['clip-1.mp3'],
                    sessionId: 777,
                    userIds: [],
                }),
                deleteClips: vi.fn().mockResolvedValue(undefined),
                deleteMessages: vi.fn().mockResolvedValue(undefined),
            } as unknown as LobbyStateRepository

            const statService = {
                deleteLobbyStatsKeys: vi.fn().mockResolvedValue(undefined),
            } as unknown as LobbyStatService

            const reportRepo = {
                findPendingByLobbyId: vi.fn().mockResolvedValue([pendingReport]),
                updateMessages: vi.fn().mockResolvedValue(undefined),
            } as unknown as LobbyReportsRepository

            const lobbyEmitter = {
                sendUpdateToRoom: vi.fn().mockResolvedValue(undefined),
                emitChat: vi.fn(),
                sendLobbyClosed: vi.fn(),
                sendLobbyUsers: vi.fn().mockResolvedValue(undefined),
                disconnectUser: vi.fn(),
            } as unknown as LobbyEmitterService

            const service = new LobbyUserService(
                stateRepo,
                statService,
                { getJobs: vi.fn().mockResolvedValue([fakeJob]) } as unknown as Queue,
                reportRepo,
                lobbyEmitter,
            )

            await service.handlePlayerDisconnected(leavingHost)

            expect(fakeJob.remove).toHaveBeenCalledTimes(1)
            expect(reportRepo.updateMessages).toHaveBeenCalledWith(10, sampleMessages)
            expect(stateRepo.deleteLobby).toHaveBeenCalledWith('ABCD')
            expect(stateRepo.deleteClips).toHaveBeenCalledWith(['clip-1.mp3'])
            expect(statService.deleteLobbyStatsKeys).toHaveBeenCalledWith('ABCD')
            expect(stateRepo.deleteMessages).toHaveBeenCalledWith(777)
            expect(lobbyEmitter.sendLobbyClosed).toHaveBeenCalledWith('ABCD')
        })

        it('unlocks lobby premium when a premium user joins', async () => {
            let lobby = makeLobby({ premium: false })
            const stateRepo = {
                updateLobby: vi.fn(
                    async (_code: string, updater: (l: RedisLobby) => RedisLobby) => {
                        lobby = updater(lobby)
                        return lobby
                    },
                ),
            } as unknown as LobbyStateRepository
            const lobbyEmitter = {
                sendUpdateToRoom: vi.fn().mockResolvedValue(undefined),
                emitChat: vi.fn(),
            } as unknown as LobbyEmitterService

            const service = new LobbyUserService(
                stateRepo,
                {} as LobbyStatService,
                {} as Queue,
                {} as LobbyReportsRepository,
                lobbyEmitter,
            )

            await service.handleUserJoinedPremium('ABCD', { username: 'vip', premium: true })
            expect(lobby.premium).toBe(true)
            expect(lobbyEmitter.emitChat).toHaveBeenCalledWith(
                'ABCD',
                null,
                'Lobby premium features unlocked by vip',
            )
            expect(lobbyEmitter.sendUpdateToRoom).toHaveBeenCalledWith('ABCD')
        })

        it('evicts AFK users older than 90 minutes, disconnects their socket, and keeps active users', async () => {
            const lobby = makeLobby({ custom: false })
            const staleAt = new Date(Date.now() - 95 * 60 * 1000).toISOString()
            const freshAt = new Date(Date.now() - 10 * 60 * 1000).toISOString()
            const afkUser = makeUser({
                userId: 10,
                username: 'afkPlayer',
                role: LobbyUserRole.Player,
                lastAnswerAt: staleAt,
            })
            const activeUser = makeUser({
                userId: 20,
                username: 'activePlayer',
                role: LobbyUserRole.Player,
                lastAnswerAt: freshAt,
            })

            const stateRepo = {
                getAllLobbies: vi.fn().mockResolvedValue([lobby]),
                getLobby: vi.fn().mockResolvedValue(lobby),
                getUsers: vi
                    .fn()
                    .mockResolvedValueOnce([afkUser, activeUser])
                    .mockResolvedValueOnce([activeUser]),
                removeUser: vi.fn().mockResolvedValue(undefined),
            } as unknown as LobbyStateRepository

            const lobbyEmitter = {
                sendLobbyUsers: vi.fn().mockResolvedValue(undefined),
                sendUpdateToRoom: vi.fn().mockResolvedValue(undefined),
                emitChat: vi.fn(),
                sendLobbyClosed: vi.fn(),
                disconnectUser: vi.fn(),
            } as unknown as LobbyEmitterService

            const service = new LobbyUserService(
                stateRepo,
                {} as LobbyStatService,
                {} as Queue,
                {} as LobbyReportsRepository,
                lobbyEmitter,
            )

            await service.checkIfUserIsAFK()

            expect(stateRepo.removeUser).toHaveBeenCalledTimes(1)
            expect(stateRepo.removeUser).toHaveBeenCalledWith('ABCD', 10)
            expect(lobbyEmitter.disconnectUser).toHaveBeenCalledTimes(1)
            expect(lobbyEmitter.disconnectUser).toHaveBeenCalledWith('ABCD', 10)
            expect(lobbyEmitter.sendLobbyUsers).toHaveBeenCalledWith('ABCD', [activeUser])
        })
    })

    describe('LobbyGateway.voteSkip denominator', () => {
        it('counts only connected non-spectator players toward voteSkip majority', async () => {
            let lobby = makeLobby()
            const users = new Map<number, RedisLobbyUser>([
                [1, makeUser({ userId: 1, role: LobbyUserRole.Host, voteSkip: false })],
                [
                    2,
                    makeUser({
                        userId: 2,
                        username: 'p2',
                        role: LobbyUserRole.Player,
                        voteSkip: false,
                    }),
                ],
                [
                    3,
                    makeUser({
                        userId: 3,
                        username: 'spec',
                        role: LobbyUserRole.Spectator,
                        voteSkip: false,
                    }),
                ],
                [
                    4,
                    makeUser({
                        userId: 4,
                        username: 'dc',
                        role: LobbyUserRole.Player,
                        disconnected: true,
                        voteSkip: false,
                    }),
                ],
            ])

            const delayedJob = {
                id: lobby.activeJobId!,
                name: 'revealAnswer',
                data: { lobbyCode: 'ABCD', gameSeq: 1 },
                isDelayed: vi.fn().mockResolvedValue(true),
                remove: vi.fn().mockResolvedValue(undefined),
            }

            const stateRepo = {
                getLobby: vi.fn(async () => lobby),
                getUsers: vi.fn(async () => [...users.values()]),
                countMusics: vi.fn().mockResolvedValue(5),
                updateUser: vi.fn(
                    async (_c: string, uid: number, patch: Partial<RedisLobbyUser>) => {
                        const updated = { ...users.get(uid)!, ...patch }
                        users.set(uid, updated)
                        return updated
                    },
                ),
                updateAllUsers: vi.fn(
                    async (_c: string, mapper: (u: RedisLobbyUser) => RedisLobbyUser | null) => {
                        for (const [uid, u] of users.entries()) {
                            const mapped = mapper(u)
                            if (mapped) users.set(uid, mapped)
                        }
                        return [...users.values()]
                    },
                ),
                updateLobby: vi.fn(async (_c: string, updater: (l: RedisLobby) => RedisLobby) => {
                    lobby = updater(lobby)
                    return lobby
                }),
                withVoteSkipLock: vi.fn(async (_c: string, fn: () => Promise<void>) => ({
                    acquired: true,
                    result: await fn(),
                })),
            } as unknown as LobbyStateRepository

            const lobbyQueue = {
                getJob: vi.fn().mockResolvedValue(delayedJob),
                add: vi.fn().mockResolvedValue(undefined),
            } as unknown as Queue

            const gateway = new LobbyGateway(
                stateRepo,
                lobbyQueue,
                {} as LobbyMusicLoaderService,
                {
                    getLobbyUserByUserId: vi.fn(async (uid: number) => users.get(uid) ?? null),
                } as unknown as LobbyUserService,
                {} as JwtService,
                {} as UsersService,
                {} as LobbyStatService,
                {} as OauthPatreonRepository,
                {} as GameToMusicsRepository,
            )
            gateway.server = {
                to: vi.fn().mockReturnValue({ emit: vi.fn() }),
            } as never

            await gateway.voteSkip({ user: { id: 1 } } as AuthenticatedSocket)
            expect(lobbyQueue.add).not.toHaveBeenCalled()
            expect(lobby.voteSkip).toBe(1)

            await gateway.voteSkip({ user: { id: 2 } } as AuthenticatedSocket)
            expect(delayedJob.remove).toHaveBeenCalledTimes(1)
            expect(lobbyQueue.add).toHaveBeenCalledWith(
                'revealAnswer',
                { lobbyCode: 'ABCD', skipped: true, gameSeq: 1 },
                expect.objectContaining({
                    jobId: expect.stringContaining('lobby-ABCD-revealAnswerSkipped-'),
                }),
            )
            expect(lobby.voteSkip).toBe(0)
        })
    })

    describe('ReportsController & ReportsRetentionService (Option B + GDPR)', () => {
        it('getReportMessages returns newer Redis messages while pending and stored snapshot after close', async () => {
            const snapshotMsg: LobbyReportMessage = {
                id: '1',
                content: 'first',
                user: { id: 2, username: 'bad' },
                createdAt: '2026-01-01T00:00:00.000Z',
            }
            const liveMsg: LobbyReportMessage = {
                id: '2',
                content: 'second',
                user: { id: 2, username: 'bad' },
                createdAt: '2026-01-01T00:01:00.000Z',
            }

            const report = {
                id: 5,
                lobbyId: 777,
                reporterId: 1,
                reportedId: 2,
                updatedById: null,
                status: ReportStatus.Pending,
                messages: [snapshotMsg],
                createdAt: new Date(),
                updatedAt: new Date(),
            } as LobbyReport

            const controller = new ReportsController(
                {
                    findById: vi.fn().mockResolvedValue(report),
                } as unknown as LobbyReportsRepository,
                {} as UsersRepository,
                {
                    getMessages: vi.fn().mockResolvedValue([snapshotMsg, liveMsg]),
                } as unknown as LobbyStateRepository,
            )

            const pendingMessages = await controller.getReportMessages(5)
            expect(pendingMessages).toEqual([snapshotMsg, liveMsg])

            report.status = ReportStatus.Banned
            const bannedMessages = await controller.getReportMessages(5)
            expect(bannedMessages).toEqual([snapshotMsg])
        })

        it('denyReport clears messages while banUser keeps messages intact', async () => {
            const admin = { id: 1, roles: [Role.SuperAdmin] } as User
            const reported = { id: 2, roles: [Role.User], username: 'troll' } as User

            const denyReportObj = {
                id: 1,
                lobbyId: 100,
                reporterId: 3,
                reportedId: 2,
                updatedById: null,
                status: ReportStatus.Pending,
                messages: [
                    {
                        id: '1',
                        content: 'hi',
                        user: { id: 2, username: 'troll' },
                        createdAt: '2026-01-01',
                    },
                ],
                createdAt: new Date(),
                updatedAt: new Date(),
            } as LobbyReport

            const banReportObj = {
                id: 2,
                lobbyId: 200,
                reporterId: 3,
                reportedId: 2,
                updatedById: null,
                status: ReportStatus.Pending,
                messages: [
                    {
                        id: '2',
                        content: 'slur',
                        user: { id: 2, username: 'troll' },
                        createdAt: '2026-01-01',
                    },
                ],
                createdAt: new Date(),
                updatedAt: new Date(),
            } as LobbyReport

            const updateMock = vi.fn().mockResolvedValue(undefined)
            const reportRepo = {
                findById: vi
                    .fn()
                    .mockResolvedValueOnce(denyReportObj)
                    .mockResolvedValueOnce(banReportObj),
                update: updateMock,
            } as unknown as LobbyReportsRepository

            const banUserMock = vi.fn().mockResolvedValue(undefined)
            const userRepo = {
                findById: vi.fn().mockResolvedValue(reported),
                banUser: banUserMock,
            } as unknown as UsersRepository

            const controller = new ReportsController(
                reportRepo,
                userRepo,
                {} as LobbyStateRepository,
            )

            await controller.denyReport(1, { user: admin } as unknown as Request)
            expect(updateMock).toHaveBeenNthCalledWith(1, 1, {
                status: ReportStatus.Denied,
                updatedById: 1,
                messages: null,
            })

            await controller.banUser(2, { user: admin } as unknown as Request)
            expect(banUserMock).toHaveBeenCalledWith(2, {
                banReason: 'Banned from report in lobby 200',
                bannedById: 1,
            })
            expect(updateMock).toHaveBeenNthCalledWith(2, 2, {
                status: ReportStatus.Banned,
                updatedById: 1,
            })
        })

        it('ReportsRetentionService purges messages on handled reports older than 365 days', async () => {
            const purgeExpiredHandledMessages = vi.fn().mockResolvedValue(3)
            const reportRepo = {
                purgeExpiredHandledMessages,
            } as unknown as LobbyReportsRepository

            const service = new ReportsRetentionService(reportRepo)
            await service.purgeExpiredReportMessages()

            expect(purgeExpiredHandledMessages).toHaveBeenCalledWith(expect.any(Date))
        })
    })
})
