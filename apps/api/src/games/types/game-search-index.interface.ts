export interface GameSearchIndexPayload {
    games: string[]
    collections: string[]
}

export interface CachedGameSearchIndex {
    etag: string
    payloadJson: string
}
