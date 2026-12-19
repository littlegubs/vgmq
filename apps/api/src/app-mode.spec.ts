import { AdminModule } from './admin/admin.module'
import { AlternativeNamesModule } from './alternative-names/alternative-names.module'
import { getAppMode, isHttpModeEnabled, isRealtimeModeEnabled } from './app-mode'
import { buildAppModuleMetadata } from './app.module'
import { AdminGamesController } from './games/admin-games.controller'
import { GameAlbumController } from './games/game-album.controller'
import { GameToMusicController } from './games/game-to-music.controller'
import { GameProcessor } from './games/game.processor'
import { WebhookController } from './games/games-webhook.controller'
import { GamesController } from './games/games.controller'
import { buildGamesModuleMetadata } from './games/games.module'
import { IgdbWebhookProcessor } from './games/igdb-webhook.processor'
import { LobbyEmitterService } from './lobbies/lobby-emitter.service'
import { LobbyController } from './lobbies/lobby.controller'
import { LobbyGateway } from './lobbies/lobby.gateway'
import { buildLobbyModuleMetadata } from './lobbies/lobby.module'
import { LobbyProcessor } from './lobbies/lobby.processor'
import { LobbyAfkService } from './lobbies/services/lobby-afk.service'
import { LobbyMusicLoaderService } from './lobbies/services/lobby-music-loader.service'
import { OauthModule } from './oauth/oauth.module'

describe('APP_MODE configuration & module wiring', () => {
    it('parses valid modes, defaults empty/undefined to all, and throws on invalid values', () => {
        expect(getAppMode(undefined)).toBe('all')
        expect(getAppMode('')).toBe('all')
        expect(getAppMode('   ')).toBe('all')
        expect(getAppMode('all')).toBe('all')
        expect(getAppMode('http')).toBe('http')
        expect(getAppMode('realtime')).toBe('realtime')

        expect(() => getAppMode('worker')).toThrow('Invalid APP_MODE "worker"')

        expect(isHttpModeEnabled('all')).toBe(true)
        expect(isHttpModeEnabled('http')).toBe(true)
        expect(isHttpModeEnabled('realtime')).toBe(false)

        expect(isRealtimeModeEnabled('all')).toBe(true)
        expect(isRealtimeModeEnabled('http')).toBe(false)
        expect(isRealtimeModeEnabled('realtime')).toBe(true)
    })

    it('gates HTTP-only modules in AppModule metadata', () => {
        const allImports = buildAppModuleMetadata('all').imports ?? []
        const httpImports = buildAppModuleMetadata('http').imports ?? []
        const realtimeImports = buildAppModuleMetadata('realtime').imports ?? []

        expect(allImports).toContain(AdminModule)
        expect(allImports).toContain(AlternativeNamesModule)
        expect(httpImports).toContain(AdminModule)
        expect(httpImports).toContain(AlternativeNamesModule)
        expect(realtimeImports).not.toContain(AdminModule)
        expect(realtimeImports).not.toContain(AlternativeNamesModule)

        const hasOauthDynamicModule = (imports: typeof allImports) =>
            imports.some(
                (entry) =>
                    typeof entry === 'object' &&
                    entry !== null &&
                    'module' in entry &&
                    entry.module === OauthModule,
            )

        expect(hasOauthDynamicModule(httpImports)).toBe(true)
        expect(hasOauthDynamicModule(realtimeImports)).toBe(false)
    })

    it('gates GamesModule controllers and BullMQ processors by mode', () => {
        const httpMeta = buildGamesModuleMetadata('http')
        const realtimeMeta = buildGamesModuleMetadata('realtime')
        const allMeta = buildGamesModuleMetadata('all')

        expect(httpMeta.controllers).toEqual([
            AdminGamesController,
            GamesController,
            GameToMusicController,
            WebhookController,
            GameAlbumController,
        ])
        expect(httpMeta.providers).not.toContain(IgdbWebhookProcessor)
        expect(httpMeta.providers).not.toContain(GameProcessor)

        expect(realtimeMeta.controllers).toEqual([])
        expect(realtimeMeta.providers).toContain(IgdbWebhookProcessor)
        expect(realtimeMeta.providers).toContain(GameProcessor)

        expect(allMeta.controllers).toHaveLength(5)
        expect(allMeta.providers).toContain(IgdbWebhookProcessor)
        expect(allMeta.providers).toContain(GameProcessor)
    })

    it('gates LobbyModule controller, gateway, processors, and LobbyAfkService by mode', () => {
        const httpMeta = buildLobbyModuleMetadata('http')
        const realtimeMeta = buildLobbyModuleMetadata('realtime')
        const allMeta = buildLobbyModuleMetadata('all')

        expect(httpMeta.controllers).toEqual([LobbyController])
        expect(httpMeta.providers).toContain(LobbyEmitterService)
        expect(httpMeta.providers).not.toContain(LobbyGateway)
        expect(httpMeta.providers).not.toContain(LobbyProcessor)
        expect(httpMeta.providers).not.toContain(LobbyMusicLoaderService)
        expect(httpMeta.providers).not.toContain(LobbyAfkService)
        expect(httpMeta.exports).not.toContain(LobbyGateway)

        expect(realtimeMeta.controllers).toEqual([])
        expect(realtimeMeta.providers).toContain(LobbyEmitterService)
        expect(realtimeMeta.providers).toContain(LobbyGateway)
        expect(realtimeMeta.providers).toContain(LobbyProcessor)
        expect(realtimeMeta.providers).toContain(LobbyMusicLoaderService)
        expect(realtimeMeta.providers).toContain(LobbyAfkService)
        expect(realtimeMeta.exports).toContain(LobbyGateway)

        expect(allMeta.controllers).toEqual([LobbyController])
        expect(allMeta.providers).toContain(LobbyGateway)
        expect(allMeta.providers).toContain(LobbyAfkService)
    })
})
