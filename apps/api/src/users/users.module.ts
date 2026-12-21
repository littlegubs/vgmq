import { HttpModule } from '@nestjs/axios'
import { forwardRef, Module, type ModuleMetadata } from '@nestjs/common'

import { type AppMode, getAppMode, isHttpModeEnabled } from '../app-mode'
import { AuthModule } from '../auth/auth.module'
import { OauthPatreonRepository } from '../oauth/oauth-patreon.repository'
import { PatreonService } from '../oauth/services/patreon.service'
import { UsersController } from './users.controller'
import { UsersRepository } from './users.repository'
import { UsersService } from './users.service'

export function buildUsersModuleMetadata(mode: AppMode): ModuleMetadata {
    const httpEnabled = isHttpModeEnabled(mode)

    return {
        controllers: httpEnabled ? [UsersController] : [],
        imports: httpEnabled ? [HttpModule, forwardRef(() => AuthModule)] : [],
        providers: [
            UsersRepository,
            OauthPatreonRepository,
            ...(httpEnabled ? [UsersService, PatreonService] : []),
        ],
        exports: [
            UsersRepository,
            OauthPatreonRepository,
            ...(httpEnabled ? [UsersService, PatreonService] : []),
        ],
    }
}

@Module(buildUsersModuleMetadata(getAppMode()))
export class UsersModule {}
