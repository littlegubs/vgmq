import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core'
import { FormControl, FormGroup, Validators, FormsModule, ReactiveFormsModule } from '@angular/forms'
import { MatDialog } from '@angular/material/dialog'
import { ConfirmDeleteDialogComponent } from './confirm-delete-dialog/confirm-delete-dialog.component'
import { User } from '../../shared/models/user'
import { ProfileHttpService } from '../../core/http/profile.http.service'
import { Subscription } from 'rxjs'
import { passwordMatchValidator } from './password-match.validator'
import { finalize } from 'rxjs/operators'
import { HttpErrorResponse } from '@angular/common/http'
import { AuthService } from '../../core/services/auth.service'
import { OAuthHttpService } from '../../core/http/oauth.http.service'
import { GameSearchCacheStats, GameSearchService } from '../../core/services/game-search.service'
import { getManualSyncCooldownMs } from '../../core/search/game-search-storage'
import { NgClass, DatePipe } from '@angular/common'
import {
  MatAccordion,
  MatExpansionPanel,
  MatExpansionPanelHeader,
  MatExpansionPanelTitle,
} from '@angular/material/expansion'

@Component({
  selector: 'app-profile',
  templateUrl: './profile.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    NgClass,
    MatAccordion,
    MatExpansionPanel,
    MatExpansionPanelHeader,
    MatExpansionPanelTitle,
    FormsModule,
    ReactiveFormsModule,
    DatePipe,
  ],
})
export class ProfileComponent implements OnInit, OnDestroy {
  user: Partial<User>
  userSub: Subscription
  loading = false
  errorMessage?: string
  successMessage?: string
  passwordForm = new FormGroup(
    {
      currentPassword: new FormControl<string>('', Validators.required.bind(this)),
      newPassword: new FormControl<string>('', [Validators.required.bind(this), Validators.minLength(3)]),
      confirmNewPassword: new FormControl<string>('', [Validators.required.bind(this), Validators.minLength(3)]),
    },
    { validators: passwordMatchValidator() },
  )
  usernameForm = new FormGroup({
    username: new FormControl<string>('', [Validators.required.bind(this), Validators.minLength(4)]),
  })

  loadingUnlinkPatreon = false
  loadingRefreshPatreon = false
  cacheRefreshing = false
  cacheStats: GameSearchCacheStats = { gamesCount: 0, collectionsCount: 0 }
  cacheCooldownSeconds = 0
  cacheErrorMessage?: string
  cacheSuccessMessage?: string
  private cacheCooldownTimer?: ReturnType<typeof setInterval>

  constructor(
    public dialog: MatDialog,
    private profileHttpService: ProfileHttpService,
    private oauthHttpService: OAuthHttpService,
    private authService: AuthService,
    private gameSearchService: GameSearchService,
  ) {}

  ngOnInit(): void {
    this.userSub = this.getCurrentUser()
    void this.loadCacheStats()
    this.syncCacheCooldown()
  }

  private getCurrentUser(): Subscription {
    return this.profileHttpService.getCurrentUser().subscribe((res) => {
      this.user = res
    })
  }

  submitUpdatePassword(): void {
    this.errorMessage = undefined
    this.successMessage = undefined
    this.loading = true
    const formValues = this.passwordForm.value
    this.profileHttpService
      .updatePassword(formValues.currentPassword, formValues.newPassword)
      .pipe(
        finalize(() => {
          this.loading = false
          this.passwordForm.reset()
        }),
      )
      .subscribe({
        next: () => {
          this.successMessage = 'Password changed successfully'
        },
        error: ({ error }: HttpErrorResponse) => {
          this.errorMessage = error.message
        },
      })
  }

  submitUpdateUsername(): void {
    this.errorMessage = undefined
    this.successMessage = undefined
    this.loading = true
    const formValues = this.usernameForm.value
    this.profileHttpService
      .updateUsername(formValues.username)
      .pipe(
        finalize(() => {
          this.loading = false
          this.usernameForm.reset()
        }),
      )
      .subscribe({
        next: (res) => {
          this.successMessage = 'Username changed successfully'
          this.authService.setAccessTokenCookie(res.accessToken)
          this.authService.setRefreshTokenCookie(res.refreshToken)
          this.getCurrentUser()
        },
        error: ({ error }: HttpErrorResponse) => {
          this.errorMessage = error.message
        },
      })
  }

  openDeleteDialog(): void {
    this.dialog.open(ConfirmDeleteDialogComponent)
  }

  ngOnDestroy(): void {
    this.userSub.unsubscribe()
    if (this.cacheCooldownTimer) {
      clearInterval(this.cacheCooldownTimer)
    }
  }

  private async loadCacheStats(): Promise<void> {
    this.cacheStats = await this.gameSearchService.hydrateStatsFromCache()
  }

  private syncCacheCooldown(): void {
    const remainingMs = getManualSyncCooldownMs()
    this.cacheCooldownSeconds = Math.ceil(remainingMs / 1000)

    if (this.cacheCooldownSeconds > 0 && !this.cacheCooldownTimer) {
      this.cacheCooldownTimer = setInterval((): void => {
        const nextMs = getManualSyncCooldownMs()
        this.cacheCooldownSeconds = Math.ceil(nextMs / 1000)
        if (this.cacheCooldownSeconds <= 0 && this.cacheCooldownTimer) {
          clearInterval(this.cacheCooldownTimer)
          this.cacheCooldownTimer = undefined
        }
      }, 1000)
    }
  }

  async refreshAutocompleteCache(): Promise<void> {
    if (this.cacheRefreshing || this.cacheCooldownSeconds > 0) {
      return
    }
    this.cacheRefreshing = true
    this.cacheErrorMessage = undefined
    this.cacheSuccessMessage = undefined

    try {
      const result = await this.gameSearchService.manualRefresh()
      if (result.status === 'cooldown') {
        this.syncCacheCooldown()

        return
      }

      this.cacheStats = this.gameSearchService.getCachedStats()
      this.cacheSuccessMessage = `Up to date (${result.gamesCount} games & aliases, ${result.collectionsCount} collections)`
    } catch {
      this.cacheErrorMessage = 'Failed to refresh autocomplete cache'
    } finally {
      this.cacheRefreshing = false
      this.syncCacheCooldown()
    }
  }

  patreonOAuth(): void {
    window.open(
      `https://www.patreon.com/oauth2/authorize?response_type=code&client_id=nfItBwy3Cx9lObjpVyANkAgm3Z6GFHHoBOGIg_cCJY4lI-Xqwx6rdmKKKozBxSx9&redirect_uri=${window.location.origin}/oauth/patreon`,
      '_self',
    )
  }

  refreshPatreon(): void {
    this.loadingRefreshPatreon = true
    this.oauthHttpService.refreshPatreon().subscribe(() => {
      this.profileHttpService
        .getCurrentUser()
        .pipe(finalize(() => (this.loadingRefreshPatreon = false)))
        .subscribe((res) => {
          this.user = res
        })
    })
  }

  unlinkPatreon(): void {
    this.loadingUnlinkPatreon = true
    this.oauthHttpService
      .unlinkPatreon()
      .pipe(finalize(() => (this.loadingUnlinkPatreon = false)))
      .subscribe(() => {
        this.user.patreonAccount = null
      })
  }
}
