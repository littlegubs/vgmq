import { randomBytes } from 'crypto'

import { MailerService } from '@nestjs-modules/mailer'
import { Injectable, InternalServerErrorException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Cron, CronExpression } from '@nestjs/schedule'
import { DateTime } from 'luxon'

import { AuthRegisterDto } from '../auth/dto/auth-register.dto'
import type { Game } from '../games/game.types'
import { OauthPatreonRepository } from '../oauth/oauth-patreon.repository'
import { PatreonService } from '../oauth/services/patreon.service'
import { Role } from './role.enum'
import type { User } from './user.types'
import { UsersRepository } from './users.repository'

@Injectable()
export class UsersService {
    constructor(
        private readonly usersRepository: UsersRepository,
        private readonly oauthPatreonRepository: OauthPatreonRepository,
        private readonly patreonService: PatreonService,
        private readonly mailerService: MailerService,
        private readonly configService: ConfigService,
    ) {}

    async create(createUserDto: AuthRegisterDto): Promise<void> {
        const vgmqClientUrl = this.configService.get<string>('VGMQ_CLIENT_URL')
        if (vgmqClientUrl === undefined) {
            throw new InternalServerErrorException()
        }
        const token = randomBytes(16).toString('hex')
        await this.usersRepository.create({
            email: createUserDto.email,
            username: createUserDto.username,
            password: createUserDto.password,
            confirmationToken: token,
        })
        const url = `${vgmqClientUrl}/register/${token}`
        await this.mailerService.sendMail({
            to: createUserDto.email,
            subject: 'Confirm your VGMQ account',
            template: 'confirmation',
            context: {
                url: url,
            },
        })
    }

    async findByEmail(email: string): Promise<User | null> {
        return this.usersRepository.findByEmail(email)
    }

    async findByUsername(username: string): Promise<User | null> {
        return this.usersRepository.findByUsername(username, { enabledOnly: true })
    }

    async findByConfirmationToken(token: string): Promise<User | null> {
        return this.usersRepository.findByConfirmationToken(token)
    }

    userHasPlayedTheGame(user: Pick<User, 'id'>, game: Pick<Game, 'id'>): Promise<boolean> {
        return this.usersRepository.hasPlayedGame(user.id, game.id)
    }

    userHasPlayedTheGameById(userId: number, gameId: number): Promise<boolean> {
        return this.usersRepository.hasPlayedGame(userId, gameId)
    }

    async isUserPremium(user: User, refreshData = false): Promise<boolean> {
        let oauthPatreon = user.patreonAccount
            ? await this.oauthPatreonRepository.findById(user.patreonAccount.id)
            : null
        if (oauthPatreon && refreshData) {
            const { access_token, refresh_token } = await this.patreonService.refreshAccessToken(
                oauthPatreon.refreshToken,
            )
            oauthPatreon = await this.oauthPatreonRepository.updateTokensAndIdentity(
                oauthPatreon.id,
                {
                    accessToken: access_token,
                    refreshToken: refresh_token,
                },
            )
            oauthPatreon = await this.patreonService.refreshData(oauthPatreon)
        }
        return !!(
            oauthPatreon?.currentlyEntitledTiers?.some(
                (tier) =>
                    tier === this.configService.get('PATREON_TIER_1_ID') ||
                    tier === this.configService.get('PATREON_TIER_2_ID'),
            ) ||
            user.roles?.some((role) => [Role.Admin, Role.SuperAdmin].includes(role as Role)) ||
            this.configService
                .get<string>('PATREON_TIER_1_FREE_ACCESS')
                ?.split(',')
                .includes(String(user.id))
        )
    }

    /**
     * Verify every 15 days if the user is still premium
     */
    @Cron(CronExpression.EVERY_DAY_AT_6PM)
    async cronUserPremium(): Promise<void> {
        const users = await this.usersRepository.findDueForPremiumRefresh(
            DateTime.now().minus({ days: 15 }).toJSDate(),
        )
        for (const user of users) {
            try {
                await this.usersRepository.update(user.id, {
                    premium: await this.isUserPremium(user, true),
                    premiumCachedAt: new Date(),
                })
            } catch (e) {
                console.error(
                    `Failed to refresh premium status for user ${user.id}. Error : ${e instanceof Error ? e.message : String(e)}`,
                )
            }
        }
    }
}
