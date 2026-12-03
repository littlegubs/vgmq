import { Inject, Injectable } from '@nestjs/common'
import type { Database } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import { sql, type Kysely } from 'kysely'

import { FilesRepository } from '../../files/files.repository'
import {
    GameToMusicType,
    type GameSummary,
    type GameToMusic,
    type GameToMusicLinkRef,
} from '../game.types'
import { buildCover, toNullableDate } from './games.repository'
import { TaxonomiesRepository } from './taxonomies.repository'

@Injectable()
export class GameToMusicsRepository {
    constructor(
        @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
        private readonly filesRepository: FilesRepository,
        private readonly taxonomiesRepository: TaxonomiesRepository,
    ) {}

    async findByIdHydrated(id: number): Promise<GameToMusic | null> {
        const row = await this.db
            .selectFrom('game_to_musics as gtm')
            .innerJoin('musics as m', 'm.id', 'gtm.music_id')
            .innerJoin('files as f', 'f.id', 'm.file_id')
            .innerJoin('games as g', 'g.id', 'gtm.game_id')
            .leftJoin('game_albums as ga', 'ga.id', 'gtm.album_id')
            .select([
                'gtm.id',
                'gtm.type',
                'gtm.title',
                'gtm.artist',
                'gtm.track',
                'gtm.disk',
                'gtm.deleted',
                'gtm.guess_accuracy',
                'gtm.play_number',
                'gtm.added_by_id',
                'gtm.album_id',
                'gtm.game_id',
                'gtm.music_id',
                'gtm.original_game_to_music_id',
                'gtm.created_at',
                'gtm.updated_at',
                'm.id as m_id',
                'm.title as m_title',
                'm.artist as m_artist',
                'm.duration as m_duration',
                'm.track as m_track',
                'm.disk as m_disk',
                'm.file_id as m_file_id',
                'm.created_at as m_created_at',
                'm.updated_at as m_updated_at',
                'f.id as f_id',
                'f.path as f_path',
                'f.original_filename as f_original_filename',
                'f.mime_type as f_mime_type',
                'f.size as f_size',
                'f.is_private as f_is_private',
                'ga.name as ga_name',
                'g.id as g_id',
                'g.igdb_id as g_igdb_id',
                'g.first_release_date as g_first_release_date',
                'g.name as g_name',
                'g.slug as g_slug',
                'g.url as g_url',
                'g.nsfw as g_nsfw',
                'g.enabled as g_enabled',
                'g.player_count as g_player_count',
                'g.added_by_id as g_added_by_id',
                'g.type_id as g_type_id',
                'g.parent_id as g_parent_id',
                'g.version_parent_id as g_version_parent_id',
                'g.cover_image_id as g_cover_image_id',
                'g.cover_background_color_hex as g_cover_background_color_hex',
                'g.cover_color_hex as g_cover_color_hex',
                'g.videos as g_videos',
                'g.screenshots as g_screenshots',
                'g.created_at as g_created_at',
                'g.updated_at as g_updated_at',
            ])
            .where('gtm.id', '=', id)
            .executeTakeFirst()

        if (!row) {
            return null
        }

        const [platformsMap, derivedRows, originalRow] = await Promise.all([
            this.taxonomiesRepository.findPlatformsByGameIds([row.g_id]),
            this.db
                .selectFrom('game_to_musics as dgtm')
                .innerJoin('games as dg', 'dg.id', 'dgtm.game_id')
                .innerJoin('musics as dm', 'dm.id', 'dgtm.music_id')
                .select([
                    'dgtm.id',
                    'dgtm.type',
                    'dgtm.title',
                    'dgtm.artist',
                    'dgtm.track',
                    'dgtm.disk',
                    'dgtm.deleted',
                    'dgtm.guess_accuracy',
                    'dgtm.play_number',
                    'dgtm.game_id',
                    'dgtm.music_id',
                    'dgtm.album_id',
                    'dgtm.original_game_to_music_id',
                    'dg.id as g_id',
                    'dg.name as g_name',
                    'dg.slug as g_slug',
                    'dm.id as m_id',
                    'dm.title as m_title',
                    'dm.artist as m_artist',
                    'dm.duration as m_duration',
                    'dm.track as m_track',
                    'dm.disk as m_disk',
                    'dm.file_id as m_file_id',
                    'dm.created_at as m_created_at',
                    'dm.updated_at as m_updated_at',
                ])
                .where('dgtm.original_game_to_music_id', '=', row.id)
                .execute(),
            row.original_game_to_music_id !== null
                ? this.db
                      .selectFrom('game_to_musics as ogtm')
                      .innerJoin('games as og', 'og.id', 'ogtm.game_id')
                      .innerJoin('musics as om', 'om.id', 'ogtm.music_id')
                      .select([
                          'ogtm.id',
                          'ogtm.type',
                          'ogtm.title',
                          'ogtm.artist',
                          'ogtm.track',
                          'ogtm.disk',
                          'ogtm.deleted',
                          'ogtm.guess_accuracy',
                          'ogtm.play_number',
                          'ogtm.game_id',
                          'ogtm.music_id',
                          'ogtm.album_id',
                          'ogtm.original_game_to_music_id',
                          'og.id as g_id',
                          'og.name as g_name',
                          'og.slug as g_slug',
                          'om.id as m_id',
                          'om.title as m_title',
                          'om.artist as m_artist',
                          'om.duration as m_duration',
                          'om.track as m_track',
                          'om.disk as m_disk',
                          'om.file_id as m_file_id',
                          'om.created_at as m_created_at',
                          'om.updated_at as m_updated_at',
                      ])
                      .where('ogtm.id', '=', row.original_game_to_music_id)
                      .executeTakeFirst()
                : Promise.resolve(undefined),
        ])

        const siblingDerivedRows =
            originalRow !== undefined
                ? await this.db
                      .selectFrom('game_to_musics as sgtm')
                      .innerJoin('games as sg', 'sg.id', 'sgtm.game_id')
                      .innerJoin('musics as sm', 'sm.id', 'sgtm.music_id')
                      .select([
                          'sgtm.id',
                          'sgtm.type',
                          'sgtm.title',
                          'sgtm.artist',
                          'sgtm.track',
                          'sgtm.disk',
                          'sgtm.deleted',
                          'sgtm.guess_accuracy',
                          'sgtm.play_number',
                          'sgtm.game_id',
                          'sgtm.music_id',
                          'sgtm.album_id',
                          'sgtm.original_game_to_music_id',
                          'sg.id as g_id',
                          'sg.name as g_name',
                          'sg.slug as g_slug',
                          'sm.id as m_id',
                          'sm.title as m_title',
                          'sm.artist as m_artist',
                          'sm.duration as m_duration',
                          'sm.track as m_track',
                          'sm.disk as m_disk',
                          'sm.file_id as m_file_id',
                          'sm.created_at as m_created_at',
                          'sm.updated_at as m_updated_at',
                      ])
                      .where('sgtm.original_game_to_music_id', '=', originalRow.id)
                      .execute()
                : []

        const mapLinkRef = (r: (typeof derivedRows)[number]): GameToMusicLinkRef => ({
            id: r.id,
            type: r.type as GameToMusicType,
            title: r.title,
            artist: r.artist,
            track: r.track,
            disk: r.disk,
            deleted: r.deleted,
            guessAccuracy: r.guess_accuracy,
            playNumber: r.play_number,
            gameId: r.game_id,
            musicId: r.music_id,
            albumId: r.album_id,
            originalGameToMusicId: r.original_game_to_music_id,
            game: {
                id: r.g_id,
                name: r.g_name,
                slug: r.g_slug,
            },
            music: {
                id: r.m_id,
                title: r.m_title,
                artist: r.m_artist,
                duration: r.m_duration,
                track: r.m_track,
                disk: r.m_disk,
                fileId: r.m_file_id,
                createdAt: r.m_created_at,
                updatedAt: r.m_updated_at,
            },
        })

        const originalGameToMusic = originalRow
            ? {
                  ...mapLinkRef(originalRow),
                  derivedGameToMusics: siblingDerivedRows.map(mapLinkRef),
              }
            : null

        return {
            id: row.id,
            type: row.type as GameToMusicType,
            title: row.title,
            artist: row.artist,
            track: row.track,
            disk: row.disk,
            deleted: row.deleted,
            guessAccuracy: row.guess_accuracy,
            playNumber: row.play_number,
            addedById: row.added_by_id,
            albumId: row.album_id,
            gameId: row.game_id,
            musicId: row.music_id,
            originalGameToMusicId: row.original_game_to_music_id,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            album:
                row.album_id !== null
                    ? {
                          id: row.album_id,
                          ...(row.ga_name !== null ? { name: row.ga_name } : {}),
                      }
                    : null,
            music: {
                id: row.m_id,
                title: row.m_title,
                artist: row.m_artist,
                duration: row.m_duration,
                track: row.m_track,
                disk: row.m_disk,
                fileId: row.m_file_id,
                createdAt: row.m_created_at,
                updatedAt: row.m_updated_at,
                file: {
                    id: row.f_id,
                    path: row.f_path,
                    originalFilename: row.f_original_filename,
                    mimeType: row.f_mime_type,
                    size: row.f_size,
                    private: row.f_is_private,
                },
            },
            game: {
                id: row.g_id,
                igdbId: row.g_igdb_id,
                firstReleaseDate: toNullableDate(row.g_first_release_date),
                name: row.g_name,
                slug: row.g_slug,
                url: row.g_url,
                nsfw: row.g_nsfw,
                enabled: row.g_enabled,
                playerCount: row.g_player_count,
                addedById: row.g_added_by_id,
                typeId: row.g_type_id,
                parentId: row.g_parent_id,
                versionParentId: row.g_version_parent_id,
                cover: buildCover(
                    row.g_cover_image_id,
                    row.g_cover_background_color_hex,
                    row.g_cover_color_hex,
                ),
                videos: Array.isArray(row.g_videos) ? row.g_videos : [],
                screenshots: Array.isArray(row.g_screenshots) ? row.g_screenshots : [],
                createdAt: row.g_created_at,
                updatedAt: row.g_updated_at,
                platforms: platformsMap.get(row.g_id) ?? [],
            },
            derivedGameToMusics: derivedRows.map(mapLinkRef),
            originalGameToMusic,
        }
    }

