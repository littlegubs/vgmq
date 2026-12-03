import { createHash } from 'node:crypto'

import { PATH_METADATA } from '@nestjs/common/constants'
import { ConfigService } from '@nestjs/config'
import type { Request, Response } from 'express'
import { RedisClientType } from 'redis'

import { DiscordService } from '../../discord/discord.service'
import { FilesRepository } from '../../files/files.repository'
import { StorageService } from '../../storage/storage.interface'
import { GamesController } from '../games.controller'
import { IgdbHttpService } from '../http/igdb.http.service'
import { AlternativeNamesRepository } from '../repositories/alternative-names.repository'
import { GameAlbumsRepository } from '../repositories/game-albums.repository'
import { GameToMusicsRepository } from '../repositories/game-to-musics.repository'
import { GamesRepository } from '../repositories/games.repository'
import { TaxonomiesRepository } from '../repositories/taxonomies.repository'
import {
    GamesService,
    SEARCH_INDEX_CACHE_KEY,
    SEARCH_INDEX_CACHE_TTL_SECONDS,
} from './games.service'
import { IgdbService } from './igdb.service'

function createResponseMock() {
    const headers: Record<string, string> = {}
    let statusCode = 200
    let body: string | undefined

    const res = {
        setHeader: vi.fn((name: string, value: string) => {
            headers[name.toLowerCase()] = value
        }),
        status: vi.fn((code: number) => {
            statusCode = code
            return res
        }),
        end: vi.fn(),
        send: vi.fn((payload: string) => {
            body = payload
            return res
        }),
    }

    return {
        res: res as unknown as Response,
        mock: res,
        getHeaders: () => headers,
        getStatus: () => statusCode,
        getBody: () => body,
    }
}

