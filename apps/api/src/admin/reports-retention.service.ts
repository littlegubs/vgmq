import { Injectable, Logger } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'

import { LobbyReport, ReportStatus } from '../lobbies/entities/lobby-report.entity'

const RETENTION_MS = 365 * 24 * 60 * 60 * 1000

@Injectable()
export class ReportsRetentionService {
    private readonly logger = new Logger(ReportsRetentionService.name)

    constructor(
        @InjectRepository(LobbyReport)
        private readonly lobbyReportRepository: Repository<LobbyReport>,
    ) {}

    @Cron(CronExpression.EVERY_DAY_AT_3AM)
    async purgeExpiredReportMessages(): Promise<void> {
        const cutoff = new Date(Date.now() - RETENTION_MS)
        const result = await this.lobbyReportRepository
            .createQueryBuilder()
            .update(LobbyReport)
            .set({ messages: null })
            .where('status IN (:...statuses)', {
                statuses: [ReportStatus.Banned, ReportStatus.Denied],
            })
            .andWhere('messages IS NOT NULL')
            .andWhere('updatedAt < :cutoff', { cutoff })
            .execute()

        if ((result.affected ?? 0) > 0) {
            this.logger.log(`Purged expired chat logs from ${result.affected} handled reports`)
        }
    }
}
