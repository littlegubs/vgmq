import { Socket } from 'ngx-socket-io'
import { AuthService } from '../services/auth.service'
import { ApplicationRef, Injectable } from '@angular/core'
import { environment } from '../../../environments/environment'

@Injectable()
export class LobbySocket extends Socket {
  lastTriedOutputEventName?: string
  lastTriedOutputArgs?: any[]

  constructor(
    private authService: AuthService,
    appRef: ApplicationRef,
  ) {
    super({ url: environment.lobbySocketUrl, options: { transports: ['websocket'], autoConnect: false } }, appRef)
    this.ioSocket['auth'] = { token: this.authService.getAccessToken() }
  }

  connect(): this {
    this.ioSocket['auth'] = { token: this.authService.getAccessToken() }

    return super.connect()
  }

  emit(_eventName: string, ..._args: any[]): any {
    this.ioSocket['auth'] = { token: this.authService.getAccessToken() }
    this.lastTriedOutputEventName = _eventName
    this.lastTriedOutputArgs = _args

    return super.emit(_eventName, ..._args)
  }

  emitWithoutSaving(_eventName: string, ..._args: any[]): any {
    this.ioSocket['auth'] = { token: this.authService.getAccessToken() }

    return super.emit(_eventName, ..._args)
  }
}
