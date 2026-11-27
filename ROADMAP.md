# VGMQ Modernization Roadmap

This document tracks the incremental modernization of the legacy VGMQ codebase (`vgmq` + `vgmq-api`) inside a single `pnpm` + Turborepo monorepo.

---

## Core Principles

1. **No "from 0" rewrite:** Modernize incrementally inside the legacy codebase so every phase leaves the application buildable, testable, and shippable.
2. **Keep Angular & 100% of legacy gameplay/business rules:** Never drop or silently alter legacy game logic (`allowCollectionAnswer`, answer reveal media, cover `colorPalette`, public/custom lobby behaviors, etc.) without an explicit decision.
3. **Reuse proven architecture from `vgmq-v2`:** Bring over self-contained technical improvements and packages from `vgmq-v2` where they make sense:
   - Client-side `FuseWorker` (`fuse.js/worker`) + IndexedDB search instead of Elasticsearch
   - Ephemeral live lobby state in **Redis + BullMQ** instead of heavy SQL polling/locks
   - **PostgreSQL 16 + Drizzle ORM** (plus `migrate-legacy` script) instead of MySQL + TypeORM
   - **GCP Terraform** (`Cloud Run` + private `Cloud SQL` + COS `Redis VM` + `GCS` + `Secret Manager`) instead of a single SSH server
   - **Spartan UI (`@spartan-ng/brain` + `@spartan-ng/cli`)** + **SimUI (`simui.dev`)** copy-paste components with Tailwind instead of Bootstrap / MDBootstrap / Angular Material.
4. **Keep Admin & Public Unified Through Phases 1–5:** Keep `/admin` lazy-loaded inside `apps/web` (already behind `AdminGuard`, 0 KB impact on players) and keep `apps/api` as a single unified NestJS backend (avoiding cross-subdomain cookie issues and preserving Cloud SQL connection headroom). Revisit optional `apps/admin` extraction in Phase 6 once Standalone + Spartan UI is complete.
5. **Step-by-Step Commits:** Commit locally at the end of every verified sub-step (only after `pnpm run build`, relevant checks, and live E2E browser verification pass). Keep commits clean and focused; never push to remote without explicit confirmation.
6. **Live E2E Browser Verification:** To verify changes affecting the app runtime (API, WebSockets, search, lobby flow, or frontend), run a live E2E test in the browser at `http://localhost:4200`: go to `/create`, create a lobby with **music number set to 5**, and loop through the guessing phase and answer reveal phase until reaching the **results** screen. During guessing phases, test typing in the answer autocomplete and/or activating **hint mode** and clicking one of the given answers. **Always stop and clean up any local dev servers started for the E2E test (ports `3000` and `4200`) once verification finishes.**

---

## Modernization Phases & Checklist

### Phase 1: Monorepo (`pnpm` + Turborepo) & Stack Upgrades
- [x] **1.1** Restructure into `pnpm` + Turborepo workspace (`apps/web` for Angular, `apps/api` for NestJS, `packages/` for shared libraries) while preserving `ng deploy` (`gh-pages`).
- [x] **1.2** Upgrade `apps/api` dependencies (Node 26 LTS, migrate `@nestjs/bull` -> `@nestjs/bullmq` + `bullmq` v6, upgrade `redis` v4 -> v5 via `createNodeRedisClient` matching `vgmq-v2` with zero `ioredis`, ESLint fix, pre-existing bug fixes, and `pnpm audit` fixes).
- [x] **1.3** Upgrade `apps/api` to **NestJS 12** + **TypeScript 6** (`@nestjs/*` v12 pure-ESM packages on Node 26 `require(esm)`, `nestjs-pino` v5, `@nestjs/bullmq` v12, `joi` v18, `@nestjs-modules/mailer` v4, migrate tests from Jest to **Vitest + `unplugin-swc`**, remove deep imports, update `tsconfig`/CLI asset config, and pin exact dependency versions across all workspace `package.json` files).
- [x] **1.4** Upgrade `apps/web` dependencies (sequential `ng update` 19 → 20 → 21 → **Angular 22.3.0** + `@angular/build`, **TypeScript 6.0.3**, `@types/node` v26, `jwt-decode` v4, `luxon` v3, `ngx-cookie-service` v22, `ngx-socket-io` v4.11, `mdb-angular-ui-kit` v11, `ng-apexcharts` v3 + `apexcharts` v8, `angular-cli-ghpages` v3, **ESLint 9** flat config + `angular-eslint` v22, dead dependency/config cleanup, and exact version pinning).

