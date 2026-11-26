import { Socket } from 'ngx-socket-io'
import { AuthService } from '../services/auth.service'
import { ApplicationRef, Injectable } from '@angular/core'
import { environment } from '../../../environments/environment'

@Injectable()
export class LobbyListSocket extends Socket {
  constructor(private authService: AuthService, appRef: ApplicationRef) {
    super({ url: `${environment.lobbySocketUrl}/list`, options: { transports: ['websocket'] } }, appRef)
    this.ioSocket['auth'] = { token: this.authService.getAccessToken() }
  }
}
