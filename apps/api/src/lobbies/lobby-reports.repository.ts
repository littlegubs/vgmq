import { Inject, Injectable } from '@nestjs/common'
import type { Database } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import type { Kysely } from 'kysely'

import {
    type LobbyReport,
    type LobbyReportMessage,
    type LobbyReportWithUsers,
    ReportStatus,
} from './lobby-report.types'

@Injectable()
export class LobbyReportsRepository {
    constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

    private mapRow(row: {
        id: number
        lobby_id: number
        reporter_id: number
        reported_id: number
        updated_by_id: number | null
        messages: LobbyReportMessage[] | null
        status: string
        created_at: Date
        updated_at: Date
    }): LobbyReport {
        return {
            id: row.id,
            lobbyId: row.lobby_id,
            reporterId: row.reporter_id,
            reportedId: row.reported_id,
            updatedById: row.updated_by_id,
            messages: row.messages,
            status: row.status as ReportStatus,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        }
    }

    async findAllWithUsers(): Promise<LobbyReportWithUsers[]> {
        const rows = await this.db
            .selectFrom('lobby_reports')
            .innerJoin('users as reporter', 'reporter.id', 'lobby_reports.reporter_id')
            .innerJoin('users as reported', 'reported.id', 'lobby_reports.reported_id')
            .leftJoin('users as updated_by', 'updated_by.id', 'lobby_reports.updated_by_id')
            .select([
                'lobby_reports.id',
                'lobby_reports.lobby_id',
                'lobby_reports.status',
                'lobby_reports.created_at',
                'lobby_reports.updated_at',
                'reporter.id as reporter_id',
                'reporter.username as reporter_username',
                'reported.id as reported_id',
                'reported.username as reported_username',
                'updated_by.id as updated_by_id',
                'updated_by.username as updated_by_username',
            ])
            .orderBy('lobby_reports.created_at', 'desc')
            .execute()

        return rows.map((row) => ({
            id: row.id,
            lobbyId: row.lobby_id,
            status: row.status as ReportStatus,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            reporter: {
                id: row.reporter_id,
                username: row.reporter_username,
            },
            reported: {
                id: row.reported_id,
                username: row.reported_username,
            },
            updatedBy:
                row.updated_by_id !== null && row.updated_by_username !== null
                    ? {
                          id: row.updated_by_id,
                          username: row.updated_by_username,
                      }
                    : null,
        }))
    }

    async findById(id: number): Promise<LobbyReport | null> {
        const row = await this.db
            .selectFrom('lobby_reports')
            .selectAll()
            .where('id', '=', id)
            .executeTakeFirst()

        return row ? this.mapRow(row) : null
    }

    async findPendingByReporterAndReported(
        reporterId: number,
        reportedId: number,
    ): Promise<LobbyReport | null> {
        const row = await this.db
            .selectFrom('lobby_reports')
            .selectAll()
            .where('reporter_id', '=', reporterId)
            .where('reported_id', '=', reportedId)
            .where('status', '=', ReportStatus.Pending)
            .executeTakeFirst()

        return row ? this.mapRow(row) : null
    }

    async findPendingByLobbyId(lobbyId: number): Promise<LobbyReport[]> {
        const rows = await this.db
            .selectFrom('lobby_reports')
            .selectAll()
            .where('lobby_id', '=', lobbyId)
            .where('status', '=', ReportStatus.Pending)
            .execute()

        return rows.map((row) => this.mapRow(row))
    }

    async create(input: {
        reporterId: number
        reportedId: number
        lobbyId: number
        messages: LobbyReportMessage[] | null
    }): Promise<LobbyReport> {
        const row = await this.db
            .insertInto('lobby_reports')
            .values({
                reporter_id: input.reporterId,
                reported_id: input.reportedId,
                lobby_id: input.lobbyId,
                messages: input.messages === null ? null : JSON.stringify(input.messages),
                status: ReportStatus.Pending,
            })
            .returningAll()
            .executeTakeFirstOrThrow()

        return this.mapRow(row)
    }

    async update(
        id: number,
        patch: {
            status?: ReportStatus
            updatedById?: number | null
            messages?: LobbyReportMessage[] | null
        },
    ): Promise<void> {
        await this.db
            .updateTable('lobby_reports')
            .set({
                ...(patch.status !== undefined ? { status: patch.status } : {}),
                ...(patch.updatedById !== undefined ? { updated_by_id: patch.updatedById } : {}),
                ...(patch.messages !== undefined
                    ? {
                          messages: patch.messages === null ? null : JSON.stringify(patch.messages),
                      }
                    : {}),
                updated_at: new Date(),
            })
            .where('id', '=', id)
            .execute()
    }

    async updateMessages(id: number, messages: LobbyReportMessage[] | null): Promise<void> {
        await this.update(id, { messages })
    }

    async purgeExpiredHandledMessages(cutoffDate: Date): Promise<number> {
        const result = await this.db
            .updateTable('lobby_reports')
            .set({
                messages: null,
                updated_at: new Date(),
            })
            .where('status', 'in', [ReportStatus.Banned, ReportStatus.Denied])
            .where('messages', 'is not', null)
            .where('updated_at', '<', cutoffDate)
            .executeTakeFirst()

        return Number(result.numUpdatedRows ?? 0)
    }
}
