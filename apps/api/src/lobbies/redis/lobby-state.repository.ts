import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { RedisClientType } from 'redis'

import { CLIPS_STORAGE } from '../../storage/storage.constants'
import { StorageService } from '../../storage/storage.interface'
import {
    createPublicLobbyTemplates,
    CUSTOM_LOBBY_TTL_SECONDS,
    LOBBIES_CODES_KEY,
    lobbyChatKey,
    lobbyKey,
    lobbyMusicsKey,
    lobbyRecentMusicsKey,
    lobbyUsersKey,
    REPORT_CHAT_TTL_SECONDS,
    userLobbyKey,
    VOTE_SKIP_LOCK_TTL_MS,
    voteSkipLockKey,
} from './lobby-redis.keys'
import { RedisLobby, RedisLobbyMessage, RedisLobbyMusic, RedisLobbyUser } from './lobby-redis.types'

const UPDATE_LOBBY_CAS_SCRIPT = `
local raw = redis.call('GET', KEYS[1])
if not raw then return -1 end
local decoded = cjson.decode(raw)
local currentRev = tonumber(decoded.rev) or 0
if currentRev ~= tonumber(ARGV[1]) then return 0 end
local pttl = redis.call('PTTL', KEYS[1])
if pttl > 0 then
    redis.call('SET', KEYS[1], ARGV[2], 'PX', pttl)
elseif pttl == -1 then
    redis.call('SET', KEYS[1], ARGV[2])
else
    return -1
end
return 1
`

const UPDATE_USER_CAS_SCRIPT = `
local raw = redis.call('HGET', KEYS[1], ARGV[1])
if not raw then return -1 end
local decoded = cjson.decode(raw)
local currentRev = tonumber(decoded.rev) or 0
if currentRev ~= tonumber(ARGV[2]) then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[3])
return 1
`

const REMOVE_USER_SCRIPT = `
redis.call('HDEL', KEYS[1], ARGV[1])
if redis.call('GET', KEYS[2]) == ARGV[2] then
    redis.call('DEL', KEYS[2])
end
return 1
`

const CLEAR_USER_POINTER_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
    redis.call('DEL', KEYS[1])
    return 1
end
return 0
`

const RELEASE_LOCK_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
end
return 0
`

const MAX_CAS_ATTEMPTS = 5

/**
 * Extracts static configuration fields of a public lobby template so startup seeding
 * can keep config in sync without clobbering live game state.
 */
function pickPublicLobbyStaticFields(
    lobby: RedisLobby,
): Pick<
    RedisLobby,
    | 'name'
    | 'password'
    | 'guessTime'
    | 'musicNumber'
    | 'allowDuplicates'
    | 'playMusicOnAnswerReveal'
    | 'customDifficulty'
    | 'minDifficulty'
    | 'maxDifficulty'
    | 'allowContributeToMissingData'
    | 'showCorrectAnswersDuringGuessTime'
    | 'custom'
    | 'playedMusics'
    | 'difficulty'
    | 'gameMode'
    | 'filterByYear'
    | 'filterMinYear'
    | 'filterMaxYear'
    | 'allowCollectionAnswer'
    | 'limitAllCollectionsTo'
    | 'allowVoteSkipGuessing'
    | 'allowVoteSkipAnswerReveal'
    | 'hintMode'
    | 'collectionFilters'
    | 'genreFilters'
    | 'themeFilters'
> {
    return {
        name: lobby.name,
        password: lobby.password,
        guessTime: lobby.guessTime,
        musicNumber: lobby.musicNumber,
        allowDuplicates: lobby.allowDuplicates,
        playMusicOnAnswerReveal: lobby.playMusicOnAnswerReveal,
        customDifficulty: lobby.customDifficulty,
        minDifficulty: lobby.minDifficulty,
        maxDifficulty: lobby.maxDifficulty,
        allowContributeToMissingData: lobby.allowContributeToMissingData,
        showCorrectAnswersDuringGuessTime: lobby.showCorrectAnswersDuringGuessTime,
        custom: lobby.custom,
        playedMusics: lobby.playedMusics,
        difficulty: lobby.difficulty,
        gameMode: lobby.gameMode,
        filterByYear: lobby.filterByYear,
        filterMinYear: lobby.filterMinYear,
        filterMaxYear: lobby.filterMaxYear,
        allowCollectionAnswer: lobby.allowCollectionAnswer,
        limitAllCollectionsTo: lobby.limitAllCollectionsTo,
        allowVoteSkipGuessing: lobby.allowVoteSkipGuessing,
        allowVoteSkipAnswerReveal: lobby.allowVoteSkipAnswerReveal,
        hintMode: lobby.hintMode,
        collectionFilters: lobby.collectionFilters,
        genreFilters: lobby.genreFilters,
        themeFilters: lobby.themeFilters,
    }
}

