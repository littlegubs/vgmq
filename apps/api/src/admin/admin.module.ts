import { BullModule } from '@nestjs/bullmq'
import { Module } from '@nestjs/common'

import { LobbyModule } from '../lobbies/lobby.module'
import { LobbyStateModule } from '../lobbies/redis/lobby-state.module'
import { UsersModule } from '../users/users.module'
import { AdminController } from './admin.controller'
import { ReportsRetentionService } from './reports-retention.service'
import { ReportsController } from './reports.controller'
import { SystemController } from './system.controller'

@Module({
    controllers: [AdminController, SystemController, ReportsController],
    imports: [
        LobbyStateModule,
        LobbyModule,
        UsersModule,
        BullModule.registerQueue({
            name: 'lobby',
        }),
    ],
    providers: [ReportsRetentionService],
})
export class AdminModule {}
