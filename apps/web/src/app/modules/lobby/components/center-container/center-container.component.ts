import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core'
import { LobbyStore } from '../../../../core/store/lobby.store'
import { Lobby, LobbyHintMode, LobbyStatuses } from '../../../../shared/models/lobby'
import { Subscription } from 'rxjs'
import { LobbyUser, LobbyUserRoles, LobbyUserStatus } from '../../../../shared/models/lobby-user'
import { NgClass } from '@angular/common'
import { MatProgressBar } from '@angular/material/progress-bar'
import { HintModeToggleComponent } from '../hint-mode-toggle/hint-mode-toggle.component'
import { CountdownComponent } from '../countdown/countdown.component'
import { HintModeComponent } from '../hint-mode/hint-mode.component'
import { AnswerSelectComponent } from '../answer-select/answer-select.component'
import { AudioPlayerComponent } from '../audio-player/audio-player.component'
import { CountdownProgressComponent } from '../countdown-progress/countdown-progress.component'
import { AnswerRevealMediaComponent } from '../answer-reveal-media/answer-reveal-media.component'

@Component({
  selector: 'app-lobby-center-container',
  templateUrl: './center-container.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    NgClass,
    MatProgressBar,
    HintModeToggleComponent,
    CountdownComponent,
    HintModeComponent,
    AnswerSelectComponent,
    AudioPlayerComponent,
    CountdownProgressComponent,
    AnswerRevealMediaComponent,
  ],
})
export class CenterContainerComponent implements OnInit, OnDestroy {
  answer?: string | null
  subscriptions: Subscription[] = []
  lobby?: Lobby | null
  canPlayMusic = false
  lobbyStatuses = LobbyStatuses
  lobbyUserStatus = LobbyUserStatus
  lobbyHintModes = LobbyHintMode
  lobbyUserRoles = LobbyUserRoles
  me: LobbyUser
  loadProgress = 0
  error?: string
  serverBuffering = false
  constructor(private lobbyStore: LobbyStore) {}

  ngOnInit(): void {
    this.subscriptions = [
      this.lobbyStore.canPlayMusic.subscribe((canPlayMusic) => {
        this.canPlayMusic = canPlayMusic
      }),
      this.lobbyStore.lobby.subscribe((lobby) => {
        this.lobby = lobby
      }),
      this.lobbyStore.me.subscribe((me) => {
        this.me = me
      }),
      this.lobbyStore.lobbyLoadProgress.subscribe((progress) => {
        this.loadProgress = progress
      }),
      this.lobbyStore.error.subscribe((error) => {
        this.error = error
      }),
      this.lobbyStore.lobbyServerBuffer.subscribe((buffering) => {
        this.serverBuffering = buffering
      }),
    ]
  }

  ngOnDestroy(): void {
    this.subscriptions.forEach((sb) => sb.unsubscribe())
  }

  play(): void {
    this.lobbyStore.setResumeMusic()
  }

  showAnswerComponent(): boolean {
    return (
      this.me?.role !== LobbyUserRoles.Spectator &&
      !this.me?.hintMode &&
      this.lobby?.status === LobbyStatuses.PlayingMusic
    )
  }

  showEmptyTopDiv(): boolean {
    return (
      this.lobby?.status === LobbyStatuses.Buffering ||
      this.lobby?.status === LobbyStatuses.Loading ||
      this.lobby?.hintMode !== LobbyHintMode.Allowed
    )
  }

  showEmptyBottomDiv(): boolean {
    return (
      this.lobby?.status === LobbyStatuses.Buffering ||
      this.lobby?.status === LobbyStatuses.Loading ||
      this.me?.role === LobbyUserRoles.Spectator
    )
  }
}
