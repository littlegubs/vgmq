import { UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Socket } from 'socket.io'

import type { User } from '../users/user.types'
import { UsersRepository } from '../users/users.repository'
import { LobbyStateRepository } from './redis/lobby-state.repository'

export class AuthenticatedSocket extends Socket {
    user: User
}

export type SocketMiddleware = (socket: Socket, next: (err?: Error) => void) => void
export const WSAuthMiddleware = (
    jwtService: JwtService,
    usersRepository: UsersRepository,
    lobbyStateRepository: LobbyStateRepository,
): SocketMiddleware => {
    return async (socket: Socket, next): Promise<void> => {
        try {
            const jwtPayload: {
                username: string
            } = jwtService.verify(socket.handshake.auth.token ?? '')
            const user = await usersRepository.findByUsername(jwtPayload.username, {
                enabledOnly: true,
            })

            if (user !== null) {
                const lobbyUser = await lobbyStateRepository.getUserByUserId(user.id)
                if (lobbyUser !== null) {
                    await lobbyStateRepository.updateUser(lobbyUser.lobbyCode, user.id, {
                        toDisconnect: false,
                    })
                }
                ;(socket as AuthenticatedSocket).user = user
                next()
            } else {
                next(new UnauthorizedException())
            }
        } catch {
            next(new UnauthorizedException())
        }
    }
}
