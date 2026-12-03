import { Processor, WorkerHost } from '@nestjs/bullmq'
import { Logger } from '@nestjs/common'
import { Job } from 'bullmq'

import { IgdbHttpService } from './http/igdb.http.service'
import type { IgdbGame } from './igdb.type'
import { GamesRepository } from './repositories/games.repository'
import { GamesService } from './services/games.service'
import { IgdbService } from './services/igdb.service'

@Processor('igdbWebhook')
export class IgdbWebhookProcessor extends WorkerHost {
    constructor(
        private readonly igdbService: IgdbService,
        private readonly gamesService: GamesService,
        private readonly gamesRepository: GamesRepository,
        private readonly igdbHttpService: IgdbHttpService,
    ) {
        super()
    }
    private readonly logger = new Logger(IgdbWebhookProcessor.name)

    async process(job: Job<IgdbGame>): Promise<void> {
        switch (job.name) {
            case 'gameUpdate':
                return this.gameUpdate(job)
            case 'gameRemove':
                return this.gameRemove(job)
            default:
                this.logger.warn(`Unknown igdbWebhook job: ${job.name}`)
        }
    }

    async gameUpdate(job: Job<IgdbGame>): Promise<void> {
        try {
            this.logger.debug(`WEBHOOK: update game ${job.id}`)
            const game = await this.gamesRepository.findByIgdbId(job.data.id, { enabledOnly: true })
            if (game !== null) {
                const [igdbGame] = await this.igdbHttpService.getDataFromUrl(job.data.url)

                if (!igdbGame) return
                await this.igdbService.import(igdbGame)
            }
        } catch (error) {
            this.logger.error(`WEBHOOK: An error occurred while updating game ${job.id}`, error)
        }
    }

    async gameRemove(job: Job<IgdbGame>): Promise<void> {
        try {
            this.logger.debug(`WEBHOOK: remove game ${job.id}`)
            const deleted = await this.gamesRepository.deleteGameIfNoMusicsByIgdbId(job.data.id)
            if (deleted === null) {
                return
            }
            await this.gamesService.invalidateSearchIndexCache()
        } catch (error) {
            this.logger.error(`WEBHOOK: An error occurred while deleting game ${job.id}`, error)
        }
    }
}
