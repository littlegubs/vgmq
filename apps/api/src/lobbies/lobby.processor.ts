import { spawn } from 'child_process'
import { randomUUID } from 'node:crypto'
import * as process from 'node:process'

import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq'
import { Inject, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Job, Queue } from 'bullmq'

import { GameToMusicsRepository } from '../games/repositories/game-to-musics.repository'
import { CLIPS_STORAGE, PRIVATE_STORAGE } from '../storage/storage.constants'
import { StorageService } from '../storage/storage.interface'
import { UsersRepository } from '../users/users.repository'
import { LobbyGateway } from './lobby.gateway'
import {
    DisconnectUserJobData,
    LobbyGameModes,
    LobbyHintMode,
    LobbyJobData,
    LobbyStatuses,
    LobbyUserRole,
    LobbyUserStatus,
} from './redis/lobby-redis.types'
import { LobbyStateRepository } from './redis/lobby-state.repository'
import { LobbyMusicLoaderService } from './services/lobby-music-loader.service'
import { LobbyStatService } from './services/lobby-stat.service'
import { LobbyUserService } from './services/lobby-user.service'

const FFMPEG_TIMEOUT_MS = 45_000

@Processor('lobby')
export class LobbyProcessor extends WorkerHost {
    constructor(
        private readonly lobbyGateway: LobbyGateway,
        private readonly lobbyStateRepository: LobbyStateRepository,
        private readonly gameToMusicsRepository: GameToMusicsRepository,
        @InjectQueue('lobby') private readonly lobbyQueue: Queue,
        private readonly lobbyUserService: LobbyUserService,
        private readonly usersRepository: UsersRepository,
        @Inject(PRIVATE_STORAGE) private readonly privateStorageService: StorageService,
        @Inject(CLIPS_STORAGE) private readonly clipsStorageService: StorageService,
        private readonly lobbyMusicLoaderService: LobbyMusicLoaderService,
        private readonly configService: ConfigService,
        private readonly lobbyStatService: LobbyStatService,
    ) {
        super()
    }
    private readonly logger = new Logger(LobbyProcessor.name)

    async process(job: Job): Promise<void> {
        switch (job.name) {
            case 'bufferMusic':
                return this.buffer(job as Job<LobbyJobData>)
            case 'playMusic':
                return this.playMusic(job as Job<LobbyJobData>)
            case 'revealAnswer':
                return this.revealAnswer(job as Job<LobbyJobData>)
            case 'result':
                return this.result(job as Job<LobbyJobData>)
            case 'restart':
                return this.restart(job as Job<LobbyJobData>)
            case 'disconnectUser':
                return this.disconnectUser(job as Job<DisconnectUserJobData | number>)
            default:
                this.logger.warn(`Unknown lobby job: ${job.name}`)
        }
    }

