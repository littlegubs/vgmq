import { BullModule } from '@nestjs/bullmq'
import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { File } from '../entity/file.entity'
import { LobbyReport } from '../lobbies/entities/lobby-report.entity'
import { LobbyModule } from '../lobbies/lobby.module'
import { LobbyStateModule } from '../lobbies/redis/lobby-state.module'
import { User } from '../users/user.entity'
import { AdminController } from './admin.controller'
import { ReportsRetentionService } from './reports-retention.service'
import { ReportsController } from './reports.controller'
import { SystemController } from './system.controller'

@Module({
    controllers: [AdminController, SystemController, ReportsController],
    imports: [
        LobbyStateModule,
        LobbyModule,
        TypeOrmModule.forFeature([File, User, LobbyReport]),
        BullModule.registerQueue({
            name: 'lobby',
        }),
    ],
    providers: [ReportsRetentionService],
})
export class AdminModule {}
