import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'

import { LobbyUserService } from './lobby-user.service'

export const AFK_CHECK_INTERVAL_MS = 15 * 60 * 1000

@Injectable()
export class LobbyAfkService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(LobbyAfkService.name)
    private timer: NodeJS.Timeout | null = null

    constructor(private readonly lobbyUserService: LobbyUserService) {}

    onModuleInit(): void {
        this.timer = setInterval(() => {
            void this.runCheck()
        }, AFK_CHECK_INTERVAL_MS)
        this.timer.unref()
    }

    async runCheck(): Promise<void> {
        try {
            await this.lobbyUserService.checkIfUserIsAFK()
        } catch (error) {
            this.logger.error(
                'Failed to check AFK lobby users',
                error instanceof Error ? error.stack : String(error),
            )
        }
    }

    onModuleDestroy(): void {
        if (this.timer) {
            clearInterval(this.timer)
            this.timer = null
        }
    }
}
