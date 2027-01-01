import { Component, Inject, OnInit, ChangeDetectionStrategy } from '@angular/core'
import { FormControl, FormsModule, ReactiveFormsModule } from '@angular/forms'
import { AdminGameHttpService } from '../../../../../../../../core/http/admin-game-http.service'
import { GameToMusic } from '../../../../../../../../shared/models/game-to-music'
import {
  MAT_DIALOG_DATA,
  MatDialogRef,
  MatDialogTitle,
  MatDialogContent,
  MatDialogActions,
  MatDialogClose,
} from '@angular/material/dialog'
import { CdkScrollable } from '@angular/cdk/scrolling'
import { MatFormField } from '@angular/material/form-field'
import { MatInput } from '@angular/material/input'
import { MatButton } from '@angular/material/button'

@Component({
  selector: 'app-link-dialog',
  templateUrl: './link-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    MatDialogTitle,
    CdkScrollable,
    MatDialogContent,
    FormsModule,
    MatFormField,
    MatInput,
    ReactiveFormsModule,
    MatDialogActions,
    MatButton,
    MatDialogClose,
  ],
})
export class LinkDialogComponent implements OnInit {
  myControl = new FormControl()
  gameMusic: GameToMusic

  constructor(
    @Inject(MAT_DIALOG_DATA) public data: GameToMusic,
    private adminGameHttpService: AdminGameHttpService,
    private dialogRef: MatDialogRef<LinkDialogComponent>,
  ) {}

  ngOnInit(): void {
    this.gameMusic = this.data
  }

  submit(): void {
    this.adminGameHttpService.link(this.gameMusic.id, String(this.myControl.value)).subscribe((res) => {
      this.dialogRef.close(res)
    })
  }
}