    async buffer(job: Job<LobbyJobData>): Promise<void> {
        const { lobbyCode, skipped, gameSeq } = this.getJobData(job)
        this.logger.debug(`Start buffering music to lobby ${lobbyCode}`)

        let lobby = await this.lobbyStateRepository.getLobby(lobbyCode)
        if (
            lobby === null ||
            (lobby.status !== LobbyStatuses.Playing && lobby.status !== LobbyStatuses.AnswerReveal)
        ) {
            this.logger.warn(`Music buffer: lobby ${lobbyCode} ERROR: Lobby not in playable state`)
            return
        }
        if (gameSeq !== undefined && lobby.gameSeq !== gameSeq) {
            this.logger.debug(`Job ${job.name} ignored for stale gameSeq in lobby ${lobbyCode}`)
            return
        }
        if (lobby.isPaused) {
            this.logger.debug(
                `Job ${job.name} aborted for lobby ${lobbyCode} because it is paused.`,
            )
            return
        }

        if (lobby.status === LobbyStatuses.Playing) {
            lobby =
                (await this.lobbyStateRepository.updateLobby(lobbyCode, (current) => ({
                    ...current,
                    currentLobbyMusicPosition: 1,
                    status: LobbyStatuses.Buffering,
                }))) ?? lobby
        }

        const targetPosition =
            lobby.status === LobbyStatuses.Buffering
                ? 1
                : (lobby.currentLobbyMusicPosition ?? 0) + 1

        let lobbyMusic = await this.lobbyStateRepository.getMusic(lobbyCode, targetPosition)
        if (!lobbyMusic) {
            if (lobby.custom && lobby.musicNumber !== -1) {
                await this.lobbyQueue.add(
                    'restart',
                    { lobbyCode: lobby.code },
                    {
                        jobId: `lobby-${lobby.code}-restartFromBufferMusic-${Date.now()}`,
                    },
                )
                return
            }

            const countUsers = await this.lobbyStateRepository.countUsers(lobby.code)
            if (countUsers === 0) {
                const updatedLoopsLobby = await this.lobbyStateRepository.updateLobby(
                    lobby.code,
                    (current) => ({
                        ...current,
                        loopsWithNoUsers: current.loopsWithNoUsers + 1,
                    }),
                )
                if (updatedLoopsLobby && updatedLoopsLobby.loopsWithNoUsers > 5) {
                    await this.lobbyQueue.add(
                        'restart',
                        { lobbyCode: lobby.code },
                        {
                            jobId: `publicLobby-${lobby.code}-restartFromBufferMusic-${Date.now()}`,
                        },
                    )
                    return
                }
                lobby = updatedLoopsLobby ?? lobby
            }

            lobbyMusic = await this.lobbyMusicLoaderService.loadMusic(lobby, targetPosition)

            if (!lobby.custom) {
                const prunedClips = await this.lobbyStateRepository.pruneOldMusics(
                    lobby.code,
                    targetPosition - 2,
                )
                if (prunedClips.length > 0) {
                    void this.lobbyStateRepository.deleteClips(prunedClips)
                }
            }
        }

        const connectedUsers = (await this.lobbyStateRepository.getUsers(lobby.code)).filter(
            (user) => !user.disconnected,
        )
        for (const lobbyUser of connectedUsers) {
            await this.lobbyStateRepository.updateUser(lobby.code, lobbyUser.userId, (current) => ({
                ...current,
                correctAnswer: current.correctAnswer || null,
                status: null,
            }))
        }

        this.lobbyGateway.sendLobbyStartBuffer(lobby.code)
        await this.lobbyGateway.sendLobbyUsers(lobby.code)
        this.logger.debug(`will call playMusic for lobby ${lobby.code}`)

        const activeGameSeq = lobby.gameSeq
        if (!skipped) {
            // If the user doesn't skip, work as usual and wait 5s before playing next music
            // otherwise, play music right when the buffering is done (see ffmpeg process below)
            const playMusicJobId = `lobby-${lobby.code}-playMusic-${activeGameSeq}-${targetPosition}-${Date.now()}`
            await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
                ...current,
                activeJobId: playMusicJobId,
            }))
            await this.lobbyQueue.add(
                'playMusic',
                { lobbyCode: lobby.code, gameSeq: activeGameSeq },
                {
                    delay: 5 * 1000,
                    jobId: playMusicJobId,
                },
            )
            this.logger.debug(`playMusic should start in 5s for lobby ${lobby.code}`)
        }
        if (lobby.status === LobbyStatuses.Buffering) {
            await this.lobbyGateway.sendUpdateToRoom(lobby.code)
        }

        const url = await this.privateStorageService.getPublicUrl(lobbyMusic.musicFilePath)
        const ffmpegPath = this.configService.get<string>('FFMPEG_PATH')
        if (ffmpegPath === undefined) {
            throw new Error('FFMPEG_PATH could not be found.')
        }
        const ffmpegArgs = this.configService.get<string>('FFMPEG_ARGS') ?? ''
        const resolvedFfmpegArgs = ffmpegArgs.replace('$PWD', process.cwd())
        // Local dev runs ffmpeg via Docker (FFMPEG_ARGS needs shell + quoted URL); prod runs ffmpeg directly without shell.
        const extraArgs = resolvedFfmpegArgs.split(' ').filter((arg) => arg.length > 0)
        const useShell = extraArgs.length > 0
        const inputArg = url.startsWith('./') ? url.substring(1) : useShell ? `"${url}"` : url
        const clipDuration = lobby.playMusicOnAnswerReveal ? lobby.guessTime + 10 : lobby.guessTime
        const args = [
            ...extraArgs,
            '-loglevel',
            'error',
            '-i',
            inputArg,
            '-vn',
            '-ss',
            lobbyMusic.startAt > 0 ? `${lobbyMusic.startAt}` : '0.001',
            '-t',
            `${clipDuration}`,
            '-map',
            '0:a',
            '-af',
            'aresample',
            '-map_metadata',
            '-1',
            '-f',
            'mp3',
            '-',
        ]

        const ffmpegProcess = spawn(ffmpegPath, args, {
            env: process.env,
            shell: useShell,
        })
        const output: Buffer[] = []
        let stderrText = ''
        ffmpegProcess.stdout.on('data', (data: Buffer) => {
            output.push(data)
        })
        ffmpegProcess.stderr.on('data', (data: Buffer) => {
            // somehow, listening to this event unlocks the event ffmpegProcess.stdout.on('data') for some files ???
            if (stderrText.length < 4096) {
                stderrText += data.toString('utf8').slice(0, 4096 - stderrText.length)
            }
        })
        const killTimeout = setTimeout(() => {
            ffmpegProcess.kill('SIGKILL')
        }, FFMPEG_TIMEOUT_MS)

        const targetLobbyCode = lobby.code
        const musicPosition = lobbyMusic.position

        this.logger.debug(`bufferMusic for ${targetLobbyCode} could be stuck`)
        void new Promise<void>((resolve, reject) => {
            ffmpegProcess.on('close', async (code) => {
                clearTimeout(killTimeout)
                this.lobbyGateway.sendLobbyBufferEnd(targetLobbyCode)

                if (code === 0) {
                    const currentLobby = await this.lobbyStateRepository.getLobby(targetLobbyCode)
                    if (!currentLobby || currentLobby.gameSeq !== activeGameSeq) {
                        resolve()
                        return
                    }

                    const finalBuffer = Buffer.concat(output)
                    const clipPath = `${randomUUID()}.mp3`

                    try {
                        await this.clipsStorageService.putObject(clipPath, finalBuffer)
                        const postUploadLobby =
                            await this.lobbyStateRepository.getLobby(targetLobbyCode)
                        if (!postUploadLobby || postUploadLobby.gameSeq !== activeGameSeq) {
                            await this.lobbyStateRepository.deleteClips([clipPath])
                            resolve()
                            return
                        }

                        await this.lobbyStateRepository.updateMusic(
                            targetLobbyCode,
                            musicPosition,
                            {
                                loaded: true,
                                clipPath,
                            },
                        )
                        this.logger.debug(`clip written: ${clipPath}`)
                    } catch (error) {
                        this.logger.error('Error while writing the clip file', error)
                        reject('The server could not load the music')
                        return
                    }

                    for (const lobbyUser of connectedUsers) {
                        await this.lobbyStateRepository.updateUser(
                            targetLobbyCode,
                            lobbyUser.userId,
                            {
                                status: LobbyUserStatus.Buffering,
                            },
                        )
                    }
                    await this.lobbyGateway.sendLobbyUsers(targetLobbyCode)
                    this.lobbyGateway.sendCurrentLobbyMusicToLoad(targetLobbyCode)
                    if (skipped) {
                        void this.lobbyQueue.add(
                            'playMusic',
                            { lobbyCode: targetLobbyCode, gameSeq: activeGameSeq },
                            {
                                jobId: `lobby-${targetLobbyCode}-playMusicASAP-${activeGameSeq}-${musicPosition}-${Date.now()}`,
                            },
                        )
                        this.logger.debug(
                            `playMusic NOW since this was skipped for lobby ${targetLobbyCode}`,
                        )
                    }
                    this.logger.debug(`nevermind! bufferMusic for ${targetLobbyCode} resolved`)
                    resolve()
                } else {
                    const sanitizedStderr = stderrText
                        .trim()
                        .replace(/https?:\/\/[^\s"']+/g, (match) => match.split('?')[0] ?? match)
                    this.logger.error(
                        `ffmpeg failed for lobby ${targetLobbyCode} (code=${String(code)}, file=${lobbyMusic.musicFilePath}): ${sanitizedStderr || 'no stderr output'}`,
                    )
                    this.logger.debug(
                        `nevermind! bufferMusic for ${targetLobbyCode} rejected, but could still be stuck`,
                    )
                    reject('the server could not encode the music')
                    if (skipped) {
                        void this.lobbyQueue.add(
                            'playMusic',
                            { lobbyCode: targetLobbyCode, gameSeq: activeGameSeq },
                            {
                                jobId: `lobby-${targetLobbyCode}-playMusicASAP-${activeGameSeq}-${musicPosition}-${Date.now()}`,
                            },
                        )
                        this.logger.debug(
                            `playMusic NOW since this was skipped for lobby ${targetLobbyCode}`,
                        )
                    }
                }
            })
        }).catch(async (err: string) => {
            this.lobbyGateway.sendLobbyError(targetLobbyCode, err)
            const currentUsers = await this.lobbyStateRepository.getUsers(targetLobbyCode)
            for (const u of currentUsers) {
                if (!u.disconnected) {
                    await this.lobbyStateRepository.updateUser(targetLobbyCode, u.userId, {
                        status: null,
                    })
                }
            }
            await this.lobbyGateway.sendLobbyUsers(targetLobbyCode)
        })
        this.logger.debug(`bufferMusic for ${lobby.code} fully unstuck!`)
    }

    async playMusic(job: Job<LobbyJobData>): Promise<void> {
        const { lobbyCode, gameSeq } = this.getJobData(job)
        this.logger.debug(`Start playing music to lobby ${lobbyCode}`)

        let lobby = await this.lobbyStateRepository.getLobby(lobbyCode)
        if (lobby === null || lobby.status === LobbyStatuses.PlayingMusic) {
            this.logger.warn(`Play music: lobby ${lobbyCode} ERROR: Lobby unavailable`)
            return
        }
        if (gameSeq !== undefined && lobby.gameSeq !== gameSeq) {
            this.logger.debug(`Job ${job.name} ignored for stale gameSeq in lobby ${lobbyCode}`)
            return
        }
        if (lobby.isPaused) {
            this.logger.debug(
                `Job ${job.name} aborted for lobby ${lobbyCode} because it is paused.`,
            )
            return
        }

        if (lobby.status === LobbyStatuses.AnswerReveal) {
            const nextPosition =
                lobby.currentLobbyMusicPosition === null ? 1 : lobby.currentLobbyMusicPosition + 1

            if (!(await this.lobbyUserService.areAllUsersReadyToPlay(lobby.code))) {
                const forcedJobId = `lobby-${lobby.code}-playMusicForced-${lobby.gameSeq}-${nextPosition}-${Date.now()}`
                lobby =
                    (await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
                        ...current,
                        currentLobbyMusicPosition: nextPosition,
                        status: LobbyStatuses.Buffering,
                        activeJobId: forcedJobId,
                    }))) ?? lobby

                await this.lobbyStateRepository.updateAllUsers(lobby.code, (user) => ({
                    ...user,
                    correctAnswer: null,
                    playedTheGame: null,
                    answer: null,
                    hintMode: lobby!.hintMode === LobbyHintMode.Always || user.keepHintMode,
                }))

                await this.lobbyGateway.sendLobbyUsers(lobby.code)
                await this.lobbyGateway.sendUpdateToRoom(lobby.code)
                this.logger.debug(`will call playMusicForced for lobby ${lobby.code}`)

                await this.lobbyQueue
                    .add(
                        'playMusic',
                        { lobbyCode: lobby.code, gameSeq: lobby.gameSeq },
                        {
                            delay: 5 * 1000,
                            jobId: forcedJobId,
                        },
                    )
                    .catch((reason) => {
                        this.logger.debug(`playMusic couldn't be called, reason: ${String(reason)}`)
                    })
                this.logger.debug(`playMusicForced for lobby ${lobby.code} should start in 5sec...`)
                return
            }

            lobby =
                (await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
                    ...current,
                    currentLobbyMusicPosition: nextPosition,
                }))) ?? lobby
        }

        const position = lobby.currentLobbyMusicPosition
        if (position === null) {
            await this.lobbyQueue.add(
                'restart',
                { lobbyCode: lobby.code },
                { jobId: `lobby-${lobby.code}-restartFromPlayMusic-${Date.now()}` },
            )
            return
        }

        const lobbyMusic = await this.lobbyStateRepository.getMusic(lobby.code, position)
        if (!lobbyMusic) {
            await this.lobbyQueue.add(
                'restart',
                { lobbyCode: lobby.code },
                {
                    jobId: `lobby-${lobby.code}-restartFromPlayMusic-${Date.now()}`,
                },
            )
            return
        }

        const revealJobId = `lobby-${lobby.code}-revealAnswer-${lobby.gameSeq}-${position}-${Date.now()}`
        lobby =
            (await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
                ...current,
                status: LobbyStatuses.PlayingMusic,
                voteSkip: 0,
                activeJobId: revealJobId,
            }))) ?? lobby

        await this.lobbyStateRepository.updateAllUsers(lobby.code, (user) => ({
            ...user,
            correctAnswer: null,
            playedTheGame: null,
            tries: 0,
            status: user.status === LobbyUserStatus.ReadyToPlayMusic ? null : user.status,
            hintMode: lobby!.hintMode === LobbyHintMode.Always || user.keepHintMode,
            answer: null,
            voteSkip: false,
        }))

        await this.lobbyGateway.showHintModeGamesToHintModeUsers(lobbyMusic, lobby.code)
        await this.lobbyGateway.sendLobbyUsers(lobby.code)
        this.lobbyGateway.playMusic(lobbyMusic)
        await this.lobbyGateway.sendUpdateToRoom(lobby.code)

        this.logger.debug(`will call revealAnswer for lobby ${lobby.code}`)
        await this.lobbyQueue
            .add(
                'revealAnswer',
                { lobbyCode: lobby.code, gameSeq: lobby.gameSeq },
                {
                    delay: lobby.guessTime * 1000,
                    jobId: revealJobId,
                },
            )
            .catch((reason) => {
                this.logger.debug(`revealAnswer couldn't be called, reason: ${String(reason)}`)
            })

        const now = Date.now()
        await this.lobbyStateRepository.updateMusic(lobby.code, lobbyMusic.position, {
            musicStartedPlayingAt: now,
            musicFinishPlayingAt: now + lobby.guessTime * 1000,
        })
    }

    async revealAnswer(job: Job<LobbyJobData>): Promise<void> {
        const { lobbyCode, gameSeq } = this.getJobData(job)
        this.logger.debug(`Start answer reveal to lobby ${lobbyCode}`)

        let lobby = await this.lobbyStateRepository.getLobby(lobbyCode)
        if (lobby === null || lobby.status !== LobbyStatuses.PlayingMusic) {
            this.logger.warn(`Reveal Answer: lobby ${lobbyCode} ERROR: Lobby unavailable`)
            return
        }
        if (gameSeq !== undefined && lobby.gameSeq !== gameSeq) {
            this.logger.debug(`Job ${job.name} ignored for stale gameSeq in lobby ${lobbyCode}`)
            return
        }
        if (lobby.isPaused) {
            this.logger.debug(
                `Job ${job.name} aborted for lobby ${lobbyCode} because it is paused.`,
            )
            return
        }

        lobby =
            (await this.lobbyStateRepository.updateLobby(lobbyCode, (current) => ({
                ...current,
                status: LobbyStatuses.AnswerReveal,
                voteSkip: 0,
            }))) ?? lobby

        const currentLobbyMusic = await this.lobbyStateRepository.getMusic(
            lobby.code,
            lobby.currentLobbyMusicPosition ?? 0,
        )
        if (currentLobbyMusic === null) {
            this.logger.error(
                `lobby ${lobby.code} ERROR: Trying to get a music that does not exist`,
            )
            await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
                ...current,
                currentLobbyMusicPosition: null,
                status: LobbyStatuses.Waiting,
                activeJobId: null,
            }))
            await this.lobbyGateway.sendUpdateToRoom(lobby.code)
            return
        }

        const players = (await this.lobbyStateRepository.getUsers(lobby.code)).filter(
            (user) => user.role === LobbyUserRole.Host || user.role === LobbyUserRole.Player,
        )

        for (let lobbyUser of players) {
            if (lobbyUser.hintMode && lobbyUser.answer) {
                lobbyUser = await this.lobbyGateway.verifyAnswer(
                    lobby,
                    lobbyUser.answer,
                    lobbyUser,
                    currentLobbyMusic,
                )
            } else if (lobbyUser.correctAnswer !== true && lobby.custom) {
                void this.lobbyStatService.increment(
                    `lobby${lobby.code}:stats:user:${lobbyUser.userId}`,
                    'wrong',
                )
            }

            const userPlayedTheGame = await this.usersRepository.hasPlayedGame(
                lobbyUser.userId,
                currentLobbyMusic.gameId,
            )

            await this.lobbyStateRepository.updateUser(lobby.code, lobbyUser.userId, {
                playedTheGame: userPlayedTheGame,
                voteSkip: false,
            })
        }

        await this.lobbyGateway.sendLobbyUsers(lobby.code)
        await this.lobbyGateway.sendUpdateToRoom(lobby.code)
        this.lobbyGateway.sendAnswer(currentLobbyMusic)

        const musicCount = await this.lobbyStateRepository.countMusics(lobby.code)
        if (
            lobby.currentLobbyMusicPosition === musicCount &&
            lobby.custom &&
            lobby.musicNumber !== -1
        ) {
            const resultJobId = `lobby-${lobby.code}-result-${lobby.gameSeq}-${Date.now()}`
            await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
                ...current,
                activeJobId: resultJobId,
            }))
            await this.lobbyQueue.add(
                'result',
                { lobbyCode: lobby.code, gameSeq: lobby.gameSeq },
                {
                    delay: 10_000,
                    jobId: resultJobId,
                },
            )
        } else {
            const bufferJobId = `lobby-${lobby.code}-bufferMusic-${lobby.gameSeq}-${Date.now()}`
            await this.lobbyStateRepository.updateLobby(lobby.code, (current) => ({
                ...current,
                activeJobId: bufferJobId,
            }))
            await this.lobbyQueue.add(
                'bufferMusic',
                { lobbyCode: lobby.code, gameSeq: lobby.gameSeq },
                {
                    delay: 5 * 1000,
                    jobId: bufferJobId,
                },
            )
        }

        if (
            lobby.gameMode === LobbyGameModes.LocalCouch ||
            (!lobby.custom && lobby.musicNumber === -1)
        ) {
            return
        }

        const updatedPlayers = (await this.lobbyStateRepository.getUsers(lobby.code)).filter(
            (user) =>
                !user.disconnected &&
                (user.role === LobbyUserRole.Host || user.role === LobbyUserRole.Player),
        )
        for (const lobbyUser of updatedPlayers) {
            const userPlayedTheGame =
                lobbyUser.playedTheGame ??
                (await this.usersRepository.hasPlayedGame(
                    lobbyUser.userId,
                    currentLobbyMusic.gameId,
                ))

            await this.gameToMusicsRepository.recordAccuracyAndRecompute({
                gameToMusicId: currentLobbyMusic.gameToMusicId,
                userId: lobbyUser.userId,
                playedTheGame: Boolean(userPlayedTheGame),
                correctAnswer: Boolean(lobbyUser.correctAnswer),
                hintMode: lobbyUser.hintMode,
            })
        }
    }

    async result(job: Job<LobbyJobData>): Promise<void> {
        const { lobbyCode, gameSeq } = this.getJobData(job)
        this.logger.debug(`Show lobby ${lobbyCode} results`)

        let lobby = await this.lobbyStateRepository.getLobby(lobbyCode)
        if (lobby === null || lobby.status !== LobbyStatuses.AnswerReveal) {
            this.logger.warn(`Result: lobby ${lobbyCode} ERROR: Lobby unavailable`)
            return
        }
        if (gameSeq !== undefined && lobby.gameSeq !== gameSeq) {
            this.logger.debug(`Job ${job.name} ignored for stale gameSeq in lobby ${lobbyCode}`)
            return
        }
        if (lobby.isPaused) {
            return
        }

        lobby =
            (await this.lobbyStateRepository.updateLobby(lobbyCode, (current) => ({
                ...current,
                status: LobbyStatuses.Result,
                activeJobId: null,
            }))) ?? lobby

        const lobbyUsers = await this.lobbyStateRepository.getUsers(lobby.code)
        await this.lobbyStatService.retrieveResultData(lobby.code, lobbyUsers)
        await this.lobbyGateway.sendLobbyUsers(lobby.code, lobbyUsers)
        await this.lobbyGateway.sendResultData(lobby.code)
        await this.lobbyGateway.sendUpdateToRoom(lobby.code)
    }

    async restart(job: Job<LobbyJobData>): Promise<void> {
        const { lobbyCode } = this.getJobData(job)
        this.logger.debug(`Set lobby ${lobbyCode} back to waiting`)

        await this.resetLobby(lobbyCode)
    }

    private async resetLobby(lobbyCode: string): Promise<void> {
        let lobby = await this.lobbyStateRepository.getLobby(lobbyCode)
        if (lobby === null) {
            this.logger.warn(`Reset lobby: lobby ${lobbyCode} ERROR: Lobby has been deleted`)
            return
        }

        await this.lobbyUserService.removeLobbyJobs(lobbyCode)
        const clipPaths = await this.lobbyStateRepository.clearMusics(lobbyCode)
        await this.lobbyStateRepository.deleteClips(clipPaths)
        await this.lobbyStatService.deleteLobbyStatsKeys(lobbyCode)

        lobby =
            (await this.lobbyStateRepository.updateLobby(lobbyCode, (current) => ({
                ...current,
                status: LobbyStatuses.Waiting,
                loopsWithNoUsers: 0,
                currentLobbyMusicPosition: null,
                voteSkip: 0,
                isPaused: false,
                pausedJobName: null,
                pausedJobRemainingDelay: null,
                pausedJobData: null,
                activeJobId: null,
                gameSeq: (current.gameSeq ?? 0) + 1,
            }))) ?? lobby

        await this.removeDisconnectedUsers(lobby)

        const stillExists = await this.lobbyStateRepository.getLobby(lobbyCode)
        if (!stillExists) {
            return
        }

        await this.resetUserState(lobbyCode)

        await this.lobbyGateway.sendLobbyUsers(lobbyCode)
        this.lobbyGateway.sendLobbyReset(stillExists, 0)
    }

    private async resetUserState(lobbyCode: string): Promise<void> {
        await this.lobbyStateRepository.updateAllUsers(lobbyCode, (lobbyUser) => ({
            ...lobbyUser,
            role:
                lobbyUser.role === LobbyUserRole.Spectator ? LobbyUserRole.Player : lobbyUser.role,
            correctAnswer: null,
            answer: null,
            status: null,
            playedTheGame: null,
            points: 0,
            musicGuessedRight: 0,
            tries: 0,
            hintMode: false,
            keepHintMode: false,
            voteSkip: false,
        }))
    }

    private async removeDisconnectedUsers(lobby: {
        code: string
        gameMode: LobbyGameModes
    }): Promise<void> {
        const users = await this.lobbyStateRepository.getUsers(lobby.code)
        const disconnectedLobbyUsers = users.filter((user) => user.disconnected)

        if (lobby.gameMode !== LobbyGameModes.LocalCouch) {
            // remove disconnected users
            for (const disconnectedLobbyUser of disconnectedLobbyUsers) {
                await this.lobbyStateRepository.removeUser(lobby.code, disconnectedLobbyUser.userId)
                await this.lobbyUserService.handlePlayerDisconnected(disconnectedLobbyUser)
            }
        } else {
            for (const disconnectedLobbyUser of disconnectedLobbyUsers) {
                await this.lobbyStateRepository.updateUser(
                    lobby.code,
                    disconnectedLobbyUser.userId,
                    { disconnected: false },
                )
            }
        }
    }

    async disconnectUser(job: Job<DisconnectUserJobData | number>): Promise<void> {
        if (typeof job.data !== 'object' || job.data === null) {
            return
        }
        const { lobbyCode, userId } = job.data
        const lobbyUser = await this.lobbyStateRepository.getUser(lobbyCode, userId)
        if (lobbyUser === null || !lobbyUser.toDisconnect) {
            return
        }
        const lobby = await this.lobbyStateRepository.getLobby(lobbyCode)
        if (lobby === null) {
            return
        }

        if (
            lobby.status === LobbyStatuses.Waiting ||
            lobby.status === LobbyStatuses.Result ||
            lobbyUser.role === LobbyUserRole.Spectator ||
            (!lobby.custom && lobby.musicNumber === -1)
        ) {
            await this.lobbyStateRepository.removeUser(lobbyCode, userId)
        } else {
            await this.lobbyStateRepository.updateUser(lobbyCode, userId, {
                disconnected: true,
            })
        }

        await this.lobbyUserService.handlePlayerDisconnected(lobbyUser)
    }

    private getJobData(job: Job<LobbyJobData>): {
        lobbyCode: string
        skipped: boolean
        gameSeq?: number
    } {
        if (typeof job.data === 'string') {
            return { lobbyCode: job.data, skipped: false }
        }
        return {
            lobbyCode: job.data?.lobbyCode ?? '',
            skipped: Boolean(job.data?.skipped),
            gameSeq: job.data?.gameSeq,
        }
    }

    @OnWorkerEvent('stalled')
    onStalled(jobId: string, prev: string): void {
        this.logger.error(`Job stalled ${jobId} (previous state: ${prev})`)
    }

    @OnWorkerEvent('error')
    onError(error: Error): void {
        this.logger.error(`Job error`)
        this.logger.error(`${error.message}`)
        this.logger.error(`${error.stack}`)
    }

    @OnWorkerEvent('completed')
    onComplete(job: Job): void {
        this.logger.log(
            `Job completed ${job.id} of type ${job.name} with data ${JSON.stringify(job.data)}...`,
        )
    }

    @OnWorkerEvent('failed')
    onFail(job: Job | undefined, err: Error): void {
        if (!job) {
            this.logger.error(`Job failed due to error: ${err.message}`, err.stack)
            return
        }
        this.logger.error(
            `Job failed ${job.id} of type ${job.name} with data ${JSON.stringify(job.data)}... due to error:`,
        )
        this.logger.error(`${err.message}`)
        this.logger.error(`${err.stack}`)

        if (job.name === 'disconnectUser') {
            return
        }
        const { lobbyCode } = this.getJobData(job as Job<LobbyJobData>)
        if (!lobbyCode) {
            return
        }
        this.logger.debug(`Set lobby ${lobbyCode} back to waiting after error`)

        void this.resetLobby(lobbyCode)
    }
}
