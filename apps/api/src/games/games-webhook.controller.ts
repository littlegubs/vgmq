import { InjectQueue } from '@nestjs/bullmq'
import { Body, Controller, HttpCode, Post, Req, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Queue } from 'bullmq'
import type { Request } from 'express'

import type { IgdbGame } from './igdb.type'

@Controller('games/webhook')
export class WebhookController {
    constructor(
        private readonly configService: ConfigService,
        @InjectQueue('igdbWebhook')
        private readonly igdbWebhookQueue: Queue,
    ) {}

    @Post('/update')
    @HttpCode(200)
    async update(@Body() body: IgdbGame, @Req() request: Request): Promise<void> {
        if (request.header('X-Secret') !== this.configService.get('IGDB_WEBHOOK_SECRET')) {
            throw new UnauthorizedException()
        }

        await this.igdbWebhookQueue.add('gameUpdate', body, { removeOnComplete: true })
    }

    @Post('/delete')
    @HttpCode(200)
    async delete(@Body() body: IgdbGame, @Req() request: Request): Promise<void> {
        if (request.header('X-Secret') !== this.configService.get('IGDB_WEBHOOK_SECRET')) {
            throw new UnauthorizedException()
        }

        await this.igdbWebhookQueue.add('gameRemove', body, { removeOnComplete: true })
    }
}
