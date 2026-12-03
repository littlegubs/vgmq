import { Inject, Injectable } from '@nestjs/common'
import type { Database } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import { sql, type Kysely } from 'kysely'

import type { OauthPatreon } from './oauth-patreon.types'

@Injectable()
export class OauthPatreonRepository {
    constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

    private mapRow(row: {
        id: number
        patreon_user_id: string
        access_token: string
        refresh_token: string
        campaign_lifetime_support_cents: number
        currently_entitled_tiers: string[]
        user_id: number
        created_at: Date
        updated_at: Date
    }): OauthPatreon {
        return {
            id: row.id,
            patreonUserId: row.patreon_user_id,
            accessToken: row.access_token,
            refreshToken: row.refresh_token,
            campaignLifetimeSupportCents: row.campaign_lifetime_support_cents,
            currentlyEntitledTiers: Array.isArray(row.currently_entitled_tiers)
                ? row.currently_entitled_tiers
                : [],
            userId: row.user_id,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        }
    }

    async findById(id: number): Promise<OauthPatreon | null> {
        const row = await this.db
            .selectFrom('oauth_patreon')
            .selectAll()
            .where('id', '=', id)
            .executeTakeFirst()

        return row ? this.mapRow(row) : null
    }

    async findByUserId(userId: number): Promise<OauthPatreon | null> {
        const row = await this.db
            .selectFrom('oauth_patreon')
            .selectAll()
            .where('user_id', '=', userId)
            .executeTakeFirst()

        return row ? this.mapRow(row) : null
    }

    async findByPatreonUserId(patreonUserId: string): Promise<OauthPatreon | null> {
        const row = await this.db
            .selectFrom('oauth_patreon')
            .selectAll()
            .where('patreon_user_id', '=', patreonUserId)
            .executeTakeFirst()

        return row ? this.mapRow(row) : null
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

        const row = await this.db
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
            .returningAll()
            .executeTakeFirstOrThrow()

        return this.mapRow(row)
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
        const row = await this.db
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
            .returningAll()
            .executeTakeFirstOrThrow()

        return this.mapRow(row)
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
