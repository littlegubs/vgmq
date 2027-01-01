import { Component, OnInit, ChangeDetectionStrategy } from '@angular/core'
import { LobbyStore } from '../../../core/store/lobby.store'
import { LocalStorageHelper } from '../../../core/helpers/local-storage-helper'
import { ButtonPlayComponent } from '../components/button-play/button-play.component'
import { InformationComponent } from '../components/information/information.component'
import { AnswerRevealComponent } from '../components/answer-reveal/answer-reveal.component'
import { ScoreComponent } from '../components/score/score.component'
import { CenterContainerComponent } from '../components/center-container/center-container.component'
import { ChatComponent } from '../components/chat/chat.component'
import { VisualizerComponent } from '../components/visualizer/visualizer.component'

@Component({
  selector: 'app-lobby-playing',
  templateUrl: './playing.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    ButtonPlayComponent,
    InformationComponent,
    AnswerRevealComponent,
    ScoreComponent,
    CenterContainerComponent,
    ChatComponent,
    VisualizerComponent,
  ],
})
export class PlayingComponent implements OnInit {
  meIsPremium: boolean = false

  constructor(
    private lobbyStore: LobbyStore,
    public localStorageHelper: LocalStorageHelper,
  ) {}

  ngOnInit(): void {
    this.lobbyStore.me.subscribe((me) => {
      if (me !== null) {
        this.meIsPremium = me.user.premium
      }
    })
  }
}
