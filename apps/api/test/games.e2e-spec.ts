import {
    BadRequestException,
    HttpException,
    INestApplication,
    InternalServerErrorException,
    NotFoundException,
} from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { JwtModule, JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'
import { useContainer } from 'class-validator'
import request from 'supertest'

import { JwtStrategy } from '../src/auth/strategies/jwt.strategy'
import { DiscordService } from '../src/discord/discord.service'
import { exceptionPipe } from '../src/exception.pipe'
import { AdminGamesController } from '../src/games/admin-games.controller'
import type { GameListItem, ImportedGameTree } from '../src/games/game.types'
import { IgdbHttpService } from '../src/games/http/igdb.http.service'
import { GameAlbumsRepository } from '../src/games/repositories/game-albums.repository'
import { GameToMusicsRepository } from '../src/games/repositories/game-to-musics.repository'
import { GamesRepository } from '../src/games/repositories/games.repository'
import { GamesService } from '../src/games/services/games.service'
import { IgdbService } from '../src/games/services/igdb.service'
import { Role } from '../src/users/role.enum'
import type { User } from '../src/users/user.types'
import { UsersService } from '../src/users/users.service'

describe('GamesController (e2e)', () => {
    let app: INestApplication
    const gameService = {
        findByName: (): Promise<[GameListItem[], number]> => Promise.resolve([[], 0]),
    }
    let jwtService: JwtService
    let configService: ConfigService
    let jwtStrategy: JwtStrategy
    let igdbService: IgdbService
    const importedGame: ImportedGameTree = {
        id: 1,
        igdbId: 100,
        firstReleaseDate: null,
        name: 'game',
        slug: 'game',
        url: 'https://www.igdb.com/games/game',
        nsfw: false,
        enabled: true,
        playerCount: 0,
        addedById: null,
        typeId: null,
        parentId: 2,
        versionParentId: 3,
        coverImageId: null,
        coverBackgroundColorHex: null,
        coverColorHex: null,
        videos: [],
        screenshots: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        parent: {
            id: 2,
            igdbId: 101,
            firstReleaseDate: null,
            name: 'parentGame',
            slug: 'parent-game',
            url: 'https://www.igdb.com/games/parent-game',
            nsfw: false,
            enabled: true,
            playerCount: 0,
            addedById: null,
            typeId: null,
            parentId: null,
            versionParentId: null,
            coverImageId: null,
            coverBackgroundColorHex: null,
            coverColorHex: null,
            videos: [],
            screenshots: [],
            createdAt: new Date(),
            updatedAt: new Date(),
        },
        versionParent: {
            id: 3,
            igdbId: 102,
            firstReleaseDate: null,
            name: 'versionParent',
            slug: 'version-parent',
            url: 'https://www.igdb.com/games/version-parent',
            nsfw: false,
            enabled: true,
            playerCount: 0,
            addedById: null,
            typeId: null,
            parentId: null,
            versionParentId: null,
            coverImageId: null,
            coverBackgroundColorHex: null,
            coverColorHex: null,
            videos: [],
            screenshots: [],
            createdAt: new Date(),
            updatedAt: new Date(),
        },
    }

    beforeAll(async () => {
        const moduleFixture = await Test.createTestingModule({
            imports: [
                ConfigModule.forRoot({
                    envFilePath: ['.env.local', '.env'],
                }),
                JwtModule.registerAsync({
                    imports: [ConfigModule],
                    useFactory: () => {
                        return {
                            secret: process.env.JWT_SECRET,
                        }
                    },
                }),
            ],
            controllers: [AdminGamesController],
            providers: [
                {
                    provide: IgdbService,
                    useValue: {
                        import: (): Promise<ImportedGameTree> => {
                            return Promise.resolve(importedGame)
                        },
                    },
                },
                {
                    provide: GamesService,
                    useValue: gameService,
                },
                { provide: GamesRepository, useValue: {} },
                { provide: GameToMusicsRepository, useValue: {} },
                { provide: GameAlbumsRepository, useValue: {} },
                { provide: IgdbHttpService, useValue: {} },
                { provide: DiscordService, useValue: {} },
                {
                    provide: UsersService,
                    useValue: {},
                },
                JwtStrategy,
                ConfigService,
            ],
        }).compile()

        app = moduleFixture.createNestApplication()
        useContainer(app, { fallbackOnErrors: true })
        app.useGlobalPipes(exceptionPipe)
        jwtService = moduleFixture.get(JwtService)
        configService = moduleFixture.get(ConfigService)
        jwtStrategy = moduleFixture.get(JwtStrategy)
        igdbService = moduleFixture.get(IgdbService)

        await app.init()
    })
    let accessToken: string
    beforeAll(() => {
        accessToken = jwtService.sign(
            { username: 'yoyo' },
            {
                secret: configService.get('JWT_ACCESS_TOKEN_SECRET'),
                expiresIn: '1h',
            },
        )
        vi.spyOn(jwtStrategy, 'validate').mockImplementation(() =>
            Promise.resolve({ roles: [Role.User] } as User),
        )
    })
    describe('(GET) games', () => {
        it('should return 401: not connected', async () => {
            return request(app.getHttpServer()).get('/games').expect(401, {
                statusCode: 401,
                message: 'Unauthorized',
            })
        })
        it('should return 401: wrong bearer token', () => {
            return request(app.getHttpServer())
                .get('/games')
                .set('Authorization', 'bearer xdd')
                .expect(401, {
                    statusCode: 401,
                    message: 'Unauthorized',
                })
        })
        it('should return 400: missing query field', async () => {
            return request(app.getHttpServer())
                .get('/games')
                .set('Authorization', `bearer ${accessToken}`)
                .expect(400, {
                    error: 'Bad Request',
                    message: [
                        {
                            errors: ['query should not be null or undefined'],
                            property: 'query',
                        },
                    ],
                    statusCode: 400,
                })
        })
        it('should return 200', async () => {
            return request(app.getHttpServer())
                .get('/games')
                .query({
                    query: 'yoyo',
                })
                .set('Authorization', `bearer ${accessToken}`)
                .expect(
                    200,
                    await gameService.findByName().then(([data, count]) => {
                        return { data, count }
                    }),
                )
        })
    })

    describe('(GET) import game', () => {
        it('should return 401: not connected', async () => {
            return request(app.getHttpServer()).get('/games/import').expect(401, {
                statusCode: 401,
                message: 'Unauthorized',
            })
        })
        it('should return 401: wrong bearer token', () => {
            return request(app.getHttpServer())
                .get('/games/import')
                .set('Authorization', 'bearer xdd')
                .expect(401, {
                    statusCode: 401,
                    message: 'Unauthorized',
                })
        })
        it('should return 401: user not found', () => {
            vi.spyOn(jwtStrategy, 'validate').mockImplementationOnce(() => Promise.resolve(null))
            return request(app.getHttpServer())
                .get('/games/import')
                .set('Authorization', `bearer ${accessToken}`)
                .expect(401, {
                    statusCode: 401,
                    message: 'Unauthorized',
                })
        })
        it('should return 403: user not admin', async () => {
            vi.spyOn(jwtStrategy, 'validate').mockImplementationOnce(() =>
                Promise.resolve({ roles: [Role.User] } as User),
            )
            return request(app.getHttpServer())
                .get('/games/import')
                .set('Authorization', `bearer ${accessToken}`)
                .expect(403, { statusCode: 403, message: 'Forbidden resource', error: 'Forbidden' })
        })
        it('should return 400: missing url property', async () => {
            vi.spyOn(jwtStrategy, 'validate').mockImplementation(() =>
                Promise.resolve({ roles: [Role.User, Role.Admin] } as User),
            )
            return request(app.getHttpServer())
                .get('/games/import')
                .set('Authorization', `bearer ${accessToken}`)
                .expect(400, {
                    error: 'Bad Request',
                    message: [
                        {
                            errors: ['url must a valid URL address'],
                            property: 'url',
                        },
                    ],
                    statusCode: 400,
                })
        })
        it('should return 400: url not from igdb domain', async () => {
            vi.spyOn(jwtStrategy, 'validate').mockImplementation(() =>
                Promise.resolve({ roles: [Role.User, Role.Admin] } as User),
            )
            return request(app.getHttpServer())
                .get('/games/import')
                .query({
                    url: 'https://google.com',
                })
                .set('Authorization', `bearer ${accessToken}`)
                .expect(400, {
                    error: 'Bad Request',
                    message: [
                        {
                            errors: ['url must a valid URL address'],
                            property: 'url',
                        },
                    ],
                    statusCode: 400,
                })
        })
        it('should return 404', async () => {
            vi.spyOn(jwtStrategy, 'validate').mockImplementation(() =>
                Promise.resolve({ roles: [Role.User, Role.Admin] } as User),
            )
            vi.spyOn(igdbService, 'import').mockImplementationOnce(() => {
                throw new NotFoundException('the game was not found')
            })
            return request(app.getHttpServer())
                .get('/games/import')
                .query({
                    url: 'https://www.igdb.com',
                })
                .set('Authorization', `bearer ${accessToken}`)
                .expect(404, {
                    error: 'Not Found',
                    message: 'the game was not found',
                    statusCode: 404,
                })
        })
        it('should return 400', async () => {
            vi.spyOn(jwtStrategy, 'validate').mockImplementation(() =>
                Promise.resolve({ roles: [Role.User, Role.Admin] } as User),
            )
            vi.spyOn(igdbService, 'import').mockImplementationOnce(() => {
                throw new BadRequestException('the game has no release date')
            })
            return request(app.getHttpServer())
                .get('/games/import')
                .query({
                    url: 'https://www.igdb.com',
                })
                .set('Authorization', `bearer ${accessToken}`)
                .expect(400, {
                    error: 'Bad Request',
                    message: 'the game has no release date',
                    statusCode: 400,
                })
        })
        it('should return 429', async () => {
            vi.spyOn(jwtStrategy, 'validate').mockImplementation(() =>
                Promise.resolve({ roles: [Role.User, Role.Admin] } as User),
            )
            vi.spyOn(igdbService, 'import').mockImplementationOnce(() => {
                throw new HttpException('IGDB api limit reached, please try again later', 429)
            })
            return request(app.getHttpServer())
                .get('/games/import')
                .query({
                    url: 'https://www.igdb.com',
                })
                .set('Authorization', `bearer ${accessToken}`)
                .expect(429, {
                    message: 'IGDB api limit reached, please try again later',
                    statusCode: 429,
                })
        })
        it('should return 500', async () => {
            vi.spyOn(jwtStrategy, 'validate').mockImplementation(() =>
                Promise.resolve({ roles: [Role.User, Role.Admin] } as User),
            )
            vi.spyOn(igdbService, 'import').mockImplementationOnce(() => {
                throw new InternalServerErrorException()
            })
            return request(app.getHttpServer())
                .get('/games/import')
                .query({
                    url: 'https://www.igdb.com',
                })
                .set('Authorization', `bearer ${accessToken}`)
                .expect(500, {
                    message: 'Internal Server Error',
                    statusCode: 500,
                })
        })
        it('should return 201', async () => {
            vi.spyOn(jwtStrategy, 'validate').mockImplementation(() =>
                Promise.resolve({ roles: [Role.User, Role.Admin] } as User),
            )
            return request(app.getHttpServer())
                .get('/games/import')
                .query({
                    url: 'https://www.igdb.com',
                })
                .set('Authorization', `bearer ${accessToken}`)
                .expect(201, [
                    importedGame.name,
                    importedGame.parent?.name,
                    importedGame.versionParent?.name,
                ])
        })
    })

    afterAll(async () => {
        await app.close()
    })
})
