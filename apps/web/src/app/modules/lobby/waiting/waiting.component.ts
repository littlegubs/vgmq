import { Component, ChangeDetectionStrategy } from '@angular/core'
import { ButtonPlayComponent } from '../components/button-play/button-play.component'
import { ConfigComponent } from '../components/config/config.component'
import { ChatComponent } from '../components/chat/chat.component'

@Component({
  selector: 'app-lobby-waiting',
  templateUrl: './waiting.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [ButtonPlayComponent, ConfigComponent, ChatComponent],
})
export class WaitingComponent {}
