import { RedisClientType } from 'redis'

import { StorageService } from '../../storage/storage.interface'
import { CUSTOM_LOBBY_TTL_SECONDS, PUBLIC_LOBBY_CODES } from './lobby-redis.keys'
import {
    LobbyDifficulties,
    LobbyGameModes,
    LobbyHintMode,
    LobbyStatuses,
    LobbyUserRole,
    RedisLobby,
    RedisLobbyMusic,
    RedisLobbyUser,
} from './lobby-redis.types'
import { LobbyStateRepository } from './lobby-state.repository'

interface StoredString {
    value: string
    expiresAt: number | null
}

function createInMemoryRedisMock() {
    const strings = new Map<string, StoredString>()
    const hashes = new Map<string, Map<string, string>>()
    const sets = new Map<string, Set<string>>()
    const lists = new Map<string, string[]>()

    const isExpired = (entry: StoredString | undefined): boolean => {
        return entry !== undefined && entry.expiresAt !== null && entry.expiresAt <= Date.now()
    }

    const getStringEntry = (key: string): StoredString | undefined => {
        const entry = strings.get(key)
        if (!entry) return undefined
        if (isExpired(entry)) {
            strings.delete(key)
            return undefined
        }
        return entry
    }

    const client = {
        get: vi.fn(async (key: string) => {
            return getStringEntry(key)?.value ?? null
        }),
        mGet: vi.fn(async (keys: string[]) => {
            return keys.map((key) => getStringEntry(key)?.value ?? null)
        }),
        exists: vi.fn(async (key: string) => {
            if (getStringEntry(key)) return 1
            if (hashes.has(key) || sets.has(key) || lists.has(key)) return 1
            return 0
        }),
        set: vi.fn(
            async (
                key: string,
                value: string,
                opts?: { NX?: boolean; EX?: number; PX?: number },
            ) => {
                if (opts?.NX && getStringEntry(key) !== undefined) {
                    return null
                }
                let expiresAt: number | null = null
                if (opts?.EX !== undefined) {
                    expiresAt = Date.now() + opts.EX * 1000
                } else if (opts?.PX !== undefined) {
                    expiresAt = Date.now() + opts.PX
                }
                strings.set(key, { value, expiresAt })
                return 'OK'
            },
        ),
        expire: vi.fn(async (key: string, seconds: number) => {
            const entry = getStringEntry(key)
            if (entry) {
                entry.expiresAt = Date.now() + seconds * 1000
                return 1
            }
            return hashes.has(key) || sets.has(key) || lists.has(key) ? 1 : 0
        }),
        del: vi.fn(async (keys: string | string[]) => {
            const arr = Array.isArray(keys) ? keys : [keys]
            let count = 0
            for (const key of arr) {
                if (strings.delete(key)) count++
                if (hashes.delete(key)) count++
                if (sets.delete(key)) count++
                if (lists.delete(key)) count++
            }
            return count
        }),
        sAdd: vi.fn(async (key: string, member: string) => {
            const set = sets.get(key) ?? new Set<string>()
            const before = set.size
            set.add(member)
            sets.set(key, set)
            return set.size - before
        }),
        sRem: vi.fn(async (key: string, members: string | string[]) => {
            const set = sets.get(key)
            if (!set) return 0
            const arr = Array.isArray(members) ? members : [members]
            let removed = 0
            for (const m of arr) {
                if (set.delete(m)) removed++
            }
            return removed
        }),
        sMembers: vi.fn(async (key: string) => {
            return [...(sets.get(key) ?? new Set<string>())]
        }),
        hSet: vi.fn(
            async (key: string, fieldOrMap: string | Record<string, string>, value?: string) => {
                const hash = hashes.get(key) ?? new Map<string, string>()
                let added = 0
                if (typeof fieldOrMap === 'string') {
                    if (!hash.has(fieldOrMap)) added++
                    hash.set(fieldOrMap, value ?? '')
                } else {
                    for (const [f, v] of Object.entries(fieldOrMap)) {
                        if (!hash.has(f)) added++
                        hash.set(f, v)
                    }
                }
                hashes.set(key, hash)
                return added
            },
        ),
        hGet: vi.fn(async (key: string, field: string) => {
            return hashes.get(key)?.get(field) ?? null
        }),
        hGetAll: vi.fn(async (key: string) => {
            const hash = hashes.get(key)
            if (!hash) return {}
            return Object.fromEntries(hash.entries())
        }),
        hDel: vi.fn(async (key: string, fields: string | string[]) => {
            const hash = hashes.get(key)
            if (!hash) return 0
            const arr = Array.isArray(fields) ? fields : [fields]
            let removed = 0
            for (const f of arr) {
                if (hash.delete(f)) removed++
            }
            return removed
        }),
        hLen: vi.fn(async (key: string) => {
            return hashes.get(key)?.size ?? 0
        }),
        lPush: vi.fn(async (key: string, val: string) => {
            const list = lists.get(key) ?? []
            list.unshift(val)
            lists.set(key, list)
            return list.length
        }),
        rPush: vi.fn(async (key: string, val: string) => {
            const list = lists.get(key) ?? []
            list.push(val)
            lists.set(key, list)
            return list.length
        }),
        lTrim: vi.fn(async (key: string, start: number, stop: number) => {
            const list = lists.get(key) ?? []
            lists.set(key, list.slice(start, stop + 1))
            return 'OK'
        }),
        lRange: vi.fn(async (key: string, start: number, stop: number) => {
            const list = lists.get(key) ?? []
            return stop === -1 ? list.slice(start) : list.slice(start, stop + 1)
        }),
        eval: vi.fn(async (script: string, opts: { keys: string[]; arguments: string[] }) => {
            const { keys, arguments: args } = opts
            // UPDATE_LOBBY_CAS_SCRIPT
            if (script.includes("redis.call('PTTL'")) {
                const entry = getStringEntry(keys[0]!)
                if (!entry) return -1
                const parsed = JSON.parse(entry.value) as { rev?: number }
                if ((parsed.rev ?? 0) !== Number(args[0])) return 0
                strings.set(keys[0]!, { value: args[1]!, expiresAt: entry.expiresAt })
                return 1
            }
            // UPDATE_USER_CAS_SCRIPT
            if (script.includes("redis.call('HGET'")) {
                const hash = hashes.get(keys[0]!)
                const raw = hash?.get(args[0]!)
                if (!raw) return -1
                const parsed = JSON.parse(raw) as { rev?: number }
                if ((parsed.rev ?? 0) !== Number(args[1])) return 0
                hash!.set(args[0]!, args[2]!)
                return 1
            }
            // REMOVE_USER_SCRIPT
            if (script.includes("redis.call('HDEL'")) {
                hashes.get(keys[0]!)?.delete(args[0]!)
                if (getStringEntry(keys[1]!)?.value === args[1]) {
                    strings.delete(keys[1]!)
                }
                return 1
            }
            // CLEAR_USER_POINTER_SCRIPT / RELEASE_LOCK_SCRIPT
            if (script.includes("redis.call('GET', KEYS[1]) == ARGV[1]")) {
                if (getStringEntry(keys[0]!)?.value === args[0]) {
                    strings.delete(keys[0]!)
                    return 1
                }
                return 0
            }
            throw new Error(`Unexpected Lua script in mock: ${script}`)
        }),
    }

    return {
        client: client as unknown as RedisClientType,
        mock: client,
        strings,
        hashes,
        sets,
        lists,
    }
}

