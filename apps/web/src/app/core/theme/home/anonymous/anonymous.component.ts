import { Component, ChangeDetectionStrategy } from '@angular/core'
import { Router } from '@angular/router'
import { ViewportScroller } from '@angular/common'

@Component({
  selector: 'app-anonymous',
  templateUrl: './anonymous.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class AnonymousComponent {
  constructor(public router: Router, private viewportScroller: ViewportScroller) {}

  scrollToTop(): void {
    this.viewportScroller.scrollToPosition([0, 0])
  }
}
