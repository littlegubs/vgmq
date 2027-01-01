import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core'
import { User } from '../../shared/models/user'
import { Lobby } from '../../shared/models/lobby'
import { LobbyHttpService } from '../../core/http/lobby.http.service'
import { MatDialog } from '@angular/material/dialog'
import { EMPTY, firstValueFrom, fromEvent, merge, of, Subscription, timer } from 'rxjs'
import { catchError, exhaustMap, switchMap } from 'rxjs/operators'
import { EditUsernameDialogComponent } from './components/edit-username-dialog/edit-username-dialog.component'
import { ProfileHttpService } from '../../core/http/profile.http.service'
import { RouterLink } from '@angular/router'
import { HomeLobbyComponent } from './components/home-lobby/home-lobby.component'

const LOBBY_POLL_INTERVAL_MS = 10_000

@Component({
  selector: 'app-home',
  templateUrl: './home.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [RouterLink, HomeLobbyComponent],
})
export class HomeComponent implements OnInit, OnDestroy {
  publicLobbies: Lobby[]
  customLobbies: Lobby[]
  user: User
  subscriptions: Subscription[] = []

  constructor(
    private lobbyHttpService: LobbyHttpService,
    private dialog: MatDialog,
    private profileHttpService: ProfileHttpService,
  ) {}

  ngOnDestroy(): void {
    this.subscriptions.forEach((sb) => sb.unsubscribe())
  }

  async ngOnInit(): Promise<void> {
    const polling$ = merge(of(null), fromEvent(document, 'visibilitychange')).pipe(
      switchMap(() =>
        document.visibilityState === 'hidden'
          ? EMPTY
          : timer(0, LOBBY_POLL_INTERVAL_MS).pipe(
              exhaustMap(() => this.lobbyHttpService.list().pipe(catchError(() => EMPTY))),
            ),
      ),
    )
    this.subscriptions = [
      polling$.subscribe((res: Lobby[]) => {
        this.publicLobbies = res.filter((lobby) => !lobby.custom)
        this.customLobbies = res.filter((lobby) => lobby.custom)
      }),
    ]
    const shouldChangeUsername = await firstValueFrom(this.profileHttpService.shouldChangeUsername())
    if (shouldChangeUsername) {
      this.dialog.open(EditUsernameDialogComponent, { disableClose: true })
    }
  }
}
