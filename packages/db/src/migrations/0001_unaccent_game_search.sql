CREATE EXTENSION IF NOT EXISTS unaccent;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.immutable_unaccent(text)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
  PARALLEL SAFE
  STRICT
AS $$
  SELECT public.unaccent('public.unaccent'::regdictionary, $1);
$$;
--> statement-breakpoint
DROP INDEX "game_alternative_names_name_trgm_idx";--> statement-breakpoint
DROP INDEX "games_name_trgm_idx";--> statement-breakpoint
DROP INDEX "games_slug_compact_trgm_idx";--> statement-breakpoint
CREATE INDEX "game_alternative_names_name_unaccent_trgm_idx" ON "game_alternative_names" USING gin (lower(public.immutable_unaccent("name")) gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "games_name_unaccent_trgm_idx" ON "games" USING gin (lower(public.immutable_unaccent("name")) gin_trgm_ops);