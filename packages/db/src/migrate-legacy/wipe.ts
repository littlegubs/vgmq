import { sql } from 'drizzle-orm'

import type { PostgresClient } from './clients.js'

/**
 * Empties every table in the schema (`CASCADE` handles FK ordering) so the
 * migration starts from a clean slate with reset serial sequences.
 */
export async function wipePostgres(database: PostgresClient): Promise<void> {
  await database.execute(
    sql`TRUNCATE TABLE
      collections,
      files,
      game_albums,
      game_alternative_names,
      game_to_musics,
      game_types,
      games,
      games_collections,
      games_genres,
      games_platforms,
      games_similar_games,
      games_themes,
      genres,
      lobby_reports,
      music_accuracies,
      musics,
      oauth_patreon,
      platforms,
      themes,
      user_games,
      users
    RESTART IDENTITY CASCADE`,
  )
  console.log('🧹 Wiped Postgres database')
}
