import {
    Body,
    Controller,
    ForbiddenException,
    Get,
    HttpCode,
    NotFoundException,
    Param,
    Put,
    Query,
    Req,
    UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { Role } from '../users/role.enum'
import { Roles } from '../users/roles.decorator'
import { RolesGuard } from '../users/roles.guard'
import type { User, UserAdminListItem } from '../users/user.types'
import { UsersRepository } from '../users/users.repository'
import { AdminBanDto } from './dto/admin-ban.dto'

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('admin/users')
export class AdminController {
    constructor(private readonly usersRepository: UsersRepository) {}

    @Roles(Role.Admin, Role.SuperAdmin)
    @Get('')
    async getAllUsers(
        @Query('page') page: string = '0',
        @Query('limit') limit: string = '25',
        @Query('search') search?: string,
        @Query('sort') sort?: string,
        @Query('order') order: 'ASC' | 'DESC' = 'DESC',
    ): Promise<{ items: UserAdminListItem[]; total: number }> {
        const { items, total } = await this.usersRepository.findAdminPaginated({
            page: Number(page),
            limit: Number(limit),
            search,
            sort,
            order,
        })

        return {
            items: items.map(({ bannedByUsername, ...user }) => ({
                ...user,
                bannedBy: bannedByUsername !== null ? { username: bannedByUsername } : null,
            })),
            total,
        }
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Get('/stats')
    async getUserStats(): Promise<{ date: string; count: number }[]> {
        return this.usersRepository.getDailyEnabledUserStats()
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Put('/ban/:id')
    @HttpCode(204)
    async banUser(
        @Req() request: Request,
        @Param('id') id: number,
        @Body() adminBanDto: AdminBanDto,
    ): Promise<void> {
        const userId = Number(id)
        const user = request.user as User
        const userToBan = await this.usersRepository.findById(userId)
        let canBan = false
        if (!userToBan) {
            throw new NotFoundException()
        }

        if (user.roles.includes(Role.SuperAdmin)) {
            canBan = !userToBan.roles.includes(Role.SuperAdmin)
        } else if (user.roles.includes(Role.Admin)) {
            canBan = !(
                userToBan.roles.includes(Role.Admin) || userToBan.roles.includes(Role.SuperAdmin)
            )
        }

        if (!canBan) {
            throw new ForbiddenException()
        }

        await this.usersRepository.banUser(userToBan.id, {
            banReason: adminBanDto.banReason,
            bannedById: user.id,
        })
    }
}
