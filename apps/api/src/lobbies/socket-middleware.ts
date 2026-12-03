import { UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Socket } from 'socket.io'

import type { User } from '../users/user.types'
import { UsersService } from '../users/users.service'
import { LobbyStateRepository } from './redis/lobby-state.repository'

export class AuthenticatedSocket extends Socket {
    user: User
}

export type SocketMiddleware = (socket: Socket, next: (err?: Error) => void) => void
export const WSAuthMiddleware = (
    jwtService: JwtService,
    userService: UsersService,
    lobbyStateRepository: LobbyStateRepository,
): SocketMiddleware => {
    return async (socket: Socket, next): Promise<void> => {
        try {
            const jwtPayload: {
                username: string
            } = jwtService.verify(socket.handshake.auth.token ?? '')
            const user = await userService.findByUsername(jwtPayload.username)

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
