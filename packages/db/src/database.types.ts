import type { ColumnType } from 'kysely'

export type GameScreenshot = {
  igdbId: number
  imageId: string
}

export type GameToMusicType = 'original' | 'reused'

export type GameVideo = {
  duration: string
  igdbId: number
  videoId: string
}

export type LobbyReportMessage = {
  content: string
  createdAt: string
  id: string
  user: {
    id: number
    username: string
  }
}

export type ReportStatus = 'banned' | 'denied' | 'pending'

export type UserRole = 'admin' | 'super_admin' | 'user'

export interface Database {
  collections: CollectionsTable
  files: FilesTable
  game_albums: GameAlbumsTable
  game_alternative_names: GameAlternativeNamesTable
  game_to_musics: GameToMusicsTable
  game_types: GameTypesTable
  games: GamesTable
  games_collections: GamesCollectionsTable
  games_genres: GamesGenresTable
  games_platforms: GamesPlatformsTable
  games_similar_games: GamesSimilarGamesTable
  games_themes: GamesThemesTable
  genres: GenresTable
  lobby_reports: LobbyReportsTable
  music_accuracies: MusicAccuraciesTable
  musics: MusicsTable
  oauth_patreon: OauthPatreonTable
  platforms: PlatformsTable
  themes: ThemesTable
  user_games: UserGamesTable
  users: UsersTable
}

type DateColumn = ColumnType<Date, Date | string | undefined, Date | string | undefined>
type NullableDateColumn = ColumnType<Date | null, Date | null | string | undefined, Date | null | string | undefined>

interface CollectionsTable {
  created_at: DateColumn
  id: ColumnType<number, never, never>
  igdb_id: number
  name: string
  slug: string
  updated_at: DateColumn
}

interface FilesTable {
  id: ColumnType<number, never, never>
  is_private: ColumnType<boolean, boolean | undefined, boolean | undefined>
  mime_type: string
  original_filename: string
  path: string
  size: number
}

interface GameAlbumsTable {
  cover_file_id: number | null
  created_at: DateColumn
  created_by_id: number | null
  date: string
  game_id: number
  id: ColumnType<number, never, never>
  name: string
  updated_at: DateColumn
}

interface GameAlternativeNamesTable {
  created_at: DateColumn
  enabled: ColumnType<boolean, boolean | undefined, boolean | undefined>
  game_id: number
  id: ColumnType<number, never, never>
  igdb_id: number | null
  name: string
  updated_at: DateColumn
}

interface GameToMusicsTable {
  added_by_id: number | null
  album_id: number | null
  artist: string | null
  created_at: DateColumn
  deleted: ColumnType<boolean, boolean | undefined, boolean | undefined>
  disk: number | null
  game_id: number
  guess_accuracy: number | null
  id: ColumnType<number, never, never>
  music_id: number
  original_game_to_music_id: number | null
  play_number: ColumnType<number, number | undefined, number | undefined>
  title: string | null
  track: number | null
  type: ColumnType<GameToMusicType, GameToMusicType | undefined, GameToMusicType>
  updated_at: DateColumn
}

interface GameTypesTable {
  created_at: DateColumn
  id: ColumnType<number, never, never>
  igdb_id: number
  type: string
  updated_at: DateColumn
}

interface GamesCollectionsTable {
  collection_id: number
  game_id: number
}

interface GamesGenresTable {
  game_id: number
  genre_id: number
}

interface GamesPlatformsTable {
  game_id: number
  platform_id: number
}

interface GamesSimilarGamesTable {
  game_id: number
  similar_game_id: number
}

interface GamesTable {
  added_by_id: number | null
  cover_background_color_hex: string | null
  cover_color_hex: string | null
  cover_image_id: string | null
  created_at: DateColumn
  enabled: ColumnType<boolean, boolean | undefined, boolean | undefined>
  first_release_date: NullableDateColumn
  id: ColumnType<number, never, never>
  igdb_id: number
  name: string
  nsfw: ColumnType<boolean, boolean | undefined, boolean | undefined>
  parent_id: number | null
  player_count: ColumnType<number, number | undefined, number | undefined>
  // Stored in jsonb, so write type is serialized JSON string.
  screenshots: ColumnType<GameScreenshot[], string | undefined, string | undefined>
  slug: string
  type_id: number | null
  updated_at: DateColumn
  url: string
  version_parent_id: number | null
  // Stored in jsonb, so write type is serialized JSON string.
  videos: ColumnType<GameVideo[], string | undefined, string | undefined>
}

interface GamesThemesTable {
  game_id: number
  theme_id: number
}

interface GenresTable {
  created_at: DateColumn
  id: ColumnType<number, never, never>
  igdb_id: number
  name: string
  slug: string
  updated_at: DateColumn
}

interface LobbyReportsTable {
  created_at: DateColumn
  id: ColumnType<number, never, never>
  lobby_id: number
  // Stored in jsonb, so write type is serialized JSON string or null.
  messages: ColumnType<LobbyReportMessage[] | null, string | null | undefined, string | null | undefined>
  reported_id: number
  reporter_id: number
  status: ColumnType<ReportStatus, ReportStatus | undefined, ReportStatus>
  updated_at: DateColumn
  updated_by_id: number | null
}

interface MusicAccuraciesTable {
  correct_answer: boolean
  created_at: DateColumn
  game_to_music_id: number
  hint_mode: ColumnType<boolean, boolean | undefined, boolean | undefined>
  id: ColumnType<number, never, never>
  played_the_game: boolean
  updated_at: DateColumn
  user_id: number
}

interface MusicsTable {
  artist: string | null
  created_at: DateColumn
  disk: number | null
  duration: number
  file_id: number
  id: ColumnType<number, never, never>
  title: string
  track: number | null
  updated_at: DateColumn
}

interface OauthPatreonTable {
  access_token: string
  campaign_lifetime_support_cents: ColumnType<number, number | undefined, number | undefined>
  created_at: DateColumn
  // Stored in jsonb, so write type is serialized JSON string.
  currently_entitled_tiers: ColumnType<string[], string | undefined, string | undefined>
  id: ColumnType<number, never, never>
  patreon_user_id: string
  refresh_token: string
  updated_at: DateColumn
  user_id: number
}

interface PlatformsTable {
  abbreviation: string
  created_at: DateColumn
  id: ColumnType<number, never, never>
  igdb_id: number
  name: string
  updated_at: DateColumn
}

interface ThemesTable {
  created_at: DateColumn
  id: ColumnType<number, never, never>
  igdb_id: number
  name: string
  slug: string
  updated_at: DateColumn
}

interface UserGamesTable {
  created_at: DateColumn
  game_id: number
  updated_at: DateColumn
  user_id: number
}

interface UsersTable {
  ban_reason: string | null
  banned_by_id: number | null
  confirmation_token: string | null
  created_at: DateColumn
  current_hashed_refresh_token: string | null
  email: string
  enabled: ColumnType<boolean, boolean | undefined, boolean | undefined>
  id: ColumnType<number, never, never>
  password: string | null
  premium: ColumnType<boolean, boolean | undefined, boolean | undefined>
  premium_cached_at: NullableDateColumn
  reset_password_token: string | null
  reset_password_token_created_at: NullableDateColumn
  roles: ColumnType<UserRole[], UserRole[] | undefined, UserRole[] | undefined>
  updated_at: DateColumn
  username: string
  username_updated_at: NullableDateColumn
}
