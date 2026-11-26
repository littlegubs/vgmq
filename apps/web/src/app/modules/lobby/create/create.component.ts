import { Component, ChangeDetectionStrategy } from '@angular/core'

@Component({
  selector: 'app-create',
  templateUrl: './create.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class CreateComponent {
  constructor() {}
}
