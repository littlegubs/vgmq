import { Inject, Injectable } from '@nestjs/common'
import { Emitter } from '@socket.io/redis-emitter'
import type { RedisClientType } from 'redis'

import { toLobbyDto, toLobbyUserDto } from './redis/lobby-redis.serializers'
import type { RedisLobbyUser } from './redis/lobby-redis.types'
import { LobbyStateRepository } from './redis/lobby-state.repository'

@Injectable()
export class LobbyEmitterService {
    private readonly emitter: Emitter

    constructor(
        @Inject('RedisClient') private readonly redisClient: RedisClientType,
        private readonly lobbyStateRepository: LobbyStateRepository,
    ) {
        this.emitter = new Emitter(this.redisClient)
    }

    async sendUpdateToRoom(code: string): Promise<void> {
        const lobby = await this.lobbyStateRepository.getLobby(code)
        if (!lobby) return
        const musicCount = await this.lobbyStateRepository.countMusics(code)
        this.emitter.to(lobby.code).emit('lobby', toLobbyDto(lobby, musicCount))
    }

    async sendLobbyUsers(lobbyCode: string, lobbyUsers?: RedisLobbyUser[]): Promise<void> {
        const users = lobbyUsers ?? (await this.lobbyStateRepository.getUsers(lobbyCode))
        this.emitter.to(lobbyCode).emit(
            'lobbyUsers',
            users.map((user) => toLobbyUserDto(user)),
        )
    }

    emitChat(lobbyCode: string, username: string | null, message: string): void {
        this.emitter.to(lobbyCode).emit('chat', { username, message })
    }

    sendLobbyClosed(lobbyCode: string): void {
        this.emitter.in(lobbyCode).disconnectSockets(true)
    }

    disconnectUser(lobbyCode: string, userId: number): void {
        this.emitter.in(`lobby:${lobbyCode}:user:${userId}`).disconnectSockets(true)
    }
}