    async findActiveByGameIdWithMusic(gameId: number): Promise<
        Array<{
            id: number
            title: string | null
            artist: string | null
            musicTitle: string
            musicArtist: string | null
        }>
    > {
        const rows = await this.db
            .selectFrom('game_to_musics as gtm')
            .innerJoin('musics as m', 'm.id', 'gtm.music_id')
            .select([
                'gtm.id',
                'gtm.title',
                'gtm.artist',
                'm.title as music_title',
                'm.artist as music_artist',
            ])
            .where('gtm.game_id', '=', gameId)
            .where('gtm.deleted', '=', false)
            .execute()

        return rows.map((row) => ({
            id: row.id,
            title: row.title,
            artist: row.artist,
            musicTitle: row.music_title,
            musicArtist: row.music_artist,
        }))
    }

    async createWithMusicAndFile(input: {
        gameId: number
        addedById: number
        albumId: number | null
        title: string
        artist: string
        disk: number | null
        track: number | null
        duration: number
        file: {
            path: string
            originalFilename: string
            mimeType: string
            size: number
        }
    }): Promise<{ id: number; title: string; artist: string | null }> {
        return this.db.transaction().execute(async (trx) => {
            const file = await this.filesRepository.create(
                {
                    path: input.file.path,
                    originalFilename: input.file.originalFilename,
                    mimeType: input.file.mimeType,
                    size: input.file.size,
                    isPrivate: true,
                },
                trx,
            )

            const music = await trx
                .insertInto('musics')
                .values({
                    title: input.title,
                    artist: input.artist,
                    duration: input.duration,
                    disk: input.disk,
                    track: input.track,
                    file_id: file.id,
                })
                .returning(['id', 'title', 'artist'])
                .executeTakeFirstOrThrow()

            const gtm = await trx
                .insertInto('game_to_musics')
                .values({
                    game_id: input.gameId,
                    music_id: music.id,
                    album_id: input.albumId,
                    added_by_id: input.addedById,
                    title: input.title,
                    artist: input.artist,
                    disk: input.disk,
                    track: input.track,
                    type: GameToMusicType.Original,
                })
                .returning('id')
                .executeTakeFirstOrThrow()

            return {
                id: gtm.id,
                title: music.title,
                artist: music.artist,
            }
        })
    }

