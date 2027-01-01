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
import { GameSearchSortBy, GamesSearchDto } from './dto/games-search.dto'
import { GamesController } from './games.controller'
import type { IgdbHttpService } from './http/igdb.http.service'
import type { AlternativeNamesRepository } from './repositories/alternative-names.repository'
import { GamesRepository } from './repositories/games.repository'
import { TaxonomiesRepository } from './repositories/taxonomies.repository'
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

function createRecordingDb(): {
    db: Kysely<Database>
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

    return { db, queries: driver.queries }
}

function createRecordingGamesRepository(): {
    repository: GamesRepository
    queries: Array<{ sql: string; parameters: readonly unknown[] }>
} {
    const { db, queries } = createRecordingDb()
    const repository = new GamesRepository(db, {} as AlternativeNamesRepository)

    return { repository, queries }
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

describe('Games and taxonomy unaccent search', () => {
    describe('GamesRepository.findByName', () => {
        it('matches games.name and enabled alternative names via immutable_unaccent', async () => {
            const { repository, queries } = createRecordingGamesRepository()

            await repository.findByName('pokemon')

            expect(queries).toHaveLength(2)
            for (const query of queries) {
                const gameMatch = query.sql.match(
                    /lower\(public\.immutable_unaccent\(games\.name\)\) LIKE lower\(public\.immutable_unaccent\(\$(\d+)\)\)/,
                )
                const altMatch = query.sql.match(
                    /lower\(public\.immutable_unaccent\(an\.name\)\) LIKE lower\(public\.immutable_unaccent\(\$(\d+)\)\)/,
                )
                expect(gameMatch).not.toBeNull()
                expect(altMatch).not.toBeNull()
                expect(query.parameters[Number(gameMatch![1]) - 1]).toBe('%pokemon%')
                expect(query.parameters[Number(altMatch![1]) - 1]).toBe('%pokemon%')
            }
        })

        it('escapes LIKE wildcards and backslashes in the search query', async () => {
            const { repository, queries } = createRecordingGamesRepository()

            await repository.findByName('100%_test\\x')

            expect(queries).toHaveLength(2)
            for (const query of queries) {
                const gameMatch = query.sql.match(
                    /lower\(public\.immutable_unaccent\(games\.name\)\) LIKE lower\(public\.immutable_unaccent\(\$(\d+)\)\)/,
                )
                expect(gameMatch).not.toBeNull()
                expect(query.parameters[Number(gameMatch![1]) - 1]).toBe('%100\\%\\_test\\\\x%')
            }
        })

        it('omits the LIKE filter when the search query is whitespace-only', async () => {
            const { repository, queries } = createRecordingGamesRepository()

            await repository.findByName('   ')

            expect(queries).toHaveLength(2)
            for (const query of queries) {
                expect(query.sql).not.toContain('immutable_unaccent')
                expect(query.sql).not.toContain('LIKE')
            }
        })
    })

    describe('TaxonomiesRepository search methods', () => {
        it.each([
            ['searchCollections', 'collections'] as const,
            ['searchGenres', 'genres'] as const,
            ['searchThemes', 'themes'] as const,
        ])('%s uses immutable_unaccent and escapes LIKE wildcards', async (method, table) => {
            const { db, queries } = createRecordingDb()
            const repository = new TaxonomiesRepository(db)

            await repository[method]('pokemon')
            await repository[method]('100%_test\\x')
            await repository[method]('   ')

            expect(queries).toHaveLength(3)

            expect(queries[0]?.sql).toContain(`from "${table}"`)
            expect(queries[0]?.sql).toContain(
                'lower(public.immutable_unaccent(name)) LIKE lower(public.immutable_unaccent($1))',
            )
            expect(queries[0]?.parameters).toEqual(['%pokemon%'])

            expect(queries[1]?.parameters).toEqual(['%100\\%\\_test\\\\x%'])

            expect(queries[2]?.sql).toContain(`from "${table}"`)
            expect(queries[2]?.sql).not.toContain('immutable_unaccent')
            expect(queries[2]?.sql).not.toContain('where')
        })
    })
})

describe('GamesRepository.findByName word-boundary ranking', () => {
    it('orders non-empty searches by word-boundary match tier before sortBy', async () => {
        const { repository, queries } = createRecordingGamesRepository()

        await repository.findByName('rio', { sortBy: GameSearchSortBy.CountUsersDesc })

        expect(queries).toHaveLength(2)
        const [itemsQuery, countQuery] = queries

        expect(itemsQuery?.sql).toContain('order by CASE')
        expect(itemsQuery?.sql).toContain('regexp_replace(lower(public.immutable_unaccent(')
        expect(itemsQuery?.sql).toContain("'(^|[^[:alnum:]])'")
        expect(itemsQuery?.sql).toContain("'([^[:alnum:]]|$)'")
        expect(itemsQuery?.sql).toContain('FROM game_alternative_names an')
        expect(itemsQuery?.sql).toMatch(
            /order by CASE[\s\S]*END asc, "games"\."player_count" desc, "games"\."name" asc/,
        )
        expect(itemsQuery?.parameters).toContain('[.^$*+?()\\[\\]{}|\\\\]')
        expect(itemsQuery?.parameters).toContain('\\\\\\&')

        expect(countQuery?.sql).not.toContain('CASE')
        expect(countQuery?.sql).not.toContain('order by')
    })

    it('keeps word-boundary tier ahead of NameAsc when query is non-empty', async () => {
        const { repository, queries } = createRecordingGamesRepository()

        await repository.findByName('rio', { sortBy: GameSearchSortBy.NameAsc })

        expect(queries).toHaveLength(2)
        expect(queries[0]?.sql).toMatch(/order by CASE[\s\S]*END asc, "games"\."name" asc/)
    })

    it.each(['', '   '])(
        'omits word-boundary CASE ordering when query is %j',
        async (blankQuery) => {
            const { repository, queries } = createRecordingGamesRepository()

            await repository.findByName(blankQuery, { sortBy: GameSearchSortBy.CountUsersDesc })

            expect(queries).toHaveLength(2)
            expect(queries[0]?.sql).not.toContain('CASE')
            expect(queries[0]?.sql).toContain(
                'order by "games"."player_count" desc, "games"."name" asc',
            )
        },
    )
})
