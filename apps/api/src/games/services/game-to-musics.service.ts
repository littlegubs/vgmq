import { Injectable } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'
import { DateTime } from 'luxon'

import { DiscordService } from '../../discord/discord.service'
import { GameToMusicsRepository } from '../repositories/game-to-musics.repository'

@Injectable()
export class GameToMusicsService {
    constructor(
        private readonly gameToMusicsRepository: GameToMusicsRepository,
        private readonly discordService: DiscordService,
    ) {}

    @Cron(CronExpression.EVERY_DAY_AT_6PM)
    async actuallyRemoveGameToMusics(): Promise<void> {
        const gameToMusics = await this.gameToMusicsRepository.findSoftDeletedOlderThan(
            DateTime.now().minus({ days: 30 }).toJSDate(),
        )
        for (const gameToMusic of gameToMusics) {
            try {
                await this.gameToMusicsRepository.permanentlyDeleteGameToMusic(gameToMusic.id)
                let content = `Permanently removed music after 30 days:\n`
                content += `- **title**: ${gameToMusic.title ?? gameToMusic.musicTitle}\n`
                content += `- **artist**: ${gameToMusic.artist ?? gameToMusic.musicArtist}\n\n`
                content += 'This action cannot be undone.'
                void this.discordService.sendUpdateForGame({
                    game: gameToMusic.game,
                    content,
                    type: 'danger',
                })
            } catch (e) {
                console.error(`Failed to remove gameToMusic ${gameToMusic.id}, Error: ${e}`)
            }
        }
    }
}
