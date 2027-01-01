import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core'
import { UsersHttpService } from '../../../../../../core/http/admin/users-http.service'
import { GraphData } from '../../../../../../shared/models/user'
import { Subscription } from 'rxjs'
import {
  MatAccordion,
  MatExpansionPanel,
  MatExpansionPanelHeader,
  MatExpansionPanelTitle,
} from '@angular/material/expansion'
import { UsersTableComponent } from '../users-table/users-table.component'
import { UsersGraphComponent } from '../users-graph/users-graph.component'

@Component({
  selector: 'app-users',
  templateUrl: './users.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    MatAccordion,
    MatExpansionPanel,
    MatExpansionPanelHeader,
    MatExpansionPanelTitle,
    UsersTableComponent,
    UsersGraphComponent,
  ],
})
export class UsersAdminComponent implements OnInit, OnDestroy {
  graphDataObservable: Subscription
  graphData: GraphData[] | undefined
  totalEnabledUsers: number = 0

  constructor(private http: UsersHttpService) {}

  ngOnInit(): void {
    this.graphDataObservable = this.http.getUsersGraphData().subscribe((response) => {
      this.graphData = response
      if (this.graphData && this.graphData.length > 0) {
        this.totalEnabledUsers = this.graphData[this.graphData.length - 1].count
      }
    })
  }

  ngOnDestroy(): void {
    this.graphDataObservable.unsubscribe()
  }
}
