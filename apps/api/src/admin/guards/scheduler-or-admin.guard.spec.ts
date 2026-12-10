import { ExecutionContext, ForbiddenException } from '@nestjs/common'
import type { ConfigService } from '@nestjs/config'
import type { Request } from 'express'

import { Role } from '../../users/role.enum'
import { SchedulerOrAdminGuard } from './scheduler-or-admin.guard'

function makeContext(req: Partial<Request>): ExecutionContext {
    return {
        switchToHttp: () => ({
            getRequest: () => req,
        }),
    } as unknown as ExecutionContext
}

describe('SchedulerOrAdminGuard', () => {
    const parentProto = Object.getPrototypeOf(SchedulerOrAdminGuard.prototype) as {
        canActivate: (ctx: ExecutionContext) => Promise<boolean>
    }

    afterEach(() => {
        vi.restoreAllMocks()
    })

    const makeGuard = (env: Record<string, string | undefined>) => {
        const config = {
            get: vi.fn((key: string) => env[key]),
        } as unknown as ConfigService
        return new SchedulerOrAdminGuard(config)
    }

    it('allows valid Google OIDC token matching audience and service account', async () => {
        const guard = makeGuard({
            SCHEDULER_AUDIENCE_BASE: 'https://api.example.com/',
            SCHEDULER_SERVICE_ACCOUNT: 'scheduler@proj.iam.gserviceaccount.com',
        })
        const verifyIdToken = vi.fn().mockResolvedValue({
            getPayload: () => ({
                email_verified: true,
                email: 'scheduler@proj.iam.gserviceaccount.com',
            }),
        })
        ;(guard as unknown as { authClient: { verifyIdToken: typeof verifyIdToken } }).authClient =
            {
                verifyIdToken,
            }
        const parentSpy = vi.spyOn(parentProto, 'canActivate')

        const allowed = await guard.canActivate(
            makeContext({
                headers: { authorization: 'Bearer oidc-token' },
                originalUrl: '/admin/system/cron/daily?ignored=1',
                url: '/admin/system/cron/daily?ignored=1',
            }),
        )

        expect(allowed).toBe(true)
        expect(verifyIdToken).toHaveBeenCalledWith({
            audience: 'https://api.example.com/admin/system/cron/daily',
            idToken: 'oidc-token',
        })
        expect(parentSpy).not.toHaveBeenCalled()
    })

    it('falls back to JWT guard when OIDC email is wrong and rejects non-superAdmin', async () => {
        const guard = makeGuard({
            SCHEDULER_AUDIENCE_BASE: 'https://api.example.com',
            SCHEDULER_SERVICE_ACCOUNT: 'scheduler@proj.iam.gserviceaccount.com',
        })
        const verifyIdToken = vi.fn().mockResolvedValue({
            getPayload: () => ({
                email_verified: true,
                email: 'attacker@other.iam.gserviceaccount.com',
            }),
        })
        ;(guard as unknown as { authClient: { verifyIdToken: typeof verifyIdToken } }).authClient =
            {
                verifyIdToken,
            }
        vi.spyOn(parentProto, 'canActivate').mockResolvedValue(true)

        await expect(
            guard.canActivate(
                makeContext({
                    headers: { authorization: 'Bearer user-jwt' },
                    originalUrl: '/admin/system/cron/afk',
                    url: '/admin/system/cron/afk',
                    user: { roles: [Role.Admin] } as never,
                }),
            ),
        ).rejects.toThrow(ForbiddenException)
    })

    it('allows SuperAdmin JWT without OIDC config', async () => {
        const guard = makeGuard({})
        const verifyIdToken = vi.fn()
        ;(guard as unknown as { authClient: { verifyIdToken: typeof verifyIdToken } }).authClient =
            {
                verifyIdToken,
            }
        vi.spyOn(parentProto, 'canActivate').mockResolvedValue(true)

        const allowed = await guard.canActivate(
            makeContext({
                headers: { authorization: 'Bearer superadmin-jwt' },
                originalUrl: '/admin/system/cron/daily',
                url: '/admin/system/cron/daily',
                user: { roles: [Role.SuperAdmin] } as never,
            }),
        )

        expect(allowed).toBe(true)
        expect(verifyIdToken).not.toHaveBeenCalled()
    })
})
