import { HttpModule } from '@nestjs/axios'
import { Module } from '@nestjs/common'

import { DiscordHttpService } from './discord.http.service'
import { DiscordService } from './discord.service'

@Module({
    imports: [HttpModule],
    providers: [DiscordHttpService, DiscordService],
    exports: [DiscordService, DiscordHttpService],
})
export class DiscordModule {}
