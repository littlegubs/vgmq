import { Injectable } from '@nestjs/common'
import { PassportStrategy } from '@nestjs/passport'
import { Strategy } from 'passport-jwt'
import { Socket } from 'socket.io'

import { LobbyStateRepository } from '../../lobbies/redis/lobby-state.repository'
import type { User } from '../../users/user.types'
import { UsersService } from '../../users/users.service'

@Injectable()
export class WsStrategy extends PassportStrategy(Strategy, 'ws') {
    constructor(
        private usersService: UsersService,
        private lobbyStateRepository: LobbyStateRepository,
    ) {
        super({
            jwtFromRequest: (req: Socket): string | null => {
                const token = req.handshake.auth.token

                return typeof token === 'string' ? token : null
            },
            ignoreExpiration: false,
            secretOrKey: process.env.JWT_SECRET!,
        })
    }

    async validate(payload: { username: string }): Promise<User | null> {
        const user = await this.usersService.findByUsername(payload.username)
        if (user !== null) {
            const lobbyUser = await this.lobbyStateRepository.getUserByUserId(user.id)
            if (lobbyUser !== null) {
                await this.lobbyStateRepository.updateUser(lobbyUser.lobbyCode, user.id, {
                    toDisconnect: false,
                })
            }
        }
        return user
    }
}
