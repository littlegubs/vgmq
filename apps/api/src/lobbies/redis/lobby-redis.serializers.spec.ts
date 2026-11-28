import {
    isAnswerCorrect,
    normalizeAnswer,
    toLobbyAnswerDto,
    toLobbyDto,
    toLobbyListDto,
    toLobbyUserDto,
} from './lobby-redis.serializers'
import {
    LobbyDifficulties,
    LobbyFilterType,
    LobbyGameModes,
    LobbyHintMode,
    LobbyStatuses,
    LobbyUserRole,
    LobbyUserStatus,
    RedisLobby,
    RedisLobbyMusic,
    RedisLobbyUser,
} from './lobby-redis.types'

function makeSampleLobby(overrides: Partial<RedisLobby> = {}): RedisLobby {
    return {
        code: 'ABCD',
        sessionId: 123456,
        name: "Player's lobby",
        password: 'secret',
        status: LobbyStatuses.Waiting,
        guessTime: 20,
        musicNumber: 10,
        allowDuplicates: false,
        playMusicOnAnswerReveal: true,
        customDifficulty: false,
        minDifficulty: 0,
        maxDifficulty: 100,
        allowContributeToMissingData: true,
        showCorrectAnswersDuringGuessTime: false,
        custom: true,
        loopsWithNoUsers: 0,
        playedMusics: 10,
        difficulty: [LobbyDifficulties.Easy, LobbyDifficulties.Medium],
        gameMode: LobbyGameModes.Standard,
        premium: true,
        filterByYear: true,
        filterMinYear: 2000,
        filterMaxYear: 2024,
        allowCollectionAnswer: false,
        limitAllCollectionsTo: 2,
        allowVoteSkipGuessing: true,
        allowVoteSkipAnswerReveal: true,
        voteSkip: 1,
        isPaused: false,
        pausedJobName: null,
        pausedJobRemainingDelay: null,
        pausedJobData: null,
        activeJobId: null,
        gameSeq: 1,
        hintMode: LobbyHintMode.Allowed,
        currentLobbyMusicPosition: 3,
        collectionFilters: [
            {
                id: 10,
                type: LobbyFilterType.Exclusion,
                limitation: 1,
                collection: { id: 10, name: 'Mario' },
            },
        ],
        genreFilters: [
            {
                id: 20,
                type: LobbyFilterType.Inclusion,
                limitation: 1,
                genre: { id: 20, name: 'RPG' },
            },
        ],
        themeFilters: [
            {
                id: 30,
                type: LobbyFilterType.Limitation,
                limitation: 2,
                theme: { id: 30, name: 'Fantasy' },
            },
        ],
        bannedUserIds: [99],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        rev: 4,
        ...overrides,
    }
}

function makeSampleMusic(overrides: Partial<RedisLobbyMusic> = {}): RedisLobbyMusic {
    return {
        position: 1,
        lobbyCode: 'ABCD',
        gameToMusicId: 42,
        gameId: 7,
        musicFilePath: 'musics/track.mp3',
        startAt: 10,
        endAt: 40,
        loaded: true,
        clipPath: 'clip-1.mp3',
        contributeToMissingData: false,
        musicStartedPlayingAt: 1000,
        musicFinishPlayingAt: 21000,
        acceptedAnswers: ['Ōkami', 'Okami HD', '100% Orange Juice', 'under_score_title'],
        acceptedCollectionAnswers: ['Pokémon', 'The Legend of Zelda'],
        hintModeGameNames: ['Ōkami', 'Halo', 'Zelda', 'Metroid'],
        revealData: {
            contributeToMissingData: false,
            startVideoAt: 12,
            video: { videoId: 'yt123' },
            screenshots: [{ imageId: 'ss1' }, { imageId: 'ss2' }],
            gameToMusic: {
                title: 'Reset',
                artist: 'Ayaka Hirahara',
                music: {
                    title: 'Reset (Music)',
                    artist: 'Artist',
                },
                game: {
                    name: 'Ōkami',
                    slug: 'okami',
                    cover: {
                        imageId: 'cov1',
                        colorPalette: {
                            backgroundColorHex: '#112233',
                            colorHex: '#ffffff',
                        },
                    },
                    platforms: [{ abbreviation: 'PS2', name: 'PlayStation 2' }],
                },
            },
        },
        ...overrides,
    }
}

