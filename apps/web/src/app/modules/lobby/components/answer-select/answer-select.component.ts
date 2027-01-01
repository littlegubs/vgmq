import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  ChangeDetectionStrategy,
} from '@angular/core'
import { debounceTime, firstValueFrom, from, Observable, of, Subscription } from 'rxjs'
import { FormControl, FormsModule, ReactiveFormsModule } from '@angular/forms'
import { Lobby } from '../../../../shared/models/lobby'
import { LobbyStore } from '../../../../core/store/lobby.store'
import { GameSearchService } from '../../../../core/services/game-search.service'
import { LobbySocket } from '../../../../core/socket/lobby.socket'
import { catchError, distinctUntilChanged, switchMap } from 'rxjs/operators'
import { LobbyUser } from '../../../../shared/models/lobby-user'
import { MatAutocompleteTrigger, MatAutocomplete, MatOption } from '@angular/material/autocomplete'
import { GameAutocompleteResponse } from '../../../../shared/models/game'
import { MatError, MatFormField } from '@angular/material/form-field'
import { MatInput } from '@angular/material/input'
import { NgClass, AsyncPipe, SlicePipe } from '@angular/common'

@Component({
  selector: 'app-lobby-answer',
  templateUrl: './answer-select.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    MatError,
    FormsModule,
    MatFormField,
    MatInput,
    MatAutocompleteTrigger,
    ReactiveFormsModule,
    MatAutocomplete,
    MatOption,
    NgClass,
    AsyncPipe,
    SlicePipe,
  ],
})
export class AnswerSelectComponent implements OnInit, AfterViewInit, OnDestroy {
  myControl = new FormControl()
  gameNames: Observable<GameAutocompleteResponse[]>
  lobby: Lobby
  me: LobbyUser | null = null
  subscriptions: Subscription[] = []
  @ViewChild('answerInput') answerInput: ElementRef
  @ViewChild('trigger') matAutocompleteTrigger: MatAutocompleteTrigger
  autocompleteFailed = false

  constructor(
    private lobbyStore: LobbyStore,
    private gameSearchService: GameSearchService,
    private socket: LobbySocket,
  ) {}

  ngOnInit(): void {
    this.gameNames = this.myControl.valueChanges.pipe(
      distinctUntilChanged(),
      debounceTime(30),
      switchMap((name: string) => {
        if (!name?.trim()) {
          return of([])
        }
        this.autocompleteFailed = false

        return from(this.gameSearchService.search(name, this.lobby?.allowCollectionAnswer ?? false)).pipe(
          catchError(() => {
            this.autocompleteFailed = true

            return of([])
          }),
        )
      }),
    )
  }

  async ngAfterViewInit(): Promise<void> {
    this.lobby = await firstValueFrom(this.lobbyStore.lobby)
    this.answerInput.nativeElement.focus()
    this.subscriptions = [
      this.lobbyStore.lobby.subscribe((lobby) => {
        this.lobby = lobby
        const lobbyIsPaused = lobby?.isPaused ?? false
        if (lobbyIsPaused) {
          this.myControl.disable()
        } else {
          this.myControl.enable()
        }
      }),

      this.lobbyStore.me.subscribe((me) => {
        if (me?.correctAnswer === true) {
          this.myControl.disable()
        }
      }),
    ]
  }

  submit(): void {
    this.socket.emit('answer', this.myControl.value)
    this.myControl.setValue(null)
  }

  ngOnDestroy(): void {
    this.subscriptions.forEach((sb) => sb.unsubscribe())
  }
}
