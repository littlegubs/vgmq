import { Processor, WorkerHost } from '@nestjs/bullmq'
import { Job } from 'bullmq'

import { IgdbHttpService } from './http/igdb.http.service'
import { GamesRepository } from './repositories/games.repository'

@Processor('game')
export class GameProcessor extends WorkerHost {
    constructor(
        private readonly gamesRepository: GamesRepository,
        private readonly igdbHttpService: IgdbHttpService,
    ) {
        super()
    }

    async process(job: Job<number>): Promise<void> {
        if (job.name === 'getSimilarGames') {
            return this.getSimilarGames(job)
        }
    }

    async getSimilarGames(job: Job<number>): Promise<void> {
        const game = await this.gamesRepository.findById(job.data)
        if (game !== null && (await this.gamesRepository.hasAnyMusics(game.id))) {
            const [igdbGame] = await this.igdbHttpService.getDataFromUrl(game.url)

            if (!igdbGame) return
            const similarIgdbIds = (igdbGame.similar_games ?? []).map((item) => item.id)
            const similarGames = await this.gamesRepository.findByIgdbIds(similarIgdbIds)
            await this.gamesRepository.replaceSimilarGames(
                game.id,
                similarGames.map((similarGame) => similarGame.id),
            )
        }
    }
}
