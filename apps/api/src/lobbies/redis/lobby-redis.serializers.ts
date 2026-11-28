import {
    LobbyDto,
    LobbyListDto,
    LobbyUserDto,
    RedisLobby,
    RedisLobbyAnswerRevealData,
    RedisLobbyMusic,
    RedisLobbyUser,
} from './lobby-redis.types'

export function toLobbyListDto(
    lobby: RedisLobby,
    userCount: number,
    musicCount: number,
): LobbyListDto {
    return {
        code: lobby.code,
        name: lobby.name,
        status: lobby.status,
        guessTime: lobby.guessTime,
        musicNumber: lobby.musicNumber,
        allowDuplicates: lobby.allowDuplicates,
        customDifficulty: lobby.customDifficulty,
        minDifficulty: lobby.minDifficulty,
        maxDifficulty: lobby.maxDifficulty,
        custom: lobby.custom,
        playedMusics: lobby.playedMusics,
        difficulty: lobby.difficulty,
        gameMode: lobby.gameMode,
        premium: lobby.premium,
        hintMode: lobby.hintMode,
        lobbyMusics: musicCount,
        currentLobbyMusicPosition: lobby.currentLobbyMusicPosition,
        lobbyUsers: userCount,
        hasPassword: lobby.password !== null,
    }
}

export function toLobbyDto(lobby: RedisLobby, musicCount: number): LobbyDto {
    return {
        code: lobby.code,
        name: lobby.name,
        password: lobby.password,
        hasPassword: lobby.password !== null,
        status: lobby.status,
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
        premium: lobby.premium,
        filterByYear: lobby.filterByYear,
        filterMinYear: lobby.filterMinYear,
        filterMaxYear: lobby.filterMaxYear,
        allowCollectionAnswer: lobby.allowCollectionAnswer,
        limitAllCollectionsTo: lobby.limitAllCollectionsTo,
        allowVoteSkipGuessing: lobby.allowVoteSkipGuessing,
        allowVoteSkipAnswerReveal: lobby.allowVoteSkipAnswerReveal,
        voteSkip: lobby.voteSkip,
        isPaused: lobby.isPaused,
        hintMode: lobby.hintMode,
        lobbyMusics: musicCount,
        currentLobbyMusicPosition: lobby.currentLobbyMusicPosition,
        collectionFilters: lobby.collectionFilters,
        genreFilters: lobby.genreFilters,
        themeFilters: lobby.themeFilters,
    }
}

export function toLobbyUserDto(user: RedisLobbyUser): LobbyUserDto {
    return {
        role: user.role,
        points: user.points,
        musicGuessedRight: user.musicGuessedRight,
        disconnected: user.disconnected,
        status: user.status,
        answer: Boolean(user.answer),
        correctAnswer: user.correctAnswer,
        playedTheGame: user.playedTheGame,
        hintMode: user.hintMode,
        keepHintMode: user.keepHintMode,
        voteSkip: user.voteSkip,
        user: {
            username: user.username,
            premium: user.premium,
        },
        ...(user.stats !== undefined ? { stats: user.stats } : {}),
    }
}

export function toLobbyAnswerDto(music: RedisLobbyMusic): RedisLobbyAnswerRevealData {
    return music.revealData
}

export function normalizeAnswer(value: string): string {
    return value
        .trim()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
}

export function isAnswerCorrect(
    music: RedisLobbyMusic,
    answer: string,
    allowCollectionAnswer: boolean,
): boolean {
    const normalized = normalizeAnswer(answer)
    if (normalized === '') {
        return false
    }

    if (music.acceptedAnswers.some((candidate) => normalizeAnswer(candidate) === normalized)) {
        return true
    }

    if (
        allowCollectionAnswer &&
        music.acceptedCollectionAnswers.some(
            (candidate) => normalizeAnswer(candidate) === normalized,
        )
    ) {
        return true
    }

    return false
}