### Phase 2: Kill Elasticsearch -> Fuse.js + IndexedDB
- [x] **2.1** Add `GET /games/search-index` with ETag caching in `apps/api` (supporting games, alternative names, and collections for `allowCollectionAnswer`).
- [ ] **2.2** Port `FuseWorker` (`fuse.js/worker`) + IndexedDB (`idb`) dataset cache into an Angular `GameSearchService` and wire `AnswerSelectComponent`.
- [ ] **2.3** Remove `@nestjs/elasticsearch`, `@elastic/elasticsearch`, `populate-elasticsearch.ts`, and Elasticsearch calls in subscribers/docker-compose.

### Phase 3: Live Lobbies & WebSockets in Redis + BullMQ
- [ ] **3.1** Move ephemeral lobby state (`Lobby`, `LobbyUser`, `LobbyMusic`, `LobbyMessage`, filters, vote-skip locks, round timers) from MySQL/TypeORM to Redis + BullMQ while preserving legacy WebSocket event names and gameplay rules.
- [ ] **3.2** Remove TypeORM lobby subscribers (`lobby.subscriber.ts`, `lobby-user.subscriber.ts`, `lobby-music.subscriber.ts`) and drop ephemeral `lobby_*` SQL tables.

### Phase 4: Database & ORM Migration (MySQL + TypeORM -> PostgreSQL 16 + Drizzle ORM)
- [ ] **4.1** Audit legacy persistent tables/columns with user (e.g., cover `colorPalette`, answer reveal `video`/`screenshots`, etc.) to decide what to keep in Drizzle schema.
- [ ] **4.2** Port `packages/db` (Drizzle schema + `migrate-legacy` script) from `vgmq-v2` and test full data migration against `Dump20260410.sql`.
- [ ] **4.3** Refactor remaining NestJS services (`users`, `games`, `igdb`, `oauth`, `lobby-music-loader`) from TypeORM to Drizzle and remove `typeorm` & `mysql2`.

### Phase 5: GCP Terraform Infrastructure & CI/CD
- [ ] **5.1** Adapt `vgmq-v2/infra` (Terraform for Cloud Run, Cloud SQL Postgres 16 on private IP, COS Redis VM with AOF persistent disk, GCS buckets, Secret Manager). Address heavy admin MP3 uploads (up to 200 files / 150 MB in `admin-games.controller.ts`) vs. Cloud Run's 32 MB HTTP/1.1 request body limit (e.g., GCS signed upload URLs + BullMQ processing or HTTP/2).
- [ ] **5.2** Set up GitHub Actions workflows for Terraform (`terraform.yml`, `infra-power.yml`) and deployments (`deploy-back.yml` for Cloud Run, `deploy-front.yml` for GitHub Pages / Cloudflare Pages).

