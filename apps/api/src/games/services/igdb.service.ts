import { youtube } from '@googleapis/youtube'
import { InjectQueue } from '@nestjs/bullmq'
import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { GameScreenshot, GameVideo } from '@vgmq/db'
import { Queue } from 'bullmq'
import { DateTime } from 'luxon'
import { Vibrant } from 'node-vibrant/node'

import type { User } from '../../users/user.types'
import type { GameRow, ImportedGameTree } from '../game.types'
import { IgdbHttpService } from '../http/igdb.http.service'
import type { IgdbGame } from '../igdb.type'
import { GamesRepository } from '../repositories/games.repository'
import { TaxonomiesRepository } from '../repositories/taxonomies.repository'
import { GamesService } from './games.service'

@Injectable()
export class IgdbService {
    constructor(
        private readonly igdbHttpService: IgdbHttpService,
        private readonly configService: ConfigService,
        private readonly gamesRepository: GamesRepository,
        private readonly taxonomiesRepository: TaxonomiesRepository,
        private readonly gamesService: GamesService,
        @InjectQueue('game') private readonly gameQueue: Queue,
    ) {}

    async import(
        igdbGame: IgdbGame,
        user?: User,
        options: { keepEnableAsIs: boolean } = { keepEnableAsIs: false },
    ): Promise<ImportedGameTree> {
        const oldGame = await this.gamesRepository.findByIgdbId(igdbGame.id)

        const cover = await this.getCover(oldGame, igdbGame.cover)
        const gameType = await this.taxonomiesRepository.upsertGameType(igdbGame.game_type)

        const videos = await this.handleVideos(igdbGame.videos, oldGame?.videos ?? [])
        const screenshots = this.handleScreenshots(igdbGame.screenshots)

        const [parent, versionParent] = await Promise.all([
            this.getParent(igdbGame.parent_game, options),
            this.getParent(igdbGame.version_parent, options),
        ])

        const [platforms, genres, themes, collectionResult] = await Promise.all([
            this.taxonomiesRepository.upsertPlatforms(igdbGame.platforms ?? []),
            this.taxonomiesRepository.upsertGenres(igdbGame.genres ?? []),
            this.taxonomiesRepository.upsertThemes(igdbGame.themes ?? []),
            this.taxonomiesRepository.upsertCollections(igdbGame.collections ?? []),
        ])

        const firstReleaseDate = igdbGame.first_release_date
            ? (DateTime.fromSeconds(igdbGame.first_release_date).toISODate() ?? null)
            : null

        const { game, searchIndexDirty } = await this.gamesRepository.upsertImportedGame({
            igdbId: igdbGame.id,
            name: igdbGame.name,
            slug: igdbGame.slug,
            url: igdbGame.url,
            firstReleaseDate,
            keepEnableAsIs: options.keepEnableAsIs,
            addedById: user && oldGame === null ? user.id : undefined,
            typeId: gameType.id,
            parentId: parent?.id ?? null,
            versionParentId: versionParent?.id ?? null,
            cover,
            videos,
            screenshots,
            platformIds: platforms.map((platform) => platform.id),
            genreIds: genres.map((genre) => genre.id),
            themeIds: themes.map((theme) => theme.id),
            collectionIds: collectionResult.collections.map((collection) => collection.id),
            alternativeNames: igdbGame.alternative_names ?? [],
        })

        if (searchIndexDirty || collectionResult.changed) {
            await this.gamesService.invalidateSearchIndexCache()
        }

        await this.gameQueue.add('getSimilarGames', game.id, { removeOnComplete: true })

        return {
            ...game,
            ...(parent ? { parent } : {}),
            ...(versionParent ? { versionParent } : {}),
        }
    }

    async getParent(
        parent?: {
            id: number
            url: string
        },
        options: { keepEnableAsIs: boolean } = { keepEnableAsIs: false },
    ): Promise<ImportedGameTree | undefined> {
        if (parent) {
            const [igdbGame] = await this.igdbHttpService.getDataFromUrl(parent.url)

            return igdbGame ? this.import(igdbGame, undefined, options) : undefined
        }
        return undefined
    }

    private async getCover(
        oldGame: GameRow | null,
        igdbCover?: {
            id: number
            image_id: string
        },
    ): Promise<
        | {
              imageId: string
              backgroundColorHex: string | null
              colorHex: string | null
          }
        | undefined
    > {
        if (!igdbCover) {
            return undefined
        }

        if (
            oldGame &&
            oldGame.coverImageId === igdbCover.image_id &&
            (oldGame.coverBackgroundColorHex !== null || oldGame.coverColorHex !== null)
        ) {
            return {
                imageId: igdbCover.image_id,
                backgroundColorHex: oldGame.coverBackgroundColorHex,
                colorHex: oldGame.coverColorHex,
            }
        }

        const colorPalette = await Vibrant.from(
            `https://images.igdb.com/igdb/image/upload/t_1080p/${igdbCover.image_id}.jpg`,
        ).getPalette()

        return {
            imageId: igdbCover.image_id,
            backgroundColorHex: colorPalette.DarkVibrant?.hex ?? null,
            colorHex: colorPalette.Vibrant?.hex ?? null,
        }
    }

    async handleVideos(
        igdbVideos?: IgdbGame['videos'],
        existingVideos: GameVideo[] = [],
    ): Promise<GameVideo[]> {
        if (!Array.isArray(igdbVideos) || igdbVideos.length === 0) {
            return []
        }

        const existingByIgdbId = new Map(existingVideos.map((video) => [video.igdbId, video]))
        const youtubeAuth = this.configService.get<string>('YOUTUBE_API_AUTH')
        const youtubeApi = youtubeAuth
            ? youtube({
                  version: 'v3',
                  auth: youtubeAuth,
              })
            : null

        const results = await Promise.all(
            igdbVideos.map(async (igdbVideo): Promise<GameVideo | undefined> => {
                const existing = existingByIgdbId.get(igdbVideo.id)
                if (existing) {
                    return existing
                }
                if (!youtubeApi) {
                    return undefined
                }
                const { data } = await youtubeApi.videos.list({
                    id: [igdbVideo.video_id],
                    part: ['contentDetails'],
                })
                const duration = data.items?.[0]?.contentDetails?.duration
                if (duration) {
                    return {
                        igdbId: igdbVideo.id,
                        videoId: igdbVideo.video_id,
                        duration,
                    }
                }
                return undefined
            }),
        )

        return results.filter((video): video is GameVideo => video !== undefined)
    }

    handleScreenshots(igdbImages?: IgdbGame['screenshots']): GameScreenshot[] {
        if (!Array.isArray(igdbImages) || igdbImages.length === 0) {
            return []
        }
        return igdbImages.map((igdbImage) => ({
            igdbId: igdbImage.id,
            imageId: igdbImage.image_id,
        }))
    }
}