describe('lobby-redis.serializers', () => {
    it('toLobbyListDto matches legacy lobby-list group without leaking password', () => {
        const lobby = makeSampleLobby()
        const dto = toLobbyListDto(lobby, 3, 10)

        expect(dto).toEqual({
            code: 'ABCD',
            name: "Player's lobby",
            status: LobbyStatuses.Waiting,
            guessTime: 20,
            musicNumber: 10,
            allowDuplicates: false,
            customDifficulty: false,
            minDifficulty: 0,
            maxDifficulty: 100,
            custom: true,
            playedMusics: 10,
            difficulty: [LobbyDifficulties.Easy, LobbyDifficulties.Medium],
            gameMode: LobbyGameModes.Standard,
            premium: true,
            hintMode: LobbyHintMode.Allowed,
            lobbyMusics: 10,
            currentLobbyMusicPosition: 3,
            lobbyUsers: 3,
            hasPassword: true,
        })
        expect(dto).not.toHaveProperty('password')
        expect(dto).not.toHaveProperty('bannedUserIds')
    })

    it('toLobbyDto includes filters and numeric lobbyMusics without lobbyUsers', () => {
        const lobby = makeSampleLobby({ password: null })
        const dto = toLobbyDto(lobby, 10)

        expect(dto.hasPassword).toBe(false)
        expect(dto.password).toBeNull()
        expect(dto.lobbyMusics).toBe(10)
        expect(dto.collectionFilters).toHaveLength(1)
        expect(dto.genreFilters).toHaveLength(1)
        expect(dto.themeFilters).toHaveLength(1)
        expect(dto).not.toHaveProperty('lobbyUsers')
        expect(dto).not.toHaveProperty('sessionId')
        expect(dto).not.toHaveProperty('bannedUserIds')
    })

    it('toLobbyUserDto coerces raw answer string to boolean and strips internal fields', () => {
        const user: RedisLobbyUser = {
            userId: 5,
            lobbyCode: 'ABCD',
            username: 'alexis',
            premium: true,
            role: LobbyUserRole.Host,
            points: 15,
            musicGuessedRight: 1,
            disconnected: false,
            toDisconnect: false,
            isReconnecting: false,
            status: LobbyUserStatus.ReadyToPlayMusic,
            answer: 'Super Mario 64',
            correctAnswer: null,
            tries: 2,
            playedTheGame: true,
            hintMode: true,
            keepHintMode: false,
            lastAnswerAt: '2026-01-01T00:00:00.000Z',
            voteSkip: false,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            rev: 2,
        }

        const dto = toLobbyUserDto(user)
        expect(dto).toEqual({
            role: LobbyUserRole.Host,
            points: 15,
            musicGuessedRight: 1,
            disconnected: false,
            status: LobbyUserStatus.ReadyToPlayMusic,
            answer: true,
            correctAnswer: null,
            playedTheGame: true,
            hintMode: true,
            keepHintMode: false,
            voteSkip: false,
            user: {
                username: 'alexis',
                premium: true,
            },
        })
        expect(dto).not.toHaveProperty('userId')
        expect(dto).not.toHaveProperty('tries')
        expect(dto).not.toHaveProperty('rev')

        expect(toLobbyUserDto({ ...user, answer: null }).answer).toBe(false)
        expect(toLobbyUserDto({ ...user, answer: '' }).answer).toBe(false)
    })

    it('toLobbyAnswerDto preserves cover colorPalette, video, screenshots, and platforms', () => {
        const music = makeSampleMusic()
        const dto = toLobbyAnswerDto(music)

        expect(dto).toEqual(music.revealData)
        expect(dto.gameToMusic.game.cover?.colorPalette?.backgroundColorHex).toBe('#112233')
        expect(dto.video?.videoId).toBe('yt123')
        expect(dto.screenshots).toHaveLength(2)
        expect(dto.gameToMusic.game.platforms[0]?.abbreviation).toBe('PS2')
    })

    it('isAnswerCorrect matches case-insensitively and accent-insensitively without SQL LIKE wildcards', () => {
        const music = makeSampleMusic()

        expect(normalizeAnswer('  Ōkami  ')).toBe('okami')
        expect(isAnswerCorrect(music, 'okami', false)).toBe(true)
        expect(isAnswerCorrect(music, 'OKAMI HD', false)).toBe(true)
        expect(isAnswerCorrect(music, '100% Orange Juice', false)).toBe(true)
        // Literal % must not act as a wildcard
        expect(isAnswerCorrect(music, '%', false)).toBe(false)
        expect(isAnswerCorrect(music, 'under%score%title', false)).toBe(false)
        expect(isAnswerCorrect(music, 'under_score_title', false)).toBe(true)
        expect(isAnswerCorrect(music, '   ', true)).toBe(false)

        // Collection matching gated by allowCollectionAnswer
        expect(isAnswerCorrect(music, 'pokemon', false)).toBe(false)
        expect(isAnswerCorrect(music, 'pokemon', true)).toBe(true)
        expect(isAnswerCorrect(music, 'the legend of zelda', true)).toBe(true)
    })
})
