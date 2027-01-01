import { Component, ChangeDetectionStrategy } from '@angular/core'
import { Router, RouterOutlet } from '@angular/router'
import { HeaderComponent } from '../../../header/header.component'
import { HomeComponent } from '../../../../modules/home/home.component'

@Component({
  selector: 'app-logged-in',
  templateUrl: './logged-in.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [HeaderComponent, RouterOutlet, HomeComponent],
})
export class LoggedInComponent {
  constructor(public router: Router) {}
}
