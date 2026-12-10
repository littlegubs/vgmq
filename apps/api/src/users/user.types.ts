import type { UserRole } from '@vgmq/db'

export interface User {
    id: number
    username: string
    email: string
    password: string | null
    roles: UserRole[]
    enabled: boolean
    confirmationToken: string | null
    currentHashedRefreshToken: string | null
    resetPasswordToken: string | null
    resetPasswordTokenCreatedAt: Date | null
    banReason: string | null
    bannedById: number | null
    premium: boolean
    premiumCachedAt: Date | null
    usernameUpdatedAt: Date | null
    createdAt: Date
    updatedAt: Date
}

export interface UserAdminListItem {
    id: number
    username: string
    enabled: boolean
    banReason: string | null
    createdAt: Date
    bannedBy: {
        username: string
    } | null
}
