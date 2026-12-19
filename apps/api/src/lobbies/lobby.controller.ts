import {
    BadRequestException,
    Body,
    Controller,
    ForbiddenException,
    Get,
    NotFoundException,
    Param,
    Post,
    Put,
    Query,
    Req,
    UseGuards,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { Request } from 'express'

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { GamesRepository } from '../games/repositories/games.repository'
import { Role } from '../users/role.enum'
import { Roles } from '../users/roles.decorator'
import { RolesGuard } from '../users/roles.guard'
import type { User } from '../users/user.types'
import { UsersRepository } from '../users/users.repository'
import { ModerationService } from '../utils/moderation.service'
import { LobbyCreateDto } from './dto/lobby-create.dto'
import { LobbySearchDto } from './dto/lobby-search.dto'
import { LobbyReportsRepository } from './lobby-reports.repository'
import { LobbyEmitterService } from './lobby-emitter.service'
import { LobbyDto, LobbyListDto, LobbyUserRole } from './redis/lobby-redis.types'
import { LobbyStateRepository } from './redis/lobby-state.repository'
import { LobbyService } from './services/lobby.service'

@Controller('lobbies')
@UseGuards(JwtAuthGuard, RolesGuard)
export class LobbyController {
    constructor(
        private readonly lobbyStateRepository: LobbyStateRepository,
        private readonly lobbyService: LobbyService,
        private readonly gamesRepository: GamesRepository,
        private readonly lobbyEmitter: LobbyEmitterService,
        private readonly moderationService: ModerationService,
        private readonly lobbyReportsRepository: LobbyReportsRepository,
        private readonly usersRepository: UsersRepository,
        private readonly configService: ConfigService,
    ) {}

    @Get('')
    getAll(@Query() query: LobbySearchDto): Promise<LobbyListDto[]> {
        return this.lobbyService.findByName(query.query)
    }

    @Get('info')
    async getGlobalInformation(@Req() request: Request): Promise<{
        userIsPremium: boolean
        filterMaxYear: number
        filterMinYear: number
        musicAccuracyRatio: number
    }> {
        const user = request.user as User
        const lobbyUser = await this.lobbyStateRepository.getUserByUserId(user.id)
        const lobby = lobbyUser
            ? await this.lobbyStateRepository.getLobby(lobbyUser.lobbyCode)
            : null

        const { filterMinYear, filterMaxYear } = await this.gamesRepository.getMinMaxReleaseYears()

        return {
            userIsPremium: user.premium,
            filterMaxYear,
            filterMinYear,
            musicAccuracyRatio:
                1 - (await this.lobbyService.getMusicAccuracyRatio(lobby ?? undefined)),
        }
    }

    @Post('/create')
    async create(@Body() data: LobbyCreateDto, @Req() request: Request): Promise<LobbyDto> {
        const isToxic = await this.moderationService.isToxic(data.name)
        if (isToxic) {
            throw new BadRequestException('HARMFUL_LOBBY_NAME')
        }
        return this.lobbyService.create(data, request.user as User)
    }

    @Roles(Role.SuperAdmin)
    @Post('sendMessageToLobbies')
    async sendMessageToLobbies(@Body() data: { message: string }): Promise<void> {
        const lobbies = await this.lobbyStateRepository.getAllLobbies()

        for (const lobby of lobbies) {
            this.lobbyEmitter.emitChat(lobby.code, null, data.message)
        }
    }

    @Post(':code/report')
    async reportUser(
        @Param('code') code: string,
        @Body() data: { reportedUsername: string },
        @Req() request: Request,
    ): Promise<void> {
        const reporter = request.user as User
        const reported = await this.usersRepository.findByUsername(data.reportedUsername, {
            enabledOnly: false,
        })
        if (!reported) {
            throw new NotFoundException('Reported user not found')
        }

        const lobby = await this.lobbyStateRepository.getLobby(code)
        if (!lobby) {
            throw new NotFoundException('Lobby not found')
        }

        const existingReport = await this.lobbyReportsRepository.findPendingByReporterAndReported(
            reporter.id,
            reported.id,
        )

        if (existingReport) {
            throw new BadRequestException('A pending report already exists for this user')
        }

        const messages = await this.lobbyStateRepository.getMessages(lobby.sessionId)

        await this.lobbyReportsRepository.create({
            reporterId: reporter.id,
            reportedId: reported.id,
            lobbyId: lobby.sessionId,
            messages,
        })
    }

    @Get('/music/current')
    async getCurrentRoundMusic(@Req() request: Request): Promise<{ url: string }> {
        const user = request.user as User
        const lobbyUser = await this.lobbyStateRepository.getUserByUserId(user.id)
        if (lobbyUser === null) {
            throw new ForbiddenException()
        }

        const lobbyMusic = await this.lobbyStateRepository.getLatestLoadedMusic(lobbyUser.lobbyCode)
        if (!lobbyMusic || !lobbyMusic.clipPath) {
            throw new NotFoundException()
        }

        const cdnBaseUrl = this.configService.get<string>('CLIPS_CDN_URL')
        const url = `${cdnBaseUrl}/${lobbyMusic.clipPath}`

        return { url }
    }

    @Put(':code')
    async update(
        @Body() data: LobbyCreateDto,
        @Param('code') code: string,
        @Req() request: Request,
    ): Promise<void> {
        const lobby = await this.lobbyStateRepository.getLobby(code)
        if (lobby === null) {
            throw new NotFoundException()
        }

        const isToxic = await this.moderationService.isToxic(data.name)
        if (isToxic) {
            throw new BadRequestException('HARMFUL_LOBBY_NAME')
        }

        const user = request.user as User
        const player = await this.lobbyStateRepository.getUser(lobby.code, user.id)
        if (player === null || player.role !== LobbyUserRole.Host) {
            throw new ForbiddenException()
        }
        return this.lobbyService.update(lobby, data)
    }
}
