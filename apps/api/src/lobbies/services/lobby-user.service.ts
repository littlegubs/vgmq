import { InjectQueue } from '@nestjs/bullmq'
import { forwardRef, Inject, Injectable, Logger } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'
import { InjectRepository } from '@nestjs/typeorm'
import { Queue } from 'bullmq'
import dayjs from 'dayjs'
import { Repository } from 'typeorm'

import { LobbyReport, ReportStatus } from '../entities/lobby-report.entity'
import { LobbyGateway } from '../lobby.gateway'
import { LobbyUserRole, LobbyUserStatus, RedisLobbyUser } from '../redis/lobby-redis.types'
import { LobbyStateRepository } from '../redis/lobby-state.repository'
import { LobbyStatService } from './lobby-stat.service'
import { LobbyService } from './lobby.service'

@Injectable()
export class LobbyUserService {
    constructor(
        private readonly lobbyStateRepository: LobbyStateRepository,
        private readonly lobbyStatService: LobbyStatService,
        @InjectQueue('lobby') private readonly lobbyQueue: Queue,
        @InjectRepository(LobbyReport)
        private readonly lobbyReportRepository: Repository<LobbyReport>,
        @Inject(forwardRef(() => LobbyGateway))
        private readonly lobbyGateway: LobbyGateway,
        @Inject(forwardRef(() => LobbyService))
        private readonly lobbyService: LobbyService,
    ) {}
    private readonly logger = new Logger(LobbyUserService.name)

    async areAllUsersReadyToPlay(lobbyCode: string): Promise<boolean> {
        const users = await this.lobbyStateRepository.getUsers(lobbyCode)
        const activePlayers = users.filter(
            (user) => !user.disconnected && user.role !== LobbyUserRole.Spectator,
        )

        return activePlayers.every((user) => user.status === LobbyUserStatus.ReadyToPlayMusic)
    }

    getLobbyUserByUserId(userId: number): Promise<RedisLobbyUser | null> {
        return this.lobbyStateRepository.getUserByUserId(userId)
    }

    getLobbyUserByUsername(username: string, lobbyCode?: string): Promise<RedisLobbyUser | null> {
        return this.lobbyStateRepository.getUserByUsername(username, lobbyCode)
    }

    async getLobbyHostByUserId(userId: number): Promise<RedisLobbyUser | null> {
        const lobbyUser = await this.lobbyStateRepository.getUserByUserId(userId)
        if (!lobbyUser || lobbyUser.role !== LobbyUserRole.Host) {
            return null
        }
        return lobbyUser
    }

    async handleUserJoinedPremium(
        lobbyCode: string,
        user: { username: string; premium: boolean },
    ): Promise<void> {
        if (!user.premium) {
            return
        }

        let unlocked = false
        await this.lobbyStateRepository.updateLobby(lobbyCode, (current) => {
            if (current.premium) {
                unlocked = false
                return current
            }
            unlocked = true
            return { ...current, premium: true }
        })

        if (unlocked) {
            await this.lobbyGateway.sendUpdateToRoom(lobbyCode)
            this.lobbyGateway.emitChat(
                lobbyCode,
                null,
                `Lobby premium features unlocked by ${user.username}`,
            )
            await this.lobbyService.broadcastLobbyList()
        }
    }

    async snapshotPendingReportsBeforeClose(sessionId: number): Promise<void> {
        const pendingReports = await this.lobbyReportRepository.find({
            where: {
                lobbyId: sessionId,
                status: ReportStatus.Pending,
            },
        })
        if (pendingReports.length === 0) {
            return
        }

        const messages = await this.lobbyStateRepository.getMessages(sessionId)
        for (const report of pendingReports) {
            report.messages = messages
            await this.lobbyReportRepository.save(report)
        }
    }

    async removeLobbyJobs(lobbyCode: string): Promise<void> {
        const jobs = await this.lobbyQueue.getJobs(['waiting', 'delayed', 'prioritized'])
        const matchingJobs = jobs.filter((job) => this.jobMatchesLobby(job, lobbyCode))

        await Promise.all(
            matchingJobs.map((job) =>
                job.remove().catch((err: unknown) => {
                    this.logger.debug(`Could not remove job ${job.id}: ${String(err)}`)
                }),
            ),
        )
    }