function makeLobby(code = 'WXYZ', custom = true): RedisLobby {
    return {
        code,
        sessionId: 4242,
        name: 'Test Lobby',
        password: null,
        status: LobbyStatuses.Waiting,
        guessTime: 20,
        musicNumber: custom ? 5 : -1,
        allowDuplicates: false,
        playMusicOnAnswerReveal: true,
        customDifficulty: false,
        minDifficulty: 0,
        maxDifficulty: 100,
        allowContributeToMissingData: true,
        showCorrectAnswersDuringGuessTime: false,
        custom,
        loopsWithNoUsers: 0,
        playedMusics: 5,
        difficulty: [LobbyDifficulties.Easy],
        gameMode: LobbyGameModes.Standard,
        premium: false,
        filterByYear: false,
        filterMinYear: 0,
        filterMaxYear: 0,
        allowCollectionAnswer: false,
        limitAllCollectionsTo: 0,
        allowVoteSkipGuessing: true,
        allowVoteSkipAnswerReveal: true,
        voteSkip: 0,
        isPaused: false,
        pausedJobName: null,
        pausedJobRemainingDelay: null,
        pausedJobData: null,
        activeJobId: null,
        gameSeq: 0,
        hintMode: LobbyHintMode.Allowed,
        currentLobbyMusicPosition: null,
        collectionFilters: [],
        genreFilters: [],
        themeFilters: [],
        bannedUserIds: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        rev: 1,
    }
}

