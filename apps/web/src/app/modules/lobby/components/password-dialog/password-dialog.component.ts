import { Component, Inject, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core'
import {
  MAT_DIALOG_DATA,
  MatDialogRef,
  MatDialogTitle,
  MatDialogContent,
  MatDialogActions,
  MatDialogClose,
} from '@angular/material/dialog'
import { LobbyService } from '../../../../core/services/lobby.service'
import { LobbySocket } from '../../../../core/socket/lobby.socket'
import { FormControl, Validators, FormsModule, ReactiveFormsModule } from '@angular/forms'
import { Lobby } from '../../../../shared/models/lobby'
import { AuthService } from '../../../../core/services/auth.service'
import { Subscription } from 'rxjs'
import { CdkScrollable } from '@angular/cdk/scrolling'
import { NgClass } from '@angular/common'

@Component({
  selector: 'app-lobby-password-dialog',
  templateUrl: './password-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    FormsModule,
    MatDialogTitle,
    CdkScrollable,
    MatDialogContent,
    NgClass,
    ReactiveFormsModule,
    MatDialogActions,
    MatDialogClose,
  ],
})
export class PasswordDialogComponent implements OnInit, OnDestroy {
  password = new FormControl('', Validators.required.bind(this))
  errorMessage: string
  subscriptions: Subscription[] = []

  constructor(
    @Inject(MAT_DIALOG_DATA) public data: string,
    private lobbyService: LobbyService,
    private socket: LobbySocket,
    private dialogRef: MatDialogRef<PasswordDialogComponent>,
    private authService: AuthService,
  ) {}

  ngOnInit(): void {
    this.socket.connect()
    this.subscriptions = [
      this.socket.fromEvent('connect_error').subscribe((error: Error) => {
        if (error?.message === 'Unauthorized') {
          // Reconnect with a refreshed JWT; LobbySocket.connect() updates auth.
          this.authService.refreshToken().subscribe(() => {
            this.socket.connect()
          })
        }
      }),
      this.socket.fromEvent('InvalidPasswordException').subscribe(() => {
        this.password.setErrors({ serverError: 'invalid password' })
      }),
      this.socket.fromEvent('lobbyJoined').subscribe((lobby: Lobby) => {
        this.dialogRef.close(lobby)
      }),
    ]
  }

  ngOnDestroy(): void {
    this.subscriptions.forEach((sb) => sb.unsubscribe())
  }

  submit(): void {
    this.lobbyService.join(this.data, this.password.value)
    this.socket.fromEvent('InvalidPasswordException').subscribe(() => {
      this.errorMessage = 'Invalid password'
    })
  }
}
