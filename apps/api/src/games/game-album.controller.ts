import { extname } from 'path'

import {
    BadRequestException,
    Body,
    Controller,
    Delete,
    Inject,
    NotFoundException,
    Param,
    Patch,
    Req,
    UploadedFile,
    UseGuards,
    UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import type { Request } from 'express'

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { DiscordService } from '../discord/discord.service'
import type { StoredFile } from '../files/file.types'
import { FilesRepository } from '../files/files.repository'
import { PUBLIC_STORAGE } from '../storage/storage.constants'
import { StorageService } from '../storage/storage.interface'
import { Role } from '../users/role.enum'
import { Roles } from '../users/roles.decorator'
import { RolesGuard } from '../users/roles.guard'
import type { User } from '../users/user.types'
import { GameAlbumDto } from './dto/game-album.dto'
import type { GameAlbum, GameDetail } from './game.types'
import { GameAlbumsRepository } from './repositories/game-albums.repository'
import { GamesService } from './services/games.service'

@Controller('admin/game-album')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.Admin, Role.SuperAdmin)
export class GameAlbumController {
    constructor(
        private readonly gamesService: GamesService,
        private readonly gameAlbumsRepository: GameAlbumsRepository,
        private readonly filesRepository: FilesRepository,
        @Inject(PUBLIC_STORAGE) private readonly publicStorageService: StorageService,
        private readonly discordService: DiscordService,
    ) {}

    @Roles(Role.Admin, Role.SuperAdmin)
    @Delete('/:id')
    async delete(@Param('id') id: number, @Req() request: Request): Promise<GameDetail> {
        const albumId = Number(id)
        const user = request.user as User
        const gameAlbum = await this.gameAlbumsRepository.findByIdWithGame(albumId)
        if (!gameAlbum) {
            throw new NotFoundException()
        }
        await this.gameAlbumsRepository.deleteWithCoverCleanup(albumId)
        try {
            void this.discordService.sendUpdateForGame({
                game: { name: gameAlbum.gameName, slug: gameAlbum.gameSlug },
                content: `Album deleted:\n **${gameAlbum.name}**`,
                user,
            })
        } catch (e) {
            console.error(e)
        }
        return this.gamesService.getGameWithMusics(gameAlbum.gameSlug)
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Patch('/:id')
    async edit(
        @Param('id') id: number,
        @Body() albumDto: GameAlbumDto,
        @Req() request: Request,
    ): Promise<Omit<GameAlbum, 'cover' | 'musics' | 'game'>> {
        const albumId = Number(id)
        const user = request.user as User
        const gameAlbum = await this.gameAlbumsRepository.findByIdWithGame(albumId)
        if (!gameAlbum) {
            throw new NotFoundException()
        }

        const updated = await this.gameAlbumsRepository.update(albumId, {
            name: albumDto.name,
            date: albumDto.date,
        })
        if (!updated) {
            throw new NotFoundException()
        }

        if (gameAlbum.name !== albumDto.name) {
            try {
                let content = `Updated album: \n`
                content += `- **name**: ${gameAlbum.name} **→** ${albumDto.name}\n`
                void this.discordService.sendUpdateForGame({
                    game: { name: gameAlbum.gameName, slug: gameAlbum.gameSlug },
                    content,
                    user,
                })
            } catch (e) {
                console.error(e)
            }
        }

        return updated
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @UseInterceptors(
        FileInterceptor('file', {
            limits: {
                fileSize: 3145728, // 3 MB
            },
            fileFilter(_req, file, callback) {
                if (!['image/jpeg', 'image/png'].includes(file.mimetype)) {
                    callback(
                        new BadRequestException('File must either be a .png or .j(e)pg'),
                        false,
                    )
                }
                callback(null, true)
            },
        }),
    )
    @Patch('/:id/cover')
    async editCover(
        @Param('id') id: number,
        @UploadedFile() file: Express.Multer.File,
        @Req() request: Request,
    ): Promise<StoredFile> {
        const albumId = Number(id)
        const user = request.user as User
        const gameAlbum = await this.gameAlbumsRepository.findByIdWithGame(albumId)
        if (!gameAlbum) {
            throw new NotFoundException()
        }

        const oldCoverFileId = gameAlbum.coverFileId
        const coverPath = `games/${gameAlbum.gameSlug}/${Math.random()
            .toString(36)
            .slice(2, 9)}${extname(file.originalname)}`
        await this.publicStorageService.putObject(coverPath, file.buffer)

        const newCover = await this.filesRepository.create({
            path: coverPath,
            originalFilename: file.originalname,
            mimeType: file.mimetype,
            size: file.size,
            isPrivate: false,
        })

        await this.gameAlbumsRepository.update(albumId, {
            coverFileId: newCover.id,
        })

        if (oldCoverFileId !== null) {
            await this.filesRepository.deleteRecordAndObject(oldCoverFileId)
        }

        try {
            let content = `Updated album: \n`
            content += `- **name**: ${gameAlbum.name}\n`
            void this.discordService.sendUpdateForGame({
                game: { name: gameAlbum.gameName, slug: gameAlbum.gameSlug },
                content,
                user,
            })
        } catch (e) {
            console.error(e)
        }

        return newCover
    }
}
