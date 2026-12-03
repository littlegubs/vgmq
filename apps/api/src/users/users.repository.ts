import { Inject, Injectable } from '@nestjs/common'
import type { Database, UserRole } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import { sql, type Kysely } from 'kysely'

import type { OauthPatreon } from '../oauth/oauth-patreon.types'
import { hashPassword } from './user-password.util'
import type { User, UserAdminListItem } from './user.types'

const VALID_ROLES = new Set<UserRole>(['user', 'admin', 'super_admin'])

const ADMIN_SORT_COLUMN_MAP = {
    id: 'users.id',
    username: 'users.username',
    enabled: 'users.enabled',
    banReason: 'users.ban_reason',
    createdAt: 'users.created_at',
} as const

type AdminSortKey = keyof typeof ADMIN_SORT_COLUMN_MAP

interface UserWithPatreonRow {
    id: number
    username: string
    email: string
    password: string | null
    roles: UserRole[] | string
    enabled: boolean
    confirmation_token: string | null
    current_hashed_refresh_token: string | null
    reset_password_token: string | null
    reset_password_token_created_at: Date | null
    ban_reason: string | null
    banned_by_id: number | null
    premium: boolean
    premium_cached_at: Date | null
    username_updated_at: Date | null
    created_at: Date
    updated_at: Date
    op_id: number | null
    op_patreon_user_id: string | null
    op_access_token: string | null
    op_refresh_token: string | null
    op_campaign_lifetime_support_cents: number | null
    op_currently_entitled_tiers: string[] | null
    op_user_id: number | null
    op_created_at: Date | null
    op_updated_at: Date | null
}

/**
 * Normalizes Postgres user_role[] values returned by node-pg, which yields a
 * raw literal string like "{user,admin}" unless cast to text[].
 */
export function normalizeRoles(raw: unknown): UserRole[] {
    if (Array.isArray(raw)) {
        return raw.filter(
            (value): value is UserRole =>
                typeof value === 'string' && VALID_ROLES.has(value as UserRole),
        )
    }
    if (typeof raw === 'string') {
        const inner = raw.trim().replace(/^\{|\}$/g, '')
        if (inner === '') {
            return []
        }
        return inner
            .split(',')
            .map((part) => part.trim().replace(/^"|"$/g, ''))
            .filter((value): value is UserRole => VALID_ROLES.has(value as UserRole))
    }
    return []
}

@Injectable()
export class UsersRepository {
    constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

    private mapUserWithPatreon(row: UserWithPatreonRow): User {
        let patreonAccount: OauthPatreon | undefined
        if (
            row.op_id !== null &&
            row.op_patreon_user_id !== null &&
            row.op_access_token !== null &&
            row.op_refresh_token !== null &&
            row.op_user_id !== null &&
            row.op_created_at !== null &&
            row.op_updated_at !== null
        ) {
            patreonAccount = {
                id: row.op_id,
                patreonUserId: row.op_patreon_user_id,
                accessToken: row.op_access_token,
                refreshToken: row.op_refresh_token,
                campaignLifetimeSupportCents: row.op_campaign_lifetime_support_cents ?? 0,
                currentlyEntitledTiers: Array.isArray(row.op_currently_entitled_tiers)
                    ? row.op_currently_entitled_tiers
                    : [],
                userId: row.op_user_id,
                createdAt: row.op_created_at,
                updatedAt: row.op_updated_at,
            }
        }

        return {
            id: row.id,
            username: row.username,
            email: row.email,
            password: row.password,
            roles: normalizeRoles(row.roles),
            enabled: row.enabled,
            confirmationToken: row.confirmation_token,
            currentHashedRefreshToken: row.current_hashed_refresh_token,
            resetPasswordToken: row.reset_password_token,
            resetPasswordTokenCreatedAt: row.reset_password_token_created_at,
            banReason: row.ban_reason,
            bannedById: row.banned_by_id,
            premium: row.premium,
            premiumCachedAt: row.premium_cached_at,
            usernameUpdatedAt: row.username_updated_at,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            ...(patreonAccount !== undefined ? { patreonAccount } : {}),
        }
    }

