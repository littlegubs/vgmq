import { randomInt } from 'node:crypto'

import {
    LobbyDifficulties,
    LobbyGameModes,
    LobbyHintMode,
    LobbyStatuses,
    RedisLobby,
} from './lobby-redis.types'

export const LOBBIES_CODES_KEY = 'lobbies:codes'
export const CUSTOM_LOBBY_TTL_SECONDS = 24 * 60 * 60
export const REPORT_CHAT_TTL_SECONDS = 30 * 24 * 60 * 60
export const VOTE_SKIP_LOCK_TTL_MS = 5000
export const PUBLIC_LOBBY_CODES = ['EASY', 'MEDIUM', 'HARD', 'ALL'] as const

export const lobbyKey = (code: string): string => `lobby:${code}`
export const lobbyUsersKey = (code: string): string => `lobby:${code}:users`
export const userLobbyKey = (userId: number): string => `lobby:user:${userId}`
export const lobbyMusicsKey = (code: string): string => `lobby:${code}:musics`
export const lobbyRecentMusicsKey = (code: string): string => `lobby:${code}:recent-musics`
export const lobbyChatKey = (sessionId: number): string => `lobby:chat:${sessionId}`
export const voteSkipLockKey = (code: string): string => `lock:vote-skip:${code}`

export function generateLobbySessionId(): number {
    return randomInt(1, 2_147_483_647)
}

export function createPublicLobbyTemplates(): RedisLobby[] {
    const now = new Date().toISOString()

    const base = {
        password: null,
        status: LobbyStatuses.Waiting,
        guessTime: 20,
        musicNumber: -1,
        allowDuplicates: true,
        playMusicOnAnswerReveal: true,
        customDifficulty: false,
        minDifficulty: 0,
        maxDifficulty: 100,
        allowContributeToMissingData: false,
        showCorrectAnswersDuringGuessTime: true,
        custom: false,
        loopsWithNoUsers: 0,
        playedMusics: 20,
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
        createdAt: now,
        updatedAt: now,
        rev: 1,
    }

    return [
        {
            ...base,
            code: 'EASY',
            name: 'EASY',
            sessionId: generateLobbySessionId(),
            difficulty: [LobbyDifficulties.Easy],
        },
        {
            ...base,
            code: 'MEDIUM',
            name: 'MEDIUM',
            sessionId: generateLobbySessionId(),
            difficulty: [LobbyDifficulties.Medium],
        },
        {
            ...base,
            code: 'HARD',
            name: 'HARD',
            sessionId: generateLobbySessionId(),
            difficulty: [LobbyDifficulties.Hard],
        },
        {
            ...base,
            code: 'ALL',
            name: 'ALL DIFFICULTIES',
            sessionId: generateLobbySessionId(),
            difficulty: [LobbyDifficulties.Easy, LobbyDifficulties.Medium, LobbyDifficulties.Hard],
        },
    ]
}
