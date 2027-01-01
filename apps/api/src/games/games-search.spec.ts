import type { Database } from '@vgmq/db'
import type { Request } from 'express'
import {
    DummyDriver,
    Kysely,
    PostgresAdapter,
    PostgresIntrospector,
    PostgresQueryCompiler,
    type CompiledQuery,
    type DatabaseConnection,
    type QueryResult,
} from 'kysely'

import { exceptionPipe } from '../exception.pipe'
import type { User } from '../users/user.types'
import { GamesSearchDto } from './dto/games-search.dto'
import { GamesController } from './games.controller'
import type { IgdbHttpService } from './http/igdb.http.service'
import type { AlternativeNamesRepository } from './repositories/alternative-names.repository'
import { GamesRepository } from './repositories/games.repository'
import type { TaxonomiesRepository } from './repositories/taxonomies.repository'
import type { GamesService } from './services/games.service'
import type { IgdbService } from './services/igdb.service'

class RecordingDriver extends DummyDriver {
    readonly queries: Array<{ sql: string; parameters: readonly unknown[] }> = []

    override async acquireConnection(): Promise<DatabaseConnection> {
        return {
            executeQuery: async <R>(compiledQuery: CompiledQuery): Promise<QueryResult<R>> => {
                this.queries.push({
                    sql: compiledQuery.sql,
                    parameters: compiledQuery.parameters,
                })

                return { rows: [] }
            },
            streamQuery: <R>(): AsyncIterableIterator<QueryResult<R>> => {
                throw new Error('streamQuery is not implemented in test driver')
            },
        }
    }
}

function createRecordingGamesRepository(): {
    repository: GamesRepository
    queries: Array<{ sql: string; parameters: readonly unknown[] }>
} {
    const driver = new RecordingDriver()
    const db = new Kysely<Database>({
        dialect: {
            createAdapter: () => new PostgresAdapter(),
            createDriver: () => driver,
            createIntrospector: (instance) => new PostgresIntrospector(instance),
            createQueryCompiler: () => new PostgresQueryCompiler(),
        },
    })

    const repository = new GamesRepository(db, {} as AlternativeNamesRepository)

    return { repository, queries: driver.queries }
}

describe('Games search disabled filtering', () => {
    describe('GamesRepository.findByName', () => {
        it.each([
            ['omitted options', undefined],
            ['showDisabled: undefined', { showDisabled: undefined }],
            ['showDisabled: false', { showDisabled: false }],
        ])(
            'filters both items and count queries to games.enabled = true for %s',
            async (_label, options) => {
                const { repository, queries } = createRecordingGamesRepository()

                await repository.findByName('zelda', options)

                expect(queries).toHaveLength(2)
                for (const query of queries) {
                    const match = query.sql.match(/"games"\."enabled" = \$(\d+)/)
                    expect(match).not.toBeNull()
                    const paramIndex = Number(match![1]) - 1
                    expect(query.parameters[paramIndex]).toBe(true)
                }
            },
        )

        it('does not filter games.enabled when showDisabled is true', async () => {
            const { repository, queries } = createRecordingGamesRepository()

            await repository.findByName('zelda', { showDisabled: true })

            expect(queries).toHaveLength(2)
            for (const query of queries) {
                expect(query.sql).not.toContain('"games"."enabled"')
            }
        })
    })

    describe('GamesController.getAll through exceptionPipe', () => {
        const createController = () => {
            const findByName = vi.fn().mockResolvedValue([[], 0])
            const gamesService = { findByName } as unknown as GamesService
            const controller = new GamesController(
                gamesService,
                {} as IgdbService,
                {} as GamesRepository,
                {} as TaxonomiesRepository,
                {} as IgdbHttpService,
            )

            return { controller, findByName }
        }

        const user = { id: 7 } as User
        const request = { user } as unknown as Request

        it('passes showDisabled: false when showDisabled is omitted from query params', async () => {
            const { controller, findByName } = createController()
            const transformed = (await exceptionPipe.transform(
                { query: '', sortBy: 'count_user_desc', limit: '25' },
                { type: 'query', metatype: GamesSearchDto },
            )) as GamesSearchDto

            await controller.getAll(transformed, request)

            expect(findByName).toHaveBeenCalledWith(
                '',
                expect.objectContaining({
                    showDisabled: false,
                    onlyShowWithoutMusics: false,
                    nsfw: false,
                    currentUserId: 7,
                }),
            )
            expect(findByName.mock.calls[0]?.[1]).not.toHaveProperty('filterByUser')
        })

        it('passes showDisabled: false when showDisabled is string "false"', async () => {
            const { controller, findByName } = createController()
            const transformed = (await exceptionPipe.transform(
                { query: 'mario', sortBy: 'name_asc', showDisabled: 'false' },
                { type: 'query', metatype: GamesSearchDto },
            )) as GamesSearchDto

            await controller.getAll(transformed, request)

            expect(findByName).toHaveBeenCalledWith(
                'mario',
                expect.objectContaining({
                    showDisabled: false,
                }),
            )
        })

        it('passes showDisabled: true when showDisabled is string "true"', async () => {
            const { controller, findByName } = createController()
            const transformed = (await exceptionPipe.transform(
                { query: 'mario', sortBy: 'name_asc', showDisabled: 'true' },
                { type: 'query', metatype: GamesSearchDto },
            )) as GamesSearchDto

            await controller.getAll(transformed, request)

            expect(findByName).toHaveBeenCalledWith(
                'mario',
                expect.objectContaining({
                    showDisabled: true,
                }),
            )
        })

        it('normalizes "false" string flags for filterByUser, onlyShowWithoutMusics, and nsfw', async () => {
            const { controller, findByName } = createController()
            const transformed = (await exceptionPipe.transform(
                {
                    query: '',
                    sortBy: 'name_asc',
                    filterByUser: 'false',
                    onlyShowWithoutMusics: 'false',
                    nsfw: 'false',
                },
                { type: 'query', metatype: GamesSearchDto },
            )) as GamesSearchDto

            await controller.getAll(transformed, request)

            expect(findByName).toHaveBeenCalledWith(
                '',
                expect.objectContaining({
                    showDisabled: false,
                    onlyShowWithoutMusics: false,
                    nsfw: false,
                    currentUserId: 7,
                }),
            )
            expect(findByName.mock.calls[0]?.[1]).not.toHaveProperty('filterByUser')
        })
    })
})
