import { JwtModule } from '@nestjs/jwt'

import { AdminModule } from './admin/admin.module'
import { AlternativeNamesModule } from './alternative-names/alternative-names.module'
import { getAppMode, isHttpModeEnabled, isRealtimeModeEnabled } from './app-mode'
import { buildAppModuleMetadata } from './app.module'
import { AuthModule } from './auth/auth.module'
import { WsNotFoundExceptionFilter } from './auth/exception-filter/ws-not-found.exception-filter'
import { WsUnauthorizedExceptionFilter } from './auth/exception-filter/ws-unauthorized.exception-filter'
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
import { MailModule } from './mail/mail.module'
import { OauthPatreonRepository } from './oauth/oauth-patreon.repository'
import { OauthModule } from './oauth/oauth.module'
import { PatreonService } from './oauth/services/patreon.service'
import { UsersController } from './users/users.controller'
import { buildUsersModuleMetadata } from './users/users.module'
import { UsersRepository } from './users/users.repository'
import { UsersService } from './users/users.service'
import { ModerationService } from './utils/moderation.service'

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

        expect(allImports).toContain(AuthModule)
        expect(allImports).toContain(MailModule)
        expect(allImports).toContain(AdminModule)
        expect(allImports).toContain(AlternativeNamesModule)
        expect(httpImports).toContain(AuthModule)
        expect(httpImports).toContain(MailModule)
        expect(httpImports).toContain(AdminModule)
        expect(httpImports).toContain(AlternativeNamesModule)
        expect(realtimeImports).not.toContain(AuthModule)
        expect(realtimeImports).not.toContain(MailModule)
        expect(realtimeImports).not.toContain(AdminModule)
        expect(realtimeImports).not.toContain(AlternativeNamesModule)

        const hasDynamicModule = (imports: typeof allImports, target: unknown) =>
            imports.some(
                (entry) =>
                    typeof entry === 'object' &&
                    entry !== null &&
                    'module' in entry &&
                    entry.module === target,
            )

        expect(hasDynamicModule(httpImports, OauthModule)).toBe(true)
        expect(hasDynamicModule(realtimeImports, OauthModule)).toBe(false)
    })

    it('gates UsersModule controller, AuthModule import, UsersService, and PatreonService by mode', () => {
        const httpMeta = buildUsersModuleMetadata('http')
        const realtimeMeta = buildUsersModuleMetadata('realtime')
        const allMeta = buildUsersModuleMetadata('all')

        expect(httpMeta.controllers).toEqual([UsersController])
        expect(httpMeta.imports).toHaveLength(2)
        expect(httpMeta.providers).toEqual([
            UsersRepository,
            OauthPatreonRepository,
            UsersService,
            PatreonService,
        ])
        expect(httpMeta.exports).toEqual([
            UsersRepository,
            OauthPatreonRepository,
            UsersService,
            PatreonService,
        ])

        expect(realtimeMeta.controllers).toEqual([])
        expect(realtimeMeta.imports).toEqual([])
        expect(realtimeMeta.providers).toEqual([UsersRepository, OauthPatreonRepository])
        expect(realtimeMeta.exports).toEqual([UsersRepository, OauthPatreonRepository])

        expect(allMeta.controllers).toEqual([UsersController])
        expect(allMeta.providers).toContain(UsersService)
        expect(allMeta.providers).toContain(PatreonService)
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

    it('gates LobbyModule controller, gateway, processors, moderation, JwtModule, and WS filters by mode', () => {
        const httpMeta = buildLobbyModuleMetadata('http')
        const realtimeMeta = buildLobbyModuleMetadata('realtime')
        const allMeta = buildLobbyModuleMetadata('all')

        const hasDynamicModule = (imports: NonNullable<typeof httpMeta.imports>, target: unknown) =>
            imports.some(
                (entry) =>
                    typeof entry === 'object' &&
                    entry !== null &&
                    'module' in entry &&
                    entry.module === target,
            )

        expect(httpMeta.controllers).toEqual([LobbyController])
        expect(hasDynamicModule(httpMeta.imports ?? [], JwtModule)).toBe(false)
        expect(httpMeta.providers).toContain(LobbyEmitterService)
        expect(httpMeta.providers).toContain(ModerationService)
        expect(httpMeta.providers).not.toContain(LobbyGateway)
        expect(httpMeta.providers).not.toContain(LobbyProcessor)
        expect(httpMeta.providers).not.toContain(LobbyMusicLoaderService)
        expect(httpMeta.providers).not.toContain(LobbyAfkService)
        expect(httpMeta.providers).not.toContain(WsUnauthorizedExceptionFilter)
        expect(httpMeta.providers).not.toContain(WsNotFoundExceptionFilter)
        expect(httpMeta.exports).not.toContain(LobbyGateway)

        expect(realtimeMeta.controllers).toEqual([])
        expect(hasDynamicModule(realtimeMeta.imports ?? [], JwtModule)).toBe(true)
        expect(realtimeMeta.providers).toContain(LobbyEmitterService)
        expect(realtimeMeta.providers).not.toContain(ModerationService)
        expect(realtimeMeta.providers).toContain(LobbyGateway)
        expect(realtimeMeta.providers).toContain(LobbyProcessor)
        expect(realtimeMeta.providers).toContain(LobbyMusicLoaderService)
        expect(realtimeMeta.providers).toContain(LobbyAfkService)
        expect(realtimeMeta.providers).toContain(WsUnauthorizedExceptionFilter)
        expect(realtimeMeta.providers).toContain(WsNotFoundExceptionFilter)
        expect(realtimeMeta.exports).toContain(LobbyGateway)

        expect(allMeta.controllers).toEqual([LobbyController])
        expect(hasDynamicModule(allMeta.imports ?? [], JwtModule)).toBe(true)
        expect(allMeta.providers).toContain(ModerationService)
        expect(allMeta.providers).toContain(LobbyGateway)
        expect(allMeta.providers).toContain(LobbyAfkService)
        expect(allMeta.providers).toContain(WsUnauthorizedExceptionFilter)
        expect(allMeta.providers).toContain(WsNotFoundExceptionFilter)
    })
})
