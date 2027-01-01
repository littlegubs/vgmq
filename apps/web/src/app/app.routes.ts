import { Routes } from '@angular/router'
import { HomeThemeComponent } from './core/theme/home/home-theme.component'
import { AdminGuard } from './core/guards/admin.guard'
import { AnonGuard } from './core/guards/anon.guard'
import { AuthGuard } from './core/guards/auth.guard'

export const routes: Routes = [
  {
    path: '',
    component: HomeThemeComponent,
    children: [
      {
        path: 'register',
        canActivate: [AnonGuard],
        children: [
          {
            path: '',
            loadComponent: () => import('./modules/register/register.component').then((m) => m.RegisterComponent),
          },
          {
            path: ':token',
            loadComponent: () =>
              import('./modules/register/confirmation/confirmation.component').then((m) => m.ConfirmationComponent),
          },
        ],
      },
      {
        path: 'reset-password',
        canActivate: [AnonGuard],
        children: [
          {
            path: '',
            loadComponent: () =>
              import('./modules/reset-password/request/request-reset-password.component').then(
                (m) => m.RequestResetPasswordComponent,
              ),
          },
          {
            path: ':token',
            loadComponent: () =>
              import('./modules/reset-password/reset-password.component').then((m) => m.ResetPasswordComponent),
          },
        ],
      },
      {
        path: 'games',
        canActivate: [AuthGuard],
        children: [
          {
            path: ':slug',
            loadComponent: () =>
              import('./modules/games/components/game-show/game-show.component').then((m) => m.GameShowComponent),
          },
          {
            path: '',
            loadComponent: () =>
              import('./modules/games/components/game-list/game-list.component').then((m) => m.GameListComponent),
          },
        ],
      },
      {
        path: 'lobby',
        canActivate: [AuthGuard],
        children: [
          {
            path: 'create',
            loadComponent: () => import('./modules/lobby/create/create.component').then((m) => m.CreateComponent),
          },
          {
            path: ':code',
            loadComponent: () => import('./modules/lobby/lobby.component').then((m) => m.LobbyComponent),
          },
          {
            path: '**',
            redirectTo: 'create',
          },
        ],
      },
      {
        path: 'admin',
        loadChildren: () => import('./modules/admin/admin.routes').then((m) => m.adminRoutes),
        canActivate: [AdminGuard],
      },
      {
        path: 'profile',
        loadComponent: () => import('./modules/profile/profile.component').then((m) => m.ProfileComponent),
        canActivate: [AuthGuard],
      },
      {
        path: 'oauth',
        children: [
          {
            path: 'patreon',
            loadComponent: () => import('./modules/oauth/patreon/patreon.component').then((m) => m.PatreonComponent),
            canActivate: [AuthGuard],
          },
          {
            path: 'google',
            loadComponent: () => import('./modules/oauth/oauth.component').then((m) => m.OauthComponent),
            canActivate: [AnonGuard],
          },
          {
            path: '**',
            redirectTo: '/',
          },
        ],
      },
    ],
  },
  { path: '**', redirectTo: '/' },
]
