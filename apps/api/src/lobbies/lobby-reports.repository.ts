import { Inject, Injectable } from '@nestjs/common'
import type { Database } from '@vgmq/db'
import { KYSELY_DB } from '@vgmq/db'
import type { Kysely } from 'kysely'

import { type LobbyReport, type LobbyReportMessage, ReportStatus } from './lobby-report.types'

const LOBBY_REPORT_COLUMNS = [
    'id',
    'lobby_id as lobbyId',
    'reporter_id as reporterId',
    'reported_id as reportedId',
    'updated_by_id as updatedById',
    'messages',
    'status',
    'created_at as createdAt',
    'updated_at as updatedAt',
] as const

@Injectable()
export class LobbyReportsRepository {
    constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

    async findAllWithUsers() {
        return this.db
            .selectFrom('lobby_reports')
            .innerJoin('users as reporter', 'reporter.id', 'lobby_reports.reporter_id')
            .innerJoin('users as reported', 'reported.id', 'lobby_reports.reported_id')
            .leftJoin('users as updated_by', 'updated_by.id', 'lobby_reports.updated_by_id')
            .select([
                'lobby_reports.id',
                'lobby_reports.lobby_id as lobbyId',
                'lobby_reports.status',
                'lobby_reports.created_at as createdAt',
                'lobby_reports.updated_at as updatedAt',
                'reporter.id as reporterId',
                'reporter.username as reporterUsername',
                'reported.id as reportedId',
                'reported.username as reportedUsername',
                'updated_by.id as updatedById',
                'updated_by.username as updatedByUsername',
            ])
            .orderBy('lobby_reports.created_at', 'desc')
            .execute()
    }

    async findById(id: number): Promise<LobbyReport | null> {
        return (
            (await this.db
                .selectFrom('lobby_reports')
                .select(LOBBY_REPORT_COLUMNS)
                .where('id', '=', id)
                .executeTakeFirst()) ?? null
        )
    }

    async findPendingByReporterAndReported(
        reporterId: number,
        reportedId: number,
    ): Promise<LobbyReport | null> {
        return (
            (await this.db
                .selectFrom('lobby_reports')
                .select(LOBBY_REPORT_COLUMNS)
                .where('reporter_id', '=', reporterId)
                .where('reported_id', '=', reportedId)
                .where('status', '=', ReportStatus.Pending)
                .executeTakeFirst()) ?? null
        )
    }

    async findPendingByLobbyId(lobbyId: number): Promise<LobbyReport[]> {
        return this.db
            .selectFrom('lobby_reports')
            .select(LOBBY_REPORT_COLUMNS)
            .where('lobby_id', '=', lobbyId)
            .where('status', '=', ReportStatus.Pending)
            .execute()
    }

    async create(input: {
        reporterId: number
        reportedId: number
        lobbyId: number
        messages: LobbyReportMessage[] | null
    }): Promise<LobbyReport> {
        return this.db
            .insertInto('lobby_reports')
            .values({
                reporter_id: input.reporterId,
                reported_id: input.reportedId,
                lobby_id: input.lobbyId,
                messages: input.messages === null ? null : JSON.stringify(input.messages),
                status: ReportStatus.Pending,
            })
            .returning(LOBBY_REPORT_COLUMNS)
            .executeTakeFirstOrThrow()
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
