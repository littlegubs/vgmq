import { spawn } from 'child_process'
import { createHash } from 'node:crypto'
import * as path from 'path'

import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { extension } from 'mime-types'
import type { IAudioMetadata } from 'music-metadata'
import { Vibrant } from 'node-vibrant/node'
import type { RedisClientType } from 'redis'

import { DiscordService } from '../../discord/discord.service'
import { FilesRepository } from '../../files/files.repository'
import { PRIVATE_STORAGE, PUBLIC_STORAGE } from '../../storage/storage.constants'
import { StorageService } from '../../storage/storage.interface'
import type { User } from '../../users/user.types'
import { GameSearchSortBy } from '../dto/games-search.dto'
import type { Game, GameAlbum, GameDetail, GameListItem } from '../game.types'
import { AlternativeNamesRepository } from '../repositories/alternative-names.repository'
import { GameAlbumsRepository } from '../repositories/game-albums.repository'
import { GameToMusicsRepository } from '../repositories/game-to-musics.repository'
import { GamesRepository } from '../repositories/games.repository'
import { TaxonomiesRepository } from '../repositories/taxonomies.repository'
import type {
    CachedGameSearchIndex,
    GameSearchIndexPayload,
} from '../types/game-search-index.interface'

export const SEARCH_INDEX_CACHE_KEY = 'games:search-index:v1'
export const SEARCH_INDEX_CACHE_TTL_SECONDS = 300

const compareCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

@Injectable()
export class GamesService {
    private readonly logger = new Logger(GamesService.name)

    constructor(
        private readonly gamesRepository: GamesRepository,
        private readonly gameAlbumsRepository: GameAlbumsRepository,
        private readonly gameToMusicsRepository: GameToMusicsRepository,
        private readonly taxonomiesRepository: TaxonomiesRepository,
        private readonly alternativeNamesRepository: AlternativeNamesRepository,
        private readonly filesRepository: FilesRepository,
        @Inject(PRIVATE_STORAGE) private readonly privateStorageService: StorageService,
        @Inject(PUBLIC_STORAGE) private readonly publicStorageService: StorageService,
        private readonly discordService: DiscordService,
        private readonly configService: ConfigService,
        @Inject('RedisClient') private readonly redisClient: RedisClientType,
    ) {}

    async findByName(
        query: string,
        options?: {
            showDisabled?: boolean
            onlyShowWithoutMusics?: boolean
            filterByUser?: User
            currentUserId?: number
            sortBy?: GameSearchSortBy
            limit?: number
            skip?: number
            nsfw?: boolean
        },
    ): Promise<[GameListItem[], number]> {
        return this.gamesRepository.findByName(query, {
            showDisabled: options?.showDisabled,
            onlyShowWithoutMusics: options?.onlyShowWithoutMusics,
            filterByUserId:
                options?.filterByUser !== undefined ? options.filterByUser.id : undefined,
            currentUserId: options?.currentUserId ?? options?.filterByUser?.id,
            sortBy: options?.sortBy,
            limit: options?.limit,
            skip: options?.skip,
            nsfw: options?.nsfw,
        })
    }

    async getSearchIndex(): Promise<CachedGameSearchIndex> {
        try {
            const rawCached = await this.redisClient.get(SEARCH_INDEX_CACHE_KEY)
            if (rawCached) {
                const parsed = JSON.parse(rawCached) as Partial<CachedGameSearchIndex>
                if (typeof parsed.etag === 'string' && typeof parsed.payloadJson === 'string') {
                    return {
                        etag: parsed.etag,
                        payloadJson: parsed.payloadJson,
                    }
                }
            }
        } catch (error) {
            this.logger.warn('Failed to read search index from Redis cache', error)
        }

        const [enabledGameNames, enabledAltNames, collectionNames] = await Promise.all([
            this.gamesRepository.findEnabledGameNames(),
            this.alternativeNamesRepository.findEnabledNamesOfEnabledGames(),
            this.taxonomiesRepository.findAllCollectionNames(),
        ])

        const payload: GameSearchIndexPayload = {
            games: Array.from(new Set([...enabledGameNames, ...enabledAltNames])).sort(
                compareCodeUnit,
            ),
            collections: Array.from(new Set(collectionNames)).sort(compareCodeUnit),
        }
        const payloadJson = JSON.stringify(payload)
        const etag = `"${createHash('sha1').update(payloadJson).digest('hex')}"`
        const cached: CachedGameSearchIndex = { etag, payloadJson }

        try {
            await this.redisClient.set(SEARCH_INDEX_CACHE_KEY, JSON.stringify(cached), {
                EX: SEARCH_INDEX_CACHE_TTL_SECONDS,
            })
        } catch (error) {
            this.logger.warn('Failed to write search index to Redis cache', error)
        }

        return cached
    }

