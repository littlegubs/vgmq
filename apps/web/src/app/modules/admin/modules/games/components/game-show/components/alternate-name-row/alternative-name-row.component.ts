import { Component, Input, ChangeDetectionStrategy } from '@angular/core'
import { finalize } from 'rxjs/operators'
import { AlternativeName } from '../../../../../../../../shared/models/alternative-name'
import { AdminGameHttpService } from '../../../../../../../../core/http/admin-game-http.service'
import { GameSearchService } from '../../../../../../../../core/services/game-search.service'
import { MatSlideToggle } from '@angular/material/slide-toggle'
import { FormsModule } from '@angular/forms'

@Component({
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: '[alternativeNameRow]',
  templateUrl: './alternative-name-row.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [MatSlideToggle, FormsModule],
})
export class AlternativeNameRowComponent {
  @Input() alternativeName: AlternativeName
  @Input() disabled: boolean
  loading = false

  constructor(
    private adminGameHttpService: AdminGameHttpService,
    private gameSearchService: GameSearchService,
  ) {}

  toggle(): void {
    this.loading = true
    this.adminGameHttpService
      .toggleAlternativeName(this.alternativeName)
      .pipe(finalize(() => (this.loading = false)))
      .subscribe(() => {
        this.alternativeName.enabled = !this.alternativeName.enabled
        void this.gameSearchService.sync({ force: true }).catch((): undefined => undefined)
      })
  }
}
