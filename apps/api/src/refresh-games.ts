import 'reflect-metadata'

import { NestFactory } from '@nestjs/core'

import { AppModule } from './app.module'
import { GamesModule } from './games/games.module'
import { IgdbHttpService } from './games/http/igdb.http.service'
import { GamesRepository } from './games/repositories/games.repository'
import { IgdbService } from './games/services/igdb.service'

async function bootstrap(): Promise<void> {
    const app = await NestFactory.createApplicationContext(AppModule)

    const gamesRepository = app.select(GamesModule).get(GamesRepository, { strict: true })
    const igdbService = app.select(GamesModule).get(IgdbService, { strict: true })
    const igdbHttpService = app.select(GamesModule).get(IgdbHttpService, { strict: true })

    const games = await gamesRepository.findEnabledGamesAfterId(17794)
    let i = 1
    for (const game of games) {
        try {
            const [igdbData] = await igdbHttpService.getDataFromUrl(game.url)
            if (igdbData === undefined) {
                throw new Error(`Unable to get data from url ${game.url}`)
            }
            await igdbService.import(igdbData, undefined, { keepEnableAsIs: true })
            console.log(`${i}/${games.length} reimported ${game.name}`)
            i++
        } catch (error) {
            console.error(error)
        }
    }

    await app.close()
}

void bootstrap()
