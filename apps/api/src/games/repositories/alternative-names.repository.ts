import { Inject, Injectable } from '@nestjs/common'
import type { Database } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import type { Kysely, Transaction } from 'kysely'

import type { AlternativeName } from '../game.types'

type DbExecutor = Kysely<Database> | Transaction<Database>

const ALTERNATIVE_NAME_COLUMNS = [
    'id',
    'igdb_id as igdbId',
    'name',
    'enabled',
    'game_id as gameId',
    'created_at as createdAt',
    'updated_at as updatedAt',
] as const

@Injectable()
export class AlternativeNamesRepository {
    constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

    async findByGameId(gameId: number): Promise<AlternativeName[]> {
        return this.db
            .selectFrom('game_alternative_names')
            .select(ALTERNATIVE_NAME_COLUMNS)
            .where('game_id', '=', gameId)
            .orderBy('id', 'asc')
            .execute()
    }

    async findEnabledNamesOfEnabledGames(): Promise<string[]> {
        const rows = await this.db
            .selectFrom('game_alternative_names as an')
            .innerJoin('games as g', 'g.id', 'an.game_id')
            .select('an.name')
            .where('an.enabled', '=', true)
            .where('g.enabled', '=', true)
            .execute()

        return rows.map((row) => row.name)
    }

    async toggleEnabled(id: number): Promise<AlternativeName | null> {
        const existing = await this.db
            .selectFrom('game_alternative_names as an')
            .innerJoin('games as g', 'g.id', 'an.game_id')
            .select(['an.id', 'an.enabled'])
            .where('an.id', '=', id)
            .where('g.enabled', '=', true)
            .executeTakeFirst()

        if (!existing) {
            return null
        }

        return this.db
            .updateTable('game_alternative_names')
            .set({
                enabled: !existing.enabled,
                updated_at: new Date(),
            })
            .where('id', '=', id)
            .returning(ALTERNATIVE_NAME_COLUMNS)
            .executeTakeFirstOrThrow()
    }

    async disableByGameId(gameId: number, trx?: DbExecutor): Promise<boolean> {
        const executor = trx ?? this.db
        const result = await executor
            .updateTable('game_alternative_names')
            .set({
                enabled: false,
                updated_at: new Date(),
            })
            .where('game_id', '=', gameId)
            .where('enabled', '=', true)
            .executeTakeFirst()

        return Number(result.numUpdatedRows ?? 0) > 0
    }

    async syncForGame(
        gameId: number,
        igdbAlternativeNames: Array<{ id: number; name: string }>,
        trx: Transaction<Database>,
    ): Promise<{ changedEnabled: boolean }> {
        const existingForGame = await trx
            .selectFrom('game_alternative_names')
            .select(['id', 'igdb_id', 'name', 'enabled'])
            .where('game_id', '=', gameId)
            .execute()

        let changedEnabled = false
        const incomingIds = igdbAlternativeNames.map((item) => item.id)

        const staleRows = existingForGame.filter(
            (row) => row.igdb_id !== null && !incomingIds.includes(row.igdb_id),
        )
        if (staleRows.length > 0) {
            if (staleRows.some((row) => row.enabled)) {
                changedEnabled = true
            }
            await trx
                .deleteFrom('game_alternative_names')
                .where(
                    'id',
                    'in',
                    staleRows.map((row) => row.id),
                )
                .execute()
        }

        if (igdbAlternativeNames.length > 0) {
            const existingByIgdbId = await trx
                .selectFrom('game_alternative_names')
                .select(['igdb_id', 'name', 'enabled'])
                .where('igdb_id', 'in', incomingIds)
                .execute()
            const existingMap = new Map(existingByIgdbId.map((row) => [row.igdb_id, row]))

            const now = new Date()
            for (const item of igdbAlternativeNames) {
                const existing = existingMap.get(item.id)
                if (existing?.enabled && existing.name !== item.name) {
                    changedEnabled = true
                }
                await trx
                    .insertInto('game_alternative_names')
                    .values({
                        igdb_id: item.id,
                        name: item.name,
                        game_id: gameId,
                        enabled: false,
                    })
                    .onConflict((oc) =>
                        oc.column('igdb_id').doUpdateSet({
                            name: item.name,
                            game_id: gameId,
                            updated_at: now,
                        }),
                    )
                    .execute()
            }
        }

        return { changedEnabled }
    }
}
