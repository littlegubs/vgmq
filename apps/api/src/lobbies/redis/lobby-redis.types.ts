export const LobbyStatuses = {
    Waiting: 'waiting',
    Loading: 'loading',
    Playing: 'playing',
    Buffering: 'buffering',
    PlayingMusic: 'playing_music',
    AnswerReveal: 'answer_reveal',
    Result: 'result',
} as const
export type LobbyStatuses = (typeof LobbyStatuses)[keyof typeof LobbyStatuses]

export const LobbyDifficulties = {
    Easy: 'easy',
    Medium: 'medium',
    Hard: 'hard',
} as const
export type LobbyDifficulties = (typeof LobbyDifficulties)[keyof typeof LobbyDifficulties]

export const LobbyHintMode = {
    Disabled: 'disabled',
    Allowed: 'allowed',
    Always: 'always',
} as const
export type LobbyHintMode = (typeof LobbyHintMode)[keyof typeof LobbyHintMode]

export const LobbyGameModes = {
    Standard: 'standard',
    LocalCouch: 'local_couch',
} as const
export type LobbyGameModes = (typeof LobbyGameModes)[keyof typeof LobbyGameModes]

export const LobbyUserRole = {
    Host: 'host',
    Player: 'player',
    Spectator: 'spectator',
} as const
export type LobbyUserRole = (typeof LobbyUserRole)[keyof typeof LobbyUserRole]

export const LobbyUserStatus = {
    Buffering: 'buffering',
    ReadyToPlayMusic: 'ready_to_play_music',
} as const
export type LobbyUserStatus = (typeof LobbyUserStatus)[keyof typeof LobbyUserStatus]

export const LobbyFilterType = {
    Exclusion: 'exclusion',
    Limitation: 'limitation',
    Inclusion: 'inclusion',
} as const
export type LobbyFilterType = (typeof LobbyFilterType)[keyof typeof LobbyFilterType]

export interface RedisLobbyCollectionFilter {
    id: number
    type: LobbyFilterType
    limitation: number
    collection: {
        id: number
        name: string
    }
}

export interface RedisLobbyGenreFilter {
    id: number
    type: LobbyFilterType
    limitation: number
    genre: {
        id: number
        name: string
    }
}

export interface RedisLobbyThemeFilter {
    id: number
    type: LobbyFilterType
    limitation: number
    theme: {
        id: number
        name: string
    }
}

export interface RedisLobby {
    code: string
    sessionId: number
    name: string
    password: string | null
    status: LobbyStatuses
    guessTime: number
    musicNumber: number
    allowDuplicates: boolean
    playMusicOnAnswerReveal: boolean
    customDifficulty: boolean
    minDifficulty: number
    maxDifficulty: number
    allowContributeToMissingData: boolean
    showCorrectAnswersDuringGuessTime: boolean
    custom: boolean
    loopsWithNoUsers: number
    playedMusics: number
    difficulty: LobbyDifficulties[]
    gameMode: LobbyGameModes
    premium: boolean
    filterByYear: boolean
    filterMinYear: number
    filterMaxYear: number
    allowCollectionAnswer: boolean
    limitAllCollectionsTo: number
    allowVoteSkipGuessing: boolean
    allowVoteSkipAnswerReveal: boolean
    voteSkip: number
    isPaused: boolean
    pausedJobName: string | null
    pausedJobRemainingDelay: number | null
    pausedJobData: LobbyJobPayload | null
    activeJobId: string | null
    gameSeq: number
    hintMode: LobbyHintMode
    currentLobbyMusicPosition: number | null
    collectionFilters: RedisLobbyCollectionFilter[]
    genreFilters: RedisLobbyGenreFilter[]
    themeFilters: RedisLobbyThemeFilter[]
    bannedUserIds: number[]
    createdAt: string
    updatedAt: string
    rev: number
}

export interface RedisLobbyUserStat {
    value?: number
    color?: 'best' | 'worst'
}

export interface RedisLobbyUserStats {
    correctAnswers: RedisLobbyUserStat
    wrongAnswers: RedisLobbyUserStat
    tries: RedisLobbyUserStat
    firstTries: RedisLobbyUserStat
    hint: RedisLobbyUserStat
    shortestTime: RedisLobbyUserStat
    longestTime: RedisLobbyUserStat
    averageTime: RedisLobbyUserStat
}

