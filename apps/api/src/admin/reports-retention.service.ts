import { Injectable, Logger } from '@nestjs/common'

import { LobbyReportsRepository } from '../lobbies/lobby-reports.repository'

const RETENTION_MS = 365 * 24 * 60 * 60 * 1000

@Injectable()
export class ReportsRetentionService {
    private readonly logger = new Logger(ReportsRetentionService.name)

    constructor(private readonly lobbyReportsRepository: LobbyReportsRepository) {}

    async purgeExpiredReportMessages(): Promise<void> {
        const cutoff = new Date(Date.now() - RETENTION_MS)
        const affected = await this.lobbyReportsRepository.purgeExpiredHandledMessages(cutoff)

        if (affected > 0) {
            this.logger.log(`Purged expired chat logs from ${affected} handled reports`)
        }
    }
}
