import { Injectable, NotFoundException } from '@nestjs/common'

import type { AlternativeName } from '../games/game.types'
import { AlternativeNamesRepository } from '../games/repositories/alternative-names.repository'
import { GamesService } from '../games/services/games.service'

@Injectable()
export class AlternativeNamesService {
    constructor(
        private readonly alternativeNamesRepository: AlternativeNamesRepository,
        private readonly gamesService: GamesService,
    ) {}

    async toggle(id: number): Promise<AlternativeName> {
        const updated = await this.alternativeNamesRepository.toggleEnabled(Number(id))
        if (updated === null) {
            throw new NotFoundException()
        }
        await this.gamesService.invalidateSearchIndexCache()
        return updated
    }
}
