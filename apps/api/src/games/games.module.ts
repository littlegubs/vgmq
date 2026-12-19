import { HttpModule } from '@nestjs/axios'
import { BullModule } from '@nestjs/bullmq'
import { Module, type ModuleMetadata } from '@nestjs/common'

import { type AppMode, getAppMode, isHttpModeEnabled, isRealtimeModeEnabled } from '../app-mode'
import { DiscordModule } from '../discord/discord.module'
import { FilesRepository } from '../files/files.repository'
import { AdminGamesController } from './admin-games.controller'
import { GameAlbumController } from './game-album.controller'
import { GameToMusicController } from './game-to-music.controller'
import { GameProcessor } from './game.processor'
import { WebhookController } from './games-webhook.controller'
import { GamesController } from './games.controller'
import { IgdbHttpService } from './http/igdb.http.service'
import { IgdbWebhookProcessor } from './igdb-webhook.processor'
import { AlternativeNamesRepository } from './repositories/alternative-names.repository'
import { GameAlbumsRepository } from './repositories/game-albums.repository'
import { GameToMusicsRepository } from './repositories/game-to-musics.repository'
import { GamesRepository } from './repositories/games.repository'
import { TaxonomiesRepository } from './repositories/taxonomies.repository'
import { GameToMusicsService } from './services/game-to-musics.service'
import { GamesService } from './services/games.service'
import { IgdbService } from './services/igdb.service'

export function buildGamesModuleMetadata(mode: AppMode): ModuleMetadata {
    const httpEnabled = isHttpModeEnabled(mode)
    const realtimeEnabled = isRealtimeModeEnabled(mode)

    return {
        controllers: httpEnabled
            ? [
                  AdminGamesController,
                  GamesController,
                  GameToMusicController,
                  WebhookController,
                  GameAlbumController,
              ]
            : [],
        imports: [
            HttpModule,
            DiscordModule,
            BullModule.registerQueue({
                name: 'igdbWebhook',
            }),
            BullModule.registerQueue({
                name: 'game',
            }),
        ],
        providers: [
            FilesRepository,
            GamesRepository,
            GameAlbumsRepository,
            GameToMusicsRepository,
            TaxonomiesRepository,
            AlternativeNamesRepository,
            GamesService,
            IgdbService,
            IgdbHttpService,
            GameToMusicsService,
            ...(realtimeEnabled ? [IgdbWebhookProcessor, GameProcessor] : []),
        ],
        exports: [
            FilesRepository,
            GamesRepository,
            GameAlbumsRepository,
            GameToMusicsRepository,
            TaxonomiesRepository,
            AlternativeNamesRepository,
            GamesService,
            GameToMusicsService,
            IgdbService,
            IgdbHttpService,
        ],
    }
}

@Module(buildGamesModuleMetadata(getAppMode()))
export class GamesModule {}
