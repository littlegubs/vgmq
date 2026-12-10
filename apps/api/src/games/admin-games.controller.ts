import {
    BadRequestException,
    Body,
    Controller,
    Get,
    HttpCode,
    NotFoundException,
    Param,
    Patch,
    Post,
    Query,
    Req,
    UploadedFiles,
    UseGuards,
    UseInterceptors,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { FilesInterceptor } from '@nestjs/platform-express'
import dayjs from 'dayjs'
import type { Request } from 'express'

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { DiscordService } from '../discord/discord.service'
import { Role } from '../users/role.enum'
import { Roles } from '../users/roles.decorator'
import { RolesGuard } from '../users/roles.guard'
import type { User } from '../users/user.types'
import { GamesImportDto } from './dto/games-import.dto'
import { FinalizeMusicUploadDto, RequestMusicUploadUrlsDto } from './dto/music-upload.dto'
import type { GameDetail } from './game.types'
import { IgdbHttpService } from './http/igdb.http.service'
import { GameAlbumsRepository } from './repositories/game-albums.repository'
import { GameToMusicsRepository } from './repositories/game-to-musics.repository'
import { GamesRepository } from './repositories/games.repository'
import { CreateMusicUploadSessionResult, GamesService } from './services/games.service'
import { IgdbService } from './services/igdb.service'

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('admin/games')
export class AdminGamesController {
    constructor(
        private readonly gamesService: GamesService,
        private readonly igdbService: IgdbService,
        private readonly gamesRepository: GamesRepository,
        private readonly gameToMusicsRepository: GameToMusicsRepository,
        private readonly gameAlbumsRepository: GameAlbumsRepository,
        private readonly configService: ConfigService,
        private readonly igdbHttpService: IgdbHttpService,
        private readonly discordService: DiscordService,
    ) {}

    @Roles(Role.Admin, Role.SuperAdmin)
    @Get('import')
    @HttpCode(201)
    async importFromIgdb(
        @Query() query: GamesImportDto,
        @Req() request: Request,
    ): Promise<string[]> {
        const [igdbGame] = await this.igdbHttpService.getDataFromUrl(query.url)

        if (!igdbGame) throw new NotFoundException('the game was not found')

        const user = request.user as User
        const game = await this.igdbService.import(igdbGame, user)
        let gamesImported = [game.name]
        let { parent, versionParent } = game
        while (parent) {
            gamesImported = [...gamesImported, parent.name]
            parent = parent.parent
        }
        while (versionParent) {
            gamesImported = [...gamesImported, versionParent.name]
            versionParent = versionParent.versionParent
        }

        return gamesImported
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Get('/:slug')
    async get(@Param('slug') slug: string): Promise<GameDetail> {
        return this.gamesService.getGameWithMusics(slug)
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Patch('/:slug/toggle')
    async toggle(@Param('slug') slug: string): Promise<GameDetail> {
        return this.gamesService.toggle(slug)
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Get('/:slug/purge')
    async purge(@Param('slug') slug: string, @Req() request: Request): Promise<void> {
        const gameToPurge = await this.gamesRepository.findBySlug(slug)
        if (gameToPurge === null) {
            throw new NotFoundException()
        }

        const [activeMusics, albums] = await Promise.all([
            this.gameToMusicsRepository.findActiveByGameIdWithMusic(gameToPurge.id),
            this.gameAlbumsRepository.findByGameId(gameToPurge.id),
        ])

        const user = request.user as User

        let content = 'Game purged: The following have been deleted:\n'
        if (activeMusics.length > 0) {
            content += '- musics:\n'
            for (const gameToMusic of activeMusics) {
                content += `  - (#${gameToMusic.id}) ${
                    gameToMusic.title ?? gameToMusic.musicTitle
                } - ${gameToMusic.artist ?? gameToMusic.musicArtist}\n`
            }
        }
        if (albums.length > 0) {
            content += '- albums:\n'
            for (const album of albums) {
                content += `  - (#${album.id}) ${album.name}\n`
            }
        }

        content += '\n'
        content += `⚠️<@${this.configService.get(
            'DISCORD_GUBS_ID',
        )}> can restore these files within 30 days. After that, they will be permanently deleted.\n`
        content += 'Albums cannot be retrieved.'

        // Split message every 4000 characters to prevent Discord Bad Request
        for (let i = 0; i < content.length; i += 4000) {
            const chunk = content.slice(i, i + 4000)
            // don't try catch here, the message MUST be sent before deleting the file
            const response = await this.discordService.sendUpdateForGame({
                game: gameToPurge,
                content: chunk,
                user,
                type: 'danger',
            })

            if (response?.headers['x-ratelimit-remaining'] === '0') {
                await new Promise<void>((resolve) => {
                    setTimeout(
                        () => {
                            resolve()
                        },
                        Number(response.headers['x-ratelimit-reset-after']) * 1000,
                    )
                })
            }
        }
        await this.gameToMusicsRepository.softDeleteByGameId(gameToPurge.id)
        for (const album of albums) {
            await this.gameAlbumsRepository.deleteWithCoverCleanup(album.id)
        }
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Post(':slug/musics/upload-urls')
    @HttpCode(200)
    async requestMusicUploadUrls(
        @Param('slug') slug: string,
        @Body() body: RequestMusicUploadUrlsDto,
        @Req() request: Request,
    ): Promise<CreateMusicUploadSessionResult> {
        const user = request.user as User
        const game = await this.gamesRepository.findBySlug(slug)
        if (game === null) {
            throw new NotFoundException()
        }

        return this.gamesService.createMusicUploadSession(game, body.files, user)
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Post(':slug/musics/finalize')
    @HttpCode(200)
    async finalizeMusicUpload(
        @Param('slug') slug: string,
        @Body() body: FinalizeMusicUploadDto,
        @Req() request: Request,
    ): Promise<GameDetail> {
        const user = request.user as User
        const game = await this.gamesRepository.findBySlug(slug)
        if (game === null) {
            throw new NotFoundException()
        }

        await this.gamesService.finalizeMusicUploadSession(game, body.uploadId, user)
        return this.gamesService.getGameWithMusics(game.slug)
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @UseInterceptors(
        FilesInterceptor('files', 200, {
            limits: {
                fileSize: 157286400, // 150 MB
            },
            fileFilter(req, file, callback) {
                if (
                    !['audio/mpeg', 'audio/mp3'].includes(file.mimetype) ||
                    !new RegExp(/.\.(mp3)$/i).test(file.originalname)
                ) {
                    callback(new BadRequestException('File must be a valid mp3 file!'), false)
                }
                callback(null, true)
            },
        }),
    )
    @Roles(Role.Admin, Role.SuperAdmin)
    @Post(':slug/musics')
    async uploadMusic(
        @Param('slug') slug: string,
        @UploadedFiles() files: Array<Express.Multer.File>,
        @Req() request: Request,
    ): Promise<GameDetail> {
        const user = request.user as User
        const game = await this.gamesRepository.findBySlug(slug)
        if (game === null) {
            throw new NotFoundException()
        }

        await this.gamesService.uploadMusics(game, files, user)
        return this.gamesService.getGameWithMusics(game.slug)
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Post(':slug/create-album')
    async createAlbum(@Param('slug') slug: string, @Req() request: Request): Promise<GameDetail> {
        const user = request.user as User
        const game = await this.gamesRepository.findBySlug(slug)
        if (game === null) {
            throw new NotFoundException()
        }
        const album = await this.gameAlbumsRepository.create({
            name: 'new Album',
            date: dayjs().year().toString(),
            createdById: user.id,
            gameId: game.id,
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
        return this.gamesService.getGameWithMusics(game.slug)
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Get(':slug/generate-albums')
    async generateAlbums(
        @Param('slug') slug: string,
        @Req() request: Request,
    ): Promise<GameDetail> {
        const user = request.user as User
        const unalbumed = await this.gamesRepository.findUnalbumedMusics(slug)
        if (unalbumed.length === 0) {
            throw new NotFoundException()
        }
        await this.gamesService.generateAlbumFromExistingFiles(unalbumed, user)
        return this.gamesService.getGameWithMusics(unalbumed[0]!.gameSlug)
    }
}
