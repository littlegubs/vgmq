import { spawn } from 'child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import * as path from 'path'

import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common'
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
import type { MusicUploadFileDto } from '../dto/music-upload.dto'
import type {
    Game,
    GameAlbum,
    GameDetail,
    GameListItem,
    GameToMusic,
    GameToMusicLinkRef,
} from '../game.types'
import { AlternativeNamesRepository } from '../repositories/alternative-names.repository'
import { GameAlbumsRepository } from '../repositories/game-albums.repository'
import { GameToMusicsRepository } from '../repositories/game-to-musics.repository'
import { GamesRepository } from '../repositories/games.repository'
import { TaxonomiesRepository } from '../repositories/taxonomies.repository'
import type {
    CachedGameSearchIndex,
    GameSearchIndexPayload,
} from '../types/game-search-index.interface'
import {
    toAlbumCoverResponse,
    toGameResponse,
    toGameToMusicLinkRef,
    toMusicFromFlatRow,
} from './game-response.helpers'

export const SEARCH_INDEX_CACHE_KEY = 'games:search-index:v1'
export const SEARCH_INDEX_CACHE_TTL_SECONDS = 300
const MUSIC_UPLOAD_SESSION_TTL_SECONDS = 3600

interface MusicUploadSession {
    slug: string
    userId: number
    files: Array<{
        path: string
        originalFilename: string
        mimeType: string
        size: number
    }>
}

