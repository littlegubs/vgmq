import { BadRequestException } from '@nestjs/common'
import type { ConfigService } from '@nestjs/config'
import type { RedisClientType } from 'redis'

import type { DiscordService } from '../../discord/discord.service'
import type { FilesRepository } from '../../files/files.repository'
import type { StorageService } from '../../storage/storage.interface'
import type { User } from '../../users/user.types'
import type { AlternativeNamesRepository } from '../repositories/alternative-names.repository'
import type { GameAlbumsRepository } from '../repositories/game-albums.repository'
import type { GameToMusicsRepository } from '../repositories/game-to-musics.repository'
import type { GamesRepository } from '../repositories/games.repository'
import type { TaxonomiesRepository } from '../repositories/taxonomies.repository'
import { GamesService } from './games.service'

vi.mock('music-metadata', () => ({
    parseBuffer: vi.fn().mockResolvedValue({
        common: { title: 'Title Screen', artist: 'Koji Kondo', disk: { no: 1 }, track: { no: 1 } },
        format: { duration: 120 },
    }),
}))

describe('GamesService direct music upload sessions', () => {
    const user = { id: 42, username: 'admin' } as unknown as User
    const game = { id: 7, name: 'Zelda', slug: 'zelda' }

    const makeService = (opts?: {
        getSignedUploadUrl?: ReturnType<typeof vi.fn>
        getObject?: ReturnType<typeof vi.fn>
        redisSet?: ReturnType<typeof vi.fn>
        redisGetDel?: ReturnType<typeof vi.fn>
        createWithMusicAndFile?: ReturnType<typeof vi.fn>
        sendUpdateForGame?: ReturnType<typeof vi.fn>
    }) => {
        const privateStorage = {
            putObject: vi.fn(),
            getObject: opts?.getObject ?? vi.fn().mockResolvedValue(Buffer.from('mp3-bytes')),
            deleteObject: vi.fn(),
            getPublicUrl: vi.fn(),
            ...(opts?.getSignedUploadUrl ? { getSignedUploadUrl: opts.getSignedUploadUrl } : {}),
        } as unknown as StorageService
        const gameToMusicsRepository = {
            createWithMusicAndFile:
                opts?.createWithMusicAndFile ??
                vi.fn().mockResolvedValue({ title: 'Title Screen', artist: 'Koji Kondo' }),
        } as unknown as GameToMusicsRepository
        const discordService = {
            sendUpdateForGame: opts?.sendUpdateForGame ?? vi.fn(),
        } as unknown as DiscordService
        const redisClient = {
            set: opts?.redisSet ?? vi.fn().mockResolvedValue('OK'),
            getDel: opts?.redisGetDel ?? vi.fn().mockResolvedValue(null),
        } as unknown as RedisClientType

        const service = new GamesService(
            {} as GamesRepository,
            {} as GameAlbumsRepository,
            gameToMusicsRepository,
            {} as TaxonomiesRepository,
            {} as AlternativeNamesRepository,
            {} as FilesRepository,
            privateStorage,
            {} as StorageService,
            discordService,
            { get: vi.fn() } as unknown as ConfigService,
            redisClient,
        )

        return { service, privateStorage, gameToMusicsRepository, discordService, redisClient }
    }

    it('returns directUpload: false when storage provider has no signed upload support', async () => {
        const { service } = makeService()

        const result = await service.createMusicUploadSession(
            game,
            [{ originalFilename: '01.mp3', mimeType: 'audio/mpeg', size: 1234 }],
            user,
        )

        expect(result).toEqual({ directUpload: false })
    })

    it('creates signed upload URLs and stores session in Redis', async () => {
        const getSignedUploadUrl = vi.fn().mockResolvedValue('https://gcs.example/put')
        const redisSet = vi.fn().mockResolvedValue('OK')
        const { service } = makeService({ getSignedUploadUrl, redisSet })

        const result = await service.createMusicUploadSession(
            game,
            [{ originalFilename: '01.mp3', mimeType: 'audio/mpeg', size: 1234 }],
            user,
        )

        expect(result.directUpload).toBe(true)
        if (!result.directUpload) throw new Error('expected directUpload true')
        expect(result.uploads).toHaveLength(1)
        expect(result.uploads[0]?.path).toMatch(/^zelda\/[0-9a-f]{10}\.mp3$/)
        expect(result.uploads[0]?.url).toBe('https://gcs.example/put')
        expect(redisSet).toHaveBeenCalledWith(
            `music-upload:${result.uploadId}`,
            expect.stringContaining('"slug":"zelda"'),
            { EX: 3600 },
        )
    })

    it('rejects expired or mismatched finalize sessions', async () => {
        const { service } = makeService({
            redisGetDel: vi.fn().mockResolvedValue(null),
        })

        await expect(service.finalizeMusicUploadSession(game, 'missing-id', user)).rejects.toThrow(
            BadRequestException,
        )

        const { service: mismatched } = makeService({
            redisGetDel: vi
                .fn()
                .mockResolvedValue(JSON.stringify({ slug: 'other-game', userId: 42, files: [] })),
        })
        await expect(mismatched.finalizeMusicUploadSession(game, 'id-1', user)).rejects.toThrow(
            BadRequestException,
        )
    })

    it('downloads uploaded objects, registers musics, and sends one Discord summary', async () => {
        const getObject = vi.fn().mockResolvedValue(Buffer.from('fake-mp3-data'))
        const createWithMusicAndFile = vi
            .fn()
            .mockResolvedValue({ title: 'Title Screen', artist: 'Koji Kondo' })
        const sendUpdateForGame = vi.fn()
        const { service } = makeService({
            getObject,
            createWithMusicAndFile,
            sendUpdateForGame,
            redisGetDel: vi.fn().mockResolvedValue(
                JSON.stringify({
                    slug: 'zelda',
                    userId: 42,
                    files: [
                        {
                            path: 'zelda/abc.mp3',
                            originalFilename: '01.mp3',
                            mimeType: 'audio/mpeg',
                            size: 100,
                        },
                    ],
                }),
            ),
        })
        vi.spyOn(
            service as unknown as { getExactMusicDuration: () => Promise<number> },
            'getExactMusicDuration',
        ).mockResolvedValue(99.5)

        await service.finalizeMusicUploadSession(game, 'session-1', user)

        expect(getObject).toHaveBeenCalledWith('zelda/abc.mp3')
        expect(createWithMusicAndFile).toHaveBeenCalledWith(
            expect.objectContaining({
                gameId: 7,
                addedById: 42,
                duration: 99.5,
                file: {
                    path: 'zelda/abc.mp3',
                    originalFilename: '01.mp3',
                    mimeType: 'audio/mpeg',
                    size: Buffer.from('fake-mp3-data').length,
                },
            }),
        )
        expect(sendUpdateForGame).toHaveBeenCalledTimes(1)
    })
})
