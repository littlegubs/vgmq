import { Routes } from '@angular/router'
import { AdminComponent } from './admin.component'

export const adminRoutes: Routes = [
  {
    path: '',
    component: AdminComponent,
    children: [
      { path: '', redirectTo: 'users', pathMatch: 'full' },
      {
        path: 'users',
        loadComponent: () =>
          import('./modules/users/components/users-admin/users.component').then((m) => m.UsersAdminComponent),
      },
      {
        path: 'games/:slug',
        loadComponent: () =>
          import('./modules/games/components/game-show/game-show.component').then((m) => m.GameShowComponent),
      },
      {
        path: 'system',
        loadComponent: () => import('./modules/system/system.component').then((m) => m.SystemComponent),
      },
      {
        path: 'reports',
        loadComponent: () => import('./modules/reports/reports.component').then((m) => m.ReportsComponent),
      },
    ],
  },
  {
    path: '**',
    redirectTo: 'users',
  },
]
