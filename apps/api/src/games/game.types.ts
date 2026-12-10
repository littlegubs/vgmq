import type { GameScreenshot, GameVideo } from '@vgmq/db'

import type { StoredFile } from '../files/file.types'

export type { GameScreenshot, GameVideo } from '@vgmq/db'

export const GameToMusicType = {
    Original: 'original',
    Reused: 'reused',
} as const
export type GameToMusicType = (typeof GameToMusicType)[keyof typeof GameToMusicType]

export interface GameColorPalette {
    backgroundColorHex: string | null
    colorHex: string | null
}

export interface GameCover {
    imageId: string
    colorPalette: GameColorPalette | null
}

export interface Platform {
    id: number
    igdbId: number
    name: string
    abbreviation: string
    createdAt: Date
    updatedAt: Date
}

export interface Genre {
    id: number
    igdbId: number
    name: string
    slug: string
    createdAt: Date
    updatedAt: Date
}

export interface Theme {
    id: number
    igdbId: number
    name: string
    slug: string
    createdAt: Date
    updatedAt: Date
}

export interface Collection {
    id: number
    igdbId: number
    name: string
    slug: string
    createdAt: Date
    updatedAt: Date
}

export interface GameType {
    id: number
    igdbId: number
    type: string
    createdAt: Date
    updatedAt: Date
}

export interface AlternativeName {
    id: number
    igdbId: number | null
    name: string
    enabled: boolean
    gameId: number
    createdAt: Date
    updatedAt: Date
}

export interface Music {
    id: number
    title: string
    artist: string | null
    duration: number
    track: number | null
    disk: number | null
    fileId: number
    file?: StoredFile
    createdAt: Date
    updatedAt: Date
}

export interface GameSummary {
    id: number
    name: string
    slug: string
}

export interface GameToMusicLinkRef {
    id: number
    type: GameToMusicType
    title: string | null
    artist: string | null
    track: number | null
    disk: number | null
    deleted: boolean
    guessAccuracy: number | null
    playNumber: number
    gameId: number
    musicId: number
    albumId: number | null
    originalGameToMusicId: number | null
    game: GameSummary
    music?: Music
    derivedGameToMusics?: GameToMusicLinkRef[]
}

export interface GameRow {
    id: number
    igdbId: number
    firstReleaseDate: Date | null
    name: string
    slug: string
    url: string
    nsfw: boolean
    enabled: boolean
    playerCount: number
    addedById: number | null
    typeId: number | null
    parentId: number | null
    versionParentId: number | null
    coverImageId: string | null
    coverBackgroundColorHex: string | null
    coverColorHex: string | null
    videos: GameVideo[]
    screenshots: GameScreenshot[]
    createdAt: Date
    updatedAt: Date
}

export interface Game {
    id: number
    igdbId: number
    firstReleaseDate: Date | null
    name: string
    slug: string
    url: string
    nsfw: boolean
    enabled: boolean
    playerCount: number
    addedById: number | null
    typeId: number | null
    parentId: number | null
    versionParentId: number | null
    cover: GameCover | null
    videos: GameVideo[]
    screenshots: GameScreenshot[]
    createdAt: Date
    updatedAt: Date
}

export interface GameToMusic {
    id: number
    type: GameToMusicType
    title: string | null
    artist: string | null
    track: number | null
    disk: number | null
    deleted: boolean
    guessAccuracy: number | null
    playNumber: number
    addedById: number | null
    albumId: number | null
    gameId: number
    musicId: number
    originalGameToMusicId: number | null
    createdAt: Date
    updatedAt: Date
    album: {
        id: number
        name?: string
    } | null
    music: Music
    game?: Game & {
        platforms?: Platform[]
    }
    derivedGameToMusics: GameToMusicLinkRef[]
    originalGameToMusic:
        (GameToMusicLinkRef & { derivedGameToMusics?: GameToMusicLinkRef[] }) | null
}

export interface GameAlbum {
    id: number
    name: string
    date: string
    gameId: number
    coverFileId: number | null
    createdById: number | null
    createdAt: Date
    updatedAt: Date
    cover: StoredFile | null
    musics?: GameToMusic[]
    game?: GameSummary
}

export interface GameListItem extends Game {
    countMusics: number
    countUsers: number
    selectedByUser: boolean
    platforms: Platform[]
}

export interface GameDetail extends Game {
    alternativeNames: AlternativeName[]
    platforms: Platform[]
    collections: Collection[]
    themes: Theme[]
    genres: Genre[]
    albums: GameAlbum[]
    musics: GameToMusic[]
}

export interface ImportedGameTree extends GameRow {
    parent?: ImportedGameTree
    versionParent?: ImportedGameTree
}
