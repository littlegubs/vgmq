export interface OauthPatreon {
    id: number
    patreonUserId: string
    accessToken: string
    refreshToken: string
    campaignLifetimeSupportCents: number
    currentlyEntitledTiers: string[]
    userId: number
    createdAt: Date
    updatedAt: Date
    user?: {
        id: number
        username: string
    }
}