    async invalidateSearchIndexCache(): Promise<void> {
        try {
            await this.redisClient.del(SEARCH_INDEX_CACHE_KEY)
        } catch (error) {
            this.logger.warn('Failed to invalidate search index Redis cache', error)
        }
    }

    async getGamesIdsForUser(user: User): Promise<number[]> {
        return this.gamesRepository.getUserGameIds(user.id)
    }

    async toggle(slug: string): Promise<GameDetail> {
        const game = await this.gamesRepository.toggleEnabled(slug)
        if (game === null) {
            throw new NotFoundException()
        }
        await this.invalidateSearchIndexCache()
        return game
    }

    async uploadMusics(game: Game, files: Array<Express.Multer.File>, user: User): Promise<void> {
        const addedMusics: Array<{ title: string; artist: string | null }> = []
        const mm = await import('music-metadata')
        for (const file of files) {
            const metadata = await mm.parseBuffer(file.buffer, file.mimetype, {
                duration: true,
                skipPostHeaders: true,
            })

            const exactDuration = await this.getExactMusicDuration(file.buffer).catch((err) => {
                console.warn('ffprobe failed, falling back to metadata guess', err)
                return metadata.format.duration ?? 0
            })
            const filePath = `${game.slug}/${Math.random().toString(36).slice(2, 9)}${path.extname(
                file.originalname,
            )}`
            await this.privateStorageService.putObject(filePath, file.buffer)
            const album = await this.generateAlbum(metadata, game, user)
            const title = metadata.common.title ?? file.originalname
            const artist = metadata.common.artist ?? 'unknown artist'
            const disk = metadata.common.disk?.no ?? null
            const track = metadata.common.track?.no ?? null

            const created = await this.gameToMusicsRepository.createWithMusicAndFile({
                gameId: game.id,
                addedById: user.id,
                albumId: album?.id ?? null,
                title,
                artist,
                disk,
                track,
                duration: exactDuration,
                file: {
                    path: filePath,
                    originalFilename: file.originalname,
                    mimeType: file.mimetype,
                    size: file.size,
                },
            })
            addedMusics.push({ title: created.title, artist: created.artist })
        }
        try {
            let content = 'New musics added:\n'
            for (const music of addedMusics) {
                content += `${music.title} - ${music.artist}\n`
            }
            void this.discordService.sendUpdateForGame({ game, content, user, type: 'success' })
        } catch (e) {
            console.error(e)
        }
    }

    private async getExactMusicDuration(buffer: Buffer): Promise<number> {
        return new Promise((resolve, reject) => {
            const ffmpegPath = this.configService.get<string>('FFMPEG_PATH') ?? 'ffmpeg'
            const ffmpegArgs = this.configService.get<string>('FFMPEG_ARGS') ?? ''

            const commandArgs = `${ffmpegArgs} -i pipe:0 -vn -f null -`

            const ffmpegProcess = spawn(ffmpegPath, commandArgs.split(' ').filter(Boolean), {
                env: process.env,
                shell: true,
            })

            let stderrOutput = ''

            ffmpegProcess.stderr.on('data', (data: Buffer) => {
                stderrOutput += data.toString()
            })

            ffmpegProcess.stdout.on('data', () => {})

            ffmpegProcess.on('close', () => {
                const timeMatches = stderrOutput.match(/time=(\d{2}):(\d{2}):(\d{2}\.\d+)/g)
                const lastTime = timeMatches ? timeMatches[timeMatches.length - 1] : undefined

                if (lastTime) {
                    const timeString = lastTime.replace('time=', '')

                    const parts = timeString.split(':')
                    const hours = parseInt(parts[0] ?? '0', 10)
                    const minutes = parseInt(parts[1] ?? '0', 10)
                    const seconds = parseFloat(parts[2] ?? '0')

                    const totalSeconds = hours * 3600 + minutes * 60 + seconds
                    resolve(totalSeconds)
                } else {
                    reject(
                        new Error(
                            'Could not find Duration in ffmpeg output. Output: ' + stderrOutput,
                        ),
                    )
                }
            })

            ffmpegProcess.stdin.write(buffer)
            ffmpegProcess.stdin.end()
        })
    }