export type CreateMusicUploadSessionResult =
    | { directUpload: false }
    | {
          directUpload: true
          uploadId: string
          uploads: Array<{ path: string; url: string; contentType: string }>
      }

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
        const { rows, total } = await this.gamesRepository.findByName(query, {
            showDisabled: options?.showDisabled,
            onlyShowWithoutMusics: options?.onlyShowWithoutMusics,
            filterByUserId:
                options?.filterByUser !== undefined ? options.filterByUser.id : undefined,
            sortBy: options?.sortBy,
            limit: options?.limit,
            skip: options?.skip,
            nsfw: options?.nsfw,
        })

        if (rows.length === 0) {
            return [[], total]
        }

        const gameIds = rows.map((row) => row.id)
        const currentUserId = options?.currentUserId ?? options?.filterByUser?.id
        const [platformsMap, selectedGameIds] = await Promise.all([
            this.taxonomiesRepository.findPlatformsByGameIds(gameIds),
            currentUserId !== undefined
                ? this.gamesRepository.findUserGameIdsForGames(currentUserId, gameIds)
                : Promise.resolve([]),
        ])
        const selectedSet = new Set(selectedGameIds)

        const items: GameListItem[] = rows.map((row) => ({
            ...toGameResponse(row),
            countMusics: Number(row.countMusics ?? 0),
            countUsers: row.playerCount,
            selectedByUser: selectedSet.has(row.id),
            platforms: platformsMap.get(row.id) ?? [],
        }))

        return [items, total]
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
        const toggled = await this.gamesRepository.toggleEnabled(slug)
        if (toggled === null) {
            throw new NotFoundException()
        }
        await this.invalidateSearchIndexCache()
        return this.getGameWithMusics(slug)
    }

    async createMusicUploadSession(
        game: Pick<Game, 'slug'>,
        files: MusicUploadFileDto[],
        user: Pick<User, 'id'>,
    ): Promise<CreateMusicUploadSessionResult> {
        if (!this.privateStorageService.getSignedUploadUrl) {
            return { directUpload: false }
        }

        const uploadId = randomUUID()
        const sessionFiles: MusicUploadSession['files'] = []
        const uploads: Array<{ path: string; url: string; contentType: string }> = []

        for (const file of files) {
            const filePath = `${game.slug}/${randomBytes(5).toString('hex')}.mp3`
            const url = await this.privateStorageService.getSignedUploadUrl(filePath, file.mimeType)
            sessionFiles.push({
                path: filePath,
                originalFilename: file.originalFilename,
                mimeType: file.mimeType,
                size: file.size,
            })
            uploads.push({ path: filePath, url, contentType: file.mimeType })
        }

        const session: MusicUploadSession = {
            slug: game.slug,
            userId: user.id,
            files: sessionFiles,
        }
        await this.redisClient.set(`music-upload:${uploadId}`, JSON.stringify(session), {
            EX: MUSIC_UPLOAD_SESSION_TTL_SECONDS,
        })

        return { directUpload: true, uploadId, uploads }
    }

    async finalizeMusicUploadSession(
        game: Pick<Game, 'id' | 'name' | 'slug'>,
        uploadId: string,
        user: User,
    ): Promise<void> {
        const raw = await this.redisClient.getDel(`music-upload:${uploadId}`)
        if (!raw) {
            throw new BadRequestException('Upload session expired or invalid')
        }
        const session = JSON.parse(raw) as MusicUploadSession
        if (session.slug !== game.slug || session.userId !== user.id) {
            throw new BadRequestException('Upload session expired or invalid')
        }

        const addedMusics: Array<{ title: string; artist: string | null }> = []
        const mm = await import('music-metadata')
        for (const file of session.files) {
            const buffer = await this.privateStorageService.getObject(file.path)
            if (buffer.length === 0) {
                throw new BadRequestException(`Uploaded file ${file.originalFilename} is empty`)
            }
            const added = await this.processAndRegisterMusicFile(
                game,
                buffer,
                {
                    path: file.path,
                    originalFilename: file.originalFilename,
                    mimeType: file.mimeType,
                    size: buffer.length,
                },
                user,
                mm,
            )
            addedMusics.push(added)
        }
        this.notifyAddedMusics(game, addedMusics, user)
    }

    async uploadMusics(
        game: Pick<Game, 'id' | 'name' | 'slug'>,
        files: Array<Express.Multer.File>,
        user: User,
    ): Promise<void> {
        const addedMusics: Array<{ title: string; artist: string | null }> = []
        const mm = await import('music-metadata')
        for (const file of files) {
            const filePath = `${game.slug}/${Math.random().toString(36).slice(2, 9)}${path.extname(
                file.originalname,
            )}`
            await this.privateStorageService.putObject(filePath, file.buffer)
            const added = await this.processAndRegisterMusicFile(
                game,
                file.buffer,
                {
                    path: filePath,
                    originalFilename: file.originalname,
                    mimeType: file.mimetype,
                    size: file.size,
                },
                user,
                mm,
            )
            addedMusics.push(added)
        }
        this.notifyAddedMusics(game, addedMusics, user)
    }

    private async processAndRegisterMusicFile(
        game: Pick<Game, 'id' | 'name' | 'slug'>,
        buffer: Buffer,
        file: { path: string; originalFilename: string; mimeType: string; size: number },
        user: User,
        mm: typeof import('music-metadata'),
    ): Promise<{ title: string; artist: string | null }> {
        const metadata = await mm.parseBuffer(buffer, file.mimeType, {
            duration: true,
            skipPostHeaders: true,
        })

        const exactDuration = await this.getExactMusicDuration(buffer).catch((err) => {
            console.warn('ffprobe failed, falling back to metadata guess', err)
            return metadata.format.duration ?? 0
        })
        const album = await this.generateAlbum(metadata, game, user)
        const title = metadata.common.title ?? file.originalFilename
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
                path: file.path,
                originalFilename: file.originalFilename,
                mimeType: file.mimeType,
                size: file.size,
            },
        })
        return { title: created.title, artist: created.artist }
    }

    private notifyAddedMusics(
        game: Pick<Game, 'id' | 'name' | 'slug'>,
        addedMusics: Array<{ title: string; artist: string | null }>,
        user: User,
    ): void {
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
        game: Pick<Game, 'id' | 'name' | 'slug'>,
        user?: User,
    ): Promise<Pick<GameAlbum, 'id' | 'name'> | null> {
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
        const gameRow = await this.gamesRepository.findBySlug(slug)
        if (gameRow === null) {
            throw new NotFoundException()
        }

        const [alternativeNames, platforms, collections, themes, genres, albumRows, gtmRows] =
            await Promise.all([
                this.alternativeNamesRepository.findByGameId(gameRow.id),
                this.taxonomiesRepository.findPlatformsByGameId(gameRow.id),
                this.taxonomiesRepository.findCollectionsByGameId(gameRow.id),
                this.taxonomiesRepository.findThemesByGameId(gameRow.id),
                this.taxonomiesRepository.findGenresByGameId(gameRow.id),
                this.gameAlbumsRepository.findByGameIdWithCover(gameRow.id),
                this.gameToMusicsRepository.findActiveByGameIdWithDetails(gameRow.id),
            ])

        const gtmIds = gtmRows.map((row) => row.id)
        const originalIds = Array.from(
            new Set(
                gtmRows
                    .map((row) => row.originalGameToMusicId)
                    .filter((id): id is number => id !== null),
            ),
        )

        const [derivedRows, originalRows] = await Promise.all([
            this.gameToMusicsRepository.findLinkRefsByOriginalIds(gtmIds),
            this.gameToMusicsRepository.findLinkRefsByIds(originalIds),
        ])

        const derivedMap = new Map<number, GameToMusicLinkRef[]>()
        for (const row of derivedRows) {
            if (row.originalGameToMusicId === null) {
                continue
            }
            const list = derivedMap.get(row.originalGameToMusicId) ?? []
            list.push(toGameToMusicLinkRef(row))
            derivedMap.set(row.originalGameToMusicId, list)
        }

        const originalMap = new Map<number, GameToMusicLinkRef>(
            originalRows.map((row) => [row.id, toGameToMusicLinkRef(row)]),
        )

        const albumNameById = new Map(albumRows.map((row) => [row.id, row.name]))
        const albumMusicsMap = new Map<number, GameToMusic[]>()
        const unalbumedMusics: GameToMusic[] = []

        for (const row of gtmRows) {
            const albumName = row.albumId !== null ? albumNameById.get(row.albumId) : undefined
            const gtm: GameToMusic = {
                id: row.id,
                type: row.type,
                title: row.title,
                artist: row.artist,
                track: row.track,
                disk: row.disk,
                deleted: row.deleted,
                guessAccuracy: row.guessAccuracy,
                playNumber: row.playNumber,
                addedById: row.addedById,
                albumId: row.albumId,
                gameId: row.gameId,
                musicId: row.musicId,
                originalGameToMusicId: row.originalGameToMusicId,
                createdAt: row.createdAt,
                updatedAt: row.updatedAt,
                album:
                    row.albumId !== null
                        ? {
                              id: row.albumId,
                              ...(albumName !== undefined ? { name: albumName } : {}),
                          }
                        : null,
                music: toMusicFromFlatRow(row),
                derivedGameToMusics: derivedMap.get(row.id) ?? [],
                originalGameToMusic:
                    row.originalGameToMusicId !== null
                        ? (originalMap.get(row.originalGameToMusicId) ?? null)
                        : null,
            }

            if (row.albumId !== null) {
                const list = albumMusicsMap.get(row.albumId) ?? []
                list.push(gtm)
                albumMusicsMap.set(row.albumId, list)
            } else {
                unalbumedMusics.push(gtm)
            }
        }

        const albums: GameAlbum[] = albumRows.map((row) => ({
            id: row.id,
            name: row.name,
            date: row.date,
            gameId: row.gameId,
            coverFileId: row.coverFileId,
            createdById: row.createdById,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
            cover: toAlbumCoverResponse(row),
            musics: albumMusicsMap.get(row.id) ?? [],
        }))

        return {
            ...toGameResponse(gameRow),
            alternativeNames,
            platforms,
            collections,
            themes,
            genres,
            albums,
            musics: unalbumedMusics,
        }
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
        const unalbumed = await this.gamesRepository.findUnalbumedMusics()
        await this.generateAlbumFromExistingFiles(unalbumed)
    }

    public async generateAlbumFromExistingFiles(
        musics: Awaited<ReturnType<GamesRepository['findUnalbumedMusics']>>,
        user?: User,
    ): Promise<void> {
        const mm = await import('music-metadata')
        for (const item of musics) {
            const buffer = await this.privateStorageService.getObject(item.filePath)
            const metadata = await mm.parseBuffer(buffer, item.fileMimeType, {
                duration: true,
            })
            const album = await this.generateAlbum(
                metadata,
                { id: item.gameId, name: item.gameName, slug: item.gameSlug },
                user,
            )
            await this.gameToMusicsRepository.updateMusicTrackInfo(item.musicId, {
                disk: metadata.common.disk?.no ?? null,
                track: metadata.common.track?.no ?? null,
            })
            if (album) {
                await this.gameToMusicsRepository.update(item.gameToMusicId, {
                    albumId: album.id,
                })
            }
        }
    }
}
