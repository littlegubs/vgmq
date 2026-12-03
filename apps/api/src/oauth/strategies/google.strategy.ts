import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { PassportStrategy } from '@nestjs/passport'
import { Strategy, VerifyCallback } from 'passport-google-oauth20'

import { UsersRepository } from '../../users/users.repository'

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
    constructor(
        configService: ConfigService,
        private readonly usersRepository: UsersRepository,
    ) {
        super({
            clientID: configService.get('GOOGLE_CLIENT_ID')!,
            clientSecret: configService.get('GOOGLE_CLIENT_SECRET')!,
            callbackURL: configService.get('GOOGLE_CALLBACK_URL'),
            scope: ['profile', 'email'],
            passReqToCallback: false,
        })
    }

    async validate(
        _accessToken: string,
        _refreshToken: string,
        profile: {
            id: string
            emails: { value: string; verified: boolean }[]
            name: { givenName: string; familyName: string }
        },
        done: VerifyCallback,
    ): Promise<void> {
        const users = await Promise.all(
            profile.emails.map((email) => this.usersRepository.findByEmail(email.value)),
        )
        let user = users.find((candidate) => candidate !== null)
        if (!user) {
            const primaryEmail = profile.emails[0]?.value
            if (!primaryEmail) {
                done(new Error('Google profile did not return an email address'), false)
                return
            }
            user = await this.usersRepository.create({
                email: primaryEmail,
                username: await this.generateUsername(`${profile.name.givenName}`),
                password: null,
                enabled: true,
            })
        }
        done(null, user)
    }

    async generateUsername(username: string, retry = 0): Promise<string> {
        let nextUsername = username
        if (retry > 0) {
            nextUsername = `${username}${retry}`
        }
        if (await this.usersRepository.existsByField('username', nextUsername)) {
            retry++
            return this.generateUsername(username, retry)
        }
        return nextUsername
    }
}
