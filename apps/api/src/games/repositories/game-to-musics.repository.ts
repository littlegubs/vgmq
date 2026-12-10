import { Inject, Injectable } from '@nestjs/common'
import type { Database } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import { sql, type Kysely } from 'kysely'

import { FilesRepository } from '../../files/files.repository'
import { GameToMusicType, type GameToMusic } from '../game.types'

const LINK_REF_COLUMNS = [
    'gtm.id',
    'gtm.type',
    'gtm.title',
    'gtm.artist',
    'gtm.track',
    'gtm.disk',
    'gtm.deleted',
    'gtm.guess_accuracy as guessAccuracy',
    'gtm.play_number as playNumber',
    'gtm.game_id as gameId',
    'gtm.music_id as musicId',
    'gtm.album_id as albumId',
    'gtm.original_game_to_music_id as originalGameToMusicId',
    'g.name as gameName',
    'g.slug as gameSlug',
    'm.title as musicTitle',
    'm.artist as musicArtist',
    'm.duration as musicDuration',
    'm.track as musicTrack',
    'm.disk as musicDisk',
    'm.file_id as musicFileId',
    'm.created_at as musicCreatedAt',
    'm.updated_at as musicUpdatedAt',
] as const

@Injectable()
export class GameToMusicsRepository {
    constructor(
        @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
        private readonly filesRepository: FilesRepository,
    ) {}

    async findFilePathById(id: number) {
        return (
            (await this.db
                .selectFrom('game_to_musics as gtm')
                .innerJoin('musics as m', 'm.id', 'gtm.music_id')
                .innerJoin('files as f', 'f.id', 'm.file_id')
                .select(['f.path as filePath'])
                .where('gtm.id', '=', id)
                .executeTakeFirst()) ?? null
        )
    }

    async findByIdContext(id: number) {
        return (
            (await this.db
                .selectFrom('game_to_musics as gtm')
                .innerJoin('musics as m', 'm.id', 'gtm.music_id')
                .innerJoin('games as g', 'g.id', 'gtm.game_id')
                .leftJoin('game_albums as ga', 'ga.id', 'gtm.album_id')
                .select([
                    'gtm.id',
                    'gtm.type',
                    'gtm.title',
                    'gtm.artist',
                    'gtm.track',
                    'gtm.disk',
                    'gtm.album_id as albumId',
                    'ga.name as albumName',
                    'gtm.game_id as gameId',
                    'gtm.music_id as musicId',
                    'gtm.original_game_to_music_id as originalGameToMusicId',
                    'm.title as musicTitle',
                    'm.artist as musicArtist',
                    'g.name as gameName',
                    'g.slug as gameSlug',
                ])
                .where('gtm.id', '=', id)
                .executeTakeFirst()) ?? null
        )
    }

