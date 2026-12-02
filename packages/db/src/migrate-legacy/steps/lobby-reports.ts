import type { RowDataPacket } from 'mysql2'

import type { LobbyReportMessage, ReportStatus } from '../../database.types.js'
import type { MysqlClient, PostgresClient } from '../clients.js'

import * as schema from '../../schema.js'
import { chunk, mysqlColumnExists, mysqlTableExists, resetSequence, stripNullBytes } from '../utils.js'

interface LegacyLobbyReportRow extends RowDataPacket {
  createdAt: Date
  id: number
  lobbyId: number
  messages?: unknown
  reportedId: null | number
  reporterId: null | number
  status: string
  updatedAt: Date
  updatedById: null | number
}

const VALID_STATUSES = new Set<ReportStatus>(['pending', 'banned', 'denied'])

function parseMessages(raw: unknown): LobbyReportMessage[] | null {
  if (raw === null || raw === undefined) {
    return null
  }
  const parsed = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw
  if (!Array.isArray(parsed)) {
    return null
  }
  return parsed.map((msg) => {
    const item = msg as LobbyReportMessage
    return {
      content: stripNullBytes(item.content),
      createdAt: stripNullBytes(item.createdAt),
      id: stripNullBytes(item.id),
      user: {
        id: Number(item.user?.id),
        username: stripNullBytes(item.user?.username ?? ''),
      },
    }
  })
}

export async function migrateLobbyReports(
  mysql: MysqlClient,
  database: PostgresClient,
  validUserIds: Set<number>,
): Promise<void> {
  if (!(await mysqlTableExists(mysql, 'lobby_report'))) {
    console.log('⏭️  Skipped lobby_reports (legacy table lobby_report does not exist)')
    return
  }

  const hasMessages = await mysqlColumnExists(mysql, 'lobby_report', 'messages')
  const selectColumns = hasMessages
    ? 'id, reporterId, reportedId, lobbyId, messages, status, updatedById, createdAt, updatedAt'
    : 'id, reporterId, reportedId, lobbyId, status, updatedById, createdAt, updatedAt'

  const [rows] = await mysql.query<LegacyLobbyReportRow[]>(`SELECT ${selectColumns} FROM lobby_report ORDER BY id`)

  const validRows = rows.filter(
    (row): row is LegacyLobbyReportRow & { reportedId: number; reporterId: number } =>
      row.reporterId !== null &&
      row.reportedId !== null &&
      validUserIds.has(row.reporterId) &&
      validUserIds.has(row.reportedId),
  )
  const skipped = rows.length - validRows.length

  for (const batch of chunk(validRows, 500)) {
    await database.insert(schema.lobbyReports).values(
      batch.map((row) => ({
        createdAt: row.createdAt,
        id: row.id,
        lobbyId: row.lobbyId,
        messages: hasMessages ? parseMessages(row.messages) : null,
        reportedId: row.reportedId,
        reporterId: row.reporterId,
        status: VALID_STATUSES.has(row.status as ReportStatus) ? (row.status as ReportStatus) : 'pending',
        updatedAt: row.updatedAt,
        updatedById: row.updatedById !== null && validUserIds.has(row.updatedById) ? row.updatedById : null,
      })),
    )
  }

  await resetSequence(database, 'lobby_reports')
  const skippedSuffix = skipped > 0 ? ` (${skipped} skipped, missing reporter/reported)` : ''
  console.log(`✅ Migrated ${validRows.length} lobby reports${skippedSuffix}`)
}
