import * as process from 'node:process'

import { HttpModule } from '@nestjs/axios'
import { DynamicModule, Module, Provider } from '@nestjs/common'

import { AuthModule } from '../auth/auth.module'
import { UsersModule } from '../users/users.module'
import { OauthController } from './oauth.controller'
import { GoogleStrategy } from './strategies/google.strategy'

@Module({})
export class OauthModule {
    static register(): DynamicModule {
        const strategies: Provider[] = []
        if (
            process.env.GOOGLE_CLIENT_ID &&
            process.env.GOOGLE_CLIENT_SECRET &&
            process.env.GOOGLE_CALLBACK_URL
        ) {
            strategies.push(GoogleStrategy)
        } else {
            console.warn(
                '⚠️ Google Strategy is not loaded. Missing Google credentials in .env.local file.',
            )
        }
        return {
            module: OauthModule,
            controllers: [OauthController],
            imports: [UsersModule, AuthModule, HttpModule],
            providers: [...strategies],
            exports: [UsersModule],
        }
    }
}
