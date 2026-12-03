import { HttpService } from '@nestjs/axios'
import {
    HttpException,
    Inject,
    Injectable,
    InternalServerErrorException,
    Logger,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import axios, { AxiosError } from 'axios'
import type { RedisClientType } from 'redis'
import { firstValueFrom } from 'rxjs'

import type { IgdbGame } from '../igdb.type'

export const IGDB_ACCESS_TOKEN_REDIS_KEY = 'igdb:access_token'
const DEFAULT_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60

@Injectable()
export class IgdbHttpService {
    private readonly logger = new Logger(IgdbHttpService.name)
    #twitchClientId: string
    #twitchClientSecret: string

    constructor(
        private readonly httpService: HttpService,
        private readonly configService: ConfigService,
        @Inject('RedisClient') private readonly redisClient: RedisClientType,
    ) {
        const twitchClientId = this.configService.get<string>('TWITCH_CLIENT_ID')
        const twitchClientSecret = this.configService.get<string>('TWITCH_CLIENT_SECRET')

        if (twitchClientId === undefined || twitchClientSecret === undefined) {
            throw new InternalServerErrorException()
        }
        this.#twitchClientId = twitchClientId
        this.#twitchClientSecret = twitchClientSecret
    }

    async getAccessToken(): Promise<string> {
        try {
            const cachedToken = await this.redisClient.get(IGDB_ACCESS_TOKEN_REDIS_KEY)
            if (cachedToken) {
                return cachedToken
            }
        } catch (error) {
            this.logger.warn('Failed to read IGDB access token from Redis', error)
        }

        if (!this.#twitchClientId || !this.#twitchClientSecret) {
            throw new HttpException('missing twitch client properties', 500)
        }

        let tokenResponse: {
            access_token: string
            expires_in?: number
            token_type: string
        }
        try {
            const res = await firstValueFrom(
                this.httpService.post<{
                    access_token: string
                    expires_in?: number
                    token_type: string
                }>(
                    `https://id.twitch.tv/oauth2/token?client_id=${this.#twitchClientId}&client_secret=${this.#twitchClientSecret}&grant_type=client_credentials`,
                    null,
                ),
            )
            tokenResponse = res.data
        } catch {
            throw new HttpException('igdb get token failed', 500)
        }

        const rawExpires = tokenResponse.expires_in ?? DEFAULT_TOKEN_TTL_SECONDS
        const ttlSeconds = Math.max(60, Math.min(DEFAULT_TOKEN_TTL_SECONDS, rawExpires - 300))

        try {
            await this.redisClient.set(IGDB_ACCESS_TOKEN_REDIS_KEY, tokenResponse.access_token, {
                EX: ttlSeconds,
            })
        } catch (error) {
            this.logger.warn('Failed to cache IGDB access token in Redis', error)
        }

        return tokenResponse.access_token
    }

    async getDataFromUrl(url: string): Promise<IgdbGame[]> {
        const accessToken = await this.getAccessToken()
        try {
            const res = await firstValueFrom(
                this.httpService.post<IgdbGame[]>(
                    'https://api.igdb.com/v4/games',
                    `fields category, parent_game.url, url ,alternative_names.name, cover.*,
                    first_release_date, version_parent.url, name, slug, videos.video_id, platforms.name, 
                    platforms.abbreviation, similar_games.url, screenshots.image_id, genres.name, genres.slug, 
                    themes.slug, themes.name, collections.name, collections.slug, game_type.type;
                sort popularity desc; 
                limit 500; 
                where url = "${url}";`,
                    {
                        headers: {
                            'Client-ID': this.#twitchClientId,
                            Authorization: `Bearer ${accessToken}`,
                        },
                    },
                ),
            )
            return res.data
        } catch (err: unknown) {
            if (axios.isAxiosError(err as Error | AxiosError)) {
                if ((err as AxiosError).response?.status === 429) {
                    throw new HttpException('IGDB api limit reached, please try again later', 429)
                }
            }
            throw new InternalServerErrorException()
        }
    }
}
