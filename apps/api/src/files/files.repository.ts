import { Inject, Injectable } from '@nestjs/common'
import type { Database } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import type { Kysely, Transaction } from 'kysely'

import { PRIVATE_STORAGE, PUBLIC_STORAGE } from '../storage/storage.constants'
import { StorageService } from '../storage/storage.interface'
import type { StoredFile } from './file.types'

type DbExecutor = Kysely<Database> | Transaction<Database>

export interface CreateFileInput {
    path: string
    originalFilename: string
    mimeType: string
    size: number
    isPrivate?: boolean
}

@Injectable()
export class FilesRepository {
    constructor(
        @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
        @Inject(PRIVATE_STORAGE) private readonly privateStorageService: StorageService,
        @Inject(PUBLIC_STORAGE) private readonly publicStorageService: StorageService,
    ) {}

    private toStoredFile(row: {
        id: number
        path: string
        original_filename: string
        mime_type: string
        size: number
        is_private: boolean
    }): StoredFile {
        return {
            id: row.id,
            path: row.path,
            originalFilename: row.original_filename,
            mimeType: row.mime_type,
            size: row.size,
            private: row.is_private,
        }
    }

    async create(input: CreateFileInput, trx?: DbExecutor): Promise<StoredFile> {
        const executor = trx ?? this.db
        const row = await executor
            .insertInto('files')
            .values({
                path: input.path,
                original_filename: input.originalFilename,
                mime_type: input.mimeType,
                size: input.size,
                is_private: input.isPrivate ?? true,
            })
            .returningAll()
            .executeTakeFirstOrThrow()

        return this.toStoredFile(row)
    }

    async findById(id: number, trx?: DbExecutor): Promise<StoredFile | null> {
        const executor = trx ?? this.db
        const row = await executor
            .selectFrom('files')
            .selectAll()
            .where('id', '=', id)
            .executeTakeFirst()

        return row ? this.toStoredFile(row) : null
    }

    async deleteRecord(
        id: number,
        trx?: DbExecutor,
    ): Promise<{ path: string; isPrivate: boolean } | null> {
        const executor = trx ?? this.db
        const deleted = await executor
            .deleteFrom('files')
            .where('id', '=', id)
            .returning(['path', 'is_private'])
            .executeTakeFirst()

        if (!deleted) {
            return null
        }

        return {
            path: deleted.path,
            isPrivate: deleted.is_private,
        }
    }

    async deleteStorageObject(file: { path: string; isPrivate: boolean }): Promise<void> {
        if (!file.path) {
            return
        }
        if (file.isPrivate) {
            await this.privateStorageService.deleteObject(file.path)
        } else {
            await this.publicStorageService.deleteObject(file.path)
        }
    }

    async deleteRecordAndObject(id: number): Promise<void> {
        const deleted = await this.deleteRecord(id)
        if (deleted) {
            await this.deleteStorageObject(deleted)
        }
    }
}
