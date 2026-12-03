import { HttpModule } from '@nestjs/axios'
import { BullModule } from '@nestjs/bullmq'
import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { JwtModule } from '@nestjs/jwt'

import { GamesModule } from '../games/games.module'
import { UsersModule } from '../users/users.module'
import { ModerationService } from '../utils/moderation.service'
import { LobbyListGateway } from './lobby-list.gateway'
import { LobbyReportsRepository } from './lobby-reports.repository'
import { LobbyController } from './lobby.controller'
import { LobbyGateway } from './lobby.gateway'
import { LobbyProcessor } from './lobby.processor'
import { LobbyStateModule } from './redis/lobby-state.module'
import { LobbyMusicLoaderService } from './services/lobby-music-loader.service'
import { LobbyUserService } from './services/lobby-user.service'
import { LobbyService } from './services/lobby.service'

@Module({
    controllers: [LobbyController],
    imports: [
        LobbyStateModule,
        UsersModule,
        GamesModule,
        BullModule.registerQueue({
            name: 'lobby',
        }),
        JwtModule.registerAsync({
            imports: [ConfigModule],
            useFactory: () => {
                return {
                    secret: process.env.JWT_SECRET,
                }
            },
        }),
        HttpModule,
    ],
    providers: [
        LobbyReportsRepository,
        LobbyService,
        LobbyGateway,
        LobbyListGateway,
        LobbyProcessor,
        LobbyUserService,
        LobbyMusicLoaderService,
        ModerationService,
    ],
    exports: [
        LobbyReportsRepository,
        LobbyService,
        LobbyUserService,
        LobbyGateway,
        LobbyListGateway,
    ],
})
export class LobbyModule {}
