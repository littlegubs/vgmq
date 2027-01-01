import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core'
import { LobbyHttpService } from '../../core/http/lobby.http.service'
import { ActivatedRoute, Router, RouterLink } from '@angular/router'
import { Lobby, LobbyStatuses, Message } from '../../shared/models/lobby'
import { MatDialog } from '@angular/material/dialog'
import { Subscription, timer } from 'rxjs'
import { LobbyService } from '../../core/services/lobby.service'
import { GameSearchService } from '../../core/services/game-search.service'
import { PasswordDialogComponent } from './components/password-dialog/password-dialog.component'
import { LobbySocket } from '../../core/socket/lobby.socket'
import { AuthService } from '../../core/services/auth.service'
import { LobbyStore } from '../../core/store/lobby.store'
import { LobbyUser } from '../../shared/models/lobby-user'
import { MatSnackBar } from '@angular/material/snack-bar'
import { LobbyMusic } from '../../shared/models/lobby-music'
import { NgClass } from '@angular/common'
import { WaitingComponent } from './waiting/waiting.component'
import { PlayingComponent } from './playing/playing.component'
import { ResultComponent } from './result/result.component'
import { UsersComponent } from './components/users/users.component'

type LobbyConnectionPhase = 'connecting' | 'booting' | 'joining'

const COLD_START_HINT_DELAY_MS = 2_000

@Component({
  selector: 'app-lobby',
  templateUrl: './lobby.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [NgClass, WaitingComponent, PlayingComponent, ResultComponent, UsersComponent, RouterLink],
})
export class LobbyComponent implements OnInit, OnDestroy {
  lobbyCode: string
  lobby?: Lobby
  lobbyStatuses = LobbyStatuses
  connectionPhase: LobbyConnectionPhase = 'connecting'
  connectRetries = 0
  subscriptions: Subscription[] = []

  constructor(
    private lobbyHttpService: LobbyHttpService,
    public lobbyService: LobbyService,
    private router: Router,
    private route: ActivatedRoute,
    private dialog: MatDialog,
    private socket: LobbySocket,
    private authService: AuthService,
    private lobbyStore: LobbyStore,
    private snackBar: MatSnackBar,
    private gameSearchService: GameSearchService,
  ) {}

  ngOnDestroy(): void {
    this.lobbyStore.setMessages([])
    this.subscriptions.forEach((sb) => sb.unsubscribe())
    this.lobbyStore.disconnect()
    this.socket.disconnect()
  }

