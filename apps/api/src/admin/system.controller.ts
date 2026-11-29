import { InjectQueue } from '@nestjs/bullmq'
import { Controller, Get, UseGuards } from '@nestjs/common'
import { Job, Queue } from 'bullmq'

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { LobbyGateway } from '../lobbies/lobby.gateway'
import { PUBLIC_LOBBY_CODES } from '../lobbies/redis/lobby-redis.keys'
import { LobbyStatuses } from '../lobbies/redis/lobby-redis.types'
import { LobbyStateRepository } from '../lobbies/redis/lobby-state.repository'
import { LobbyStatService } from '../lobbies/services/lobby-stat.service'
import { LobbyUserService } from '../lobbies/services/lobby-user.service'
import { LobbyService } from '../lobbies/services/lobby.service'
import { Role } from '../users/role.enum'
import { Roles } from '../users/roles.decorator'
import { RolesGuard } from '../users/roles.guard'

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('admin/system')
export class SystemController {
    constructor(
        private readonly lobbyStateRepository: LobbyStateRepository,
        private readonly lobbyUserService: LobbyUserService,
        private readonly lobbyService: LobbyService,
        private readonly lobbyStatService: LobbyStatService,
        private readonly lobbyGateway: LobbyGateway,
        @InjectQueue('lobby') private readonly lobbyQueue: Queue,
    ) {}

    @Roles(Role.Admin, Role.SuperAdmin)
    @Get('listJobs')
    async getJobs(): Promise<Job[]> {
        return this.lobbyQueue.getJobs([
            'completed',
            'waiting',
            'active',
            'delayed',
            'failed',
            'prioritized',
        ])
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Get('resetPublicLobbies')
    async resetPublicLobbies(): Promise<void> {
        await this.lobbyStateRepository.ensurePublicLobbies()
        for (const code of PUBLIC_LOBBY_CODES) {
            await this.lobbyUserService.removeLobbyJobs(code)
            const lobby = await this.lobbyStateRepository.getLobby(code)
            if (lobby) {
                await this.lobbyUserService.snapshotPendingReportsBeforeClose(lobby.sessionId)
                await this.lobbyStateRepository.deleteMessages(lobby.sessionId)
            }
            const clipPaths = await this.lobbyStateRepository.clearMusics(code)
            await this.lobbyStateRepository.deleteClips(clipPaths)
            await this.lobbyStateRepository.clearUsers(code)
            await this.lobbyStatService.deleteLobbyStatsKeys(code)
            await this.lobbyStateRepository.updateLobby(code, (current) => ({
                ...current,
                status: LobbyStatuses.Waiting,
                currentLobbyMusicPosition: null,
                loopsWithNoUsers: 0,
                voteSkip: 0,
                isPaused: false,
                pausedJobName: null,
                pausedJobRemainingDelay: null,
                pausedJobData: null,
                activeJobId: null,
                gameSeq: (current.gameSeq ?? 0) + 1,
            }))
            this.lobbyGateway.sendLobbyClosed(code)
        }
        await this.lobbyService.broadcastLobbyList()
    }

    @Roles(Role.SuperAdmin)
    @Get('resetPrivateLobbies')
    async resetPrivateLobbies(): Promise<void> {
        const lobbies = await this.lobbyStateRepository.getAllLobbies()
        const targetLobbies = lobbies.filter(
            (lobby) =>
                lobby.custom &&
                (lobby.status === LobbyStatuses.Waiting || lobby.status === LobbyStatuses.Result),
        )

        for (const lobby of targetLobbies) {
            await this.lobbyUserService.destroyLobby(lobby.code)
        }
    }
}
