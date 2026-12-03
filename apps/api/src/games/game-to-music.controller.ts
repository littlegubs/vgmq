import {
    BadRequestException,
    Body,
    Controller,
    Delete,
    Get,
    Inject,
    NotFoundException,
    Param,
    Patch,
    Post,
    Req,
    Response,
    StreamableFile,
    UseGuards,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { Request, Response as ExpressResponse } from 'express'

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { DiscordService } from '../discord/discord.service'
import { PRIVATE_STORAGE } from '../storage/storage.constants'
import { StorageService } from '../storage/storage.interface'
import { Role } from '../users/role.enum'
import { Roles } from '../users/roles.decorator'
import { RolesGuard } from '../users/roles.guard'
import type { User } from '../users/user.types'
import { AddDerivedGameToMusicDto } from './dto/add-derived-game-to-music.dto'
import { GameToMusicEditDto } from './dto/game-to-music-edit.dto'
import { LinkGameToMusicDto } from './dto/link-game-to-music.dto'
import { GameToMusicType, type GameToMusic } from './game.types'
import { GameAlbumsRepository } from './repositories/game-albums.repository'
import { GameToMusicsRepository } from './repositories/game-to-musics.repository'
import { GamesRepository } from './repositories/games.repository'

@Controller('admin/game-to-music')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.Admin, Role.SuperAdmin)
export class GameToMusicController {
    constructor(
        private readonly gameToMusicsRepository: GameToMusicsRepository,
        private readonly gamesRepository: GamesRepository,
        private readonly gameAlbumsRepository: GameAlbumsRepository,
        @Inject(PRIVATE_STORAGE) private readonly privatesStorageService: StorageService,
        private readonly discordService: DiscordService,
        private readonly configService: ConfigService,
    ) {}

    @Delete('/:id')
    async delete(@Param('id') id: number, @Req() request: Request): Promise<void> {
        const gtmId = Number(id)
        const user = request.user as User
        const gameToMusic = await this.gameToMusicsRepository.findByIdHydrated(gtmId)
        if (!gameToMusic || !gameToMusic.game) {
            throw new NotFoundException()
        }
        let content = 'Music deleted:\n'
        content += `- **id**: ${gameToMusic.id}\n`
        content += `- **title**: ${gameToMusic.title ?? gameToMusic.music.title}\n`
        content += `- **artist**: ${gameToMusic.artist ?? gameToMusic.music.artist}\n\n`
        content += `⚠️<@${this.configService.get(
            'DISCORD_GUBS_ID',
        )}> can restore this file within 30 days. After that, it will be permanently deleted.\n`
        // don't try catch here, the message MUST be sent before deleting the file
        await this.discordService.sendUpdateForGame({
            game: gameToMusic.game,
            content,
            user,
            type: 'danger',
        })

        await this.gameToMusicsRepository.update(gtmId, { deleted: true })
    }

    @Get('/:id/listen')
    async listen(
        @Param('id') id: number,
        @Req() _request: Request,
        @Response({ passthrough: true }) res: ExpressResponse,
    ): Promise<StreamableFile> {
        const gtmId = Number(id)
        const gameToMusic = await this.gameToMusicsRepository.findByIdHydrated(gtmId)
        if (!gameToMusic || !gameToMusic.music.file) {
            throw new NotFoundException()
        }
        const buffer = await this.privatesStorageService.getObject(gameToMusic.music.file.path)
        res.set({
            'Content-Type': 'audio/mpeg',
        })
        return new StreamableFile(buffer)
    }