function makeUser(lobbyCode: string, userId: number, username = `u${userId}`): RedisLobbyUser {
    return {
        userId,
        lobbyCode,
        username,
        premium: false,
        role: LobbyUserRole.Player,
        points: 0,
        musicGuessedRight: 0,
        disconnected: false,
        toDisconnect: false,
        isReconnecting: false,
        status: null,
        answer: null,
        correctAnswer: null,
        tries: 0,
        playedTheGame: null,
        hintMode: false,
        keepHintMode: false,
        lastAnswerAt: null,
        voteSkip: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        rev: 0,
    }
}

function makeMusic(
    lobbyCode: string,
    position: number,
    loaded: boolean,
    clipPath: string | null,
): RedisLobbyMusic {
    return {
        position,
        lobbyCode,
        gameToMusicId: 100 + position,
        gameId: 200 + position,
        musicFilePath: `musics/${position}.mp3`,
        startAt: 0,
        endAt: 20,
        loaded,
        clipPath,
        contributeToMissingData: false,
        musicStartedPlayingAt: null,
        musicFinishPlayingAt: null,
        acceptedAnswers: ['Game'],
        acceptedCollectionAnswers: [],
        hintModeGameNames: ['Game', 'B', 'C', 'D'],
        revealData: {
            contributeToMissingData: false,
            startVideoAt: 0,
            video: null,
            screenshots: [],
            gameToMusic: {
                title: null,
                artist: null,
                music: { title: 'Track', artist: 'Artist' },
                game: { name: 'Game', slug: 'game', cover: null, platforms: [] },
            },
        },
    }
}