  ngOnInit(): void {
    void this.gameSearchService.sync().catch((): undefined => undefined)
    this.subscriptions = [
      this.route.paramMap.subscribe((params) => {
        this.lobbyCode = params.get('code')
      }),
      timer(COLD_START_HINT_DELAY_MS).subscribe(() => {
        if (!this.lobby && !this.socket.connected) {
          this.connectionPhase = 'booting'
        }
      }),
      this.socket.fromEvent('connect').subscribe(() => {
        this.connectRetries = 0
        if (!this.lobby) {
          this.connectionPhase = 'joining'
          this.lobbyService.join(this.lobbyCode)
        }
      }),
      this.socket.fromEvent('connect_error').subscribe((error: Error) => {
        if (error?.message === 'Unauthorized') {
          // Reconnect with a refreshed JWT; LobbySocket.connect() updates auth and 'connect' emits 'join'.
          this.authService.refreshToken().subscribe(() => {
            this.socket.connect()
          })
        } else if (!this.lobby) {
          this.connectRetries++
          this.connectionPhase = 'booting'
        }
      }),
      this.socket.fromEvent('NotFoundException').subscribe(() => {
        void this.router.navigate(['/'])
      }),
      this.socket.fromEvent('UnauthorizedException').subscribe((payload: { message: string }) => {
        if (payload?.message === 'Banned') {
          this.snackBar.open('You have been banned from this lobby.', undefined, {
            horizontalPosition: 'end',
            verticalPosition: 'bottom',
            panelClass: 'danger',
            duration: 5000,
          })
          void this.router.navigate(['/'])
        }
      }),
      this.socket.fromEvent('MissingPasswordException').subscribe(() => {
        const passwordDialog = this.dialog.open(PasswordDialogComponent, {
          data: this.lobbyCode,
        })
        passwordDialog.afterClosed().subscribe(() => {
          if (this.lobby === undefined) {
            void this.router.navigate(['/'])
          }
        })
      }),
      this.socket.fromEvent('error').subscribe((err: string) => {
        this.lobbyStore.setLobbyError(err)
      }),
      this.socket.fromEvent('lobbyJoined').subscribe((event: Lobby) => {
        this.lobby = event
        this.lobbyStore.setLobby(this.lobby)
        void this.lobbyStore.getCurrentRoundAudioBuffer()
      }),
      this.socket.fromEvent('lobbyUsers').subscribe((event: LobbyUser[]) => {
        this.lobbyStore.setUsers(event)
      }),
      this.socket.fromEvent('lobby').subscribe((event: Lobby) => {
        this.lobby = event
        this.lobbyStore.setLobby(this.lobby)
      }),
      this.socket.fromEvent('lobbyStartBuffer').subscribe(() => {
        this.lobbyStore.setLobbyServerBuffer(true)
        this.lobbyStore.resetLobbyError()
      }),
      this.socket.fromEvent('lobbyBufferEnd').subscribe(() => {
        this.lobbyStore.setLobbyServerBuffer(false)
      }),
      this.socket.fromEvent('currentRoundBufferReady').subscribe(async () => {
        await this.lobbyStore.getCurrentRoundAudioBuffer()
        this.socket.emit('readyToPlayMusic')
      }),
      this.socket
        .fromEvent('currentLobbyMusic')
        .subscribe((event: { contributeToMissingData: boolean; musicFinishesIn: number }) => {
          this.lobbyStore.setCurrentLobbyMusic(event as LobbyMusic)
        }),
      this.socket.fromEvent('lobbyAnswer').subscribe((answer: LobbyMusic) => {
        this.lobbyStore.setCurrentLobbyMusicAnswer(answer)
      }),
      this.socket.fromEvent('lobbyUser').subscribe((answer: LobbyUser) => {
        this.lobbyStore.updateLobbyUser(answer)
      }),
      this.socket.fromEvent('lobbyReset').subscribe((event: Lobby) => {
        this.lobby = event
        this.lobbyStore.setLobby(this.lobby)
        this.lobbyStore.resetLobbyAudioBuffer()
        this.lobbyStore.setCurrentLobbyMusicAnswer(null)
      }),
      this.socket.fromEvent('lobbyToast').subscribe((message: string) => {
        this.snackBar.open(message, undefined, {
          horizontalPosition: 'end',
          verticalPosition: 'bottom',
          panelClass: 'danger',
          duration: 5000,
        })
      }),
      this.socket.fromEvent('disconnect').subscribe(() => {
        void this.router.navigate(['/'])
      }),
      this.socket.fromEvent('chat').subscribe((payload: Message) => {
        this.lobbyStore.addMessage(payload)
      }),
      this.socket.fromEvent('hintModeGames').subscribe((payload: string[]) => {
        this.lobbyStore.setHintModeGames(payload)
      }),
      this.socket.fromEvent('lobbyLoadProgress').subscribe((progress: number) => {
        this.lobbyStore.setLobbyLoadProgress(progress)
      }),
      this.socket.fromEvent('result').subscribe((data: { patreons: string[]; databaseContributors: string[] }) => {
        this.lobbyStore.setResultData(data)
      }),
    ]
    if (this.socket.connected) {
      this.connectionPhase = 'joining'
      this.lobbyService.join(this.lobbyCode)
    } else {
      this.socket.connect()
    }
  }
}