describe('Games search-index (Step 2.1)', () => {
    describe('GamesService.getSearchIndex & invalidateSearchIndexCache', () => {
        const makeService = (opts?: {
            gameNames?: string[]
            altNames?: string[]
            collectionNames?: string[]
            redisGet?: ReturnType<typeof vi.fn>
            redisSet?: ReturnType<typeof vi.fn>
            redisDel?: ReturnType<typeof vi.fn>
        }) => {
            const gamesRepository = {
                findEnabledGameNames: vi.fn().mockResolvedValue(opts?.gameNames ?? []),
            } as unknown as GamesRepository
            const alternativeNamesRepository = {
                findEnabledNamesOfEnabledGames: vi.fn().mockResolvedValue(opts?.altNames ?? []),
            } as unknown as AlternativeNamesRepository
            const taxonomiesRepository = {
                findAllCollectionNames: vi.fn().mockResolvedValue(opts?.collectionNames ?? []),
            } as unknown as TaxonomiesRepository

            const redisClient = {
                get: opts?.redisGet ?? vi.fn().mockResolvedValue(null),
                set: opts?.redisSet ?? vi.fn().mockResolvedValue('OK'),
                del: opts?.redisDel ?? vi.fn().mockResolvedValue(1),
            } as unknown as RedisClientType

            const service = new GamesService(
                gamesRepository,
                {} as GameAlbumsRepository,
                {} as GameToMusicsRepository,
                taxonomiesRepository,
                alternativeNamesRepository,
                {} as FilesRepository,
                {} as StorageService,
                {} as StorageService,
                {} as DiscordService,
                {} as ConfigService,
                redisClient,
            )

            return {
                service,
                gamesRepository,
                alternativeNamesRepository,
                taxonomiesRepository,
            }
        }

        it('queries enabled games, enabled alternative names of enabled games, and collections, deduplicates, sorts by code unit, computes SHA-1 ETag, and caches in Redis', async () => {
            const redisSet = vi.fn().mockResolvedValue('OK')
            const { service, gamesRepository, alternativeNamesRepository, taxonomiesRepository } =
                makeService({
                    gameNames: ['Zelda', 'Pokémon', 'Halo', 'Halo'],
                    altNames: ['Pocket Monsters', 'Halo'],
                    collectionNames: ['The Legend of Zelda', 'Halo'],
                    redisSet,
                })

            const result = await service.getSearchIndex()

            expect(gamesRepository.findEnabledGameNames).toHaveBeenCalledTimes(1)
            expect(alternativeNamesRepository.findEnabledNamesOfEnabledGames).toHaveBeenCalledTimes(
                1,
            )
            expect(taxonomiesRepository.findAllCollectionNames).toHaveBeenCalledTimes(1)

            const expectedPayload = {
                games: ['Halo', 'Pocket Monsters', 'Pokémon', 'Zelda'],
                collections: ['Halo', 'The Legend of Zelda'],
            }
            const expectedJson = JSON.stringify(expectedPayload)
            const expectedEtag = `"${createHash('sha1').update(expectedJson).digest('hex')}"`

            expect(result).toEqual({
                etag: expectedEtag,
                payloadJson: expectedJson,
            })
            expect(redisSet).toHaveBeenCalledWith(SEARCH_INDEX_CACHE_KEY, JSON.stringify(result), {
                EX: SEARCH_INDEX_CACHE_TTL_SECONDS,
            })
        })

        it('returns cached Redis payload without querying repositories on cache hit', async () => {
            const cached = {
                etag: '"abc123"',
                payloadJson: '{"games":["Halo"],"collections":[]}',
            }
            const redisGet = vi.fn().mockResolvedValue(JSON.stringify(cached))
            const { service, gamesRepository, alternativeNamesRepository, taxonomiesRepository } =
                makeService({ redisGet })

            const result = await service.getSearchIndex()

            expect(result).toEqual(cached)
            expect(gamesRepository.findEnabledGameNames).not.toHaveBeenCalled()
            expect(alternativeNamesRepository.findEnabledNamesOfEnabledGames).not.toHaveBeenCalled()
            expect(taxonomiesRepository.findAllCollectionNames).not.toHaveBeenCalled()
        })

        it('falls back to DB when Redis read or write fails', async () => {
            const redisGet = vi.fn().mockRejectedValue(new Error('Redis down'))
            const redisSet = vi.fn().mockRejectedValue(new Error('Redis down'))
            const { service } = makeService({
                gameNames: ['Okami'],
                redisGet,
                redisSet,
            })

            const result = await service.getSearchIndex()

            expect(JSON.parse(result.payloadJson)).toEqual({
                games: ['Okami'],
                collections: [],
            })
        })

        it('invalidates the Redis cache key without throwing on Redis error', async () => {
            const redisDel = vi.fn().mockResolvedValue(1)
            const { service } = makeService({ redisDel })

            await service.invalidateSearchIndexCache()
            expect(redisDel).toHaveBeenCalledWith(SEARCH_INDEX_CACHE_KEY)

            const failingService = makeService({
                redisDel: vi.fn().mockRejectedValue(new Error('Redis down')),
            }).service
            await expect(failingService.invalidateSearchIndexCache()).resolves.toBeUndefined()
        })
    })

    describe('GamesController.getSearchIndex', () => {
        const samplePayload = JSON.stringify({
            games: ['Halo', 'Ōkami'],
            collections: ['Halo'],
        })
        const sampleEtag = `"${createHash('sha1').update(samplePayload).digest('hex')}"`

        const makeController = () => {
            const getSearchIndex = vi.fn().mockResolvedValue({
                etag: sampleEtag,
                payloadJson: samplePayload,
            })
            const controller = new GamesController(
                { getSearchIndex } as unknown as GamesService,
                {} as IgdbService,
                {} as GamesRepository,
                {} as TaxonomiesRepository,
                {} as IgdbHttpService,
            )
            return { controller, getSearchIndex }
        }

        it('registers /search-index before /:slug on GamesController', () => {
            const methodNames = Object.getOwnPropertyNames(GamesController.prototype)
            const searchIndexPos = methodNames.indexOf('getSearchIndex')
            const slugPos = methodNames.indexOf('get')
            expect(searchIndexPos).toBeGreaterThan(-1)
            expect(slugPos).toBeGreaterThan(searchIndexPos)

            const searchIndexPath = Reflect.getMetadata(
                PATH_METADATA,
                GamesController.prototype.getSearchIndex,
            )
            const slugPath = Reflect.getMetadata(PATH_METADATA, GamesController.prototype.get)
            expect(searchIndexPath).toBe('/search-index')
            expect(slugPath).toBe('/:slug')
        })

        it('returns 200 with ETag, Cache-Control, and JSON body when no If-None-Match header is sent', async () => {
            const { controller } = makeController()
            const responseMock = createResponseMock()
            const req = { headers: {} } as Request

            await controller.getSearchIndex(req, responseMock.res)

            expect(responseMock.getStatus()).toBe(200)
            expect(responseMock.getHeaders()['etag']).toBe(sampleEtag)
            expect(responseMock.getHeaders()['cache-control']).toBe('private, no-cache')
            expect(responseMock.getHeaders()['content-type']).toBe(
                'application/json; charset=utf-8',
            )
            expect(responseMock.getBody()).toBe(samplePayload)
        })

        it('returns 304 with empty body when If-None-Match matches exact ETag or weak W/ ETag', async () => {
            const { controller } = makeController()

            const exactRes = createResponseMock()
            await controller.getSearchIndex(
                { headers: { 'if-none-match': sampleEtag } } as unknown as Request,
                exactRes.res,
            )
            expect(exactRes.getStatus()).toBe(304)
            expect(exactRes.getBody()).toBeUndefined()
            expect(exactRes.mock.end).toHaveBeenCalledTimes(1)
            expect(exactRes.getHeaders()['etag']).toBe(sampleEtag)

            const weakRes = createResponseMock()
            await controller.getSearchIndex(
                { headers: { 'if-none-match': `W/${sampleEtag}` } } as unknown as Request,
                weakRes.res,
            )
            expect(weakRes.getStatus()).toBe(304)
            expect(weakRes.getBody()).toBeUndefined()
            expect(weakRes.mock.end).toHaveBeenCalledTimes(1)
        })

        it('returns 200 when If-None-Match does not match', async () => {
            const { controller } = makeController()
            const responseMock = createResponseMock()

            await controller.getSearchIndex(
                { headers: { 'if-none-match': '"stale-etag"' } } as unknown as Request,
                responseMock.res,
            )

            expect(responseMock.getStatus()).toBe(200)
            expect(responseMock.getBody()).toBe(samplePayload)
        })
    })
})
