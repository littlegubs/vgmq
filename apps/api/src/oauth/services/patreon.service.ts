import { HttpService } from '@nestjs/axios'
import { HttpException, Injectable, InternalServerErrorException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { AxiosError } from 'axios'
import { catchError, firstValueFrom } from 'rxjs'

import type { User } from '../../users/user.types'
import { UsersRepository } from '../../users/users.repository'
import { OauthPatreonRepository } from '../oauth-patreon.repository'
import type { OauthPatreon } from '../oauth-patreon.types'

interface PatreonToken {
    access_token: string
    refresh_token: string
    expires_in: string
    scope: string
    token_type: 'Bearer'
}

interface PatreonIdentity {
    data: {
        attributes: {
            full_name: string
        }
        id: string
        relationships: {
            memberships: {
                data: {
                    id: string
                    type: 'member'
                }[]
            }
        }
        type: 'user'
    }
    included?: Array<
        | {
              attributes: {
                  campaign_lifetime_support_cents: number
                  patron_status: 'active_patron' | 'declined_patron' | 'former_patron'
                  pledge_relationship_start: string
              }
              id: string
              relationships: {
                  currently_entitled_tiers: {
                      data: {
                          id: string
                          type: 'tier'
                      }[]
                  }
              }
              type: 'member'
          }
        | {
              attributes: NonNullable<unknown>
              id: '2873824'
              type: 'tier'
          }
    >
    links: {
        self: string
    }
}

@Injectable()
export class PatreonService {
    private readonly patreonClientId: string
    private readonly patreonClientSecret: string
    private readonly VGMQClientUrl: string

    constructor(
        private readonly httpService: HttpService,
        private readonly configService: ConfigService,
        private readonly oauthPatreonRepository: OauthPatreonRepository,
        private readonly usersRepository: UsersRepository,
    ) {
        const patreonClientId = this.configService.get('PATREON_CLIENT_ID')
        const patreonClientSecret = this.configService.get('PATREON_CLIENT_SECRET')
        const VGMQClientUrl = this.configService.get('VGMQ_CLIENT_URL')

        if (
            patreonClientId === undefined ||
            patreonClientSecret === undefined ||
            VGMQClientUrl === undefined
        ) {
            throw new InternalServerErrorException()
        }
        this.patreonClientId = patreonClientId
        this.patreonClientSecret = patreonClientSecret
        this.VGMQClientUrl = VGMQClientUrl

        // TODO, uh oh, this interceptor also intercept requests from Discord and everything else, fix this
        this.httpService.axiosRef.interceptors.response.use(
            (response) => {
                return response
            },
            async (error: AxiosError) => {
                if (error.response?.status === 429) {
                    throw new HttpException(
                        'Patreon api limit reached, please try again later',
                        429,
                    )
                }
                await Promise.reject(error)
            },
        )
    }

    async linkUserToPatreon(
        code: string,
        user: User,
    ): Promise<{ entity: OauthPatreon; fullName: string }> {
        const formData = new FormData()
        formData.append('code', code)
        formData.append('grant_type', 'authorization_code')
        formData.append('client_id', this.patreonClientId)
        formData.append('client_secret', this.patreonClientSecret)
        formData.append('redirect_uri', `${this.VGMQClientUrl}/oauth/patreon`)
        const { data: tokenData } = await firstValueFrom(
            this.httpService.post<PatreonToken>(
                'https://www.patreon.com/api/oauth2/token',
                formData,
            ),
        )

        const identityData = await this.getIdentity(tokenData)
        const existing = await this.oauthPatreonRepository.findByPatreonUserId(identityData.data.id)
        const extracted = this.extractIdentityData(identityData)

        const saved = await this.oauthPatreonRepository.upsertByPatreonUserId({
            patreonUserId: identityData.data.id,
            accessToken: tokenData.access_token,
            refreshToken: tokenData.refresh_token,
            userId: user.id,
            campaignLifetimeSupportCents:
                extracted.campaignLifetimeSupportCents ??
                existing?.campaignLifetimeSupportCents ??
                0,
            currentlyEntitledTiers:
                extracted.currentlyEntitledTiers ?? existing?.currentlyEntitledTiers ?? [],
        })

        return { entity: saved, fullName: identityData.data.attributes.full_name }
    }

    private extractIdentityData(identityData: PatreonIdentity): {
        campaignLifetimeSupportCents?: number
        currentlyEntitledTiers?: string[]
    } {
        // Information about the user pledge should be in the first array, still making sure tho
        if (identityData.included?.[0] && identityData.included[0].type === 'member') {
            return {
                campaignLifetimeSupportCents:
                    identityData.included[0].attributes.campaign_lifetime_support_cents,
                currentlyEntitledTiers:
                    identityData.included[0].relationships.currently_entitled_tiers.data.map(
                        (tier) => tier.id,
                    ),
            }
        }
        return {}
    }

    async unlinkUserToPatreon(user: User): Promise<void> {
        const deleted = await this.oauthPatreonRepository.deleteByUserId(user.id)
        if (deleted) {
            await this.usersRepository.update(user.id, { premiumCachedAt: null })
        }
    }

    private async getIdentity(
        tokenData: Pick<PatreonToken, 'access_token' | 'refresh_token'>,
    ): Promise<PatreonIdentity> {
        const { data: identityData } = await firstValueFrom(
            this.httpService
                .get<PatreonIdentity>(
                    `https://www.patreon.com/api/oauth2/v2/identity?fields[user]=full_name&include=memberships.currently_entitled_tiers&fields[member]=patron_status,pledge_relationship_start,campaign_lifetime_support_cents`,
                    {
                        headers: {
                            Authorization: `Bearer ${tokenData.access_token}`,
                        },
                    },
                )
                .pipe(
                    catchError(async (error: AxiosError) => {
                        if (error.response?.status === 401) {
                            const { access_token } = await this.refreshAccessToken(
                                tokenData.refresh_token,
                            )
                            error.config!.headers['Authorization'] = `Bearer ${access_token}`
                            return this.httpService.axiosRef(error.config!)
                        }
                        throw new InternalServerErrorException()
                    }),
                ),
        )
        return identityData
    }

    public async refreshData(oauthPatreon: OauthPatreon): Promise<OauthPatreon> {
        const identityData = await this.getIdentity({
            access_token: oauthPatreon.accessToken,
            refresh_token: oauthPatreon.refreshToken,
        })

        const extracted = this.extractIdentityData(identityData)
        return this.oauthPatreonRepository.updateTokensAndIdentity(oauthPatreon.id, {
            campaignLifetimeSupportCents:
                extracted.campaignLifetimeSupportCents ?? oauthPatreon.campaignLifetimeSupportCents,
            currentlyEntitledTiers:
                extracted.currentlyEntitledTiers ?? oauthPatreon.currentlyEntitledTiers,
        })
    }

    async refreshAccessToken(refreshToken: string): Promise<PatreonToken> {
        const formData = new FormData()
        formData.append('grant_type', 'refresh_token')
        formData.append('refresh_token', refreshToken)
        formData.append('client_id', this.patreonClientId)
        formData.append('client_secret', this.patreonClientSecret)
        const response = await this.httpService.axiosRef.post<PatreonToken>(
            'https://www.patreon.com/api/oauth2/token',
            formData,
        )

        return response.data
    }
}
