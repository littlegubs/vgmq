import { Injectable, Logger } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'

import { LobbyReportsRepository } from '../lobbies/lobby-reports.repository'

const RETENTION_MS = 365 * 24 * 60 * 60 * 1000

@Injectable()
export class ReportsRetentionService {
    private readonly logger = new Logger(ReportsRetentionService.name)

    constructor(private readonly lobbyReportsRepository: LobbyReportsRepository) {}

    @Cron(CronExpression.EVERY_DAY_AT_3AM)
    async purgeExpiredReportMessages(): Promise<void> {
        const cutoff = new Date(Date.now() - RETENTION_MS)
        const affected = await this.lobbyReportsRepository.purgeExpiredHandledMessages(cutoff)

        if (affected > 0) {
            this.logger.log(`Purged expired chat logs from ${affected} handled reports`)
        }
    }
}
