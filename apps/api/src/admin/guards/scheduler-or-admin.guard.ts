import { ExecutionContext, ForbiddenException, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { AuthGuard } from '@nestjs/passport'
import type { Request } from 'express'
import { OAuth2Client } from 'google-auth-library'

import { Role } from '../../users/role.enum'
import type { User } from '../../users/user.types'

@Injectable()
export class SchedulerOrAdminGuard extends AuthGuard('jwt') {
    private readonly authClient = new OAuth2Client()
    private readonly logger = new Logger(SchedulerOrAdminGuard.name)

    constructor(private readonly configService: ConfigService) {
        super()
    }

    override async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<Request>()

        if (await this.isScheduler(request)) {
            return true
        }

        const authenticated = (await super.canActivate(context)) as boolean
        if (!authenticated) {
            return false
        }

        const user = request.user as User | undefined
        if (!user?.roles?.includes(Role.SuperAdmin)) {
            throw new ForbiddenException()
        }

        return true
    }

    private buildExpectedAudience(request: Request, base: string): string {
        const path = (request.originalUrl || request.url).split('?')[0] ?? ''
        let normalizedBase = base
        while (normalizedBase.endsWith('/')) {
            normalizedBase = normalizedBase.slice(0, -1)
        }

        return `${normalizedBase}${path}`
    }

    private extractBearerToken(request: Request): string | undefined {
        const header = request.headers.authorization
        if (!header?.toLowerCase().startsWith('bearer ')) {
            return undefined
        }

        return header.slice('bearer '.length).trim() || undefined
    }

    private async isScheduler(request: Request): Promise<boolean> {
        const audienceBase = this.configService.get<string>('SCHEDULER_AUDIENCE_BASE')?.trim()
        const serviceAccount = this.configService.get<string>('SCHEDULER_SERVICE_ACCOUNT')?.trim()
        if (!audienceBase || !serviceAccount) {
            return false
        }

        const token = this.extractBearerToken(request)
        if (!token) {
            return false
        }

        try {
            const ticket = await this.authClient.verifyIdToken({
                audience: this.buildExpectedAudience(request, audienceBase),
                idToken: token,
            })
            const payload = ticket.getPayload()

            return payload?.email_verified === true && payload.email === serviceAccount
        } catch (error) {
            this.logger.debug(
                `OIDC token check failed on ${request.url}, falling back to JWT: ${
                    error instanceof Error ? error.message : 'unknown error'
                }`,
            )
            return false
        }
    }
}
