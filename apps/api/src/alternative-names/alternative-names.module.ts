import { HttpModule } from '@nestjs/axios'
import { Module } from '@nestjs/common'

import { GamesModule } from '../games/games.module'
import { AlternativeNamesController } from './alternative-names.controller'
import { AlternativeNamesService } from './alternative-names.service'

@Module({
    controllers: [AlternativeNamesController],
    imports: [GamesModule, HttpModule],
    providers: [AlternativeNamesService],
})
export class AlternativeNamesModule {}
