import { Component, ChangeDetectionStrategy, OnInit } from '@angular/core'
import { environment } from '../../../../environments/environment'
import { ConfigComponent } from '../components/config/config.component'

@Component({
  selector: 'app-create',
  templateUrl: './create.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [ConfigComponent],
})
export class CreateComponent implements OnInit {
  constructor() {}

  ngOnInit(): void {
    // Pre-warm realtime Cloud Run while the user configures the lobby.
    void fetch(environment.lobbySocketUrl, { mode: 'no-cors' }).catch((): undefined => undefined)
  }
}