    private async generateAlbum(
        metadata: IAudioMetadata,
        game: Game,
        user?: User,
    ): Promise<null | GameAlbum> {
        const metadataAlbum = metadata.common.album
        if (metadataAlbum === undefined || metadataAlbum === '') {
            return null
        }

        const existing = await this.gameAlbumsRepository.findByNameAndGameId(metadataAlbum, game.id)
        if (existing !== null) {
            return existing
        }

        let coverFileId: number | null = null
        const metadataCover = metadata.common.picture?.[0]
        if (metadataCover !== undefined) {
            const coverExtension = extension(metadataCover.format)
            if (coverExtension !== false) {
                const coverPath = `games/${game.slug}/${Math.random()
                    .toString(36)
                    .slice(2, 9)}.${coverExtension}`
                await this.publicStorageService.putObject(
                    coverPath,
                    Buffer.from(metadataCover.data),
                )
                const coverFile = await this.filesRepository.create({
                    path: coverPath,
                    originalFilename: metadataAlbum,
                    mimeType: metadataCover.format,
                    size: metadataCover.data.byteLength,
                    isPrivate: false,
                })
                coverFileId = coverFile.id
            }
        }

        const album = await this.gameAlbumsRepository.create({
            gameId: game.id,
            name: metadataAlbum,
            date: String(metadata.common.year),
            createdById: user?.id ?? null,
            coverFileId,
        })

        try {
            void this.discordService.sendUpdateForGame({
                game,
                content: `new album created: **${album.name}**`,
                user,
                type: 'success',
            })
        } catch (e) {
            console.error(e)
        }

        return album
    }

    async getGameWithMusics(slug: string): Promise<GameDetail> {
        const game = await this.gamesRepository.getGameWithMusics(slug)
        if (game === null) {
            throw new NotFoundException()
        }
        return game
    }

    async updateGameCoverColorPalette(): Promise<void> {
        const gamesWithCover = await this.gamesRepository.findGamesWithCover()
        for (const game of gamesWithCover) {
            const colorPalette = await Vibrant.from(
                `https://images.igdb.com/igdb/image/upload/t_1080p/${game.coverImageId}.jpg`,
            ).getPalette()
            await this.gamesRepository.updateCoverPalette(
                game.id,
                colorPalette.DarkVibrant?.hex ?? null,
                colorPalette.Vibrant?.hex ?? null,
            )
        }
    }

    async generateAlbums(): Promise<void> {
        const gamesWithUnalbumed = await this.gamesRepository.findGamesWithUnalbumedMusics()
        for (const entry of gamesWithUnalbumed) {
            await this.generateAlbumFromExistingFiles(entry.game, entry.musics)
        }
    }

    public async generateAlbumFromExistingFiles(
        game: Game,
        musics: Awaited<
            ReturnType<GamesRepository['findGamesWithUnalbumedMusics']>
        >[number]['musics'],
        user?: User,
    ): Promise<void> {
        const mm = await import('music-metadata')
        for (const gameToMusic of musics) {
            if (!gameToMusic.music.file) {
                continue
            }
            const buffer = await this.privateStorageService.getObject(gameToMusic.music.file.path)
            const metadata = await mm.parseBuffer(buffer, gameToMusic.music.file.mimeType, {
                duration: true,
            })
            const album = await this.generateAlbum(metadata, game, user)
            await this.gameToMusicsRepository.updateMusicTrackInfo(gameToMusic.music.id, {
                disk: metadata.common.disk?.no ?? null,
                track: metadata.common.track?.no ?? null,
            })
            if (album) {
                await this.gameToMusicsRepository.update(gameToMusic.id, {
                    albumId: album.id,
                })
            }
        }
    }
}