    @Roles(Role.Admin, Role.SuperAdmin)
    @Patch('/:id')
    async edit(
        @Req() request: Request,
        @Param('id') id: number,
        @Body() musicEditDto: GameToMusicEditDto,
    ): Promise<GameToMusic> {
        const gtmId = Number(id)
        const user = request.user as User
        const gameToMusic = await this.gameToMusicsRepository.findByIdHydrated(gtmId)
        if (!gameToMusic || !gameToMusic.game) {
            throw new NotFoundException()
        }

        const nextTitle = musicEditDto.title ? musicEditDto.title : gameToMusic.title
        const nextArtist = musicEditDto.artist ? musicEditDto.artist : gameToMusic.artist
        const nextDisk = musicEditDto.disk !== undefined ? musicEditDto.disk : gameToMusic.disk
        const nextTrack = musicEditDto.track ? musicEditDto.track : gameToMusic.track
        const nextAlbumId =
            musicEditDto.album !== undefined
                ? (musicEditDto.album?.id ?? null)
                : gameToMusic.albumId

        await this.gameToMusicsRepository.update(gtmId, {
            title: nextTitle,
            artist: nextArtist,
            disk: nextDisk,
            track: nextTrack,
            albumId: nextAlbumId,
        })

        const updatedTitle = Boolean(musicEditDto.title && gameToMusic.title !== musicEditDto.title)
        const updatedArtist = Boolean(
            musicEditDto.artist && gameToMusic.artist !== musicEditDto.artist,
        )
        const albumDidUpdate =
            musicEditDto.album !== undefined && gameToMusic.albumId !== nextAlbumId

        if (updatedTitle || updatedArtist || albumDidUpdate) {
            try {
                let content = `Updated music: \n`
                const oldTitle = gameToMusic.title ?? gameToMusic.music.title
                content += `- **title**: ${
                    updatedTitle && oldTitle !== nextTitle ? `${oldTitle} **→** ` : ''
                }${nextTitle ?? gameToMusic.music.title}\n`

                const oldArtist = gameToMusic.artist ?? gameToMusic.music.artist
                content += `- **artist**: ${
                    updatedArtist && oldArtist !== nextArtist ? `${oldArtist} **→** ` : ''
                }${nextArtist ?? gameToMusic.music.artist}\n`

                const oldAlbumName = gameToMusic.album?.name
                let newAlbumName: string | undefined
                if (musicEditDto.album === undefined) {
                    newAlbumName = oldAlbumName
                } else if (nextAlbumId !== null) {
                    const album =
                        await this.gameAlbumsRepository.findByIdWithGameAndCover(nextAlbumId)
                    newAlbumName = album?.name
                }

                content += `- **album**: ${
                    albumDidUpdate && oldAlbumName !== newAlbumName ? `${oldAlbumName} **→** ` : ''
                } ${oldAlbumName !== newAlbumName ? newAlbumName : (newAlbumName ?? oldAlbumName)}`

                void this.discordService.sendUpdateForGame({
                    game: gameToMusic.game,
                    content,
                    user,
                })
            } catch (e) {
                console.error(e)
            }
        }

        const updated = await this.gameToMusicsRepository.findByIdHydrated(gtmId)
        if (!updated) {
            throw new NotFoundException()
        }
        return updated
    }

    @Post('/:id/add-derived')
    async addDerived(
        @Req() request: Request,
        @Param('id') id: number,
        @Body() derivedGameToMusicDto: AddDerivedGameToMusicDto,
    ): Promise<GameToMusic | null> {
        const gtmId = Number(id)
        const user = request.user as User
        const gameToMusic = await this.gameToMusicsRepository.findByIdHydrated(gtmId)
        if (!gameToMusic || !gameToMusic.game || gameToMusic.type !== GameToMusicType.Original) {
            throw new NotFoundException()
        }
        const game = await this.gamesRepository.findById(Number(derivedGameToMusicDto.gameId))
        if (!game) {
            throw new BadRequestException()
        }
        await this.gameToMusicsRepository.createDerived(gameToMusic, game.id, user.id)

        try {
            let content = 'Music added:\n'
            content += `- **title**: ${gameToMusic.title ?? gameToMusic.music.title}\n`
            content += `- **artist**: ${gameToMusic.artist ?? gameToMusic.music.artist}\n`
            content += `from [${gameToMusic.game.name}](${this.configService.get(
                'VGMQ_CLIENT_URL',
            )}/admin/games/${gameToMusic.game.slug})`
            void this.discordService.sendUpdateForGame({
                game,
                content,
                user,
                type: 'success',
            })
        } catch (e) {
            console.error(e)
        }

        return this.gameToMusicsRepository.findByIdHydrated(gtmId)
    }

