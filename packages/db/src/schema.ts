import { relations, sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core'

export type GameScreenshot = {
  igdbId: number
  imageId: string
}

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

export const userRoleEnum = pgEnum('user_role', ['user', 'admin', 'super_admin'])

export const gameToMusicTypeEnum = pgEnum('game_to_music_type', ['original', 'reused'])

export const reportStatusEnum = pgEnum('report_status', ['pending', 'banned', 'denied'])

export const users = pgTable(
  'users',
  {
    banReason: varchar('ban_reason', { length: 255 }),
    bannedById: integer('banned_by_id').references((): AnyPgColumn => users.id, {
      onDelete: 'set null',
    }),
    confirmationToken: varchar('confirmation_token', { length: 40 }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    currentHashedRefreshToken: varchar('current_hashed_refresh_token', { length: 255 }),
    email: varchar('email', { length: 255 }).notNull().unique(),
    enabled: boolean('enabled').default(false).notNull(),
    id: serial('id').primaryKey(),
    password: varchar('password', { length: 255 }),
    premium: boolean('premium').default(false).notNull(),
    premiumCachedAt: timestamp('premium_cached_at'),
    resetPasswordToken: varchar('reset_password_token', { length: 255 }),
    resetPasswordTokenCreatedAt: timestamp('reset_password_token_created_at'),
    roles: userRoleEnum('roles')
      .array()
      .default(sql`ARRAY['user']::user_role[]`)
      .notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
    username: varchar('username', { length: 255 }).notNull().unique(),
    usernameUpdatedAt: timestamp('username_updated_at'),
  },
  (table) => [
    index('users_username_trgm_idx').using('gin', sql`lower(${table.username}) gin_trgm_ops`),
    index('users_confirmation_token_idx').on(table.confirmationToken),
    index('users_reset_password_token_idx').on(table.resetPasswordToken),
    index('users_banned_by_id_idx').on(table.bannedById),
  ],
)

export const oauthPatreon = pgTable('oauth_patreon', {
  accessToken: varchar('access_token', { length: 2048 }).notNull(),
  campaignLifetimeSupportCents: integer('campaign_lifetime_support_cents').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  currentlyEntitledTiers: jsonb('currently_entitled_tiers')
    .default(sql`'[]'::jsonb`)
    .notNull()
    .$type<string[]>(),
  id: serial('id').primaryKey(),
  patreonUserId: varchar('patreon_user_id', { length: 255 }).notNull().unique(),
  refreshToken: varchar('refresh_token', { length: 2048 }).notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' })
    .unique(),
})

export const lobbyReports = pgTable(
  'lobby_reports',
  {
    createdAt: timestamp('created_at').defaultNow().notNull(),
    id: serial('id').primaryKey(),
    lobbyId: integer('lobby_id').notNull(),
    messages: jsonb('messages').$type<LobbyReportMessage[] | null>(),
    reportedId: integer('reported_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reporterId: integer('reporter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: reportStatusEnum('status').default('pending').notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
    updatedById: integer('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
  },
  (table) => [
    index('lobby_reports_reporter_reported_status_idx').on(table.reporterId, table.reportedId, table.status),
    index('lobby_reports_lobby_status_idx').on(table.lobbyId, table.status),
    index('lobby_reports_created_at_idx').on(table.createdAt.desc()),
  ],
)

export const files = pgTable(
  'files',
  {
    id: serial('id').primaryKey(),
    isPrivate: boolean('is_private').default(true).notNull(),
    mimeType: varchar('mime_type', { length: 255 }).notNull(),
    originalFilename: varchar('original_filename', { length: 255 }).notNull(),
    path: varchar('path', { length: 2048 }).notNull(),
    size: integer('size').notNull(),
  },
  (table) => [uniqueIndex('files_path_unique').on(table.path)],
)

export const gameTypes = pgTable('game_types', {
  createdAt: timestamp('created_at').defaultNow().notNull(),
  id: serial('id').primaryKey(),
  igdbId: integer('igdb_id').notNull().unique(),
  type: varchar('type', { length: 255 }).notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const games = pgTable(
  'games',
  {
    addedById: integer('added_by_id').references(() => users.id, { onDelete: 'set null' }),
    coverBackgroundColorHex: varchar('cover_background_color_hex', { length: 32 }),
    coverColorHex: varchar('cover_color_hex', { length: 32 }),
    coverImageId: varchar('cover_image_id', { length: 255 }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    enabled: boolean('enabled').default(true).notNull(),
    firstReleaseDate: date('first_release_date'),
    id: serial('id').primaryKey(),
    igdbId: integer('igdb_id').notNull().unique(),
    name: varchar('name', { length: 255 }).notNull(),
    nsfw: boolean('nsfw').default(false).notNull(),
    parentId: integer('parent_id').references((): AnyPgColumn => games.id, { onDelete: 'set null' }),
    playerCount: integer('player_count').default(0).notNull(),
    screenshots: jsonb('screenshots')
      .default(sql`'[]'::jsonb`)
      .notNull()
      .$type<GameScreenshot[]>(),
    slug: varchar('slug', { length: 255 }).notNull().unique(),
    typeId: integer('type_id').references(() => gameTypes.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
    url: varchar('url', { length: 1024 }).notNull(),
    versionParentId: integer('version_parent_id').references((): AnyPgColumn => games.id, {
      onDelete: 'set null',
    }),
    videos: jsonb('videos')
      .default(sql`'[]'::jsonb`)
      .notNull()
      .$type<GameVideo[]>(),
  },
  (table) => [
    index('games_name_idx').on(table.name),
    index('games_name_unaccent_trgm_idx').using(
      'gin',
      sql`lower(public.immutable_unaccent(${table.name})) gin_trgm_ops`,
    ),
    index('games_player_count_idx').on(table.playerCount.desc(), table.id.desc()),
    index('games_type_id_idx').on(table.typeId),
    index('games_parent_id_idx').on(table.parentId),
    index('games_version_parent_id_idx').on(table.versionParentId),
    index('games_added_by_id_idx').on(table.addedById),
    index('games_first_release_date_idx').on(table.firstReleaseDate),
  ],
)

export const gameAlternativeNames = pgTable(
  'game_alternative_names',
  {
    createdAt: timestamp('created_at').defaultNow().notNull(),
    enabled: boolean('enabled').default(false).notNull(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    id: serial('id').primaryKey(),
    igdbId: integer('igdb_id').unique(),
    name: varchar('name', { length: 255 }).notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('game_alternative_names_game_id_idx').on(table.gameId),
    index('game_alternative_names_name_unaccent_trgm_idx').using(
      'gin',
      sql`lower(public.immutable_unaccent(${table.name})) gin_trgm_ops`,
    ),
  ],
)

export const platforms = pgTable('platforms', {
  abbreviation: varchar('abbreviation', { length: 255 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  id: serial('id').primaryKey(),
  igdbId: integer('igdb_id').notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const gamesPlatforms = pgTable(
  'games_platforms',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    platformId: integer('platform_id')
      .notNull()
      .references(() => platforms.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.platformId] }),
    index('games_platforms_game_id_idx').on(table.gameId),
    index('games_platforms_platform_id_idx').on(table.platformId),
  ],
)

export const genres = pgTable('genres', {
  createdAt: timestamp('created_at').defaultNow().notNull(),
  id: serial('id').primaryKey(),
  igdbId: integer('igdb_id').notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  slug: varchar('slug', { length: 255 }).notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const gamesGenres = pgTable(
  'games_genres',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    genreId: integer('genre_id')
      .notNull()
      .references(() => genres.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.genreId] }),
    index('games_genres_game_id_idx').on(table.gameId),
    index('games_genres_genre_id_idx').on(table.genreId),
  ],
)

export const themes = pgTable('themes', {
  createdAt: timestamp('created_at').defaultNow().notNull(),
  id: serial('id').primaryKey(),
  igdbId: integer('igdb_id').notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  slug: varchar('slug', { length: 255 }).notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const gamesThemes = pgTable(
  'games_themes',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    themeId: integer('theme_id')
      .notNull()
      .references(() => themes.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.themeId] }),
    index('games_themes_game_id_idx').on(table.gameId),
    index('games_themes_theme_id_idx').on(table.themeId),
  ],
)

export const collections = pgTable(
  'collections',
  {
    createdAt: timestamp('created_at').defaultNow().notNull(),
    id: serial('id').primaryKey(),
    igdbId: integer('igdb_id').notNull().unique(),
    name: varchar('name', { length: 255 }).notNull(),
    slug: varchar('slug', { length: 255 }).notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('collections_name_idx').on(table.name)],
)

export const gamesCollections = pgTable(
  'games_collections',
  {
    collectionId: integer('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.collectionId] }),
    index('games_collections_game_id_idx').on(table.gameId),
    index('games_collections_collection_id_idx').on(table.collectionId),
  ],
)

export const gamesSimilarGames = pgTable(
  'games_similar_games',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    similarGameId: integer('similar_game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.similarGameId] }),
    index('games_similar_games_game_id_idx').on(table.gameId),
    index('games_similar_games_similar_game_id_idx').on(table.similarGameId),
  ],
)

export const userGames = pgTable(
  'user_games',
  {
    createdAt: timestamp('created_at').defaultNow().notNull(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.gameId] }),
    index('user_games_game_id_idx').on(table.gameId),
    index('user_games_user_id_idx').on(table.userId),
  ],
)

export const gameAlbums = pgTable(
  'game_albums',
  {
    coverFileId: integer('cover_file_id').references(() => files.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    createdById: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    date: varchar('date', { length: 255 }).notNull(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('game_albums_game_id_idx').on(table.gameId),
    uniqueIndex('game_albums_cover_file_id_unique').on(table.coverFileId),
    index('game_albums_created_by_id_idx').on(table.createdById),
  ],
)

export const musics = pgTable(
  'musics',
  {
    artist: text('artist'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    disk: integer('disk'),
    duration: doublePrecision('duration').notNull(),
    fileId: integer('file_id')
      .notNull()
      .references(() => files.id),
    id: serial('id').primaryKey(),
    title: varchar('title', { length: 255 }).notNull(),
    track: integer('track'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('musics_title_idx').on(table.title), uniqueIndex('musics_file_id_unique').on(table.fileId)],
)

export const gameToMusics = pgTable(
  'game_to_musics',
  {
    addedById: integer('added_by_id').references(() => users.id, { onDelete: 'set null' }),
    albumId: integer('album_id').references(() => gameAlbums.id, { onDelete: 'set null' }),
    artist: text('artist'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    deleted: boolean('deleted').default(false).notNull(),
    disk: integer('disk'),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id),
    guessAccuracy: doublePrecision('guess_accuracy'),
    id: serial('id').primaryKey(),
    musicId: integer('music_id')
      .notNull()
      .references(() => musics.id),
    originalGameToMusicId: integer('original_game_to_music_id').references((): AnyPgColumn => gameToMusics.id, {
      onDelete: 'set null',
    }),
    playNumber: integer('play_number').default(0).notNull(),
    title: varchar('title', { length: 255 }),
    track: integer('track'),
    type: gameToMusicTypeEnum('type').default('original').notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('game_to_musics_added_by_id_idx').on(table.addedById),
    index('game_to_musics_game_id_idx').on(table.gameId),
    index('game_to_musics_album_id_idx').on(table.albumId),
    index('game_to_musics_music_id_idx').on(table.musicId),
    index('game_to_musics_original_id_idx').on(table.originalGameToMusicId),
    index('game_to_musics_game_deleted_idx').on(table.gameId, table.deleted),
    index('game_to_musics_guess_accuracy_idx').on(table.guessAccuracy),
  ],
)

export const musicAccuracies = pgTable(
  'music_accuracies',
  {
    correctAnswer: boolean('correct_answer').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    gameToMusicId: integer('game_to_music_id')
      .notNull()
      .references(() => gameToMusics.id, { onDelete: 'cascade' }),
    hintMode: boolean('hint_mode').default(false).notNull(),
    id: serial('id').primaryKey(),
    playedTheGame: boolean('played_the_game').notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (table) => [
    index('music_accuracies_game_to_music_id_idx').on(table.gameToMusicId),
    index('music_accuracies_user_id_idx').on(table.userId),
  ],
)

export const usersRelations = relations(users, ({ many, one }) => ({
  addedGames: many(games),
  addedMusics: many(gameToMusics),
  bannedBy: one(users, {
    fields: [users.bannedById],
    references: [users.id],
    relationName: 'user_banned_by',
  }),
  bannedUsers: many(users, { relationName: 'user_banned_by' }),
  createdAlbums: many(gameAlbums),
  games: many(userGames),
  musicAccuracies: many(musicAccuracies),
  oauthPatreon: one(oauthPatreon),
  reportedReports: many(lobbyReports, { relationName: 'lobby_report_reported' }),
  reporterReports: many(lobbyReports, { relationName: 'lobby_report_reporter' }),
  updatedReports: many(lobbyReports, { relationName: 'lobby_report_updated_by' }),
}))

export const oauthPatreonRelations = relations(oauthPatreon, ({ one }) => ({
  user: one(users, {
    fields: [oauthPatreon.userId],
    references: [users.id],
  }),
}))

export const lobbyReportsRelations = relations(lobbyReports, ({ one }) => ({
  reported: one(users, {
    fields: [lobbyReports.reportedId],
    references: [users.id],
    relationName: 'lobby_report_reported',
  }),
  reporter: one(users, {
    fields: [lobbyReports.reporterId],
    references: [users.id],
    relationName: 'lobby_report_reporter',
  }),
  updatedBy: one(users, {
    fields: [lobbyReports.updatedById],
    references: [users.id],
    relationName: 'lobby_report_updated_by',
  }),
}))

export const filesRelations = relations(files, ({ many }) => ({
  albums: many(gameAlbums),
  musics: many(musics),
}))

export const gameTypesRelations = relations(gameTypes, ({ many }) => ({
  games: many(games),
}))

export const gamesRelations = relations(games, ({ many, one }) => ({
  addedBy: one(users, {
    fields: [games.addedById],
    references: [users.id],
  }),
  albums: many(gameAlbums),
  alternativeNames: many(gameAlternativeNames),
  children: many(games, { relationName: 'game_parent' }),
  collections: many(gamesCollections),
  genres: many(gamesGenres),
  musics: many(gameToMusics),
  parent: one(games, {
    fields: [games.parentId],
    references: [games.id],
    relationName: 'game_parent',
  }),
  platforms: many(gamesPlatforms),
  similarFrom: many(gamesSimilarGames, { relationName: 'game_similar_to' }),
  similarGames: many(gamesSimilarGames, { relationName: 'game_similar_from' }),
  themes: many(gamesThemes),
  type: one(gameTypes, {
    fields: [games.typeId],
    references: [gameTypes.id],
  }),
  users: many(userGames),
  versionChildren: many(games, { relationName: 'game_version_parent' }),
  versionParent: one(games, {
    fields: [games.versionParentId],
    references: [games.id],
    relationName: 'game_version_parent',
  }),
}))

export const gameAlternativeNamesRelations = relations(gameAlternativeNames, ({ one }) => ({
  game: one(games, {
    fields: [gameAlternativeNames.gameId],
    references: [games.id],
  }),
}))

export const platformsRelations = relations(platforms, ({ many }) => ({
  games: many(gamesPlatforms),
}))

export const gamesPlatformsRelations = relations(gamesPlatforms, ({ one }) => ({
  game: one(games, {
    fields: [gamesPlatforms.gameId],
    references: [games.id],
  }),
  platform: one(platforms, {
    fields: [gamesPlatforms.platformId],
    references: [platforms.id],
  }),
}))

export const genresRelations = relations(genres, ({ many }) => ({
  games: many(gamesGenres),
}))

export const gamesGenresRelations = relations(gamesGenres, ({ one }) => ({
  game: one(games, {
    fields: [gamesGenres.gameId],
    references: [games.id],
  }),
  genre: one(genres, {
    fields: [gamesGenres.genreId],
    references: [genres.id],
  }),
}))

export const themesRelations = relations(themes, ({ many }) => ({
  games: many(gamesThemes),
}))

export const gamesThemesRelations = relations(gamesThemes, ({ one }) => ({
  game: one(games, {
    fields: [gamesThemes.gameId],
    references: [games.id],
  }),
  theme: one(themes, {
    fields: [gamesThemes.themeId],
    references: [themes.id],
  }),
}))

export const collectionsRelations = relations(collections, ({ many }) => ({
  games: many(gamesCollections),
}))

export const gamesCollectionsRelations = relations(gamesCollections, ({ one }) => ({
  collection: one(collections, {
    fields: [gamesCollections.collectionId],
    references: [collections.id],
  }),
  game: one(games, {
    fields: [gamesCollections.gameId],
    references: [games.id],
  }),
}))

export const gamesSimilarGamesRelations = relations(gamesSimilarGames, ({ one }) => ({
  game: one(games, {
    fields: [gamesSimilarGames.gameId],
    references: [games.id],
    relationName: 'game_similar_from',
  }),
  similarGame: one(games, {
    fields: [gamesSimilarGames.similarGameId],
    references: [games.id],
    relationName: 'game_similar_to',
  }),
}))

export const userGamesRelations = relations(userGames, ({ one }) => ({
  game: one(games, {
    fields: [userGames.gameId],
    references: [games.id],
  }),
  user: one(users, {
    fields: [userGames.userId],
    references: [users.id],
  }),
}))

export const gameAlbumsRelations = relations(gameAlbums, ({ many, one }) => ({
  cover: one(files, {
    fields: [gameAlbums.coverFileId],
    references: [files.id],
  }),
  createdBy: one(users, {
    fields: [gameAlbums.createdById],
    references: [users.id],
  }),
  game: one(games, {
    fields: [gameAlbums.gameId],
    references: [games.id],
  }),
  musics: many(gameToMusics),
}))

export const musicsRelations = relations(musics, ({ many, one }) => ({
  file: one(files, {
    fields: [musics.fileId],
    references: [files.id],
  }),
  games: many(gameToMusics),
}))

export const gameToMusicsRelations = relations(gameToMusics, ({ many, one }) => ({
  addedBy: one(users, {
    fields: [gameToMusics.addedById],
    references: [users.id],
  }),
  album: one(gameAlbums, {
    fields: [gameToMusics.albumId],
    references: [gameAlbums.id],
  }),
  derivedGameToMusics: many(gameToMusics, {
    relationName: 'game_to_musics_original_link',
  }),
  game: one(games, {
    fields: [gameToMusics.gameId],
    references: [games.id],
  }),
  music: one(musics, {
    fields: [gameToMusics.musicId],
    references: [musics.id],
  }),
  musicAccuracies: many(musicAccuracies),
  originalGameToMusic: one(gameToMusics, {
    fields: [gameToMusics.originalGameToMusicId],
    references: [gameToMusics.id],
    relationName: 'game_to_musics_original_link',
  }),
}))

export const musicAccuraciesRelations = relations(musicAccuracies, ({ one }) => ({
  gameToMusic: one(gameToMusics, {
    fields: [musicAccuracies.gameToMusicId],
    references: [gameToMusics.id],
  }),
  user: one(users, {
    fields: [musicAccuracies.userId],
    references: [users.id],
  }),
}))
