import { HttpModule } from '@nestjs/axios'
import { forwardRef, Module } from '@nestjs/common'

import { AuthModule } from '../auth/auth.module'
import { OauthPatreonRepository } from '../oauth/oauth-patreon.repository'
import { PatreonService } from '../oauth/services/patreon.service'
import { UsersController } from './users.controller'
import { UsersRepository } from './users.repository'
import { UsersService } from './users.service'

@Module({
    controllers: [UsersController],
    imports: [HttpModule, forwardRef(() => AuthModule)],
    providers: [UsersRepository, OauthPatreonRepository, UsersService, PatreonService],
    exports: [UsersRepository, OauthPatreonRepository, UsersService, PatreonService],
})
export class UsersModule {}
