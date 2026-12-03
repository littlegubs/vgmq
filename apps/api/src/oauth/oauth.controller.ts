import { Controller, Get, NotFoundException, Query, Redirect, Req, UseGuards } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { Request } from 'express'

import { AuthService } from '../auth/auth.service'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import type { User } from '../users/user.types'
import { UsersRepository } from '../users/users.repository'
import { UsersService } from '../users/users.service'
import { GoogleOauthGuard } from './guards/google-auth.guard'
import { OauthPatreonRepository } from './oauth-patreon.repository'
import { PatreonService } from './services/patreon.service'

@Controller('oauth')
export class OauthController {
    constructor(
        private readonly patreonService: PatreonService,
        private readonly usersService: UsersService,
        private readonly authService: AuthService,
        private readonly configService: ConfigService,
        private readonly oauthPatreonRepository: OauthPatreonRepository,
        private readonly usersRepository: UsersRepository,
    ) {}

    @Get('patreon')
    @UseGuards(JwtAuthGuard)
    async patreon(
        @Req() request: Request,
        @Query('code') code: string,
    ): Promise<{ userFullName: string }> {
        const user = request.user as User
        const { fullName, entity } = await this.patreonService.linkUserToPatreon(code, user)
        const premium = await this.usersService.isUserPremium({
            ...user,
            patreonAccount: entity,
        })
        await this.usersRepository.update(user.id, {
            premium,
            premiumCachedAt: new Date(),
        })
        return { userFullName: fullName }
    }

    @Get('patreon/refresh')
    @UseGuards(JwtAuthGuard)
    async refreshPatreonData(@Req() request: Request): Promise<void> {
        const user = request.user as User
        const oauthPatreon = await this.oauthPatreonRepository.findByUserId(user.id)
        if (oauthPatreon === null) {
            throw new NotFoundException()
        }
        const premium = await this.usersService.isUserPremium(
            {
                ...user,
                patreonAccount: oauthPatreon,
            },
            true,
        )
        await this.usersRepository.update(user.id, {
            premium,
            premiumCachedAt: new Date(),
        })
    }

    @Get('patreon/unlink')
    @UseGuards(JwtAuthGuard)
    async unlinkPatreon(@Req() request: Request): Promise<void> {
        const user = request.user as User
        await this.patreonService.unlinkUserToPatreon(user)
    }

    @Get('google')
    @UseGuards(GoogleOauthGuard)
    googleAuth(): void {
        // Need to be empty redirect automatically to google
    }

    @Get('google/callback')
    @UseGuards(GoogleOauthGuard)
    @Redirect('https://front-end-host/auth-callback', 301)
    async googleAuthRedirect(@Req() req: Request): Promise<{ url: string }> {
        const user = req.user as User
        const tokens = await this.authService.getUserTokens(user)
        return {
            url: `${this.configService.get('VGMQ_CLIENT_URL')}/oauth/google?accessToken=${
                tokens.accessToken
            }&refreshToken=${tokens.refreshToken}`,
        }
    }
}
