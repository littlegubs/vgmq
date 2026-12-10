import { HttpService } from '@nestjs/axios'
import { NotFoundException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { Database } from '@vgmq/db'
import type { Kysely } from 'kysely'
import type { RedisClientType } from 'redis'
import { of } from 'rxjs'

import { AlternativeNamesService } from '../../alternative-names/alternative-names.service'
import { DiscordService } from '../../discord/discord.service'
import { FilesRepository } from '../../files/files.repository'
import { StorageService } from '../../storage/storage.interface'
import { hashPassword, validatePassword } from '../../users/user-password.util'
import { normalizeRoles } from '../../users/users.repository'
import { GameToMusicType, type GameDetail } from '../game.types'
import { IGDB_ACCESS_TOKEN_REDIS_KEY, IgdbHttpService } from '../http/igdb.http.service'
import { GamesService } from '../services/games.service'
import { AlternativeNamesRepository } from './alternative-names.repository'
import { GameAlbumsRepository } from './game-albums.repository'
import { GameToMusicsRepository } from './game-to-musics.repository'
import { GamesRepository } from './games.repository'
import type { TaxonomiesRepository } from './taxonomies.repository'

describe('Phase 4.3 Kysely Migration & Subscriber Parity', () => {
    describe('User password helpers & Postgres roles array normalization', () => {
        it('hashes passwords with bcrypt cost 8 and validates correctly', async () => {
            const hash = await hashPassword('s3cr3t-password')
            expect(hash).toMatch(/^\$2[aby]\$08\$/)
            await expect(validatePassword('s3cr3t-password', hash)).resolves.toBe(true)
            await expect(validatePassword('wrong', hash)).resolves.toBe(false)
            await expect(validatePassword('anything', null)).resolves.toBe(false)
        })

        it('normalizes both native JS arrays and node-pg literal role strings', () => {
            expect(normalizeRoles(['user', 'admin'])).toEqual(['user', 'admin'])
            expect(normalizeRoles('{user,admin,super_admin}')).toEqual([
                'user',
                'admin',
                'super_admin',
            ])
            expect(normalizeRoles('{}')).toEqual([])
            expect(normalizeRoles('{"user","unknown"}')).toEqual(['user'])
        })
    })

    describe('Subscriber parity for search-index cache invalidation', () => {
        it('GamesService.toggle delegates to GamesRepository.toggleEnabled and invalidates search index cache', async () => {
            const toggledGame = { id: 42, slug: 'chrono-trigger', enabled: false }
            const gameDetail = { id: 42, slug: 'chrono-trigger', enabled: false } as GameDetail
            const gamesRepository = {
                toggleEnabled: vi.fn().mockResolvedValue(toggledGame),
            } as unknown as GamesRepository
            const redisClient = {
                del: vi.fn().mockResolvedValue(1),
            } as unknown as RedisClientType

            const service = new GamesService(
                gamesRepository,
                {} as GameAlbumsRepository,
                {} as GameToMusicsRepository,
                {} as TaxonomiesRepository,
                {} as AlternativeNamesRepository,
                {} as FilesRepository,
                {} as StorageService,
                {} as StorageService,
                {} as DiscordService,
                {} as ConfigService,
                redisClient,
            )
            const getGameWithMusicsSpy = vi
                .spyOn(service, 'getGameWithMusics')
                .mockResolvedValue(gameDetail)

            const result = await service.toggle('chrono-trigger')
            expect(result).toBe(gameDetail)
            expect(gamesRepository.toggleEnabled).toHaveBeenCalledWith('chrono-trigger')
            expect(redisClient.del).toHaveBeenCalledTimes(1)
            expect(getGameWithMusicsSpy).toHaveBeenCalledWith('chrono-trigger')

            vi.mocked(gamesRepository.toggleEnabled).mockResolvedValueOnce(null)
            await expect(service.toggle('missing')).rejects.toThrow(NotFoundException)
        })

        it('AlternativeNamesService.toggle toggles alt name and invalidates search index cache', async () => {
            const altRepo = {
                toggleEnabled: vi.fn().mockResolvedValue({ id: 7, enabled: true }),
            } as unknown as AlternativeNamesRepository
            const gamesService = {
                invalidateSearchIndexCache: vi.fn().mockResolvedValue(undefined),
            } as unknown as GamesService

            const service = new AlternativeNamesService(altRepo, gamesService)
            await expect(service.toggle('7' as unknown as number)).resolves.toEqual({
                id: 7,
                enabled: true,
            })
            expect(altRepo.toggleEnabled).toHaveBeenCalledWith(7)
            expect(gamesService.invalidateSearchIndexCache).toHaveBeenCalledTimes(1)

            vi.mocked(altRepo.toggleEnabled).mockResolvedValueOnce(null)
            await expect(service.toggle(999)).rejects.toThrow(NotFoundException)
        })
    })

    describe('GameToMusicsRepository subscriber parity', () => {
        it('recordAccuracyAndRecompute skips update under 10 answers and updates rounded 4-decimal accuracy at >= 10', async () => {
            const updateSetMock = vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                    execute: vi.fn().mockResolvedValue(undefined),
                }),
            })
            let aggregateStats = { totalAnswers: 9, correctAnswers: 7 }

            const makeTrx = () => ({
                insertInto: vi.fn().mockReturnValue({
                    values: vi.fn().mockReturnValue({
                        execute: vi.fn().mockResolvedValue(undefined),
                    }),
                }),
                selectFrom: vi.fn().mockReturnValue({
                    select: vi.fn().mockReturnValue({
                        where: vi.fn().mockReturnValue({
                            executeTakeFirstOrThrow: vi.fn(async () => aggregateStats),
                        }),
                    }),
                }),
                updateTable: vi.fn().mockReturnValue({
                    set: updateSetMock,
                }),
            })

            const db = {
                transaction: () => ({
                    execute: async (fn: (trx: ReturnType<typeof makeTrx>) => Promise<void>) =>
                        fn(makeTrx()),
                }),
            } as unknown as Kysely<Database>

            const repo = new GameToMusicsRepository(db, {} as FilesRepository)

            await repo.recordAccuracyAndRecompute({
                gameToMusicId: 55,
                userId: 1,
                playedTheGame: true,
                correctAnswer: true,
                hintMode: false,
            })
            expect(updateSetMock).not.toHaveBeenCalled()

            aggregateStats = { totalAnswers: 12, correctAnswers: 7 }
            await repo.recordAccuracyAndRecompute({
                gameToMusicId: 55,
                userId: 2,
                playedTheGame: false,
                correctAnswer: true,
                hintMode: false,
            })
            expect(updateSetMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    guess_accuracy: 0.5833,
                }),
            )
        })

        it('permanentlyDeleteGameToMusic promotes derived rows and removes orphan music/file/storage only when remaining count is 0', async () => {
            const promoteSetMock = vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                    execute: vi.fn().mockResolvedValue(undefined),
                }),
            })
            const deleteFileRecord = vi.fn().mockResolvedValue({
                path: 'zelda/theme.mp3',
                isPrivate: true,
            })
            const deleteStorageObject = vi.fn().mockResolvedValue(undefined)
            let remainingCount = 0

            const makeTrx = () => ({
                selectFrom: vi.fn((table: string) => {
                    if (table === 'game_to_musics') {
                        return {
                            select: vi.fn((cols: unknown) => {
                                if (typeof cols === 'function') {
                                    return {
                                        where: vi.fn().mockReturnValue({
                                            executeTakeFirst: vi.fn(async () => ({
                                                total: remainingCount,
                                            })),
                                        }),
                                    }
                                }
                                return {
                                    where: vi.fn().mockReturnValue({
                                        executeTakeFirst: vi.fn().mockResolvedValue({
                                            id: 100,
                                            music_id: 200,
                                        }),
                                    }),
                                }
                            }),
                        }
                    }
                    throw new Error(`Unexpected select table ${table}`)
                }),
                updateTable: vi.fn().mockReturnValue({
                    set: promoteSetMock,
                }),
                deleteFrom: vi.fn((table: string) => {
                    if (table === 'game_to_musics') {
                        return {
                            where: vi.fn().mockReturnValue({
                                execute: vi.fn().mockResolvedValue(undefined),
                            }),
                        }
                    }
                    if (table === 'musics') {
                        return {
                            where: vi.fn().mockReturnValue({
                                returning: vi.fn().mockReturnValue({
                                    executeTakeFirst: vi.fn().mockResolvedValue({ file_id: 300 }),
                                }),
                            }),
                        }
                    }
                    throw new Error(`Unexpected delete table ${table}`)
                }),
            })

            const db = {
                transaction: () => ({
                    execute: async (fn: (trx: ReturnType<typeof makeTrx>) => Promise<unknown>) =>
                        fn(makeTrx()),
                }),
            } as unknown as Kysely<Database>

            const filesRepo = {
                deleteRecord: deleteFileRecord,
                deleteStorageObject,
            } as unknown as FilesRepository

            const repo = new GameToMusicsRepository(db, filesRepo)

            await repo.permanentlyDeleteGameToMusic(100)
            expect(promoteSetMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: GameToMusicType.Original,
                    original_game_to_music_id: null,
                }),
            )
            expect(deleteFileRecord).toHaveBeenCalledWith(300, expect.any(Object))
            expect(deleteStorageObject).toHaveBeenCalledWith({
                path: 'zelda/theme.mp3',
                isPrivate: true,
            })

            deleteFileRecord.mockClear()
            deleteStorageObject.mockClear()
            remainingCount = 2
            await repo.permanentlyDeleteGameToMusic(100)
            expect(deleteFileRecord).not.toHaveBeenCalled()
            expect(deleteStorageObject).not.toHaveBeenCalled()
        })
    })

    describe('IgdbHttpService Redis token caching', () => {
        it('returns Redis-cached token on hit and fetches + caches Twitch token with EX TTL on miss', async () => {
            const configService = {
                get: vi.fn((key: string) => {
                    if (key === 'TWITCH_CLIENT_ID') return 'client-id'
                    if (key === 'TWITCH_CLIENT_SECRET') return 'client-secret'
                    return undefined
                }),
            } as unknown as ConfigService

            const httpPost = vi.fn().mockReturnValue(
                of({
                    data: {
                        access_token: 'fresh-twitch-token',
                        expires_in: 5_000_000,
                        token_type: 'bearer',
                    },
                }),
            )
            const httpService = { post: httpPost } as unknown as HttpService

            const redisClientHit = {
                get: vi.fn().mockResolvedValue('cached-token'),
                set: vi.fn(),
            } as unknown as RedisClientType

            const hitService = new IgdbHttpService(httpService, configService, redisClientHit)
            await expect(hitService.getAccessToken()).resolves.toBe('cached-token')
            expect(httpPost).not.toHaveBeenCalled()

            const redisClientMiss = {
                get: vi.fn().mockResolvedValue(null),
                set: vi.fn().mockResolvedValue('OK'),
            } as unknown as RedisClientType

            const missService = new IgdbHttpService(httpService, configService, redisClientMiss)
            await expect(missService.getAccessToken()).resolves.toBe('fresh-twitch-token')
            expect(httpPost).toHaveBeenCalledTimes(1)
            expect(redisClientMiss.set).toHaveBeenCalledWith(
                IGDB_ACCESS_TOKEN_REDIS_KEY,
                'fresh-twitch-token',
                { EX: 30 * 24 * 60 * 60 },
            )
        })
    })
})
