export class GameToMusicEditDto {
    title: string

    artist: string

    track: number

    disk: number

    album: { id: number } | null
}
