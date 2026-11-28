import {
    Controller,
    Delete,
    Get,
    HttpCode,
    NotFoundException,
    Param,
    Post,
    Req,
    UseGuards,
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Request } from 'express'
import { Repository } from 'typeorm'

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import {
    LobbyReport,
    LobbyReportMessage,
    ReportStatus,
} from '../lobbies/entities/lobby-report.entity'
import { LobbyStateRepository } from '../lobbies/redis/lobby-state.repository'
import { Role } from '../users/role.enum'
import { Roles } from '../users/roles.decorator'
import { RolesGuard } from '../users/roles.guard'
import { User } from '../users/user.entity'

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('admin/reports')
export class ReportsController {
    constructor(
        @InjectRepository(LobbyReport)
        private readonly lobbyReportRepository: Repository<LobbyReport>,
        @InjectRepository(User) private readonly userRepository: Repository<User>,
        private readonly lobbyStateRepository: LobbyStateRepository,
    ) {}

    @Roles(Role.Admin, Role.SuperAdmin)
    @Get('')
    async getAllReports(): Promise<LobbyReport[]> {
        return this.lobbyReportRepository.find({
            select: {
                id: true,
                lobbyId: true,
                status: true,
                createdAt: true,
                updatedAt: true,
                reporter: { id: true, username: true },
                reported: { id: true, username: true },
                updatedBy: { id: true, username: true },
            },
            relations: ['reporter', 'reported', 'updatedBy'],
            order: { createdAt: 'DESC' },
        })
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Get(':id/messages')
    async getReportMessages(@Param('id') id: number): Promise<LobbyReportMessage[]> {
        const report = await this.lobbyReportRepository.findOneBy({ id })
        if (!report) {
            throw new NotFoundException('Report not found')
        }

        if (report.status === ReportStatus.Pending) {
            const liveMessages = await this.lobbyStateRepository.getMessages(report.lobbyId)
            if (liveMessages.length > (report.messages?.length ?? 0)) {
                return liveMessages
            }
        }

        return report.messages ?? []
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Delete(':id/deny')
    @HttpCode(204)
    async denyReport(@Param('id') id: number, @Req() request: Request): Promise<void> {
        const user = request.user as User
        const report = await this.lobbyReportRepository.findOneBy({ id })
        if (!report) {
            throw new NotFoundException('Report not found')
        }

        report.status = ReportStatus.Denied
        report.updatedBy = user
        report.messages = null
        await this.lobbyReportRepository.save(report)
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Post(':id/ban')
    @HttpCode(204)
    async banUser(@Param('id') id: number, @Req() request: Request): Promise<void> {
        const user = request.user as User
        const report = await this.lobbyReportRepository.findOne({
            where: { id },
            relations: ['reported'],
        })
        if (!report) {
            throw new NotFoundException('Report not found')
        }

        const userToBan = await this.userRepository.findOneBy({ id: report.reported.id })
        if (userToBan) {
            let canBan = false
            if (user.roles.includes(Role.SuperAdmin)) {
                canBan = !userToBan.roles.includes(Role.SuperAdmin)
            } else if (user.roles.includes(Role.Admin)) {
                canBan = !(
                    userToBan.roles.includes(Role.Admin) ||
                    userToBan.roles.includes(Role.SuperAdmin)
                )
            }

            if (canBan) {
                await this.userRepository.save({
                    ...userToBan,
                    enabled: false,
                    banReason: 'Banned from report in lobby ' + report.lobbyId,
                    bannedBy: user,
                    currentHashedRefreshToken: null,
                    confirmationToken: null,
                    resetPasswordToken: null,
                })
            }
        }

        report.status = ReportStatus.Banned
        report.updatedBy = user
        await this.lobbyReportRepository.save(report)
    }
}
