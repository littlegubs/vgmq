import * as process from 'node:process'
import { join } from 'path'

import { BullModule } from '@nestjs/bullmq'
import { Logger, Module, type ModuleMetadata } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { ServeStaticModule } from '@nestjs/serve-static'
import { DatabaseModule } from '@vgmq/db'
import { createNodeRedisClient } from 'bullmq'
import * as Joi from 'joi'
import { LoggerModule } from 'nestjs-pino'
import { createClient } from 'redis'

import { AdminModule } from './admin/admin.module'
import { AlternativeNamesModule } from './alternative-names/alternative-names.module'
import { type AppMode, getAppMode, isHttpModeEnabled } from './app-mode'
import { AppController } from './app.controller'
import { AppService } from './app.service'
import { AuthModule } from './auth/auth.module'
import { DiscordModule } from './discord/discord.module'
import { GamesModule } from './games/games.module'
import { LobbyModule } from './lobbies/lobby.module'
import { MailModule } from './mail/mail.module'
import { OauthModule } from './oauth/oauth.module'
import { RedisModule } from './redis/redis.module'
import { StorageModule } from './storage/storage.module'
import { UsersModule } from './users/users.module'

@Module(buildAppModuleMetadata(getAppMode()))
export class AppModule {}

export function buildAppModuleMetadata(mode: AppMode): ModuleMetadata {
    const httpEnabled = isHttpModeEnabled(mode)

    return {
        imports: [
            ConfigModule.forRoot({
                isGlobal: true,
                validationSchema: Joi.object({
                    ENV: Joi.string().valid('dev', 'prod').default('dev'),
                    APP_MODE: Joi.string().valid('all', 'http', 'realtime').default('all'),
                }),
                envFilePath: ['.env.local', '.env'],
            }),
            LoggerModule.forRootAsync({
                useFactory: (configService: ConfigService) => ({
                    pinoHttp: {
                        customProps: (): { context: string } => ({
                            context: 'HTTP',
                        }),
                        level: configService.get<string>('LOG_LEVEL', 'info'),
                        base: undefined,
                        transport:
                            configService.get<string>('LOG_PRETTY') == 'true'
                                ? {
                                      target: 'pino-pretty',
                                      options: {
                                          colorize: true,
                                          singleLine: true,
                                      },
                                  }
                                : undefined,
                    },
                }),
                inject: [ConfigService],
            }),
            DatabaseModule.registerAsync({
                imports: [ConfigModule],
                inject: [ConfigService],
                useFactory: (configService: ConfigService) => {
                    const rawPoolMax = configService.get<string>('PG_DB_POOL_MAX')?.trim()
                    const max = rawPoolMax ? Number(rawPoolMax) : undefined

                    return {
                        host:
                            configService.get<string>('PG_DB_HOST') ??
                            configService.get<string>('DATABASE_HOST', 'localhost'),
                        port: Number(
                            configService.get<string>('PG_DB_PORT') ??
                                configService.get<string>('DATABASE_PORT', '5433'),
                        ),
                        user:
                            configService.get<string>('PG_DB_USER') ??
                            configService.get<string>('DATABASE_USERNAME', 'postgres'),
                        password:
                            configService.get<string>('PG_DB_PASSWORD') ??
                            configService.get<string>('DATABASE_PASSWORD', 'yoyo'),
                        database:
                            configService.get<string>('PG_DB_NAME') ??
                            configService.get<string>('DATABASE_NAME', 'vgmq'),
                        ssl:
                            (configService.get<string>('PG_DB_SSL') ??
                                configService.get<string>('DATABASE_SSL')) === 'true',
                        ...(max !== undefined && !Number.isNaN(max) ? { max } : {}),
                    }
                },
            }),
            BullModule.forRootAsync({
                useFactory: (configService: ConfigService) => {
                    const logger = new Logger('BullModule')
                    const redisClient = createClient({
                        database: 0,
                        password: configService.get<string>('REDIS_PASSWORD') || undefined,
                        socket: {
                            host: configService.get<string>('REDIS_HOST', 'localhost'),
                            port: Number(configService.get<string>('REDIS_PORT', '6379')),
                            reconnectStrategy: (times: number): number => {
                                return Math.max(Math.min(Math.exp(times), 20000), 1000)
                            },
                        },
                    })
                    redisClient.on('error', (err) => {
                        logger.error(err, 'BullMQ Redis error')
                    })
                    return {
                        connection: createNodeRedisClient(redisClient),
                        defaultJobOptions: {
                            removeOnComplete: true,
                            removeOnFail: true,
                        },
                    }
                },
                inject: [ConfigService],
            }),
            StorageModule,
            UsersModule,
            GamesModule,
            LobbyModule,
            DiscordModule,
            RedisModule,
            ...(httpEnabled
                ? [
                      ServeStaticModule.forRoot({
                          rootPath: join(process.cwd(), 'upload/public'),
                          serveRoot: '/public',
                      }),
                      AuthModule,
                      AlternativeNamesModule,
                      MailModule,
                      AdminModule,
                      OauthModule.register(),
                  ]
                : []),
        ],
        controllers: [AppController],
        providers: [AppService],
    }
}