    private selectUsersWithPatreonQuery() {
        return this.db
            .selectFrom('users')
            .leftJoin('oauth_patreon', 'oauth_patreon.user_id', 'users.id')
            .select([
                'users.id',
                'users.username',
                'users.email',
                'users.password',
                sql<UserRole[]>`users.roles::text[]`.as('roles'),
                'users.enabled',
                'users.confirmation_token',
                'users.current_hashed_refresh_token',
                'users.reset_password_token',
                'users.reset_password_token_created_at',
                'users.ban_reason',
                'users.banned_by_id',
                'users.premium',
                'users.premium_cached_at',
                'users.username_updated_at',
                'users.created_at',
                'users.updated_at',
                'oauth_patreon.id as op_id',
                'oauth_patreon.patreon_user_id as op_patreon_user_id',
                'oauth_patreon.access_token as op_access_token',
                'oauth_patreon.refresh_token as op_refresh_token',
                'oauth_patreon.campaign_lifetime_support_cents as op_campaign_lifetime_support_cents',
                'oauth_patreon.currently_entitled_tiers as op_currently_entitled_tiers',
                'oauth_patreon.user_id as op_user_id',
                'oauth_patreon.created_at as op_created_at',
                'oauth_patreon.updated_at as op_updated_at',
            ])
    }

    async findById(id: number): Promise<User | null> {
        const row = await this.selectUsersWithPatreonQuery()
            .where('users.id', '=', id)
            .executeTakeFirst()

        return row ? this.mapUserWithPatreon(row) : null
    }

    async findByEmail(email: string): Promise<User | null> {
        const row = await this.selectUsersWithPatreonQuery()
            .where(sql<boolean>`lower(users.email) = lower(${email})`)
            .executeTakeFirst()

        return row ? this.mapUserWithPatreon(row) : null
    }

    async findByUsername(
        username: string,
        options: { enabledOnly?: boolean } = {},
    ): Promise<User | null> {
        let query = this.selectUsersWithPatreonQuery().where('users.username', '=', username)
        if (options.enabledOnly !== false) {
            query = query.where('users.enabled', '=', true)
        }
        const row = await query.executeTakeFirst()
        return row ? this.mapUserWithPatreon(row) : null
    }

    async findByConfirmationToken(token: string): Promise<User | null> {
        const row = await this.selectUsersWithPatreonQuery()
            .where('users.confirmation_token', '=', token)
            .executeTakeFirst()

        return row ? this.mapUserWithPatreon(row) : null
    }

    async findByValidResetToken(token: string, minCreatedAt: Date): Promise<User | null> {
        const row = await this.selectUsersWithPatreonQuery()
            .where('users.reset_password_token', '=', token)
            .where('users.reset_password_token_created_at', '>', minCreatedAt)
            .executeTakeFirst()

        return row ? this.mapUserWithPatreon(row) : null
    }

    async existsByField(field: 'email' | 'username', value: string): Promise<boolean> {
        const column = field === 'email' ? sql`lower(users.email)` : sql`lower(users.username)`
        const row = await this.db
            .selectFrom('users')
            .select('users.id')
            .where(sql<boolean>`${column} = lower(${value})`)
            .executeTakeFirst()

        return row !== undefined
    }