    @Patch('/:id/link')
    async link(
        @Req() request: Request,
        @Param('id') id: number,
        @Body() linkGameToMusicDto: LinkGameToMusicDto,
    ): Promise<GameToMusic | null> {
        const gtmId = Number(id)
        const user = request.user as User
        const originalGameToMusic = await this.gameToMusicsRepository.findByIdHydrated(gtmId)
        if (
            !originalGameToMusic ||
            !originalGameToMusic.game ||
            originalGameToMusic.type !== GameToMusicType.Original
        ) {
            throw new NotFoundException()
        }
        const gameToMusicToBeDerived = await this.gameToMusicsRepository.findByIdHydrated(
            Number(linkGameToMusicDto.gameToMusicId),
        )
        if (!gameToMusicToBeDerived || !gameToMusicToBeDerived.game) {
            throw new NotFoundException()
        }
        if (gameToMusicToBeDerived.type === GameToMusicType.Reused) {
            throw new BadRequestException(
                "The music you're trying to link is already linked to another game",
            )
        }
        if (gameToMusicToBeDerived.game.id === originalGameToMusic.game.id) {
            throw new BadRequestException('A link cannot be made on the same game')
        }

        await this.gameToMusicsRepository.update(gameToMusicToBeDerived.id, {
            originalGameToMusicId: originalGameToMusic.id,
            type: GameToMusicType.Reused,
        })

        try {
            const content = `🔗 Linked music \n**${
                originalGameToMusic.title ?? originalGameToMusic.music.title
            } - ${originalGameToMusic.artist ?? originalGameToMusic.music.artist}**\nwith\n**${
                gameToMusicToBeDerived.title ?? gameToMusicToBeDerived.music.title
            } - ${gameToMusicToBeDerived.artist ?? gameToMusicToBeDerived.music.artist}** from [${
                gameToMusicToBeDerived.game.name
            }](${this.configService.get('VGMQ_CLIENT_URL')}/admin/games/${
                gameToMusicToBeDerived.game.slug
            })\n`

            void this.discordService.sendUpdateForGame({
                game: originalGameToMusic.game,
                content,
                user,
                type: 'success',
            })
        } catch (e) {
            console.error(e)
        }

        return this.gameToMusicsRepository.findByIdHydrated(gtmId)
    }

    @Patch('/:id/unlink')
    async unlink(
        @Req() request: Request,
        @Param('id') id: number,
        @Body() linkGameToMusicDto: LinkGameToMusicDto,
    ): Promise<GameToMusic | null> {
        const gtmId = Number(id)
        const user = request.user as User
        const originalGameToMusic = await this.gameToMusicsRepository.findByIdHydrated(gtmId)
        if (
            !originalGameToMusic ||
            !originalGameToMusic.game ||
            originalGameToMusic.type !== GameToMusicType.Original
        ) {
            throw new NotFoundException()
        }
        const gameToMusicToUnlink = await this.gameToMusicsRepository.findByIdHydrated(
            Number(linkGameToMusicDto.gameToMusicId),
        )
        if (
            !gameToMusicToUnlink ||
            !gameToMusicToUnlink.game ||
            gameToMusicToUnlink.type !== GameToMusicType.Reused ||
            gameToMusicToUnlink.originalGameToMusicId !== originalGameToMusic.id
        ) {
            throw new NotFoundException()
        }

        await this.gameToMusicsRepository.update(gameToMusicToUnlink.id, {
            originalGameToMusicId: null,
            type: GameToMusicType.Original,
        })

        try {
            const content = `⛓️‍💥 UnLinked music \n**${
                originalGameToMusic.title ?? originalGameToMusic.music.title
            } - ${originalGameToMusic.artist ?? originalGameToMusic.music.artist}**\nwith\n**${
                gameToMusicToUnlink.title ?? gameToMusicToUnlink.music.title
            } - ${gameToMusicToUnlink.artist ?? gameToMusicToUnlink.music.artist}** from [${
                gameToMusicToUnlink.game.name
            }](${this.configService.get('VGMQ_CLIENT_URL')}/admin/games/${
                gameToMusicToUnlink.game.slug
            })\n`

            void this.discordService.sendUpdateForGame({
                game: originalGameToMusic.game,
                content,
                user,
                type: 'danger',
            })
        } catch (e) {
            console.error(e)
        }

        return this.gameToMusicsRepository.findByIdHydrated(gtmId)
    }
}