@Injectable()
export class LobbyStateRepository implements OnModuleInit {
    private readonly logger = new Logger(LobbyStateRepository.name)

    constructor(
        @Inject('RedisClient') private readonly redisClient: RedisClientType,
        @Inject(CLIPS_STORAGE) private readonly clipsStorageService: StorageService,
    ) {}

    async onModuleInit(): Promise<void> {
        await this.ensurePublicLobbies()
    }

    async ensurePublicLobbies(): Promise<void> {
        const templates = createPublicLobbyTemplates()
        for (const template of templates) {
            const created = await this.redisClient.set(
                lobbyKey(template.code),
                JSON.stringify(template),
                {
                    NX: true,
                },
            )
            if (created === null) {
                const existing = await this.getLobby(template.code)
                if (existing !== null) {
                    const staticFields = pickPublicLobbyStaticFields(template)
                    if (
                        JSON.stringify(pickPublicLobbyStaticFields(existing)) !==
                        JSON.stringify(staticFields)
                    ) {
                        await this.updateLobby(template.code, (current) => ({
                            ...current,
                            ...staticFields,
                        }))
                    }
                }
            }
            await this.redisClient.sAdd(LOBBIES_CODES_KEY, template.code)
        }
    }

    async createLobby(lobby: RedisLobby): Promise<void> {
        const key = lobbyKey(lobby.code)
        const serialized = JSON.stringify(lobby)
        if (lobby.custom) {
            await this.redisClient.set(key, serialized, { EX: CUSTOM_LOBBY_TTL_SECONDS })
        } else {
            await this.redisClient.set(key, serialized)
        }
        await this.redisClient.sAdd(LOBBIES_CODES_KEY, lobby.code)
    }

    async getLobby(code: string): Promise<RedisLobby | null> {
        const raw = await this.redisClient.get(lobbyKey(code))
        if (!raw) {
            return null
        }
        return JSON.parse(raw) as RedisLobby
    }

    async lobbyExists(code: string): Promise<boolean> {
        return (await this.redisClient.exists(lobbyKey(code))) > 0
    }

    async getAllLobbies(): Promise<RedisLobby[]> {
        const codes = await this.redisClient.sMembers(LOBBIES_CODES_KEY)
        if (codes.length === 0) {
            return []
        }

        const raws = await this.redisClient.mGet(codes.map((code) => lobbyKey(code)))
        const lobbies: RedisLobby[] = []
        const staleCodes: string[] = []

        codes.forEach((code, index) => {
            const raw = raws[index]
            if (raw) {
                lobbies.push(JSON.parse(raw) as RedisLobby)
            } else {
                staleCodes.push(code)
            }
        })

        if (staleCodes.length > 0) {
            await this.redisClient.sRem(LOBBIES_CODES_KEY, staleCodes)
        }

        return lobbies
    }

    async updateLobby(
        code: string,
        updater: (lobby: RedisLobby) => RedisLobby,
        maxAttempts = MAX_CAS_ATTEMPTS,
    ): Promise<RedisLobby | null> {
        const key = lobbyKey(code)

        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
            const raw = await this.redisClient.get(key)
            if (!raw) {
                return null
            }
            const current = JSON.parse(raw) as RedisLobby
            const currentRev = current.rev ?? 0
            const next: RedisLobby = {
                ...updater(current),
                rev: currentRev + 1,
                updatedAt: new Date().toISOString(),
            }

            const outcome = Number(
                await this.redisClient.eval(UPDATE_LOBBY_CAS_SCRIPT, {
                    keys: [key],
                    arguments: [String(currentRev), JSON.stringify(next)],
                }),
            )

            if (outcome === -1) {
                return null
            }
            if (outcome === 1) {
                return next
            }
        }

