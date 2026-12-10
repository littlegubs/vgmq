import { Inject, Injectable } from '@nestjs/common'
import type { Database } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import { sql, type Kysely } from 'kysely'

import type { OauthPatreon } from './oauth-patreon.types'

const OAUTH_PATREON_COLUMNS = [
    'id',
    'patreon_user_id as patreonUserId',
    'access_token as accessToken',
    'refresh_token as refreshToken',
    'campaign_lifetime_support_cents as campaignLifetimeSupportCents',
    'currently_entitled_tiers as currentlyEntitledTiers',
    'user_id as userId',
    'created_at as createdAt',
    'updated_at as updatedAt',
] as const

@Injectable()
export class OauthPatreonRepository {
    constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

    async findById(id: number): Promise<OauthPatreon | null> {
        return (
            (await this.db
                .selectFrom('oauth_patreon')
                .select(OAUTH_PATREON_COLUMNS)
                .where('id', '=', id)
                .executeTakeFirst()) ?? null
        )
    }

    async findByUserId(userId: number): Promise<OauthPatreon | null> {
        return (
            (await this.db
                .selectFrom('oauth_patreon')
                .select(OAUTH_PATREON_COLUMNS)
                .where('user_id', '=', userId)
                .executeTakeFirst()) ?? null
        )
    }

    async findByPatreonUserId(patreonUserId: string): Promise<OauthPatreon | null> {
        return (
            (await this.db
                .selectFrom('oauth_patreon')
                .select(OAUTH_PATREON_COLUMNS)
                .where('patreon_user_id', '=', patreonUserId)
                .executeTakeFirst()) ?? null
        )
    }

    async upsertByPatreonUserId(input: {
        patreonUserId: string
        accessToken: string
        refreshToken: string
        userId: number
        campaignLifetimeSupportCents?: number
        currentlyEntitledTiers?: string[]
    }): Promise<OauthPatreon> {
        const tiersJson = JSON.stringify(input.currentlyEntitledTiers ?? [])
        const supportCents = input.campaignLifetimeSupportCents ?? 0
        const now = new Date()

        return this.db
            .insertInto('oauth_patreon')
            .values({
                patreon_user_id: input.patreonUserId,
                access_token: input.accessToken,
                refresh_token: input.refreshToken,
                user_id: input.userId,
                campaign_lifetime_support_cents: supportCents,
                currently_entitled_tiers: tiersJson,
            })
            .onConflict((oc) =>
                oc.column('patreon_user_id').doUpdateSet({
                    access_token: input.accessToken,
                    refresh_token: input.refreshToken,
                    user_id: input.userId,
                    campaign_lifetime_support_cents: supportCents,
                    currently_entitled_tiers: tiersJson,
                    updated_at: now,
                }),
            )
            .returning(OAUTH_PATREON_COLUMNS)
            .executeTakeFirstOrThrow()
    }

    async updateTokensAndIdentity(
        id: number,
        patch: {
            accessToken?: string
            refreshToken?: string
            campaignLifetimeSupportCents?: number
            currentlyEntitledTiers?: string[]
        },
    ): Promise<OauthPatreon> {
        return this.db
            .updateTable('oauth_patreon')
            .set({
                ...(patch.accessToken !== undefined ? { access_token: patch.accessToken } : {}),
                ...(patch.refreshToken !== undefined ? { refresh_token: patch.refreshToken } : {}),
                ...(patch.campaignLifetimeSupportCents !== undefined
                    ? { campaign_lifetime_support_cents: patch.campaignLifetimeSupportCents }
                    : {}),
                ...(patch.currentlyEntitledTiers !== undefined
                    ? { currently_entitled_tiers: JSON.stringify(patch.currentlyEntitledTiers) }
                    : {}),
                updated_at: new Date(),
            })
            .where('id', '=', id)
            .returning(OAUTH_PATREON_COLUMNS)
            .executeTakeFirstOrThrow()
    }

    async deleteByUserId(userId: number): Promise<boolean> {
        const deleted = await this.db
            .deleteFrom('oauth_patreon')
            .where('user_id', '=', userId)
            .returning('id')
            .executeTakeFirst()

        return deleted !== undefined
    }

    async findActivePatreonUsernamesOrderedByLifetimeSupport(): Promise<string[]> {
        const rows = await this.db
            .selectFrom('oauth_patreon')
            .innerJoin('users', 'users.id', 'oauth_patreon.user_id')
            .select('users.username')
            .where(sql<boolean>`jsonb_array_length(oauth_patreon.currently_entitled_tiers) > 0`)
            .orderBy('oauth_patreon.campaign_lifetime_support_cents', 'desc')
            .execute()

        return rows.map((row) => row.username)
    }
}
