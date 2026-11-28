import { Module } from '@nestjs/common'

import { StorageModule } from '../../storage/storage.module'
import { LobbyStatService } from '../services/lobby-stat.service'
import { LobbyStateRepository } from './lobby-state.repository'

@Module({
    imports: [StorageModule],
    providers: [LobbyStateRepository, LobbyStatService],
    exports: [LobbyStateRepository, LobbyStatService],
})
export class LobbyStateModule {}
