import { Component, ChangeDetectionStrategy } from '@angular/core'
import { RouterLinkActive, RouterLink, RouterOutlet } from '@angular/router'

@Component({
  selector: 'app-admin',
  templateUrl: './admin.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [RouterLinkActive, RouterLink, RouterOutlet],
})
export class AdminComponent {}
