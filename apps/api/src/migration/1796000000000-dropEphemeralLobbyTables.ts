import { MigrationInterface, QueryRunner } from 'typeorm'

import type { LobbyReportMessage } from '../lobbies/entities/lobby-report.entity'

export class DropEphemeralLobbyTables1796000000000 implements MigrationInterface {
    name = 'DropEphemeralLobbyTables1796000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        if (
            (await queryRunner.hasTable('lobby_message')) &&
            (await queryRunner.hasTable('lobby_report'))
        ) {
            const reports = (await queryRunner.query(
                `SELECT \`id\`, \`lobbyId\` FROM \`lobby_report\` WHERE \`messages\` IS NULL AND \`status\` IN ('pending', 'banned')`,
            )) as Array<{ id: number; lobbyId: number }>

            for (const report of reports) {
                const rows = (await queryRunner.query(
                    `SELECT lm.\`id\`, lm.\`content\`, lm.\`createdAt\`, u.\`id\` AS \`userId\`, u.\`username\`
                    FROM \`lobby_message\` lm
                    INNER JOIN \`user\` u ON u.\`id\` = lm.\`userId\`
                    WHERE lm.\`lobbyId\` = ?
                    ORDER BY lm.\`createdAt\` ASC, lm.\`id\` ASC`,
                    [report.lobbyId],
                )) as Array<{
                    id: number
                    content: string
                    createdAt: Date | string
                    userId: number
                    username: string
                }>

                if (rows.length > 0) {
                    const messages: LobbyReportMessage[] = rows.map((row) => ({
                        id: String(row.id),
                        content: row.content,
                        user: {
                            id: Number(row.userId),
                            username: row.username,
                        },
                        createdAt: new Date(row.createdAt).toISOString(),
                    }))
                    await queryRunner.query(
                        `UPDATE \`lobby_report\` SET \`messages\` = ? WHERE \`id\` = ?`,
                        [JSON.stringify(messages), report.id],
                    )
                }
            }
        }

        const ephemeralTables = [
            'lobby_music_expected_answers_game',
            'lobby_music_hint_mode_games_game',
            'lobby_music_screenshots',
            'lobby_lobby_collection_filters',
            'lobby_lobby_genre_filters',
            'lobby_lobby_theme_filters',
            'lobby_banned_users',
            'lobby_user',
            'lobby_music',
            'lobby_collection_filter',
            'lobby_genre_filter',
            'lobby_theme_filter',
            'lobby_message',
            'lobby',
        ]

        for (const table of ephemeralTables) {
            await queryRunner.query(`DROP TABLE IF EXISTS \`${table}\``)
        }
    }

    public async down(): Promise<void> {
        throw new Error(
            'DropEphemeralLobbyTables1796000000000 is irreversible; ephemeral lobby state moved to Redis.',
        )
    }
}