    async createDerived(
        originalGtm: GameToMusic,
        targetGameId: number,
        addedById: number,
    ): Promise<number> {
        const inserted = await this.db
            .insertInto('game_to_musics')
            .values({
                type: GameToMusicType.Reused,
                title: originalGtm.title,
                artist: originalGtm.artist,
                track: originalGtm.track,
                disk: originalGtm.disk,
                deleted: false,
                guess_accuracy: null,
                play_number: 0,
                game_id: targetGameId,
                album_id: null,
                music_id: originalGtm.musicId,
                original_game_to_music_id: originalGtm.id,
                added_by_id: addedById,
            })
            .returning('id')
            .executeTakeFirstOrThrow()

        return inserted.id
    }

    async update(
        id: number,
        patch: {
            title?: string | null
            artist?: string | null
            disk?: number | null
            track?: number | null
            albumId?: number | null
            deleted?: boolean
            type?: GameToMusicType
            originalGameToMusicId?: number | null
        },
    ): Promise<void> {
        await this.db
            .updateTable('game_to_musics')
            .set({
                ...(patch.title !== undefined ? { title: patch.title } : {}),
                ...(patch.artist !== undefined ? { artist: patch.artist } : {}),
                ...(patch.disk !== undefined ? { disk: patch.disk } : {}),
                ...(patch.track !== undefined ? { track: patch.track } : {}),
                ...(patch.albumId !== undefined ? { album_id: patch.albumId } : {}),
                ...(patch.deleted !== undefined ? { deleted: patch.deleted } : {}),
                ...(patch.type !== undefined ? { type: patch.type } : {}),
                ...(patch.originalGameToMusicId !== undefined
                    ? { original_game_to_music_id: patch.originalGameToMusicId }
                    : {}),
                updated_at: new Date(),
            })
            .where('id', '=', id)
            .execute()
    }

