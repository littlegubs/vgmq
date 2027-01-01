import { Component, Inject, OnInit, ChangeDetectionStrategy } from '@angular/core'
import {
  MAT_DIALOG_DATA,
  MatDialogTitle,
  MatDialogContent,
  MatDialogActions,
  MatDialogClose,
} from '@angular/material/dialog'
import { GameToMusic } from '../../../../../../../../shared/models/game-to-music'
import { CdkScrollable } from '@angular/cdk/scrolling'
import { MatButton } from '@angular/material/button'

@Component({
  selector: 'app-confirm-unlink-dialog',
  templateUrl: './confirm-unlink-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [MatDialogTitle, CdkScrollable, MatDialogContent, MatDialogActions, MatButton, MatDialogClose],
})
export class ConfirmUnlinkDialogComponent implements OnInit {
  gameToMusic: GameToMusic

  constructor(@Inject(MAT_DIALOG_DATA) public data: GameToMusic) {}

  ngOnInit(): void {
    this.gameToMusic = this.data
  }
}
