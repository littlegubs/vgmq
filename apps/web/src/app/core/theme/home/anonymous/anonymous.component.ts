import { Component, ChangeDetectionStrategy } from '@angular/core'
import { Router, RouterOutlet, RouterLink } from '@angular/router'
import { ViewportScroller } from '@angular/common'
import { LoginComponent } from '../../../../modules/login/login.component'

@Component({
  selector: 'app-anonymous',
  templateUrl: './anonymous.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [RouterOutlet, LoginComponent, RouterLink],
})
export class AnonymousComponent {
  constructor(
    public router: Router,
    private viewportScroller: ViewportScroller,
  ) {}

  scrollToTop(): void {
    this.viewportScroller.scrollToPosition([0, 0])
  }
}
