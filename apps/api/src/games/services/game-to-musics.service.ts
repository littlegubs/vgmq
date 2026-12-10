import { Injectable } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'
import { DateTime } from 'luxon'

import { DiscordService } from '../../discord/discord.service'
import type { GameToMusic, GameToMusicLinkRef } from '../game.types'
import { GameToMusicsRepository } from '../repositories/game-to-musics.repository'
import { TaxonomiesRepository } from '../repositories/taxonomies.repository'
import {
    buildCover,
    toGameToMusicLinkRef,
    toMusicFromFlatRow,
    toNullableDate,
} from './game-response.helpers'

@Injectable()
export class GameToMusicsService {
    constructor(
        private readonly gameToMusicsRepository: GameToMusicsRepository,
        private readonly taxonomiesRepository: TaxonomiesRepository,
        private readonly discordService: DiscordService,
    ) {}

    async getByIdHydrated(id: number): Promise<GameToMusic | null> {
        const row = await this.gameToMusicsRepository.findByIdFull(id)
        if (!row) {
            return null
        }

        const [platformsMap, derivedRows, originalRows] = await Promise.all([
            this.taxonomiesRepository.findPlatformsByGameIds([row.gameId]),
            this.gameToMusicsRepository.findLinkRefsByOriginalIds([row.id]),
            row.originalGameToMusicId !== null
                ? this.gameToMusicsRepository.findLinkRefsByIds([row.originalGameToMusicId])
                : Promise.resolve([]),
        ])

        const originalRow = originalRows[0]
        const siblingDerivedRows = originalRow
            ? await this.gameToMusicsRepository.findLinkRefsByOriginalIds([originalRow.id])
            : []

        const originalGameToMusic:
            (GameToMusicLinkRef & { derivedGameToMusics?: GameToMusicLinkRef[] }) | null =
            originalRow
                ? {
                      ...toGameToMusicLinkRef(originalRow),
                      derivedGameToMusics: siblingDerivedRows.map(toGameToMusicLinkRef),
                  }
                : null

        return {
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
                          ...(row.albumName !== null ? { name: row.albumName } : {}),
                      }
                    : null,
            music: {
                ...toMusicFromFlatRow(row),
                file: {
                    id: row.musicFileId,
                    path: row.filePath,
                    originalFilename: row.fileOriginalFilename,
                    mimeType: row.fileMimeType,
                    size: row.fileSize,
                    private: row.filePrivate,
                },
            },
            game: {
                id: row.gameId,
                igdbId: row.gameIgdbId,
                firstReleaseDate: toNullableDate(row.gameFirstReleaseDate),
                name: row.gameName,
                slug: row.gameSlug,
                url: row.gameUrl,
                nsfw: row.gameNsfw,
                enabled: row.gameEnabled,
                playerCount: row.gamePlayerCount,
                addedById: row.gameAddedById,
                typeId: row.gameTypeId,
                parentId: row.gameParentId,
                versionParentId: row.gameVersionParentId,
                cover: buildCover(
                    row.gameCoverImageId,
                    row.gameCoverBackgroundColorHex,
                    row.gameCoverColorHex,
                ),
                videos: Array.isArray(row.gameVideos) ? row.gameVideos : [],
                screenshots: Array.isArray(row.gameScreenshots) ? row.gameScreenshots : [],
                createdAt: row.gameCreatedAt,
                updatedAt: row.gameUpdatedAt,
                platforms: platformsMap.get(row.gameId) ?? [],
            },
            derivedGameToMusics: derivedRows.map(toGameToMusicLinkRef),
            originalGameToMusic,
        }
    }

    @Cron(CronExpression.EVERY_DAY_AT_6PM)
    async actuallyRemoveGameToMusics(): Promise<void> {
        const gameToMusics = await this.gameToMusicsRepository.findSoftDeletedOlderThan(
            DateTime.now().minus({ days: 30 }).toJSDate(),
        )
        for (const gameToMusic of gameToMusics) {
            try {
                await this.gameToMusicsRepository.permanentlyDeleteGameToMusic(gameToMusic.id)
                let content = `Permanently removed music after 30 days:\n`
                content += `- **title**: ${gameToMusic.title ?? gameToMusic.musicTitle}\n`
                content += `- **artist**: ${gameToMusic.artist ?? gameToMusic.musicArtist}\n\n`
                content += 'This action cannot be undone.'
                void this.discordService.sendUpdateForGame({
                    game: { name: gameToMusic.gameName, slug: gameToMusic.gameSlug },
                    content,
                    type: 'danger',
                })
            } catch (e) {
                console.error(`Failed to remove gameToMusic ${gameToMusic.id}, Error: ${e}`)
            }
        }
    }
}
