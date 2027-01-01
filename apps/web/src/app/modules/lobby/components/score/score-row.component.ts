import { Component, Input, ChangeDetectionStrategy } from '@angular/core'
import { LobbyUser } from '../../../../shared/models/lobby-user'
import { NgClass, SlicePipe } from '@angular/common'

@Component({
  selector: 'app-lobby-score-row',
  templateUrl: './score-row.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [NgClass, SlicePipe],
})
export class ScoreRowComponent {
  @Input() user: LobbyUser
}
