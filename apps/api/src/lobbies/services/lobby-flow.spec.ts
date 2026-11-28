import { JwtService } from '@nestjs/jwt'
import { Queue } from 'bullmq'
import type { Request } from 'express'
import { Repository } from 'typeorm'

import { ReportsRetentionService } from '../../admin/reports-retention.service'
import { ReportsController } from '../../admin/reports.controller'
import { GameToMusic } from '../../games/entity/game-to-music.entity'
import { OauthPatreon } from '../../oauth/entities/oauth-patreon.entity'
import { Role } from '../../users/role.enum'
import { User } from '../../users/user.entity'
import { UsersService } from '../../users/users.service'
import { LobbyReport, LobbyReportMessage, ReportStatus } from '../entities/lobby-report.entity'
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
import { LobbyService } from './lobby.service'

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

            const lobbyGateway = {
                sendLobbyUsers: vi.fn().mockResolvedValue(undefined),
                sendUpdateToRoom: vi.fn().mockResolvedValue(undefined),
                emitChat: vi.fn(),
                sendLobbyClosed: vi.fn(),
            } as unknown as LobbyGateway

            const lobbyService = {
                broadcastLobbyList: vi.fn().mockResolvedValue(undefined),
            } as unknown as LobbyService

            const service = new LobbyUserService(
                stateRepo,
                {} as LobbyStatService,
                { getJobs: vi.fn().mockResolvedValue([]) } as unknown as Queue,
                {} as Repository<LobbyReport>,
                lobbyGateway,
                lobbyService,
            )

            await service.handlePlayerDisconnected(leavingHost)

            expect(stateRepo.updateUser).toHaveBeenCalledWith('ABCD', 2, {
                role: LobbyUserRole.Host,
            })
            expect(lobbyGateway.sendLobbyClosed).not.toHaveBeenCalled()
            expect(lobbyGateway.sendLobbyUsers).toHaveBeenCalled()
            expect(lobbyService.broadcastLobbyList).toHaveBeenCalled()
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
                find: vi.fn().mockResolvedValue([pendingReport]),
                save: vi.fn().mockResolvedValue(pendingReport),
            } as unknown as Repository<LobbyReport>

            const lobbyGateway = {
                sendUpdateToRoom: vi.fn().mockResolvedValue(undefined),
                emitChat: vi.fn(),
                sendLobbyClosed: vi.fn(),
            } as unknown as LobbyGateway

            const lobbyService = {
                broadcastLobbyList: vi.fn().mockResolvedValue(undefined),
            } as unknown as LobbyService

            const service = new LobbyUserService(
                stateRepo,
                statService,
                { getJobs: vi.fn().mockResolvedValue([fakeJob]) } as unknown as Queue,
                reportRepo,
                lobbyGateway,
                lobbyService,
            )

            await service.handlePlayerDisconnected(leavingHost)

            expect(fakeJob.remove).toHaveBeenCalledTimes(1)
            expect(reportRepo.save).toHaveBeenCalledWith(
                expect.objectContaining({ id: 10, messages: sampleMessages }),
            )
            expect(stateRepo.deleteLobby).toHaveBeenCalledWith('ABCD')
            expect(stateRepo.deleteClips).toHaveBeenCalledWith(['clip-1.mp3'])
            expect(statService.deleteLobbyStatsKeys).toHaveBeenCalledWith('ABCD')
            expect(stateRepo.deleteMessages).toHaveBeenCalledWith(777)
            expect(lobbyGateway.sendLobbyClosed).toHaveBeenCalledWith('ABCD')
            expect(lobbyService.broadcastLobbyList).toHaveBeenCalled()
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
            const lobbyGateway = {
                sendUpdateToRoom: vi.fn().mockResolvedValue(undefined),
                emitChat: vi.fn(),
            } as unknown as LobbyGateway
            const lobbyService = {
                broadcastLobbyList: vi.fn().mockResolvedValue(undefined),
            } as unknown as LobbyService

            const service = new LobbyUserService(
                stateRepo,
                {} as LobbyStatService,
                {} as Queue,
                {} as Repository<LobbyReport>,
                lobbyGateway,
                lobbyService,
            )

            await service.handleUserJoinedPremium('ABCD', { username: 'vip', premium: true })
            expect(lobby.premium).toBe(true)
            expect(lobbyGateway.emitChat).toHaveBeenCalledWith(
                'ABCD',
                null,
                'Lobby premium features unlocked by vip',
            )
            expect(lobbyService.broadcastLobbyList).toHaveBeenCalled()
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
                {} as LobbyService,
                {} as JwtService,
                {} as UsersService,
                {} as LobbyStatService,
                {} as Repository<OauthPatreon>,
                {} as Repository<GameToMusic>,
            )
            gateway.server = {
                to: vi.fn().mockReturnValue({ emit: vi.fn() }),
            } as never

            // 1 of 2 active players votes -> 1 <= 2/2 -> does NOT skip even though 2 total users are connected
            await gateway.voteSkip({ user: { id: 1 } } as AuthenticatedSocket)
            expect(lobbyQueue.add).not.toHaveBeenCalled()
            expect(lobby.voteSkip).toBe(1)

            // 2 of 2 active players votes -> 2 > 1 -> triggers skip despite spectator & disconnected player!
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
                status: ReportStatus.Pending,
                messages: [snapshotMsg],
            } as LobbyReport

            const controller = new ReportsController(
                {
                    findOneBy: vi.fn().mockResolvedValue(report),
                } as unknown as Repository<LobbyReport>,
                {} as Repository<User>,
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
            const savedReports: LobbyReport[] = []

            const denyReportObj = {
                id: 1,
                lobbyId: 100,
                status: ReportStatus.Pending,
                messages: [
                    {
                        id: '1',
                        content: 'hi',
                        user: { id: 2, username: 'troll' },
                        createdAt: '2026-01-01',
                    },
                ],
            } as LobbyReport

            const banReportObj = {
                id: 2,
                lobbyId: 200,
                status: ReportStatus.Pending,
                reported,
                messages: [
                    {
                        id: '2',
                        content: 'slur',
                        user: { id: 2, username: 'troll' },
                        createdAt: '2026-01-01',
                    },
                ],
            } as LobbyReport

            const reportRepo = {
                findOneBy: vi.fn().mockResolvedValue(denyReportObj),
                findOne: vi.fn().mockResolvedValue(banReportObj),
                save: vi.fn(async (r: LobbyReport) => {
                    savedReports.push({ ...r })
                    return r
                }),
            } as unknown as Repository<LobbyReport>

            const userRepo = {
                findOneBy: vi.fn().mockResolvedValue(reported),
                save: vi.fn().mockResolvedValue(reported),
            } as unknown as Repository<User>

            const controller = new ReportsController(
                reportRepo,
                userRepo,
                {} as LobbyStateRepository,
            )

            await controller.denyReport(1, { user: admin } as unknown as Request)
            expect(savedReports[0]?.status).toBe(ReportStatus.Denied)
            expect(savedReports[0]?.messages).toBeNull()

            await controller.banUser(2, { user: admin } as unknown as Request)
            expect(savedReports[1]?.status).toBe(ReportStatus.Banned)
            expect(savedReports[1]?.messages).toHaveLength(1)
            expect(userRepo.save).toHaveBeenCalledWith(
                expect.objectContaining({ id: 2, enabled: false }),
            )
        })

        it('ReportsRetentionService purges messages on handled reports older than 365 days', async () => {
            const execute = vi.fn().mockResolvedValue({ affected: 3 })
            const qb = {
                update: vi.fn().mockReturnThis(),
                set: vi.fn().mockReturnThis(),
                where: vi.fn().mockReturnThis(),
                andWhere: vi.fn().mockReturnThis(),
                execute,
            }
            const reportRepo = {
                createQueryBuilder: vi.fn().mockReturnValue(qb),
            } as unknown as Repository<LobbyReport>

            const service = new ReportsRetentionService(reportRepo)
            await service.purgeExpiredReportMessages()

            expect(qb.set).toHaveBeenCalledWith({ messages: null })
            expect(qb.where).toHaveBeenCalledWith('status IN (:...statuses)', {
                statuses: [ReportStatus.Banned, ReportStatus.Denied],
            })
            expect(qb.andWhere).toHaveBeenCalledWith('messages IS NOT NULL')
            expect(qb.andWhere).toHaveBeenCalledWith('updatedAt < :cutoff', {
                cutoff: expect.any(Date),
            })
            expect(execute).toHaveBeenCalledTimes(1)
        })
    })
})
