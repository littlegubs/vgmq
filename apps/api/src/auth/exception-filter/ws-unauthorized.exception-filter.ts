import { ArgumentsHost, Catch, UnauthorizedException } from '@nestjs/common'
import { BaseWsExceptionFilter } from '@nestjs/websockets'

import { LobbyStateRepository } from '../../lobbies/redis/lobby-state.repository'
import { AuthenticatedSocket } from '../../lobbies/socket-middleware'

@Catch(UnauthorizedException)
export class WsUnauthorizedExceptionFilter extends BaseWsExceptionFilter {
    constructor(private readonly lobbyStateRepository: LobbyStateRepository) {
        super()
    }

    async catch(exception: UnauthorizedException, host: ArgumentsHost): Promise<void> {
        super.catch(exception, host)

        const [socket] = host.getArgs<[AuthenticatedSocket]>()
        if (socket.user !== undefined) {
            const lobbyUser = await this.lobbyStateRepository.getUserByUserId(socket.user.id)
            if (lobbyUser !== null) {
                await this.lobbyStateRepository.updateUser(lobbyUser.lobbyCode, socket.user.id, {
                    isReconnecting: true,
                })
            }
        }

        socket.emit(exception.name, {
            status: 'error',
            message: exception.message,
        })
    }
}