    async updateMusicTrackInfo(
        musicId: number,
        patch: { disk: number | null; track: number | null },
    ): Promise<void> {
        await this.db
            .updateTable('musics')
            .set({
                disk: patch.disk,
                track: patch.track,
                updated_at: new Date(),
            })
            .where('id', '=', musicId)
            .execute()
    }

    async softDeleteByGameId(gameId: number): Promise<void> {
        await this.db
            .updateTable('game_to_musics')
            .set({
                deleted: true,
                updated_at: new Date(),
            })
            .where('game_id', '=', gameId)
            .where('deleted', '=', false)
            .execute()
    }

    async findSoftDeletedOlderThan(cutoffDate: Date): Promise<
        Array<{
            id: number
            title: string | null
            artist: string | null
            musicTitle: string
            musicArtist: string | null
            game: GameSummary
        }>
    > {
        const rows = await this.db
            .selectFrom('game_to_musics as gtm')
            .innerJoin('games as g', 'g.id', 'gtm.game_id')
            .innerJoin('musics as m', 'm.id', 'gtm.music_id')
            .select([
                'gtm.id',
                'gtm.title',
                'gtm.artist',
                'm.title as music_title',
                'm.artist as music_artist',
                'g.id as game_id',
                'g.name as game_name',
                'g.slug as game_slug',
            ])
            .where('gtm.deleted', '=', true)
            .where('gtm.updated_at', '<', cutoffDate)
            .execute()

        return rows.map((row) => ({
            id: row.id,
            title: row.title,
            artist: row.artist,
            musicTitle: row.music_title,
            musicArtist: row.music_artist,
            game: {
                id: row.game_id,
                name: row.game_name,
                slug: row.game_slug,
            },
        }))
    }

