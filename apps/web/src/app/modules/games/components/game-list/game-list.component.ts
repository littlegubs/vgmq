import { Component, HostListener, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core'
import { debounceTime, Subscription } from 'rxjs'
import { finalize } from 'rxjs/operators'
import { Game, GameSearchSortBy } from '../../../../shared/models/game'
import { GameHttpService } from '../../../../core/http/game-http.service'
import { FormControl, FormGroup, FormsModule, ReactiveFormsModule } from '@angular/forms'
import { ActivatedRoute, Params, Router } from '@angular/router'
import { MatDialog } from '@angular/material/dialog'
import { ImportGameDialogComponent } from './import-game-dialog/import-game-dialog.component'
import { AuthService } from '../../../../core/services/auth.service'
import { MatCheckbox } from '@angular/material/checkbox'
import { GameItemComponent } from '../../../../shared/components/game-item/game-item.component'
import { GameShowComponent } from '../game-show/game-show.component'

@Component({
  selector: 'app-game-list',
  templateUrl: './game-list.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [FormsModule, ReactiveFormsModule, MatCheckbox, GameItemComponent, GameShowComponent],
})
export class GameListComponent implements OnInit, OnDestroy {
  games: Game[] = []
  gamesCount: number
  loading = false
  hasMore = false
  myGames = false
  form: FormGroup
  scrollLoading = false
  innerWidth: number
  selectedGameIndex: number
  private searchSub?: Subscription
  private loadMoreSub?: Subscription

  gameSearchSortBy = GameSearchSortBy

  constructor(
    private gameHttpService: GameHttpService,
    private router: Router,
    private activatedRoute: ActivatedRoute,
    public dialog: MatDialog,
    public authService: AuthService,
  ) {}

  ngOnInit(): void {
    this.innerWidth = window.innerWidth
    this.activatedRoute.queryParamMap
      .subscribe((params) => {
        this.form = new FormGroup({
          query: new FormControl<string>(params.get('query') ?? ''),
          myGames: new FormControl<boolean>(params.get('myGames') === 'true'),
          showDisabled: new FormControl(params.get('showDisabled') === 'true'),
          onlyShowWithoutMusics: new FormControl(params.get('onlyShowWithoutMusics') === 'true'),
          nsfw: new FormControl(params.get('nsfw') === 'true'),
          sortBy: new FormControl<GameSearchSortBy>(
            (params.get('sortBy') as GameSearchSortBy) ?? GameSearchSortBy.CountUsersDesc,
          ),
        })
        this.search()
      })
      .unsubscribe()
    this.form.valueChanges.pipe(debounceTime(250)).subscribe(() => {
      this.search()
      const queryParams: Params = this.form.value

      void this.router.navigate([], {
        relativeTo: this.activatedRoute,
        queryParams: queryParams,
        replaceUrl: true,
      })
    })
  }

  search(): void {
    this.searchSub?.unsubscribe()
    this.loadMoreSub?.unsubscribe()
    this.loading = true
    this.hasMore = false
    this.selectedGameIndex = undefined
    this.searchSub = this.gameHttpService
      .search(this.form.value, 0, 25)
      .pipe(finalize(() => (this.loading = false)))
      .subscribe((res) => {
        this.gamesCount = res.count
        this.games = res.data
        this.hasMore = res.data.length > 0 && this.games.length < res.count
      })
  }

  checkScroll(): void {
    const threshold = 400 // px from bottom before triggering
    const scrollPosition = window.scrollY || document.documentElement.scrollTop
    const windowHeight = window.innerHeight
    const fullHeight = document.documentElement.scrollHeight

    if (scrollPosition + windowHeight >= fullHeight - threshold) {
      this.loadMoreGames()
    }
  }

  loadMoreGames(): void {
    if (this.loading || this.scrollLoading || !this.hasMore) {
      return
    }
    this.scrollLoading = true
    this.loadMoreSub = this.gameHttpService
      .search(this.form.value, this.games.length, 24)
      .pipe(finalize(() => (this.scrollLoading = false)))
      .subscribe((res) => {
        this.gamesCount = res.count
        this.games = [...this.games, ...res.data]
        this.hasMore = res.data.length > 0 && this.games.length < res.count
      })
  }

  ngOnDestroy(): void {
    this.searchSub?.unsubscribe()
    this.loadMoreSub?.unsubscribe()
  }

  openImportDialog(): void {
    const dialogRef = this.dialog.open(ImportGameDialogComponent)
    dialogRef.afterClosed().subscribe(() => {
      this.search()
    })
  }

  getRow(i: number, maxPerRow: number): number {
    return Math.floor(i / maxPerRow)
  }

  getNextGameShowIndex(i: number, maxPerRow: number): boolean {
    return this.getRow(i, maxPerRow) === Math.floor(this.selectedGameIndex / maxPerRow)
  }

  @HostListener('window:scroll')
  onScroll(): void {
    this.checkScroll()
  }

  @HostListener('window:resize')
  onResize(): void {
    this.innerWidth = window.innerWidth
  }

  selectGame(i: number): void {
    this.selectedGameIndex = i
  }
}
