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

const FILE_COLUMNS = [
    'id',
    'path',
    'original_filename as originalFilename',
    'mime_type as mimeType',
    'size',
    'is_private as private',
] as const

@Injectable()
export class FilesRepository {
    constructor(
        @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
        @Inject(PRIVATE_STORAGE) private readonly privateStorageService: StorageService,
        @Inject(PUBLIC_STORAGE) private readonly publicStorageService: StorageService,
    ) {}

    async create(input: CreateFileInput, trx?: DbExecutor): Promise<StoredFile> {
        const executor = trx ?? this.db
        return executor
            .insertInto('files')
            .values({
                path: input.path,
                original_filename: input.originalFilename,
                mime_type: input.mimeType,
                size: input.size,
                is_private: input.isPrivate ?? true,
            })
            .returning(FILE_COLUMNS)
            .executeTakeFirstOrThrow()
    }

    async findById(id: number, trx?: DbExecutor): Promise<StoredFile | null> {
        const executor = trx ?? this.db
        return (
            (await executor
                .selectFrom('files')
                .select(FILE_COLUMNS)
                .where('id', '=', id)
                .executeTakeFirst()) ?? null
        )
    }

    async deleteRecord(
        id: number,
        trx?: DbExecutor,
    ): Promise<{ path: string; isPrivate: boolean } | null> {
        const executor = trx ?? this.db
        return (
            (await executor
                .deleteFrom('files')
                .where('id', '=', id)
                .returning(['path', 'is_private as isPrivate'])
                .executeTakeFirst()) ?? null
        )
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
