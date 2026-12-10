import { Inject, Injectable } from '@nestjs/common'
import type { Database } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import type { Kysely } from 'kysely'

import { FilesRepository } from '../../files/files.repository'

const GAME_ALBUM_COLUMNS = [
    'id',
    'name',
    'date',
    'game_id as gameId',
    'cover_file_id as coverFileId',
    'created_by_id as createdById',
    'created_at as createdAt',
    'updated_at as updatedAt',
] as const

@Injectable()
export class GameAlbumsRepository {
    constructor(
        @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
        private readonly filesRepository: FilesRepository,
    ) {}

    async findById(id: number) {
        return (
            (await this.db
                .selectFrom('game_albums')
                .select(GAME_ALBUM_COLUMNS)
                .where('id', '=', id)
                .executeTakeFirst()) ?? null
        )
    }

    async findByIdWithGame(id: number) {
        return (
            (await this.db
                .selectFrom('game_albums as ga')
                .innerJoin('games as g', 'g.id', 'ga.game_id')
                .select([
                    'ga.id',
                    'ga.name',
                    'ga.date',
                    'ga.game_id as gameId',
                    'ga.cover_file_id as coverFileId',
                    'ga.created_by_id as createdById',
                    'ga.created_at as createdAt',
                    'ga.updated_at as updatedAt',
                    'g.name as gameName',
                    'g.slug as gameSlug',
                ])
                .where('ga.id', '=', id)
                .executeTakeFirst()) ?? null
        )
    }

    async findByNameAndGameId(name: string, gameId: number) {
        return (
            (await this.db
                .selectFrom('game_albums')
                .select(GAME_ALBUM_COLUMNS)
                .where('name', '=', name)
                .where('game_id', '=', gameId)
                .executeTakeFirst()) ?? null
        )
    }

    async findByGameId(gameId: number) {
        return this.db
            .selectFrom('game_albums')
            .select(['id', 'name', 'cover_file_id as coverFileId'])
            .where('game_id', '=', gameId)
            .execute()
    }

    async findByGameIdWithCover(gameId: number) {
        return this.db
            .selectFrom('game_albums as ga')
            .leftJoin('files as f', 'f.id', 'ga.cover_file_id')
            .select([
                'ga.id',
                'ga.name',
                'ga.date',
                'ga.game_id as gameId',
                'ga.cover_file_id as coverFileId',
                'ga.created_by_id as createdById',
                'ga.created_at as createdAt',
                'ga.updated_at as updatedAt',
                'f.id as coverId',
                'f.path as coverPath',
                'f.original_filename as coverOriginalFilename',
                'f.mime_type as coverMimeType',
                'f.size as coverSize',
                'f.is_private as coverPrivate',
            ])
            .where('ga.game_id', '=', gameId)
            .orderBy('ga.date', 'desc')
            .execute()
    }

    async create(input: {
        gameId: number
        name: string
        date: string
        createdById?: number | null
        coverFileId?: number | null
    }) {
        return this.db
            .insertInto('game_albums')
            .values({
                game_id: input.gameId,
                name: input.name,
                date: input.date,
                created_by_id: input.createdById ?? null,
                cover_file_id: input.coverFileId ?? null,
            })
            .returning(GAME_ALBUM_COLUMNS)
            .executeTakeFirstOrThrow()
    }

    async update(
        id: number,
        patch: {
            name?: string
            date?: string
            coverFileId?: number | null
        },
    ) {
        return (
            (await this.db
                .updateTable('game_albums')
                .set({
                    ...(patch.name !== undefined ? { name: patch.name } : {}),
                    ...(patch.date !== undefined ? { date: patch.date } : {}),
                    ...(patch.coverFileId !== undefined
                        ? { cover_file_id: patch.coverFileId }
                        : {}),
                    updated_at: new Date(),
                })
                .where('id', '=', id)
                .returning(GAME_ALBUM_COLUMNS)
                .executeTakeFirst()) ?? null
        )
    }

    async deleteWithCoverCleanup(id: number): Promise<void> {
        const deleted = await this.db
            .deleteFrom('game_albums')
            .where('id', '=', id)
            .returning('cover_file_id')
            .executeTakeFirst()

        if (deleted?.cover_file_id !== null && deleted?.cover_file_id !== undefined) {
            await this.filesRepository.deleteRecordAndObject(deleted.cover_file_id)
        }
    }
}
