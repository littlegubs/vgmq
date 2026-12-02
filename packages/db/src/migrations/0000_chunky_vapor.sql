CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE TYPE "public"."game_to_music_type" AS ENUM('original', 'reused');--> statement-breakpoint
CREATE TYPE "public"."report_status" AS ENUM('pending', 'banned', 'denied');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('user', 'admin', 'super_admin');--> statement-breakpoint
CREATE TABLE "collections" (
	"created_at" timestamp DEFAULT now() NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"igdb_id" integer NOT NULL,
	"name" varchar(255) NOT NULL,
	"slug" varchar(255) NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "collections_igdb_id_unique" UNIQUE("igdb_id")
);
--> statement-breakpoint
CREATE TABLE "files" (
	"id" serial PRIMARY KEY NOT NULL,
	"is_private" boolean DEFAULT true NOT NULL,
	"mime_type" varchar(255) NOT NULL,
	"original_filename" varchar(255) NOT NULL,
	"path" varchar(2048) NOT NULL,
	"size" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_albums" (
	"cover_file_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"created_by_id" integer,
	"date" varchar(255) NOT NULL,
	"game_id" integer NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(255) NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_alternative_names" (
	"created_at" timestamp DEFAULT now() NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"game_id" integer NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"igdb_id" integer,
	"name" varchar(255) NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "game_alternative_names_igdb_id_unique" UNIQUE("igdb_id")
);
--> statement-breakpoint
CREATE TABLE "game_to_musics" (
	"added_by_id" integer,
	"album_id" integer,
	"artist" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL,
	"disk" integer,
	"game_id" integer NOT NULL,
	"guess_accuracy" double precision,
	"id" serial PRIMARY KEY NOT NULL,
	"music_id" integer NOT NULL,
	"original_game_to_music_id" integer,
	"play_number" integer DEFAULT 0 NOT NULL,
	"title" varchar(255),
	"track" integer,
	"type" "game_to_music_type" DEFAULT 'original' NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_types" (
	"created_at" timestamp DEFAULT now() NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"igdb_id" integer NOT NULL,
	"type" varchar(255) NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "game_types_igdb_id_unique" UNIQUE("igdb_id")
);
--> statement-breakpoint
CREATE TABLE "games" (
	"added_by_id" integer,
	"cover_background_color_hex" varchar(32),
	"cover_color_hex" varchar(32),
	"cover_image_id" varchar(255),
	"created_at" timestamp DEFAULT now() NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"first_release_date" date,
	"id" serial PRIMARY KEY NOT NULL,
	"igdb_id" integer NOT NULL,
	"name" varchar(255) NOT NULL,
	"nsfw" boolean DEFAULT false NOT NULL,
	"parent_id" integer,
	"player_count" integer DEFAULT 0 NOT NULL,
	"screenshots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"slug" varchar(255) NOT NULL,
	"type_id" integer,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"url" varchar(1024) NOT NULL,
	"version_parent_id" integer,
	"videos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "games_igdb_id_unique" UNIQUE("igdb_id"),
	CONSTRAINT "games_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "games_collections" (
	"collection_id" integer NOT NULL,
	"game_id" integer NOT NULL,
	CONSTRAINT "games_collections_game_id_collection_id_pk" PRIMARY KEY("game_id","collection_id")
);
--> statement-breakpoint
CREATE TABLE "games_genres" (
	"game_id" integer NOT NULL,
	"genre_id" integer NOT NULL,
	CONSTRAINT "games_genres_game_id_genre_id_pk" PRIMARY KEY("game_id","genre_id")
);
--> statement-breakpoint
CREATE TABLE "games_platforms" (
	"game_id" integer NOT NULL,
	"platform_id" integer NOT NULL,
	CONSTRAINT "games_platforms_game_id_platform_id_pk" PRIMARY KEY("game_id","platform_id")
);
--> statement-breakpoint
CREATE TABLE "games_similar_games" (
	"game_id" integer NOT NULL,
	"similar_game_id" integer NOT NULL,
	CONSTRAINT "games_similar_games_game_id_similar_game_id_pk" PRIMARY KEY("game_id","similar_game_id")
);
--> statement-breakpoint
CREATE TABLE "games_themes" (
	"game_id" integer NOT NULL,
	"theme_id" integer NOT NULL,
	CONSTRAINT "games_themes_game_id_theme_id_pk" PRIMARY KEY("game_id","theme_id")
);
--> statement-breakpoint
CREATE TABLE "genres" (
	"created_at" timestamp DEFAULT now() NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"igdb_id" integer NOT NULL,
	"name" varchar(255) NOT NULL,
	"slug" varchar(255) NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "genres_igdb_id_unique" UNIQUE("igdb_id")
);
--> statement-breakpoint
CREATE TABLE "lobby_reports" (
	"created_at" timestamp DEFAULT now() NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"lobby_id" integer NOT NULL,
	"messages" jsonb,
	"reported_id" integer NOT NULL,
	"reporter_id" integer NOT NULL,
	"status" "report_status" DEFAULT 'pending' NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"updated_by_id" integer
);
--> statement-breakpoint
CREATE TABLE "music_accuracies" (
	"correct_answer" boolean NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"game_to_music_id" integer NOT NULL,
	"hint_mode" boolean DEFAULT false NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"played_the_game" boolean NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"user_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "musics" (
	"artist" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"disk" integer,
	"duration" double precision NOT NULL,
	"file_id" integer NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"title" varchar(255) NOT NULL,
	"track" integer,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "oauth_patreon" (
	"access_token" varchar(2048) NOT NULL,
	"campaign_lifetime_support_cents" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"currently_entitled_tiers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"patreon_user_id" varchar(255) NOT NULL,
	"refresh_token" varchar(2048) NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"user_id" integer NOT NULL,
	CONSTRAINT "oauth_patreon_patreon_user_id_unique" UNIQUE("patreon_user_id"),
	CONSTRAINT "oauth_patreon_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "platforms" (
	"abbreviation" varchar(255) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"igdb_id" integer NOT NULL,
	"name" varchar(255) NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "platforms_igdb_id_unique" UNIQUE("igdb_id")
);
--> statement-breakpoint
CREATE TABLE "themes" (
	"created_at" timestamp DEFAULT now() NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"igdb_id" integer NOT NULL,
	"name" varchar(255) NOT NULL,
	"slug" varchar(255) NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "themes_igdb_id_unique" UNIQUE("igdb_id")
);
--> statement-breakpoint
CREATE TABLE "user_games" (
	"created_at" timestamp DEFAULT now() NOT NULL,
	"game_id" integer NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"user_id" integer NOT NULL,
	CONSTRAINT "user_games_user_id_game_id_pk" PRIMARY KEY("user_id","game_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"ban_reason" varchar(255),
	"banned_by_id" integer,
	"confirmation_token" varchar(40),
	"created_at" timestamp DEFAULT now() NOT NULL,
	"current_hashed_refresh_token" varchar(255),
	"email" varchar(255) NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"password" varchar(255),
	"premium" boolean DEFAULT false NOT NULL,
	"premium_cached_at" timestamp,
	"reset_password_token" varchar(255),
	"reset_password_token_created_at" timestamp,
	"roles" "user_role"[] DEFAULT ARRAY['user']::user_role[] NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"username" varchar(255) NOT NULL,
	"username_updated_at" timestamp,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_username_unique" UNIQUE("username")
);
--> statement-breakpoint
ALTER TABLE "game_albums" ADD CONSTRAINT "game_albums_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_albums" ADD CONSTRAINT "game_albums_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_albums" ADD CONSTRAINT "game_albums_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_alternative_names" ADD CONSTRAINT "game_alternative_names_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_to_musics" ADD CONSTRAINT "game_to_musics_added_by_id_users_id_fk" FOREIGN KEY ("added_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_to_musics" ADD CONSTRAINT "game_to_musics_album_id_game_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "public"."game_albums"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_to_musics" ADD CONSTRAINT "game_to_musics_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_to_musics" ADD CONSTRAINT "game_to_musics_music_id_musics_id_fk" FOREIGN KEY ("music_id") REFERENCES "public"."musics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_to_musics" ADD CONSTRAINT "game_to_musics_original_game_to_music_id_game_to_musics_id_fk" FOREIGN KEY ("original_game_to_music_id") REFERENCES "public"."game_to_musics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_added_by_id_users_id_fk" FOREIGN KEY ("added_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_parent_id_games_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."games"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_type_id_game_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."game_types"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_version_parent_id_games_id_fk" FOREIGN KEY ("version_parent_id") REFERENCES "public"."games"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games_collections" ADD CONSTRAINT "games_collections_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games_collections" ADD CONSTRAINT "games_collections_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games_genres" ADD CONSTRAINT "games_genres_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games_genres" ADD CONSTRAINT "games_genres_genre_id_genres_id_fk" FOREIGN KEY ("genre_id") REFERENCES "public"."genres"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games_platforms" ADD CONSTRAINT "games_platforms_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games_platforms" ADD CONSTRAINT "games_platforms_platform_id_platforms_id_fk" FOREIGN KEY ("platform_id") REFERENCES "public"."platforms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games_similar_games" ADD CONSTRAINT "games_similar_games_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games_similar_games" ADD CONSTRAINT "games_similar_games_similar_game_id_games_id_fk" FOREIGN KEY ("similar_game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games_themes" ADD CONSTRAINT "games_themes_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games_themes" ADD CONSTRAINT "games_themes_theme_id_themes_id_fk" FOREIGN KEY ("theme_id") REFERENCES "public"."themes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lobby_reports" ADD CONSTRAINT "lobby_reports_reported_id_users_id_fk" FOREIGN KEY ("reported_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lobby_reports" ADD CONSTRAINT "lobby_reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lobby_reports" ADD CONSTRAINT "lobby_reports_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "music_accuracies" ADD CONSTRAINT "music_accuracies_game_to_music_id_game_to_musics_id_fk" FOREIGN KEY ("game_to_music_id") REFERENCES "public"."game_to_musics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "music_accuracies" ADD CONSTRAINT "music_accuracies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "musics" ADD CONSTRAINT "musics_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_patreon" ADD CONSTRAINT "oauth_patreon_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_games" ADD CONSTRAINT "user_games_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_games" ADD CONSTRAINT "user_games_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_banned_by_id_users_id_fk" FOREIGN KEY ("banned_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "collections_name_idx" ON "collections" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "files_path_unique" ON "files" USING btree ("path");--> statement-breakpoint
CREATE INDEX "game_albums_game_id_idx" ON "game_albums" USING btree ("game_id");--> statement-breakpoint
CREATE UNIQUE INDEX "game_albums_cover_file_id_unique" ON "game_albums" USING btree ("cover_file_id");--> statement-breakpoint
CREATE INDEX "game_albums_created_by_id_idx" ON "game_albums" USING btree ("created_by_id");--> statement-breakpoint
CREATE INDEX "game_alternative_names_game_id_idx" ON "game_alternative_names" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "game_alternative_names_name_trgm_idx" ON "game_alternative_names" USING gin (lower("name") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "game_to_musics_added_by_id_idx" ON "game_to_musics" USING btree ("added_by_id");--> statement-breakpoint
CREATE INDEX "game_to_musics_game_id_idx" ON "game_to_musics" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "game_to_musics_album_id_idx" ON "game_to_musics" USING btree ("album_id");--> statement-breakpoint
CREATE INDEX "game_to_musics_music_id_idx" ON "game_to_musics" USING btree ("music_id");--> statement-breakpoint
CREATE INDEX "game_to_musics_original_id_idx" ON "game_to_musics" USING btree ("original_game_to_music_id");--> statement-breakpoint
CREATE INDEX "game_to_musics_game_deleted_idx" ON "game_to_musics" USING btree ("game_id","deleted");--> statement-breakpoint
CREATE INDEX "game_to_musics_guess_accuracy_idx" ON "game_to_musics" USING btree ("guess_accuracy");--> statement-breakpoint
CREATE INDEX "games_name_idx" ON "games" USING btree ("name");--> statement-breakpoint
CREATE INDEX "games_name_trgm_idx" ON "games" USING gin (lower("name") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "games_slug_compact_trgm_idx" ON "games" USING gin (replace("slug", '-', '') gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "games_player_count_idx" ON "games" USING btree ("player_count" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "games_type_id_idx" ON "games" USING btree ("type_id");--> statement-breakpoint
CREATE INDEX "games_parent_id_idx" ON "games" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "games_version_parent_id_idx" ON "games" USING btree ("version_parent_id");--> statement-breakpoint
CREATE INDEX "games_added_by_id_idx" ON "games" USING btree ("added_by_id");--> statement-breakpoint
CREATE INDEX "games_first_release_date_idx" ON "games" USING btree ("first_release_date");--> statement-breakpoint
CREATE INDEX "games_collections_game_id_idx" ON "games_collections" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "games_collections_collection_id_idx" ON "games_collections" USING btree ("collection_id");--> statement-breakpoint
CREATE INDEX "games_genres_game_id_idx" ON "games_genres" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "games_genres_genre_id_idx" ON "games_genres" USING btree ("genre_id");--> statement-breakpoint
CREATE INDEX "games_platforms_game_id_idx" ON "games_platforms" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "games_platforms_platform_id_idx" ON "games_platforms" USING btree ("platform_id");--> statement-breakpoint
CREATE INDEX "games_similar_games_game_id_idx" ON "games_similar_games" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "games_similar_games_similar_game_id_idx" ON "games_similar_games" USING btree ("similar_game_id");--> statement-breakpoint
CREATE INDEX "games_themes_game_id_idx" ON "games_themes" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "games_themes_theme_id_idx" ON "games_themes" USING btree ("theme_id");--> statement-breakpoint
CREATE INDEX "lobby_reports_reporter_reported_status_idx" ON "lobby_reports" USING btree ("reporter_id","reported_id","status");--> statement-breakpoint
CREATE INDEX "lobby_reports_lobby_status_idx" ON "lobby_reports" USING btree ("lobby_id","status");--> statement-breakpoint
CREATE INDEX "lobby_reports_created_at_idx" ON "lobby_reports" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "music_accuracies_game_to_music_id_idx" ON "music_accuracies" USING btree ("game_to_music_id");--> statement-breakpoint
CREATE INDEX "music_accuracies_user_id_idx" ON "music_accuracies" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "musics_title_idx" ON "musics" USING btree ("title");--> statement-breakpoint
CREATE UNIQUE INDEX "musics_file_id_unique" ON "musics" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "user_games_game_id_idx" ON "user_games" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "user_games_user_id_idx" ON "user_games" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "users_username_trgm_idx" ON "users" USING gin (lower("username") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "users_confirmation_token_idx" ON "users" USING btree ("confirmation_token");--> statement-breakpoint
CREATE INDEX "users_reset_password_token_idx" ON "users" USING btree ("reset_password_token");--> statement-breakpoint
CREATE INDEX "users_banned_by_id_idx" ON "users" USING btree ("banned_by_id");