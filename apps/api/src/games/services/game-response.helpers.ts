import type { StoredFile } from '../../files/file.types'
import type {
    Game,
    GameCover,
    GameRow,
    GameToMusicLinkRef,
    GameToMusicType,
    Music,
} from '../game.types'

export interface FlatLinkRefRow {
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
    gameName: string
    gameSlug: string
    musicTitle: string
    musicArtist: string | null
    musicDuration: number
    musicTrack: number | null
    musicDisk: number | null
    musicFileId: number
    musicCreatedAt: Date
    musicUpdatedAt: Date
}

export function toNullableDate(value: Date | string | null | undefined): Date | null {
    if (value === null || value === undefined) {
        return null
    }
    return value instanceof Date ? value : new Date(value)
}

export function buildCover(
    imageId: string | null,
    backgroundColorHex: string | null,
    colorHex: string | null,
): GameCover | null {
    if (!imageId) {
        return null
    }
    return {
        imageId,
        colorPalette:
            backgroundColorHex !== null || colorHex !== null
                ? {
                      backgroundColorHex,
                      colorHex,
                  }
                : null,
    }
}

export function toGameResponse(row: GameRow): Game {
    return {
        id: row.id,
        igdbId: row.igdbId,
        firstReleaseDate: toNullableDate(row.firstReleaseDate),
        name: row.name,
        slug: row.slug,
        url: row.url,
        nsfw: row.nsfw,
        enabled: row.enabled,
        playerCount: row.playerCount,
        addedById: row.addedById,
        typeId: row.typeId,
        parentId: row.parentId,
        versionParentId: row.versionParentId,
        cover: buildCover(row.coverImageId, row.coverBackgroundColorHex, row.coverColorHex),
        videos: Array.isArray(row.videos) ? row.videos : [],
        screenshots: Array.isArray(row.screenshots) ? row.screenshots : [],
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export function toAlbumCoverResponse(row: {
    coverId: number | null
    coverPath: string | null
    coverOriginalFilename: string | null
    coverMimeType: string | null
    coverSize: number | null
    coverPrivate: boolean | null
}): StoredFile | null {
    if (
        row.coverId === null ||
        row.coverPath === null ||
        row.coverOriginalFilename === null ||
        row.coverMimeType === null ||
        row.coverSize === null ||
        row.coverPrivate === null
    ) {
        return null
    }
    return {
        id: row.coverId,
        path: row.coverPath,
        originalFilename: row.coverOriginalFilename,
        mimeType: row.coverMimeType,
        size: row.coverSize,
        private: row.coverPrivate,
    }
}

export function toMusicFromFlatRow(row: {
    musicId: number
    musicTitle: string
    musicArtist: string | null
    musicDuration: number
    musicTrack: number | null
    musicDisk: number | null
    musicFileId: number
    musicCreatedAt: Date
    musicUpdatedAt: Date
}): Music {
    return {
        id: row.musicId,
        title: row.musicTitle,
        artist: row.musicArtist,
        duration: row.musicDuration,
        track: row.musicTrack,
        disk: row.musicDisk,
        fileId: row.musicFileId,
        createdAt: row.musicCreatedAt,
        updatedAt: row.musicUpdatedAt,
    }
}

export function toGameToMusicLinkRef(row: FlatLinkRefRow): GameToMusicLinkRef {
    return {
        id: row.id,
        type: row.type,
        title: row.title,
        artist: row.artist,
        track: row.track,
        disk: row.disk,
        deleted: row.deleted,
        guessAccuracy: row.guessAccuracy,
        playNumber: row.playNumber,
        gameId: row.gameId,
        musicId: row.musicId,
        albumId: row.albumId,
        originalGameToMusicId: row.originalGameToMusicId,
        game: {
            id: row.gameId,
            name: row.gameName,
            slug: row.gameSlug,
        },
        music: toMusicFromFlatRow(row),
    }
}
