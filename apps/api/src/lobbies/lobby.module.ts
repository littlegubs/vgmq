import { HttpModule } from '@nestjs/axios'
import { BullModule } from '@nestjs/bullmq'
import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { JwtModule } from '@nestjs/jwt'
import { TypeOrmModule } from '@nestjs/typeorm'

import { Collection } from '../games/entity/collection.entity'
import { GameToMusic } from '../games/entity/game-to-music.entity'
import { Game } from '../games/entity/game.entity'
import { Genre } from '../games/entity/genre.entity'
import { MusicAccuracy } from '../games/entity/music-accuracy.entity'
import { Music } from '../games/entity/music.entity'
import { Screenshot } from '../games/entity/screenshot.entity'
import { Theme } from '../games/entity/theme.entity'
import { Video } from '../games/entity/video.entity'
import { OauthPatreon } from '../oauth/entities/oauth-patreon.entity'
import { PatreonService } from '../oauth/services/patreon.service'
import { User } from '../users/user.entity'
import { UsersService } from '../users/users.service'
import { ModerationService } from '../utils/moderation.service'
import { LobbyReport } from './entities/lobby-report.entity'
import { LobbyListGateway } from './lobby-list.gateway'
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
        TypeOrmModule.forFeature([
            LobbyReport,
            Game,
            GameToMusic,
            Music,
            User,
            MusicAccuracy,
            Video,
            Screenshot,
            Collection,
            Genre,
            Theme,
            OauthPatreon,
        ]),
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
        LobbyService,
        LobbyGateway,
        LobbyListGateway,
        LobbyProcessor,
        LobbyUserService,
        UsersService,
        LobbyMusicLoaderService,
        PatreonService,
        ModerationService,
    ],
    exports: [LobbyService, LobbyUserService, LobbyGateway, LobbyListGateway],
})
export class LobbyModule {}
