import type { RedisClientType } from 'redis'

import { LobbyEmitterService } from './lobby-emitter.service'
import {
    LobbyDifficulties,
    LobbyGameModes,
    LobbyHintMode,
    LobbyStatuses,
    LobbyUserRole,
    type RedisLobby,
    type RedisLobbyUser,
} from './redis/lobby-redis.types'
import type { LobbyStateRepository } from './redis/lobby-state.repository'
import { AFK_CHECK_INTERVAL_MS, LobbyAfkService } from './services/lobby-afk.service'
import type { LobbyUserService } from './services/lobby-user.service'

function makeLobby(): RedisLobby {
    return {
        code: 'ABCD',
        sessionId: 42,
        name: 'Test Lobby',
        password: null,
        status: LobbyStatuses.Waiting,
        guessTime: 20,
        musicNumber: 5,
        allowDuplicates: false,
        playMusicOnAnswerReveal: true,
        customDifficulty: false,
        minDifficulty: 0,
        maxDifficulty: 100,
        allowContributeToMissingData: true,
        showCorrectAnswersDuringGuessTime: false,
        custom: true,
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
        gameSeq: 1,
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

function makeUser(): RedisLobbyUser {
    return {
        userId: 7,
        lobbyCode: 'ABCD',
        username: 'alice',
        premium: true,
        role: LobbyUserRole.Host,
        points: 10,
        musicGuessedRight: 1,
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
        lastAnswerAt: '2026-01-01T00:00:00.000Z',
        voteSkip: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        rev: 1,
    }
}

describe('LobbyEmitterService & LobbyAfkService', () => {
    it('publishes Socket.IO events and remote disconnects via Redis Emitter', async () => {
        const publish = vi.fn().mockResolvedValue(1)
        const redisClient = { publish } as unknown as RedisClientType
        const lobby = makeLobby()
        const user = makeUser()

        const stateRepo = {
            getLobby: vi.fn().mockResolvedValue(lobby),
            countMusics: vi.fn().mockResolvedValue(5),
            getUsers: vi.fn().mockResolvedValue([user]),
        } as unknown as LobbyStateRepository

        const emitter = new LobbyEmitterService(redisClient, stateRepo)

        await emitter.sendUpdateToRoom('ABCD')
        expect(publish).toHaveBeenCalledTimes(1)
        const [roomChannel, roomPayload] = publish.mock.calls[0] as [string, Buffer]
        expect(roomChannel).toBe('socket.io#/#ABCD#')
        expect(Buffer.isBuffer(roomPayload)).toBe(true)
        expect(roomPayload.toString('utf8')).toContain('lobby')
        expect(roomPayload.toString('utf8')).toContain('ABCD')

        await emitter.sendLobbyUsers('ABCD')
        expect(stateRepo.getUsers).toHaveBeenCalledWith('ABCD')
        const [usersChannel, usersPayload] = publish.mock.calls[1] as [string, Buffer]
        expect(usersChannel).toBe('socket.io#/#ABCD#')
        expect(Buffer.isBuffer(usersPayload)).toBe(true)
        expect(usersPayload.toString('utf8')).toContain('lobbyUsers')
        expect(usersPayload.toString('utf8')).toContain('alice')

        emitter.emitChat('ABCD', null, 'Server notice')
        const [chatChannel, chatPayload] = publish.mock.calls[2] as [string, Buffer]
        expect(chatChannel).toBe('socket.io#/#ABCD#')
        expect(Buffer.isBuffer(chatPayload)).toBe(true)
        expect(chatPayload.toString('utf8')).toContain('chat')
        expect(chatPayload.toString('utf8')).toContain('Server notice')

        emitter.sendLobbyClosed('ABCD')
        expect(publish).toHaveBeenNthCalledWith(
            4,
            'socket.io-request#/#',
            JSON.stringify({
                type: 4,
                opts: { rooms: ['ABCD'], except: [] },
                close: true,
            }),
        )

        emitter.disconnectUser('ABCD', 7)
        expect(publish).toHaveBeenNthCalledWith(
            5,
            'socket.io-request#/#',
            JSON.stringify({
                type: 4,
                opts: { rooms: ['lobby:ABCD:user:7'], except: [] },
                close: true,
            }),
        )
    })

    it('runs AFK checks on an unrefed 15-minute interval and cleans up on destroy', async () => {
        vi.useFakeTimers()
        try {
            const checkIfUserIsAFK = vi
                .fn()
                .mockResolvedValueOnce(undefined)
                .mockRejectedValueOnce(new Error('redis timeout'))
                .mockResolvedValueOnce(undefined)

            const service = new LobbyAfkService({
                checkIfUserIsAFK,
            } as unknown as LobbyUserService)

            service.onModuleInit()
            expect(checkIfUserIsAFK).not.toHaveBeenCalled()

            await vi.advanceTimersByTimeAsync(AFK_CHECK_INTERVAL_MS)
            expect(checkIfUserIsAFK).toHaveBeenCalledTimes(1)

            await vi.advanceTimersByTimeAsync(AFK_CHECK_INTERVAL_MS)
            expect(checkIfUserIsAFK).toHaveBeenCalledTimes(2)

            service.onModuleDestroy()
            await vi.advanceTimersByTimeAsync(AFK_CHECK_INTERVAL_MS * 2)
            expect(checkIfUserIsAFK).toHaveBeenCalledTimes(2)
        } finally {
            vi.useRealTimers()
        }
    })
})