    async permanentlyDeleteGameToMusic(id: number): Promise<void> {
        const deletedFile = await this.db.transaction().execute(async (trx) => {
            const target = await trx
                .selectFrom('game_to_musics')
                .select(['id', 'music_id'])
                .where('id', '=', id)
                .executeTakeFirst()

            if (!target) {
                return null
            }

            await trx
                .updateTable('game_to_musics')
                .set({
                    type: GameToMusicType.Original,
                    original_game_to_music_id: null,
                    updated_at: new Date(),
                })
                .where('original_game_to_music_id', '=', id)
                .execute()

            await trx.deleteFrom('game_to_musics').where('id', '=', id).execute()

            const remaining = await trx
                .selectFrom('game_to_musics')
                .select((eb) => eb.fn.count<number>('id').as('total'))
                .where('music_id', '=', target.music_id)
                .executeTakeFirst()

            if (Number(remaining?.total ?? 0) === 0) {
                const deletedMusic = await trx
                    .deleteFrom('musics')
                    .where('id', '=', target.music_id)
                    .returning('file_id')
                    .executeTakeFirst()

                if (deletedMusic) {
                    return this.filesRepository.deleteRecord(deletedMusic.file_id, trx)
                }
            }

            return null
        })

        if (deletedFile) {
            await this.filesRepository.deleteStorageObject(deletedFile)
        }
    }

    async incrementPlayNumber(id: number): Promise<void> {
        await this.db
            .updateTable('game_to_musics')
            .set({
                play_number: sql`play_number + 1`,
            })
            .where('id', '=', id)
            .execute()
    }

    async recordAccuracyAndRecompute(input: {
        gameToMusicId: number
        userId: number
        playedTheGame: boolean
        correctAnswer: boolean
        hintMode: boolean
    }): Promise<void> {
        await this.db.transaction().execute(async (trx) => {
            await trx
                .insertInto('music_accuracies')
                .values({
                    game_to_music_id: input.gameToMusicId,
                    user_id: input.userId,
                    played_the_game: input.playedTheGame,
                    correct_answer: input.correctAnswer,
                    hint_mode: input.hintMode,
                })
                .execute()

            const stats = await trx
                .selectFrom('music_accuracies')
                .select([
                    sql<number>`COUNT(*) FILTER (WHERE NOT (played_the_game = false AND correct_answer = false))::integer`.as(
                        'total_answers',
                    ),
                    sql<number>`COUNT(*) FILTER (WHERE correct_answer = true)::integer`.as(
                        'correct_answers',
                    ),
                ])
                .where('game_to_music_id', '=', input.gameToMusicId)
                .executeTakeFirstOrThrow()

            const totalAnswers = Number(stats.total_answers ?? 0)
            if (totalAnswers < 10) {
                return
            }

            const correctAnswers = Number(stats.correct_answers ?? 0)
            const guessAccuracy =
                Math.round((correctAnswers / totalAnswers + Number.EPSILON) * 10000) / 10000

            await trx
                .updateTable('game_to_musics')
                .set({
                    guess_accuracy: guessAccuracy,
                    updated_at: new Date(),
                })
                .where('id', '=', input.gameToMusicId)
                .execute()
        })
    }

    async getMusicAccuracyCounts(minDuration: number): Promise<{
        totalCount: number
        countWithAccuracy: number
    }> {
        const row = await this.db
            .selectFrom('game_to_musics as gtm')
            .innerJoin('musics as m', 'm.id', 'gtm.music_id')
            .select([
                sql<number>`COUNT(gtm.id)::integer`.as('total_count'),
                sql<number>`COUNT(*) FILTER (WHERE gtm.guess_accuracy IS NOT NULL)::integer`.as(
                    'count_with_accuracy',
                ),
            ])
            .where('m.duration', '>=', minDuration)
            .executeTakeFirst()

        return {
            totalCount: Number(row?.total_count ?? 0),
            countWithAccuracy: Number(row?.count_with_accuracy ?? 0),
        }
    }

    async getDatabaseContributors(): Promise<string[]> {
        const rows = await this.db
            .selectFrom('game_to_musics as gtm')
            .innerJoin('users as u', 'u.id', 'gtm.added_by_id')
            .select(['u.username', sql<number>`COUNT(gtm.id)::integer`.as('contributions')])
            .groupBy('u.username')
            .orderBy('contributions', 'desc')
            .execute()

        return rows.map((row) => row.username)
    }
}
