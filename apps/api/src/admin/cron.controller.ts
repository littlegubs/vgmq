import {
    Controller,
    HttpCode,
    InternalServerErrorException,
    Logger,
    Post,
    UseGuards,
} from '@nestjs/common'

import { GameToMusicsService } from '../games/services/game-to-musics.service'
import { LobbyUserService } from '../lobbies/services/lobby-user.service'
import { UsersService } from '../users/users.service'
import { SchedulerOrAdminGuard } from './guards/scheduler-or-admin.guard'
import { ReportsRetentionService } from './reports-retention.service'

@UseGuards(SchedulerOrAdminGuard)
@Controller('admin/system/cron')
export class CronController {
    private readonly logger = new Logger(CronController.name)

    constructor(
        private readonly lobbyUserService: LobbyUserService,
        private readonly usersService: UsersService,
        private readonly gameToMusicsService: GameToMusicsService,
        private readonly reportsRetentionService: ReportsRetentionService,
    ) {}

    @Post('afk')
    @HttpCode(200)
    async runAfkCleanup(): Promise<{ ok: true }> {
        await this.lobbyUserService.checkIfUserIsAFK()
        return { ok: true }
    }

    @Post('daily')
    @HttpCode(200)
    async runDailyMaintenance(): Promise<{ ok: true }> {
        const tasks: Array<{ name: string; run: () => Promise<void> }> = [
            { name: 'cronUserPremium', run: () => this.usersService.cronUserPremium() },
            {
                name: 'actuallyRemoveGameToMusics',
                run: () => this.gameToMusicsService.actuallyRemoveGameToMusics(),
            },
            {
                name: 'purgeExpiredReportMessages',
                run: () => this.reportsRetentionService.purgeExpiredReportMessages(),
            },
        ]

        const failures: string[] = []
        for (const task of tasks) {
            try {
                await task.run()
            } catch (error) {
                this.logger.error(
                    `Daily cron task "${task.name}" failed`,
                    error instanceof Error ? error.stack : String(error),
                )
                failures.push(task.name)
            }
        }

        if (failures.length > 0) {
            throw new InternalServerErrorException(
                `Daily cron tasks failed: ${failures.join(', ')}`,
            )
        }

        return { ok: true }
    }
}
