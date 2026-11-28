import { MigrationInterface, QueryRunner } from 'typeorm'

export class LobbyReportMessages1795000000000 implements MigrationInterface {
    name = 'LobbyReportMessages1795000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`lobby_report\` ADD \`messages\` json NULL`)
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`lobby_report\` DROP COLUMN \`messages\``)
    }
}