        throw new Error(`updateLobby: exceeded ${maxAttempts} CAS attempts for lobby "${code}"`)
    }

    async deleteLobby(
        code: string,
    ): Promise<{ clipPaths: string[]; sessionId: number | null; userIds: number[] }> {
        const [lobby, users, musics] = await Promise.all([
            this.getLobby(code),
            this.getUsers(code),
            this.getAllMusics(code),
        ])

        const clipPaths = musics
            .map((music) => music.clipPath)
            .filter((path): path is string => Boolean(path))
        const userIds = users.map((user) => user.userId)

        for (const userId of userIds) {
            await this.redisClient.eval(CLEAR_USER_POINTER_SCRIPT, {
                keys: [userLobbyKey(userId)],
                arguments: [code],
            })
        }

        const keysToDelete = [
            lobbyKey(code),
            lobbyUsersKey(code),
            lobbyMusicsKey(code),
            lobbyRecentMusicsKey(code),
        ]
        if (keysToDelete.length > 0) {
            await this.redisClient.del(keysToDelete)
        }
        await this.redisClient.sRem(LOBBIES_CODES_KEY, code)

        return {
            clipPaths,
            sessionId: lobby?.sessionId ?? null,
            userIds,
        }
    }

    async withVoteSkipLock<T>(
        code: string,
        fn: () => Promise<T>,
    ): Promise<{ acquired: boolean; result?: T }> {
        const lockKey = voteSkipLockKey(code)
        const token = randomUUID()
        const acquired = await this.redisClient.set(lockKey, token, {
            NX: true,
            PX: VOTE_SKIP_LOCK_TTL_MS,
        })
        if (!acquired) {
            return { acquired: false }
        }

        try {
            const result = await fn()
            return { acquired: true, result }
        } finally {
            await this.redisClient.eval(RELEASE_LOCK_SCRIPT, {
                keys: [lockKey],
                arguments: [token],
            })
        }
    }

    async getUserLobbyCode(userId: number): Promise<string | null> {
        return this.redisClient.get(userLobbyKey(userId))
    }

    async getUser(code: string, userId: number): Promise<RedisLobbyUser | null> {
        const raw = await this.redisClient.hGet(lobbyUsersKey(code), String(userId))
        if (!raw) {
            return null
        }
        return JSON.parse(raw) as RedisLobbyUser
    }

    async getUserByUserId(userId: number): Promise<RedisLobbyUser | null> {
        const code = await this.getUserLobbyCode(userId)
        if (!code) {
            return null
        }
        const lobbyUser = await this.getUser(code, userId)
        if (!lobbyUser) {
            await this.redisClient.eval(CLEAR_USER_POINTER_SCRIPT, {
                keys: [userLobbyKey(userId)],
                arguments: [code],
            })
            return null
        }
        return lobbyUser
    }

    async getUserByUsername(username: string, lobbyCode?: string): Promise<RedisLobbyUser | null> {
        if (lobbyCode) {
            const users = await this.getUsers(lobbyCode)
            return users.find((user) => user.username === username) ?? null
        }

        const lobbies = await this.getAllLobbies()
        for (const lobby of lobbies) {
            const users = await this.getUsers(lobby.code)
            const found = users.find((user) => user.username === username)
            if (found) {
                return found
            }
        }
        return null
    }

    async getUsers(code: string): Promise<RedisLobbyUser[]> {
        const entries = await this.redisClient.hGetAll(lobbyUsersKey(code))
        return Object.values(entries)
            .map((raw) => JSON.parse(raw) as RedisLobbyUser)
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.userId - b.userId)
    }

    async countUsers(code: string): Promise<number> {
        return this.redisClient.hLen(lobbyUsersKey(code))
    }

    async saveUser(user: RedisLobbyUser, isCustomLobby = true): Promise<RedisLobbyUser> {
        const next: RedisLobbyUser = {
            ...user,
            rev: (user.rev ?? 0) + 1,
            updatedAt: new Date().toISOString(),
        }
        const usersKey = lobbyUsersKey(user.lobbyCode)
        await this.redisClient.hSet(usersKey, String(user.userId), JSON.stringify(next))
        if (isCustomLobby) {
            await Promise.all([
                this.redisClient.set(userLobbyKey(user.userId), user.lobbyCode, {
                    EX: CUSTOM_LOBBY_TTL_SECONDS,
                }),
                this.redisClient.expire(usersKey, CUSTOM_LOBBY_TTL_SECONDS),
            ])
        } else {
            await this.redisClient.set(userLobbyKey(user.userId), user.lobbyCode)
        }
        return next
    }

    async updateUser(
        code: string,
        userId: number,
        patchOrUpdater: Partial<RedisLobbyUser> | ((user: RedisLobbyUser) => RedisLobbyUser),
        maxAttempts = MAX_CAS_ATTEMPTS,
    ): Promise<RedisLobbyUser | null> {
        const usersKey = lobbyUsersKey(code)
        const field = String(userId)

        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
            const raw = await this.redisClient.hGet(usersKey, field)
            if (!raw) {
                return null
            }
            const current = JSON.parse(raw) as RedisLobbyUser
            const currentRev = current.rev ?? 0
            const base =
                typeof patchOrUpdater === 'function'
                    ? patchOrUpdater(current)
                    : { ...current, ...patchOrUpdater }
            const next: RedisLobbyUser = {
                ...base,
                rev: currentRev + 1,
                updatedAt: new Date().toISOString(),
            }

            const outcome = Number(
                await this.redisClient.eval(UPDATE_USER_CAS_SCRIPT, {
                    keys: [usersKey],
                    arguments: [field, String(currentRev), JSON.stringify(next)],
                }),
            )

            if (outcome === -1) {
                return null
            }
            if (outcome === 1) {
                return next
            }
        }

        throw new Error(
            `updateUser: exceeded ${maxAttempts} CAS attempts for user ${userId} in lobby "${code}"`,
        )
    }

    async updateAllUsers(
        code: string,
        mapper: (user: RedisLobbyUser) => RedisLobbyUser | null,
    ): Promise<RedisLobbyUser[]> {
        const users = await this.getUsers(code)
        const updatedUsers: RedisLobbyUser[] = []
        for (const user of users) {
            const mapped = mapper(user)
            if (mapped === null) {
                continue
            }
            const saved = await this.updateUser(code, user.userId, () => mapped)
            if (saved) {
                updatedUsers.push(saved)
            }
        }
        return updatedUsers
    }

    async removeUser(code: string, userId: number): Promise<void> {
        await this.redisClient.eval(REMOVE_USER_SCRIPT, {
            keys: [lobbyUsersKey(code), userLobbyKey(userId)],
            arguments: [String(userId), code],
        })
    }

    async clearUsers(code: string): Promise<void> {
        const users = await this.getUsers(code)
        for (const user of users) {
            await this.redisClient.eval(CLEAR_USER_POINTER_SCRIPT, {
                keys: [userLobbyKey(user.userId)],
                arguments: [code],
            })
        }
        await this.redisClient.del(lobbyUsersKey(code))
    }

    async saveMusics(code: string, musics: RedisLobbyMusic[], isCustomLobby = true): Promise<void> {
        const key = lobbyMusicsKey(code)
        await this.redisClient.del(key)
        if (musics.length === 0) {
            return
        }
        const mapping: Record<string, string> = {}
        for (const music of musics) {
            mapping[String(music.position)] = JSON.stringify(music)
        }
        await this.redisClient.hSet(key, mapping)
        if (isCustomLobby) {
            await this.redisClient.expire(key, CUSTOM_LOBBY_TTL_SECONDS)
        }
    }

    async appendMusic(code: string, music: RedisLobbyMusic, isCustomLobby = false): Promise<void> {
        const musicsKey = lobbyMusicsKey(code)
        const recentKey = lobbyRecentMusicsKey(code)
        await this.redisClient.hSet(musicsKey, String(music.position), JSON.stringify(music))
        await this.redisClient.lPush(recentKey, String(music.gameToMusicId))
        await this.redisClient.lTrim(recentKey, 0, 99)
        if (isCustomLobby) {
            await Promise.all([
                this.redisClient.expire(musicsKey, CUSTOM_LOBBY_TTL_SECONDS),
                this.redisClient.expire(recentKey, CUSTOM_LOBBY_TTL_SECONDS),
            ])
        }
    }

    async getMusic(code: string, position: number): Promise<RedisLobbyMusic | null> {
        const raw = await this.redisClient.hGet(lobbyMusicsKey(code), String(position))
        if (!raw) {
            return null
        }
        return JSON.parse(raw) as RedisLobbyMusic
    }

    async getAllMusics(code: string): Promise<RedisLobbyMusic[]> {
        const entries = await this.redisClient.hGetAll(lobbyMusicsKey(code))
        return Object.values(entries)
            .map((raw) => JSON.parse(raw) as RedisLobbyMusic)
            .sort((a, b) => a.position - b.position)
    }

    async countMusics(code: string): Promise<number> {
        return this.redisClient.hLen(lobbyMusicsKey(code))
    }

    async getLatestLoadedMusic(code: string): Promise<RedisLobbyMusic | null> {
        const musics = await this.getAllMusics(code)
        let latest: RedisLobbyMusic | null = null
        for (const music of musics) {
            if (music.loaded && (latest === null || music.position > latest.position)) {
                latest = music
            }
        }
        return latest
    }

    async updateMusic(
        code: string,
        position: number,
        patch: Partial<RedisLobbyMusic>,
    ): Promise<RedisLobbyMusic | null> {
        const existing = await this.getMusic(code, position)
        if (!existing) {
            return null
        }
        const next: RedisLobbyMusic = {
            ...existing,
            ...patch,
        }
        await this.redisClient.hSet(lobbyMusicsKey(code), String(position), JSON.stringify(next))
        return next
    }

    async clearMusics(code: string): Promise<string[]> {
        const musics = await this.getAllMusics(code)
        const clipPaths = musics
            .map((music) => music.clipPath)
            .filter((path): path is string => Boolean(path))
        await this.redisClient.del([lobbyMusicsKey(code), lobbyRecentMusicsKey(code)])
        return clipPaths
    }

    async pruneOldMusics(code: string, keepFromPosition: number): Promise<string[]> {
        const musics = await this.getAllMusics(code)
        const toDelete = musics.filter((music) => music.position < keepFromPosition)
        if (toDelete.length === 0) {
            return []
        }

        await this.redisClient.hDel(
            lobbyMusicsKey(code),
            toDelete.map((music) => String(music.position)),
        )

        return toDelete
            .map((music) => music.clipPath)
            .filter((path): path is string => Boolean(path))
    }

    async getRecentMusicIds(code: string): Promise<number[]> {
        const rawIds = await this.redisClient.lRange(lobbyRecentMusicsKey(code), 0, 99)
        return rawIds.map((id) => Number(id)).filter((id) => Number.isFinite(id))
    }

    async appendMessage(
        sessionId: number,
        message: RedisLobbyMessage,
        isCustomLobby: boolean,
    ): Promise<void> {
        const key = lobbyChatKey(sessionId)
        await this.redisClient.rPush(key, JSON.stringify(message))
        await this.redisClient.expire(
            key,
            isCustomLobby ? CUSTOM_LOBBY_TTL_SECONDS : REPORT_CHAT_TTL_SECONDS,
        )
    }

    async getMessages(sessionId: number): Promise<RedisLobbyMessage[]> {
        const rawMessages = await this.redisClient.lRange(lobbyChatKey(sessionId), 0, -1)
        return rawMessages.map((raw) => JSON.parse(raw) as RedisLobbyMessage)
    }

    async deleteMessages(sessionId: number): Promise<void> {
        await this.redisClient.del(lobbyChatKey(sessionId))
    }

    async deleteClips(clipPaths: string[]): Promise<void> {
        const uniquePaths = [...new Set(clipPaths.filter((path) => Boolean(path)))]
        await Promise.all(
            uniquePaths.map(async (clipPath) => {
                try {
                    await this.clipsStorageService.deleteObject(clipPath)
                } catch (err) {
                    const code = (err as { code?: number })?.code
                    if (code !== 404) {
                        this.logger.warn(
                            `Failed to delete clip ${clipPath}: ${err instanceof Error ? err.message : String(err)}`,
                        )
                    }
                }
            }),
        )
    }
}
