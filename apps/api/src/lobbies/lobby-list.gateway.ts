import { UseFilters, UseGuards } from '@nestjs/common'
import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets'
import { Server } from 'socket.io'

import { WsNotFoundExceptionFilter } from '../auth/exception-filter/ws-not-found.exception-filter'
import { WsGuard } from '../auth/guards/ws.guard'
import { LobbyListDto } from './redis/lobby-redis.types'

@UseFilters(WsNotFoundExceptionFilter)
@WebSocketGateway({
    cors: {
        origin: '*',
    },
    namespace: '/list',
})
@UseGuards(WsGuard)
export class LobbyListGateway {
    @WebSocketServer()
    server?: Server

    sendLobbyList(lobbies: LobbyListDto[]): void {
        this.server?.emit('lobbyList', lobbies)
    }
}
