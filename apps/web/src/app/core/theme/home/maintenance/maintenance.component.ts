import { Component, ChangeDetectionStrategy } from '@angular/core'
import { MatProgressBar } from '@angular/material/progress-bar'

@Component({
  selector: 'app-maintenance',
  imports: [MatProgressBar],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './maintenance.component.html',
})
export class MaintenanceComponent {}