### Phase 6: Angular UI Modernization (Standalone + Tailwind v4 + Spartan UI + SimUI + Signals/Zoneless)
- [ ] **6.1** Run Angular Standalone migration schematic (`ng g @angular/core:standalone`; modern block control flow `@if`/`@for` already completed by Angular 21's mandatory migration), and in a dedicated formatting-only commit remove the temporary `apps/web/.prettierrc` (`trailingComma: "es5"`) override and restore `'prettier/prettier': 'error'` in `apps/web/eslint.config.mjs` so `apps/web` matches Prettier 3's `"all"` default.
- [ ] **6.2** Install Spartan UI (`@spartan-ng/brain` + `@spartan-ng/cli`) + Tailwind, remove `mdb-angular-ui-kit` and `bootstrap`, and progressively replace Angular Material views using Spartan + SimUI components.
- [ ] **6.3** Convert legacy `ChangeDetectionStrategy.Eager` components to **Signals + `OnPush`** (re-enabling `@angular-eslint/prefer-on-push-component-change-detection`) and remove `zone.js` (`provideZonelessChangeDetection()`) for predictable, fine-grained rendering.
- [ ] **6.4** (Optional) Extract `/admin` module into a separate `apps/admin` Angular app in the monorepo if desired.

---

## Repository & Deployment Notes

- **Legacy `vgmq-api` repo:** Left untouched during Phases 1–4 so existing tag-triggered SSH deployment (`.github/workflows/deploy.yml`) continues working uninterrupted until GCP cutover in Phase 5.
- **GitHub Pages (`gh-pages` branch):** `apps/web/angular.json` retains `angular-cli-ghpages:deploy` (`dir: "dist/browser"`). Running `pnpm run deploy:web` pushes the compiled client bundle and `CNAME` to the `gh-pages` branch root as before.

---

## Session Handoff Guide

When starting a new AI session to continue this work, prompt with:

> `Read ROADMAP.md and let's plan the next unchecked step.`

At the end of each completed sub-step, update the checklist above (`- [x]`) and add a brief note below if any key decision or deviation occurred.

### Session Log
- **Phase 1.1 completed (`feat/monorepo`):** Merged full git histories of `vgmq` (`apps/web`) and `vgmq-api` `v0.44.0` (`apps/api`). Configured `pnpm@12.21.0` + Turborepo workspace (`pnpm-workspace.yaml`, `turbo.json`, `package.json`, `.gitignore`), removed deprecated empty `@types/bull` & `@types/cache-manager` stubs, agreed to keep `/admin` unified through Phases 1–5 and commit step-by-step, and verified `pnpm install` + `pnpm run build` pass with exit code 0.
- **Phase 1.2 completed (`feat/monorepo`):** Standardized monorepo on Node 26 LTS (`.nvmrc` `v26.5.0`, `engines.node >= 26`, `@types/node@^26` in `apps/api`; kept `apps/web` `@types/node@^18.19.86` until Angular + TypeScript upgrade in Phase 1.4). Migrated `@nestjs/bull` + `bull` -> `@nestjs/bullmq` (`11.0.5`) + `bullmq` (`6.7.10`) and upgraded `redis` `4.7.1` -> `5.12.4` using `createNodeRedisClient` (matching `vgmq-v2`, zero `ioredis`). Ported `LobbyProcessor`, `GameProcessor`, and `IgdbWebhookProcessor` to `WorkerHost` + `@OnWorkerEvent`, fixed pre-existing `SCAN` cursor loop in `LobbyStatService` and `@InjectRepository(User)` typo in `IgdbWebhookProcessor`, added missing `@eslint/js` & `globals` devDeps in `apps/api`, resolved `pnpm audit` critical/high advisories (`axios`, `bcrypt` v6, `nodemailer` v10, `pm2` v7, `uuid` override in `pnpm-workspace.yaml`), and split NestJS 12 + TypeScript 6 into Phase 1.3.
- **Phase 1.3 completed (`feat/monorepo`):** Upgraded `apps/api` to **NestJS 12** (all 14 runtime + 3 dev `@nestjs/*` packages at v12, `joi` `18.3.2` for `@nestjs/config` Standard Schema, `nestjs-pino` `5.3.2` + `pino` `10.4.0` + `pino-http` `11.0.0`, `@nestjs-modules/mailer` `4.0.0`, explicit `luxon` `3.7.2`) and **TypeScript `6.0.3`** (`typescript-eslint` `8.73.0`, `ts-loader` `9.6.2`) while keeping `apps/api` as CommonJS loaded cleanly with Node 26 `require(esm)` (`module`/`moduleResolution`: `nodenext`, `target`: `es2023`, `rootDir`: `.`, `strictPropertyInitialization`: `false`, explicit `types`, removed `baseUrl`). Replaced Jest with **Vitest `5.1.1` + `unplugin-swc` `2.0.0` (`@swc/core` `1.16.22`)** (`vitest.config.ts`, `vitest.e2e.config.ts`) matching `vgmq-v2`. Removed deep imports (`OnGatewayInit` in gateways, `estypes` from `@elastic/elasticsearch`, `DeepPartial` from `typeorm`), fixed TS 6 / NestJS 12 checks (`RedisIoAdapter.createIOServer`, `ModerationService` constructor initialization, `WSAuthMiddleware` `Socket` parameter, `UsersService` `unknown` catch narrowing, `eslint.config.mjs`, `nest-cli.json` asset `outDir` so templates copy to `dist/src/mail/templates/`). Pinned all dependencies/devDependencies across root `package.json`, `apps/api/package.json`, `apps/web/package.json`, and `pnpm-workspace.yaml` (`savePrefix: ''`, exact versions with zero `^`/`~`). Verified `tsc --noEmit`, `vitest run` (`app.controller.spec.ts`), `nest build`, `ng build`, and a live 5-round browser E2E test at `http://localhost:4200` (lobby creation, autocomplete + hint mode, answer reveals, results screen, and Play again) with zero 5xx or API/WebSocket runtime errors, then cleaned up local dev servers on ports `3000`/`4200`.
- **Phase 1.4 completed (`feat/monorepo`):** Upgraded `apps/web` sequentially via `ng update` (`19 → 20 → 21 → 22`) to **Angular `22.3.0`** (with `@angular/build` `22.3.0`, `zone.js` `0.16.3`), **TypeScript `6.0.3`**, `@types/node` `26.6.6`, `rxjs` `7.8.2`, `jwt-decode` `4.0.0` (named export), `luxon` `3.7.2` (`@types/luxon` `3.7.6`), `ngx-cookie-service` `22.2.0`, `ngx-socket-io` `4.11.1`, `mdb-angular-ui-kit` `11.0.0`, `ng-apexcharts` `3.2.0` + `apexcharts` `8.9.1`, `angular-cli-ghpages` `3.1.2`, and **ESLint `9.39.5`** flat config (`apps/web/eslint.config.mjs`, `angular-eslint` `22.8.0`, `typescript-eslint` `8.73.0`, `prettier` `3.10.1`) with exact pinned versions (zero `^`/`~`). Applied Angular 21/22 migrations and TS 6 fixes: mandatory block control-flow migration (`@if`/`@for`), `provideZoneChangeDetection()` + `platformBrowser()` in `main.ts`, `ChangeDetectionStrategy.Eager` on all 68 components, `withXhr()` in `AppModule` (preserving admin MP3 upload progress under `FetchBackend`), `$safeNavigationMigration` + `tsconfig.app.json` diagnostics config, `ApplicationRef` in `LobbySocket`/`LobbyListSocket`, 0-arg `@HostListener` fixes, `Uint8Array<ArrayBuffer>` in `VisualizerComponent`, `ReturnType<typeof setInterval>` in `CountdownComponent`, removed deprecated `baseUrl` (with 3 relative imports), removed `apexcharts.min.js` from `angular.json` `scripts`, added Sass `silenceDeprecations`, removed unused packages (`chart.js`, `standardized-audio-context`, unused `@fortawesome/*-svg-*`, `@angular/platform-browser-dynamic`, `@angular-devkit/build-angular`, `@types/jwt-decode`, legacy ESLint plugins, unused `MdbCarouselModule`) and dead `test`/`lint`/`e2e` targets + `tsconfig.spec.json`. Added temporary `apps/web/.prettierrc` (`trailingComma: "es5"`) + fixed 12 localized lint issues (deferring Prettier 3 formatting + `Eager` → Signals/`OnPush`/zoneless to Phase 6). Verified `tsc --noEmit`, `eslint` (TS & HTML, 0 errors), `pnpm run build` (`vgmq-api` + `vgmq-web`, generating `apps/web/dist/browser/index.html`), `pnpm audit` (0 vulnerabilities in `apps/web`), and live 5-round browser E2E verification on `http://localhost:4200` (login, config `mdbTooltip`, 5-music lobby, autocomplete + hint mode, countdown, answer reveals, and final scoreboard/credits with zero HTTP 4xx/5xx or WebSocket errors), then stopped all local dev servers.