    async create(input: {
        email: string
        username: string
        password: string | null
        enabled?: boolean
        confirmationToken?: string | null
        roles?: UserRole[]
    }): Promise<User> {
        const passwordHash = input.password !== null ? await hashPassword(input.password) : null
        const row = await this.db
            .insertInto('users')
            .values({
                email: input.email,
                username: input.username,
                password: passwordHash,
                enabled: input.enabled ?? false,
                confirmation_token: input.confirmationToken ?? null,
                roles: input.roles ?? ['user'],
            })
            .returning([
                'id',
                'username',
                'email',
                'password',
                sql<UserRole[]>`roles::text[]`.as('roles'),
                'enabled',
                'confirmation_token',
                'current_hashed_refresh_token',
                'reset_password_token',
                'reset_password_token_created_at',
                'ban_reason',
                'banned_by_id',
                'premium',
                'premium_cached_at',
                'username_updated_at',
                'created_at',
                'updated_at',
            ])
            .executeTakeFirstOrThrow()

        return this.mapUserWithPatreon({
            ...row,
            op_id: null,
            op_patreon_user_id: null,
            op_access_token: null,
            op_refresh_token: null,
            op_campaign_lifetime_support_cents: null,
            op_currently_entitled_tiers: null,
            op_user_id: null,
            op_created_at: null,
            op_updated_at: null,
        })
    }

    async updatePassword(
        userId: number,
        plainPassword: string,
        extra?: {
            resetPasswordToken?: string | null
            resetPasswordTokenCreatedAt?: Date | null
        },
    ): Promise<void> {
        const passwordHash = await hashPassword(plainPassword)
        await this.db
            .updateTable('users')
            .set({
                password: passwordHash,
                ...(extra?.resetPasswordToken !== undefined
                    ? { reset_password_token: extra.resetPasswordToken }
                    : {}),
                ...(extra?.resetPasswordTokenCreatedAt !== undefined
                    ? { reset_password_token_created_at: extra.resetPasswordTokenCreatedAt }
                    : {}),
                updated_at: new Date(),
            })
            .where('id', '=', userId)
            .execute()
    }

    async update(
        userId: number,
        patch: {
            username?: string
            email?: string
            enabled?: boolean
            confirmationToken?: string | null
            currentHashedRefreshToken?: string | null
            resetPasswordToken?: string | null
            resetPasswordTokenCreatedAt?: Date | null
            premium?: boolean
            premiumCachedAt?: Date | null
            usernameUpdatedAt?: Date | null
        },
    ): Promise<void> {
        await this.db
            .updateTable('users')
            .set({
                ...(patch.username !== undefined ? { username: patch.username } : {}),
                ...(patch.email !== undefined ? { email: patch.email } : {}),
                ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
                ...(patch.confirmationToken !== undefined
                    ? { confirmation_token: patch.confirmationToken }
                    : {}),
                ...(patch.currentHashedRefreshToken !== undefined
                    ? { current_hashed_refresh_token: patch.currentHashedRefreshToken }
                    : {}),
                ...(patch.resetPasswordToken !== undefined
                    ? { reset_password_token: patch.resetPasswordToken }
                    : {}),
                ...(patch.resetPasswordTokenCreatedAt !== undefined
                    ? { reset_password_token_created_at: patch.resetPasswordTokenCreatedAt }
                    : {}),
                ...(patch.premium !== undefined ? { premium: patch.premium } : {}),
                ...(patch.premiumCachedAt !== undefined
                    ? { premium_cached_at: patch.premiumCachedAt }
                    : {}),
                ...(patch.usernameUpdatedAt !== undefined
                    ? { username_updated_at: patch.usernameUpdatedAt }
                    : {}),
                updated_at: new Date(),
            })
            .where('id', '=', userId)
            .execute()
    }

    async banUser(userId: number, data: { banReason: string; bannedById: number }): Promise<void> {
        await this.db
            .updateTable('users')
            .set({
                enabled: false,
                ban_reason: data.banReason,
                banned_by_id: data.bannedById,
                current_hashed_refresh_token: null,
                confirmation_token: null,
                reset_password_token: null,
                updated_at: new Date(),
            })
            .where('id', '=', userId)
            .execute()
    }