describe('LobbyStateRepository', () => {
    it('onModuleInit seeds the 4 public lobbies and syncs static config without overwriting live state', async () => {
        const redis = createInMemoryRedisMock()
        const storage = { deleteObject: vi.fn() } as unknown as StorageService
        const repo = new LobbyStateRepository(redis.client, storage)

        await repo.onModuleInit()

        const lobbies = await repo.getAllLobbies()
        expect(lobbies.map((l) => l.code).sort()).toEqual([...PUBLIC_LOBBY_CODES].sort())
        for (const code of PUBLIC_LOBBY_CODES) {
            expect(redis.strings.get(`lobby:${code}`)?.expiresAt).toBeNull()
            const lobby = lobbies.find((l) => l.code === code)
            expect(lobby?.allowContributeToMissingData).toBe(false)
        }

        const initialEasy = await repo.getLobby('EASY')
        await repo.updateLobby('EASY', (current) => ({
            ...current,
            status: LobbyStatuses.PlayingMusic,
            gameSeq: 3,
            allowContributeToMissingData: true,
        }))
        await repo.ensurePublicLobbies()

        const easy = await repo.getLobby('EASY')
        expect(easy?.allowContributeToMissingData).toBe(false)
        expect(easy?.status).toBe(LobbyStatuses.PlayingMusic)
        expect(easy?.sessionId).toBe(initialEasy?.sessionId)
        expect(easy?.gameSeq).toBe(3)

        const revBeforeNoop = easy?.rev
        await repo.ensurePublicLobbies()
        const easyAfterNoop = await repo.getLobby('EASY')
        expect(easyAfterNoop?.rev).toBe(revBeforeNoop)
    })

    it('updateLobby performs Lua CAS retries on contention and preserves TTL', async () => {
        const redis = createInMemoryRedisMock()
        const storage = { deleteObject: vi.fn() } as unknown as StorageService
        const repo = new LobbyStateRepository(redis.client, storage)

        await repo.createLobby(makeLobby('ABCD', true))
        const initialExpiry = redis.strings.get('lobby:ABCD')?.expiresAt
        expect(initialExpiry).not.toBeNull()
        expect(redis.mock.set).toHaveBeenCalledWith('lobby:ABCD', expect.any(String), {
            EX: CUSTOM_LOBBY_TTL_SECONDS,
        })

        // Simulate concurrent writer bumping rev once during first updater call
        let injectedRace = false
        const updated = await repo.updateLobby('ABCD', (current) => {
            if (!injectedRace) {
                injectedRace = true
                const raw = redis.strings.get('lobby:ABCD')!
                const parsed = JSON.parse(raw.value) as RedisLobby
                redis.strings.set('lobby:ABCD', {
                    ...raw,
                    value: JSON.stringify({ ...parsed, rev: parsed.rev + 1, premium: true }),
                })
            }
            return { ...current, voteSkip: current.voteSkip + 1 }
        })

        expect(updated?.premium).toBe(true)
        expect(updated?.voteSkip).toBe(1)
        expect(updated?.rev).toBe(3)
        expect(redis.strings.get('lobby:ABCD')?.expiresAt).toBe(initialExpiry)
        expect(await repo.updateLobby('MISSING', (l) => l)).toBeNull()
    })

    it('withVoteSkipLock enforces mutual exclusion and checks lock token on release', async () => {
        const redis = createInMemoryRedisMock()
        const storage = { deleteObject: vi.fn() } as unknown as StorageService
        const repo = new LobbyStateRepository(redis.client, storage)

        let concurrentAttemptResult: { acquired: boolean } | undefined
        const firstResult = await repo.withVoteSkipLock('ABCD', async () => {
            concurrentAttemptResult = await repo.withVoteSkipLock('ABCD', async () => 'second')
            return 'first'
        })

        expect(firstResult).toEqual({ acquired: true, result: 'first' })
        expect(concurrentAttemptResult).toEqual({ acquired: false })

        // Lock was released cleanly so another acquisition succeeds
        const afterRelease = await repo.withVoteSkipLock('ABCD', async () => 'third')
        expect(afterRelease).toEqual({ acquired: true, result: 'third' })
    })

    it('removeUser deletes lobby:user:{id} only if it still points to that lobby', async () => {
        const redis = createInMemoryRedisMock()
        const storage = { deleteObject: vi.fn() } as unknown as StorageService
        const repo = new LobbyStateRepository(redis.client, storage)

        await repo.createLobby(makeLobby('LOB1', true))
        await repo.createLobby(makeLobby('LOB2', true))
        await repo.saveUser(makeUser('LOB1', 7), true)
        await repo.saveUser(makeUser('LOB2', 7), true)

        // Removing stale LOB1 user must NOT clear reverse pointer now pointing to LOB2
        await repo.removeUser('LOB1', 7)
        expect(await repo.getUserLobbyCode(7)).toBe('LOB2')
        expect(await repo.getUser('LOB1', 7)).toBeNull()
        expect(await repo.getUser('LOB2', 7)).not.toBeNull()

        // Removing LOB2 user clears the reverse pointer
        await repo.removeUser('LOB2', 7)
        expect(await repo.getUserLobbyCode(7)).toBeNull()
    })

    it('getLatestLoadedMusic returns highest loaded position even when higher positions are unloaded', async () => {
        const redis = createInMemoryRedisMock()
        const storage = { deleteObject: vi.fn() } as unknown as StorageService
        const repo = new LobbyStateRepository(redis.client, storage)

        await repo.saveMusics(
            'ABCD',
            [
                makeMusic('ABCD', 1, true, 'c1.mp3'),
                makeMusic('ABCD', 2, true, 'c2.mp3'),
                makeMusic('ABCD', 3, false, null),
            ],
            true,
        )

        const latest = await repo.getLatestLoadedMusic('ABCD')
        expect(latest?.position).toBe(2)
        expect(latest?.clipPath).toBe('c2.mp3')
    })

    it('pruneOldMusics removes older rounds and deleteClips ignores 404 errors', async () => {
        const redis = createInMemoryRedisMock()
        const deleteObject = vi.fn(async (key: string) => {
            if (key === 'missing.mp3') {
                const err = Object.assign(new Error('Not Found'), { code: 404 })
                throw err
            }
        })
        const repo = new LobbyStateRepository(redis.client, {
            deleteObject,
        } as unknown as StorageService)

        await repo.appendMusic('EASY', makeMusic('EASY', 1, true, 'old1.mp3'), false)
        await repo.appendMusic('EASY', makeMusic('EASY', 2, true, 'missing.mp3'), false)
        await repo.appendMusic('EASY', makeMusic('EASY', 3, true, 'keep.mp3'), false)

        const pruned = await repo.pruneOldMusics('EASY', 3)
        expect(pruned.sort()).toEqual(['missing.mp3', 'old1.mp3'])
        expect(await repo.countMusics('EASY')).toBe(1)

        await expect(repo.deleteClips([...pruned, 'old1.mp3'])).resolves.toBeUndefined()
        expect(deleteObject).toHaveBeenCalledTimes(2)
    })
})
