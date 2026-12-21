import { BullModule } from '@nestjs/bullmq'
import { Module, type ModuleMetadata } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { JwtModule } from '@nestjs/jwt'

import { type AppMode, getAppMode, isHttpModeEnabled, isRealtimeModeEnabled } from '../app-mode'
import { WsNotFoundExceptionFilter } from '../auth/exception-filter/ws-not-found.exception-filter'
import { WsUnauthorizedExceptionFilter } from '../auth/exception-filter/ws-unauthorized.exception-filter'
import { GamesModule } from '../games/games.module'
import { UsersModule } from '../users/users.module'
import { ModerationService } from '../utils/moderation.service'
import { LobbyEmitterService } from './lobby-emitter.service'
import { LobbyReportsRepository } from './lobby-reports.repository'
import { LobbyController } from './lobby.controller'
import { LobbyGateway } from './lobby.gateway'
import { LobbyProcessor } from './lobby.processor'
import { LobbyStateModule } from './redis/lobby-state.module'
import { LobbyAfkService } from './services/lobby-afk.service'
import { LobbyMusicLoaderService } from './services/lobby-music-loader.service'
import { LobbyUserService } from './services/lobby-user.service'
import { LobbyService } from './services/lobby.service'

export function buildLobbyModuleMetadata(mode: AppMode): ModuleMetadata {
    const httpEnabled = isHttpModeEnabled(mode)
    const realtimeEnabled = isRealtimeModeEnabled(mode)

    return {
        controllers: httpEnabled ? [LobbyController] : [],
        imports: [
            LobbyStateModule,
            UsersModule,
            GamesModule,
            BullModule.registerQueue({
                name: 'lobby',
            }),
            ...(realtimeEnabled
                ? [
                      JwtModule.registerAsync({
                          imports: [ConfigModule],
                          useFactory: () => {
                              return {
                                  secret: process.env.JWT_SECRET,
                              }
                          },
                      }),
                  ]
                : []),
        ],
        providers: [
            LobbyReportsRepository,
            LobbyEmitterService,
            LobbyService,
            LobbyUserService,
            ...(httpEnabled ? [ModerationService] : []),
            ...(realtimeEnabled
                ? [
                      LobbyGateway,
                      LobbyProcessor,
                      LobbyMusicLoaderService,
                      LobbyAfkService,
                      WsUnauthorizedExceptionFilter,
                      WsNotFoundExceptionFilter,
                  ]
                : []),
        ],
        exports: [
            LobbyReportsRepository,
            LobbyEmitterService,
            LobbyService,
            LobbyUserService,
            ...(realtimeEnabled ? [LobbyGateway] : []),
        ],
    }
}

@Module(buildLobbyModuleMetadata(getAppMode()))
export class LobbyModule {}
