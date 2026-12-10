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
import type { Request } from 'express'

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import {
    type LobbyReportMessage,
    type LobbyReportWithUsers,
    ReportStatus,
} from '../lobbies/lobby-report.types'
import { LobbyReportsRepository } from '../lobbies/lobby-reports.repository'
import { LobbyStateRepository } from '../lobbies/redis/lobby-state.repository'
import { Role } from '../users/role.enum'
import { Roles } from '../users/roles.decorator'
import { RolesGuard } from '../users/roles.guard'
import type { User } from '../users/user.types'
import { UsersRepository } from '../users/users.repository'

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('admin/reports')
export class ReportsController {
    constructor(
        private readonly lobbyReportsRepository: LobbyReportsRepository,
        private readonly usersRepository: UsersRepository,
        private readonly lobbyStateRepository: LobbyStateRepository,
    ) {}

    @Roles(Role.Admin, Role.SuperAdmin)
    @Get('')
    async getAllReports(): Promise<LobbyReportWithUsers[]> {
        const rows = await this.lobbyReportsRepository.findAllWithUsers()
        return rows.map((row) => ({
            id: row.id,
            lobbyId: row.lobbyId,
            status: row.status,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
            reporter: {
                id: row.reporterId,
                username: row.reporterUsername,
            },
            reported: {
                id: row.reportedId,
                username: row.reportedUsername,
            },
            updatedBy:
                row.updatedById !== null && row.updatedByUsername !== null
                    ? {
                          id: row.updatedById,
                          username: row.updatedByUsername,
                      }
                    : null,
        }))
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Get(':id/messages')
    async getReportMessages(@Param('id') id: number): Promise<LobbyReportMessage[]> {
        const report = await this.lobbyReportsRepository.findById(Number(id))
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
        const reportId = Number(id)
        const user = request.user as User
        const report = await this.lobbyReportsRepository.findById(reportId)
        if (!report) {
            throw new NotFoundException('Report not found')
        }

        await this.lobbyReportsRepository.update(reportId, {
            status: ReportStatus.Denied,
            updatedById: user.id,
            messages: null,
        })
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Post(':id/ban')
    @HttpCode(204)
    async banUser(@Param('id') id: number, @Req() request: Request): Promise<void> {
        const reportId = Number(id)
        const user = request.user as User
        const report = await this.lobbyReportsRepository.findById(reportId)
        if (!report) {
            throw new NotFoundException('Report not found')
        }

        const userToBan = await this.usersRepository.findById(report.reportedId)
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
                await this.usersRepository.banUser(userToBan.id, {
                    banReason: 'Banned from report in lobby ' + report.lobbyId,
                    bannedById: user.id,
                })
            }
        }

        await this.lobbyReportsRepository.update(reportId, {
            status: ReportStatus.Banned,
            updatedById: user.id,
        })
    }
}
