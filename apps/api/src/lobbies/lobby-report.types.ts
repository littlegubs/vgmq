import type { LobbyReportMessage } from '@vgmq/db'

export type { LobbyReportMessage } from '@vgmq/db'

export enum ReportStatus {
    Pending = 'pending',
    Banned = 'banned',
    Denied = 'denied',
}

export interface LobbyReport {
    id: number
    lobbyId: number
    reporterId: number
    reportedId: number
    updatedById: number | null
    messages: LobbyReportMessage[] | null
    status: ReportStatus
    createdAt: Date
    updatedAt: Date
}

export interface LobbyReportUserSummary {
    id: number
    username: string
}

export interface LobbyReportWithUsers {
    id: number
    lobbyId: number
    status: ReportStatus
    createdAt: Date
    updatedAt: Date
    reporter: LobbyReportUserSummary
    reported: LobbyReportUserSummary
    updatedBy: LobbyReportUserSummary | null
}
