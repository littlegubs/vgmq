import { BullModule } from '@nestjs/bullmq'
import { Module } from '@nestjs/common'

import { GamesModule } from '../games/games.module'
import { LobbyModule } from '../lobbies/lobby.module'
import { LobbyStateModule } from '../lobbies/redis/lobby-state.module'
import { UsersModule } from '../users/users.module'
import { AdminController } from './admin.controller'
import { CronController } from './cron.controller'
import { SchedulerOrAdminGuard } from './guards/scheduler-or-admin.guard'
import { ReportsRetentionService } from './reports-retention.service'
import { ReportsController } from './reports.controller'
import { SystemController } from './system.controller'

@Module({
    controllers: [AdminController, CronController, SystemController, ReportsController],
    imports: [
        LobbyStateModule,
        LobbyModule,
        GamesModule,
        UsersModule,
        BullModule.registerQueue({
            name: 'lobby',
        }),
    ],
    providers: [ReportsRetentionService, SchedulerOrAdminGuard],
})
export class AdminModule {}
