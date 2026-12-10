import { Inject, Injectable } from '@nestjs/common'
import type { Database, UserRole } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import { sql, type Kysely } from 'kysely'

import { hashPassword } from './user-password.util'
import type { User } from './user.types'

const VALID_ROLES = new Set<UserRole>(['user', 'admin', 'super_admin'])

const ADMIN_SORT_COLUMN_MAP = {
    id: 'users.id',
    username: 'users.username',
    enabled: 'users.enabled',
    banReason: 'users.ban_reason',
    createdAt: 'users.created_at',
} as const

type AdminSortKey = keyof typeof ADMIN_SORT_COLUMN_MAP

const USER_COLUMNS = [
    'id',
    'username',
    'email',
    'password',
    sql<UserRole[]>`roles::text[]`.as('roles'),
    'enabled',
    'confirmation_token as confirmationToken',
    'current_hashed_refresh_token as currentHashedRefreshToken',
    'reset_password_token as resetPasswordToken',
    'reset_password_token_created_at as resetPasswordTokenCreatedAt',
    'ban_reason as banReason',
    'banned_by_id as bannedById',
    'premium',
    'premium_cached_at as premiumCachedAt',
    'username_updated_at as usernameUpdatedAt',
    'created_at as createdAt',
    'updated_at as updatedAt',
] as const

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

    async findById(id: number): Promise<User | null> {
        return (
            (await this.db
                .selectFrom('users')
                .select(USER_COLUMNS)
                .where('id', '=', id)
                .executeTakeFirst()) ?? null
        )
    }

    async findByEmail(email: string): Promise<User | null> {
        return (
            (await this.db
                .selectFrom('users')
                .select(USER_COLUMNS)
                .where(sql<boolean>`lower(email) = lower(${email})`)
                .executeTakeFirst()) ?? null
        )
    }

    async findByUsername(
        username: string,
        options: { enabledOnly?: boolean } = {},
    ): Promise<User | null> {
        let query = this.db
            .selectFrom('users')
            .select(USER_COLUMNS)
            .where('username', '=', username)
        if (options.enabledOnly !== false) {
            query = query.where('enabled', '=', true)
        }
        return (await query.executeTakeFirst()) ?? null
    }

    async findByConfirmationToken(token: string): Promise<User | null> {
        return (
            (await this.db
                .selectFrom('users')
                .select(USER_COLUMNS)
                .where('confirmation_token', '=', token)
                .executeTakeFirst()) ?? null
        )
    }

    async findByValidResetToken(token: string, minCreatedAt: Date): Promise<User | null> {
        return (
            (await this.db
                .selectFrom('users')
                .select(USER_COLUMNS)
                .where('reset_password_token', '=', token)
                .where('reset_password_token_created_at', '>', minCreatedAt)
                .executeTakeFirst()) ?? null
        )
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
        return this.db
            .insertInto('users')
            .values({
                email: input.email,
                username: input.username,
                password: passwordHash,
                enabled: input.enabled ?? false,
                confirmation_token: input.confirmationToken ?? null,
                roles: input.roles ?? ['user'],
            })
            .returning(USER_COLUMNS)
            .executeTakeFirstOrThrow()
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
        return this.db
            .selectFrom('users')
            .select(USER_COLUMNS)
            .where((eb) =>
                eb.or([
                    eb('premium_cached_at', '<', cutoffDate),
                    eb('premium_cached_at', 'is', null),
                ]),
            )
            .execute()
    }

    async findAdminPaginated(params: {
        page: number
        limit: number
        search?: string
        sort?: string
        order?: 'ASC' | 'DESC'
    }) {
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
                'users.ban_reason as banReason',
                'users.created_at as createdAt',
                'banned_by.username as bannedByUsername',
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
            items: rows,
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