    private jobMatchesLobby(job: { id?: string; data: unknown }, lobbyCode: string): boolean {
        if (
            job.id?.startsWith(`lobby-${lobbyCode}-`) ||
            job.id?.startsWith(`publicLobby-${lobbyCode}-`) ||
            job.id?.startsWith(`lobby${lobbyCode}`) ||
            job.id?.startsWith(`disconnect-${lobbyCode}-`) ||
            job.id?.startsWith(`disconnect-now-${lobbyCode}-`)
        ) {
            return true
        }
        if (job.data === lobbyCode) {
            return true
        }
        if (typeof job.data === 'object' && job.data !== null) {
            return (job.data as { lobbyCode?: string }).lobbyCode === lobbyCode
        }
        return false
    }

    async destroyLobby(code: string): Promise<void> {
        await this.removeLobbyJobs(code)
        const existing = await this.lobbyStateRepository.getLobby(code)
        if (existing) {
            await this.snapshotPendingReportsBeforeClose(existing.sessionId)
        }

        const { clipPaths, sessionId } = await this.lobbyStateRepository.deleteLobby(code)
        await this.lobbyStateRepository.deleteClips(clipPaths)
        await this.lobbyStatService.deleteLobbyStatsKeys(code)
        if (sessionId !== null) {
            await this.lobbyStateRepository.deleteMessages(sessionId)
        }
        this.lobbyGateway.sendLobbyClosed(code)
        await this.lobbyService.broadcastLobbyList()
    }

    @Cron(CronExpression.EVERY_HOUR)
    async checkIfUserIsAFK(): Promise<void> {
        const cutoff = dayjs().subtract(90, 'minute')
        const lobbies = await this.lobbyStateRepository.getAllLobbies()

        for (const lobby of lobbies) {
            const users = await this.lobbyStateRepository.getUsers(lobby.code)
            for (const lobbyUser of users) {
                if (lobbyUser.lastAnswerAt && dayjs(lobbyUser.lastAnswerAt).isBefore(cutoff)) {
                    await this.lobbyStateRepository.removeUser(lobby.code, lobbyUser.userId)
                    await this.handlePlayerDisconnected(lobbyUser)
                }
            }
        }
    }

    async handlePlayerDisconnected(lobbyUser: RedisLobbyUser): Promise<void> {
        const lobby = await this.lobbyStateRepository.getLobby(lobbyUser.lobbyCode)
        if (!lobby) {
            this.logger.warn(
                `Lobby ${lobbyUser.lobbyCode} not found for disconnecting user ${lobbyUser.userId}`,
            )
            return
        }

        let lobbyUsers = await this.lobbyStateRepository.getUsers(lobby.code)

        if (lobby.premium && !lobbyUsers.some((user) => user.premium)) {
            await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
                ...current,
                premium: false,
            }))
            await this.lobbyGateway.sendUpdateToRoom(lobby.code)
            this.lobbyGateway.emitChat(lobby.code, null, `Lobby is no longer premium!`)
        }

        if (lobbyUser.role === LobbyUserRole.Host) {
            const candidates = lobbyUsers.filter(
                (user) => user.role === LobbyUserRole.Player && !user.disconnected,
            )
            if (candidates.length > 0) {
                const randomPlayer = candidates[Math.floor(Math.random() * candidates.length)]!
                await this.lobbyStateRepository.updateUser(lobby.code, randomPlayer.userId, {
                    role: LobbyUserRole.Host,
                })
                lobbyUsers = await this.lobbyStateRepository.getUsers(lobby.code)
            } else if (lobby.custom) {
                await this.destroyLobby(lobby.code)
                return
            }
        }

        const voteSkipCount = lobbyUsers.filter(
            (user) =>
                user.voteSkip &&
                !user.disconnected &&
                !user.toDisconnect &&
                user.role !== LobbyUserRole.Spectator,
        ).length
        if (voteSkipCount !== lobby.voteSkip) {
            await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
                ...current,
                voteSkip: voteSkipCount,
            }))
            await this.lobbyGateway.sendUpdateToRoom(lobby.code)
        }

        await this.lobbyGateway.sendLobbyUsers(lobby.code, lobbyUsers)
        await this.lobbyService.broadcastLobbyList()
    }
}