    async softDeleteUser(userId: number): Promise<void> {
        await this.db
            .updateTable('users')
            .set({
                enabled: false,
                username: `deletedAccount${userId}`,
                email: `deletedAccount${userId}@videogamemusicquiz.com`,
                password: null,
                current_hashed_refresh_token: null,
                updated_at: new Date(),
            })
            .where('id', '=', userId)
            .execute()
    }

    async hasPlayedGame(userId: number, gameId: number): Promise<boolean> {
        const row = await this.db
            .selectFrom('user_games')
            .select('user_id')
            .where('user_id', '=', userId)
            .where('game_id', '=', gameId)
            .executeTakeFirst()

        return row !== undefined
    }

    async findDueForPremiumRefresh(cutoffDate: Date): Promise<User[]> {
        const rows = await this.selectUsersWithPatreonQuery()
            .where((eb) =>
                eb.or([
                    eb('users.premium_cached_at', '<', cutoffDate),
                    eb('users.premium_cached_at', 'is', null),
                ]),
            )
            .execute()

        return rows.map((row) => this.mapUserWithPatreon(row))
    }

    async findAdminPaginated(params: {
        page: number
        limit: number
        search?: string
        sort?: string
        order?: 'ASC' | 'DESC'
    }): Promise<{ items: UserAdminListItem[]; total: number }> {
        const safePage = Number.isFinite(params.page) && params.page >= 0 ? params.page : 0
        const safeLimit = Number.isFinite(params.limit) && params.limit > 0 ? params.limit : 25

        const sortKey: AdminSortKey =
            params.sort && params.sort in ADMIN_SORT_COLUMN_MAP
                ? (params.sort as AdminSortKey)
                : 'createdAt'
        const sortColumn = ADMIN_SORT_COLUMN_MAP[sortKey]
        const sortDirection = params.order === 'ASC' ? 'asc' : 'desc'

        let itemsQuery = this.db
            .selectFrom('users')
            .leftJoin('users as banned_by', 'banned_by.id', 'users.banned_by_id')
            .select([
                'users.id',
                'users.username',
                'users.enabled',
                'users.ban_reason',
                'users.created_at',
                'banned_by.username as banned_by_username',
            ])

        let countQuery = this.db
            .selectFrom('users')
            .select((eb) => eb.fn.count<number>('users.id').as('total'))

        if (params.search) {
            const pattern = `%${params.search}%`
            itemsQuery = itemsQuery.where(
                sql<boolean>`lower(users.username) LIKE lower(${pattern})`,
            )
            countQuery = countQuery.where(
                sql<boolean>`lower(users.username) LIKE lower(${pattern})`,
            )
        }

        const [rows, countRow] = await Promise.all([
            itemsQuery
                .orderBy(sql.ref(sortColumn), sortDirection)
                .limit(safeLimit)
                .offset(safePage * safeLimit)
                .execute(),
            countQuery.executeTakeFirst(),
        ])

        return {
            items: rows.map((row) => ({
                id: row.id,
                username: row.username,
                enabled: row.enabled,
                banReason: row.ban_reason,
                createdAt: row.created_at,
                bannedBy:
                    row.banned_by_username !== null ? { username: row.banned_by_username } : null,
            })),
            total: Number(countRow?.total ?? 0),
        }
    }

    async getDailyEnabledUserStats(): Promise<{ date: string; count: number }[]> {
        const rows = await this.db
            .selectFrom('users')
            .select([
                sql<Date | string>`DATE(users.created_at)`.as('date'),
                sql<number>`COUNT(*)::integer`.as('count'),
            ])
            .where('users.enabled', '=', true)
            .groupBy(sql`DATE(users.created_at)`)
            .orderBy('date', 'asc')
            .execute()

        let cumulative = 0
        return rows.map((row) => {
            cumulative += Number(row.count)
            return {
                date: new Date(row.date).toISOString(),
                count: cumulative,
            }
        })
    }
}
