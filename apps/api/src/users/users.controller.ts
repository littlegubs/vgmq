import {
    Body,
    ConflictException,
    Controller,
    Delete,
    ForbiddenException,
    Get,
    HttpCode,
    Post,
    Req,
    UseGuards,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { Request } from 'express'
import { DateTime } from 'luxon'

import { AuthService } from '../auth/auth.service'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { OauthPatreonRepository } from '../oauth/oauth-patreon.repository'
import { UsersUpdatePasswordDto } from './dto/users-update-password.dto'
import { UsersUpdateUsernameDto } from './dto/users-update-username.dto'
import { validatePassword } from './user-password.util'
import type { User } from './user.types'
import { UsersRepository } from './users.repository'
import { UsersService } from './users.service'

@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
    constructor(
        private readonly configService: ConfigService,
        private readonly usersRepository: UsersRepository,
        private readonly usersService: UsersService,
        private readonly authService: AuthService,
        private readonly oauthPatreonRepository: OauthPatreonRepository,
    ) {}

    @Get('current')
    async getCurrent(@Req() request: Request): Promise<{
        createdAt: Date
        email: string
        username: string
        patreonAccount: Record<string, never> | undefined
        entitledTiers: string[]
    }> {
        const { id, createdAt, email, username } = request.user as User
        const patreonAccount = await this.oauthPatreonRepository.findByUserId(id)

        const entitledTiers: string[] = []
        if (patreonAccount) {
            for (const tier of patreonAccount.currentlyEntitledTiers) {
                if (this.configService.get('PATREON_TIER_1_ID') === tier) {
                    entitledTiers.push('PATREON TIER 1')
                } else if (this.configService.get('PATREON_TIER_2_ID') === tier) {
                    entitledTiers.push('PATREON TIER 2')
                }
            }
        }

        return {
            createdAt,
            email,
            username,
            patreonAccount: patreonAccount ? {} : undefined,
            entitledTiers,
        }
    }

    @Post('password/update')
    @HttpCode(200)
    async updatePassword(
        @Body() usersUpdatePassword: UsersUpdatePasswordDto,
        @Req() request: Request,
    ): Promise<void> {
        const user = request.user as User

        if (!(await validatePassword(usersUpdatePassword.password, user.password))) {
            throw new ForbiddenException('Wrong password')
        }

        await this.usersRepository.updatePassword(user.id, usersUpdatePassword.newPassword)
    }

    @Post('username/update')
    @HttpCode(200)
    async updateUsername(
        @Body() usersUpdateUsername: UsersUpdateUsernameDto,
        @Req() request: Request,
    ): Promise<{ accessToken: string; refreshToken: string }> {
        const user = request.user as User

        if (!(user.premium || (user.password === null && user.usernameUpdatedAt === null))) {
            throw new ForbiddenException('Updating your username is a premium feature!')
        }
        if (
            user.usernameUpdatedAt !== null &&
            DateTime.fromJSDate(user.usernameUpdatedAt).diffNow('months').negate().months === 0
        ) {
            throw new ForbiddenException(
                "You've already updated your username less than a month ago",
            )
        }
        if (await this.usersService.findByUsername(usersUpdateUsername.username)) {
            throw new ConflictException('username already used')
        }
        const usernameUpdatedAt = new Date()
        await this.usersRepository.update(user.id, {
            username: usersUpdateUsername.username,
            usernameUpdatedAt,
        })
        const updatedUser: User = {
            ...user,
            username: usersUpdateUsername.username,
            usernameUpdatedAt,
        }
        const tokens = await this.authService.getUserTokens(updatedUser)

        return {
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken,
        }
    }

    @Get('username/keep')
    async keepUsername(@Req() request: Request): Promise<void> {
        const user = request.user as User

        await this.usersRepository.update(user.id, { usernameUpdatedAt: new Date() })
    }

    @Delete('')
    async delete(@Req() request: Request): Promise<void> {
        const user = request.user as User
        if (user) {
            await this.usersRepository.softDeleteUser(user.id)
        }
    }

    @Get('should-change-username')
    shouldChangeUsername(@Req() request: Request): boolean {
        const user = request.user as User
        return user.password === null && user.usernameUpdatedAt === null
    }
}