    async findByIdFull(id: number) {
        return (
            (await this.db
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
                    'gtm.guess_accuracy as guessAccuracy',
                    'gtm.play_number as playNumber',
                    'gtm.added_by_id as addedById',
                    'gtm.album_id as albumId',
                    'gtm.game_id as gameId',
                    'gtm.music_id as musicId',
                    'gtm.original_game_to_music_id as originalGameToMusicId',
                    'gtm.created_at as createdAt',
                    'gtm.updated_at as updatedAt',
                    'ga.name as albumName',
                    'm.title as musicTitle',
                    'm.artist as musicArtist',
                    'm.duration as musicDuration',
                    'm.track as musicTrack',
                    'm.disk as musicDisk',
                    'm.file_id as musicFileId',
                    'm.created_at as musicCreatedAt',
                    'm.updated_at as musicUpdatedAt',
                    'f.path as filePath',
                    'f.original_filename as fileOriginalFilename',
                    'f.mime_type as fileMimeType',
                    'f.size as fileSize',
                    'f.is_private as filePrivate',
                    'g.igdb_id as gameIgdbId',
                    'g.first_release_date as gameFirstReleaseDate',
                    'g.name as gameName',
                    'g.slug as gameSlug',
                    'g.url as gameUrl',
                    'g.nsfw as gameNsfw',
                    'g.enabled as gameEnabled',
                    'g.player_count as gamePlayerCount',
                    'g.added_by_id as gameAddedById',
                    'g.type_id as gameTypeId',
                    'g.parent_id as gameParentId',
                    'g.version_parent_id as gameVersionParentId',
                    'g.cover_image_id as gameCoverImageId',
                    'g.cover_background_color_hex as gameCoverBackgroundColorHex',
                    'g.cover_color_hex as gameCoverColorHex',
                    'g.videos as gameVideos',
                    'g.screenshots as gameScreenshots',
                    'g.created_at as gameCreatedAt',
                    'g.updated_at as gameUpdatedAt',
                ])
                .where('gtm.id', '=', id)
                .executeTakeFirst()) ?? null
        )
    }

    async findActiveByGameIdWithDetails(gameId: number) {
        return this.db
            .selectFrom('game_to_musics as gtm')
            .innerJoin('musics as m', 'm.id', 'gtm.music_id')
            .select([
                'gtm.id',
                'gtm.type',
                'gtm.title',
                'gtm.artist',
                'gtm.track',
                'gtm.disk',
                'gtm.deleted',
                'gtm.guess_accuracy as guessAccuracy',
                'gtm.play_number as playNumber',
                'gtm.added_by_id as addedById',
                'gtm.album_id as albumId',
                'gtm.game_id as gameId',
                'gtm.music_id as musicId',
                'gtm.original_game_to_music_id as originalGameToMusicId',
                'gtm.created_at as createdAt',
                'gtm.updated_at as updatedAt',
                'm.title as musicTitle',
                'm.artist as musicArtist',
                'm.duration as musicDuration',
                'm.track as musicTrack',
                'm.disk as musicDisk',
                'm.file_id as musicFileId',
                'm.created_at as musicCreatedAt',
                'm.updated_at as musicUpdatedAt',
            ])
            .where('gtm.game_id', '=', gameId)
            .where('gtm.deleted', '=', false)
            .orderBy(sql`gtm.disk ASC NULLS FIRST`)
            .orderBy(sql`gtm.track ASC NULLS FIRST`)
            .orderBy(sql`m.disk ASC NULLS FIRST`)
            .orderBy(sql`m.track ASC NULLS FIRST`)
            .execute()
    }

    async findLinkRefsByOriginalIds(originalIds: number[]) {
        if (originalIds.length === 0) {
            return []
        }

        return this.db
            .selectFrom('game_to_musics as gtm')
            .innerJoin('games as g', 'g.id', 'gtm.game_id')
            .innerJoin('musics as m', 'm.id', 'gtm.music_id')
            .select(LINK_REF_COLUMNS)
            .where('gtm.original_game_to_music_id', 'in', originalIds)
            .execute()
    }

    async findLinkRefsByIds(ids: number[]) {
        if (ids.length === 0) {
            return []
        }

        return this.db
            .selectFrom('game_to_musics as gtm')
            .innerJoin('games as g', 'g.id', 'gtm.game_id')
            .innerJoin('musics as m', 'm.id', 'gtm.music_id')
            .select(LINK_REF_COLUMNS)
            .where('gtm.id', 'in', ids)
            .execute()
    }

    async findAnswerFamilyByRootId(rootId: number) {
        return this.db
            .selectFrom('game_to_musics as gtm')
            .innerJoin('games as g', 'g.id', 'gtm.game_id')
            .select([
                'gtm.id',
                'gtm.deleted',
                'gtm.original_game_to_music_id as originalGameToMusicId',
                'g.id as gameId',
                'g.name as gameName',
                'g.slug as gameSlug',
            ])
            .where((eb) =>
                eb.or([
                    eb('gtm.id', '=', rootId),
                    eb('gtm.original_game_to_music_id', '=', rootId),
                ]),
            )
            .execute()
    }

    async findActiveByGameIdWithMusic(gameId: number) {
        return this.db
            .selectFrom('game_to_musics as gtm')
            .innerJoin('musics as m', 'm.id', 'gtm.music_id')
            .select([
                'gtm.id',
                'gtm.title',
                'gtm.artist',
                'm.title as musicTitle',
                'm.artist as musicArtist',
            ])
            .where('gtm.game_id', '=', gameId)
            .where('gtm.deleted', '=', false)
            .execute()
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
        originalGtm: Pick<GameToMusic, 'id' | 'title' | 'artist' | 'track' | 'disk' | 'musicId'>,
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

    async findSoftDeletedOlderThan(cutoffDate: Date) {
        return this.db
            .selectFrom('game_to_musics as gtm')
            .innerJoin('games as g', 'g.id', 'gtm.game_id')
            .innerJoin('musics as m', 'm.id', 'gtm.music_id')
            .select([
                'gtm.id',
                'gtm.title',
                'gtm.artist',
                'm.title as musicTitle',
                'm.artist as musicArtist',
                'g.id as gameId',
                'g.name as gameName',
                'g.slug as gameSlug',
            ])
            .where('gtm.deleted', '=', true)
            .where('gtm.updated_at', '<', cutoffDate)
            .execute()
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
                        'totalAnswers',
                    ),
                    sql<number>`COUNT(*) FILTER (WHERE correct_answer = true)::integer`.as(
                        'correctAnswers',
                    ),
                ])
                .where('game_to_music_id', '=', input.gameToMusicId)
                .executeTakeFirstOrThrow()

            const totalAnswers = Number(stats.totalAnswers ?? 0)
            if (totalAnswers < 10) {
                return
            }

            const correctAnswers = Number(stats.correctAnswers ?? 0)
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
                sql<number>`COUNT(gtm.id)::integer`.as('totalCount'),
                sql<number>`COUNT(*) FILTER (WHERE gtm.guess_accuracy IS NOT NULL)::integer`.as(
                    'countWithAccuracy',
                ),
            ])
            .where('m.duration', '>=', minDuration)
            .executeTakeFirst()

        return {
            totalCount: Number(row?.totalCount ?? 0),
            countWithAccuracy: Number(row?.countWithAccuracy ?? 0),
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
