import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core'
import { Subscription } from 'rxjs'

import { GameSearchService } from './core/services/game-search.service'
import { UserStore } from './core/store/user.store'
import { RouterOutlet } from '@angular/router'

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [RouterOutlet],
})
export class AppComponent implements OnInit, OnDestroy {
  private userLoggedInSubscription?: Subscription

  constructor(
    private userStore: UserStore,
    private gameSearchService: GameSearchService,
  ) {}

  ngOnInit(): void {
    this.userLoggedInSubscription = this.userStore.userLoggedIn.subscribe((loggedIn: boolean): void => {
      if (loggedIn) {
        void this.gameSearchService.sync().catch((): undefined => undefined)
      }
    })
  }

  ngOnDestroy(): void {
    this.userLoggedInSubscription?.unsubscribe()
  }
}
