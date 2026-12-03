import { Inject, Injectable } from '@nestjs/common'
import type { Database } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import type { Kysely } from 'kysely'

import { FilesRepository } from '../../files/files.repository'
import type { GameAlbum } from '../game.types'

@Injectable()
export class GameAlbumsRepository {
    constructor(
        @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
        private readonly filesRepository: FilesRepository,
    ) {}

    async findByIdWithGameAndCover(id: number): Promise<GameAlbum | null> {
        const row = await this.db
            .selectFrom('game_albums as ga')
            .innerJoin('games as g', 'g.id', 'ga.game_id')
            .leftJoin('files as f', 'f.id', 'ga.cover_file_id')
            .select([
                'ga.id',
                'ga.name',
                'ga.date',
                'ga.game_id',
                'ga.cover_file_id',
                'ga.created_by_id',
                'ga.created_at',
                'ga.updated_at',
                'g.id as g_id',
                'g.name as g_name',
                'g.slug as g_slug',
                'f.id as f_id',
                'f.path as f_path',
                'f.original_filename as f_original_filename',
                'f.mime_type as f_mime_type',
                'f.size as f_size',
                'f.is_private as f_is_private',
            ])
            .where('ga.id', '=', id)
            .executeTakeFirst()

        if (!row) {
            return null
        }

        return {
            id: row.id,
            name: row.name,
            date: row.date,
            gameId: row.game_id,
            coverFileId: row.cover_file_id,
            createdById: row.created_by_id,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            game: {
                id: row.g_id,
                name: row.g_name,
                slug: row.g_slug,
            },
            cover:
                row.f_id !== null &&
                row.f_path !== null &&
                row.f_original_filename !== null &&
                row.f_mime_type !== null &&
                row.f_size !== null &&
                row.f_is_private !== null
                    ? {
                          id: row.f_id,
                          path: row.f_path,
                          originalFilename: row.f_original_filename,
                          mimeType: row.f_mime_type,
                          size: row.f_size,
                          private: row.f_is_private,
                      }
                    : null,
        }
    }

    async findByNameAndGameId(name: string, gameId: number): Promise<GameAlbum | null> {
        const row = await this.db
            .selectFrom('game_albums')
            .selectAll()
            .where('name', '=', name)
            .where('game_id', '=', gameId)
            .executeTakeFirst()

        if (!row) {
            return null
        }

        const cover =
            row.cover_file_id !== null
                ? await this.filesRepository.findById(row.cover_file_id)
                : null

        return {
            id: row.id,
            name: row.name,
            date: row.date,
            gameId: row.game_id,
            coverFileId: row.cover_file_id,
            createdById: row.created_by_id,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            cover,
        }
    }

    async findByGameId(
        gameId: number,
    ): Promise<Array<{ id: number; name: string; coverFileId: number | null }>> {
        const rows = await this.db
            .selectFrom('game_albums')
            .select(['id', 'name', 'cover_file_id'])
            .where('game_id', '=', gameId)
            .execute()

        return rows.map((row) => ({
            id: row.id,
            name: row.name,
            coverFileId: row.cover_file_id,
        }))
    }

    async create(input: {
        gameId: number
        name: string
        date: string
        createdById?: number | null
        coverFileId?: number | null
    }): Promise<GameAlbum> {
        const row = await this.db
            .insertInto('game_albums')
            .values({
                game_id: input.gameId,
                name: input.name,
                date: input.date,
                created_by_id: input.createdById ?? null,
                cover_file_id: input.coverFileId ?? null,
            })
            .returningAll()
            .executeTakeFirstOrThrow()

        const cover =
            row.cover_file_id !== null
                ? await this.filesRepository.findById(row.cover_file_id)
                : null

        return {
            id: row.id,
            name: row.name,
            date: row.date,
            gameId: row.game_id,
            coverFileId: row.cover_file_id,
            createdById: row.created_by_id,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            cover,
        }
    }

    async update(
        id: number,
        patch: {
            name?: string
            date?: string
            coverFileId?: number | null
        },
    ): Promise<GameAlbum | null> {
        await this.db
            .updateTable('game_albums')
            .set({
                ...(patch.name !== undefined ? { name: patch.name } : {}),
                ...(patch.date !== undefined ? { date: patch.date } : {}),
                ...(patch.coverFileId !== undefined ? { cover_file_id: patch.coverFileId } : {}),
                updated_at: new Date(),
            })
            .where('id', '=', id)
            .execute()

        return this.findByIdWithGameAndCover(id)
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