export interface RedisLobbyUser {
    userId: number
    lobbyCode: string
    username: string
    premium: boolean
    role: LobbyUserRole
    points: number
    musicGuessedRight: number
    disconnected: boolean
    toDisconnect: boolean
    isReconnecting: boolean
    status: LobbyUserStatus | null
    answer: string | null
    correctAnswer: boolean | null
    tries: number
    playedTheGame: boolean | null
    hintMode: boolean
    keepHintMode: boolean
    lastAnswerAt: string | null
    voteSkip: boolean
    stats?: RedisLobbyUserStats
    createdAt: string
    updatedAt: string
    rev: number
}

export interface RedisLobbyAnswerRevealData {
    contributeToMissingData: boolean
    startVideoAt: number
    video: { videoId: string } | null
    screenshots: Array<{ imageId: string }>
    gameToMusic: {
        title: string | null
        artist: string | null
        music: {
            title: string
            artist: string
        }
        game: {
            name: string
            slug: string
            cover: {
                imageId: string
                colorPalette: {
                    backgroundColorHex: string
                    colorHex: string
                } | null
            } | null
            platforms: Array<{
                abbreviation: string
                name: string
            }>
        }
    }
}

export interface RedisLobbyMusic {
    position: number
    lobbyCode: string
    gameToMusicId: number
    gameId: number
    musicFilePath: string
    startAt: number
    endAt: number
    loaded: boolean
    clipPath: string | null
    contributeToMissingData: boolean
    musicStartedPlayingAt: number | null
    musicFinishPlayingAt: number | null
    acceptedAnswers: string[]
    acceptedCollectionAnswers: string[]
    hintModeGameNames: string[]
    revealData: RedisLobbyAnswerRevealData
}

export interface RedisLobbyMessage {
    id: string
    content: string
    user: {
        id: number
        username: string
    }
    createdAt: string
}

export interface LobbyListDto {
    code: string
    name: string
    status: LobbyStatuses
    guessTime: number
    musicNumber: number
    allowDuplicates: boolean
    customDifficulty: boolean
    minDifficulty: number
    maxDifficulty: number
    custom: boolean
    playedMusics: number
    difficulty: LobbyDifficulties[]
    gameMode: LobbyGameModes
    premium: boolean
    hintMode: LobbyHintMode
    lobbyMusics: number
    currentLobbyMusicPosition: number | null
    lobbyUsers: number
    hasPassword: boolean
}

export interface LobbyDto {
    code: string
    name: string
    password: string | null
    hasPassword: boolean
    status: LobbyStatuses
    guessTime: number
    musicNumber: number
    allowDuplicates: boolean
    playMusicOnAnswerReveal: boolean
    customDifficulty: boolean
    minDifficulty: number
    maxDifficulty: number
    allowContributeToMissingData: boolean
    showCorrectAnswersDuringGuessTime: boolean
    custom: boolean
    playedMusics: number
    difficulty: LobbyDifficulties[]
    gameMode: LobbyGameModes
    premium: boolean
    filterByYear: boolean
    filterMinYear: number
    filterMaxYear: number
    allowCollectionAnswer: boolean
    limitAllCollectionsTo: number
    allowVoteSkipGuessing: boolean
    allowVoteSkipAnswerReveal: boolean
    voteSkip: number
    isPaused: boolean
    hintMode: LobbyHintMode
    lobbyMusics: number
    currentLobbyMusicPosition: number | null
    collectionFilters: RedisLobbyCollectionFilter[]
    genreFilters: RedisLobbyGenreFilter[]
    themeFilters: RedisLobbyThemeFilter[]
}

export interface LobbyUserDto {
    role: LobbyUserRole
    points: number
    musicGuessedRight: number
    disconnected: boolean
    status: LobbyUserStatus | null
    answer: boolean
    correctAnswer: boolean | null
    playedTheGame: boolean | null
    hintMode: boolean
    keepHintMode: boolean
    voteSkip: boolean
    user: {
        username: string
        premium: boolean
    }
    stats?: RedisLobbyUserStats
}

export interface LobbyJobPayload {
    lobbyCode: string
    skipped?: boolean
    gameSeq?: number
}

export type LobbyJobData = string | LobbyJobPayload

export interface DisconnectUserJobData {
    lobbyCode: string
    userId: number
}
