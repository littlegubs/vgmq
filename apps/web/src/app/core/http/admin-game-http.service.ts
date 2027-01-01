import { Injectable } from '@angular/core'
import {
  HttpBackend,
  HttpClient,
  HttpErrorResponse,
  HttpEvent,
  HttpEventType,
  HttpProgressEvent,
  HttpResponse,
} from '@angular/common/http'
import { concat, from, Observable, of, throwError } from 'rxjs'
import { environment } from '../../../environments/environment'
import { Game, GameApiResponse } from '../../shared/models/game'
import { catchError, concatMap, filter, map, switchMap } from 'rxjs/operators'
import { GameToMusic } from '../../shared/models/game-to-music'
import { AlternativeName } from '../../shared/models/alternative-name'
import { ApiErrorInterface } from '../../shared/models/api-error.interface'

type MusicUploadSessionResponse =
  | { directUpload: false }
  | {
      directUpload: true
      uploadId: string
      uploads: Array<{ path: string; url: string; contentType: string }>
    }

@Injectable({
  providedIn: 'root',
})
export class AdminGameHttpService {
  private apiEndpoint = environment.apiEndpoint
  private rawHttp: HttpClient

  constructor(
    private http: HttpClient,
    httpBackend: HttpBackend,
  ) {
    this.rawHttp = new HttpClient(httpBackend)
  }

  search(
    form: { query: string; showDisabled: boolean; onlyShowWithoutMusics: boolean },
    skip?: number,
    limit?: number,
  ): Observable<GameApiResponse> {
    return this.http.get<GameApiResponse>(`${this.apiEndpoint}/admin/games`, {
      params: {
        query: form.query,
        ...(form.showDisabled && { showDisabled: 'true' }),
        ...(form.onlyShowWithoutMusics && { onlyShowWithoutMusics: 'true' }),
        ...(skip && { skip }),
        ...(limit && { limit }),
      },
    })
  }

  importByUrl(url: string): Observable<string[]> {
    return this.http
      .get<string[]>(`${this.apiEndpoint}/admin/games/import`, {
        params: {
          url,
        },
      })
      .pipe(
        catchError((httpErrorResponse: HttpErrorResponse): Observable<never> =>
          throwError(httpErrorResponse.error as ApiErrorInterface),
        ),
      )
  }

  get(slug: string): Observable<Game> {
    return this.http.get<Game>(`${this.apiEndpoint}/admin/games/${slug}`)
  }

  uploadMusics(slug: string, files: File[]): Observable<HttpEvent<Game>> {
    const fileArray = Array.from(files)

    return this.http
      .post<MusicUploadSessionResponse>(`${this.apiEndpoint}/admin/games/${slug}/musics/upload-urls`, {
        files: fileArray.map((file) => ({
          originalFilename: file.name,
          mimeType: file.type || 'audio/mpeg',
          size: file.size,
        })),
      })
      .pipe(
        switchMap((session): Observable<HttpEvent<Game>> => {
          if (!session.directUpload) {
            const formData = new FormData()
            for (const file of fileArray) {
              formData.append('files', file)
            }

            return this.http.post<Game>(`${this.apiEndpoint}/admin/games/${slug}/musics`, formData, {
              reportProgress: true,
              observe: 'events',
            })
          }

          const totalBytes = fileArray.reduce((sum, file) => sum + file.size, 0) || 1
          let completedBytes = 0

          const putEvents$ = from(fileArray.map((file, index) => ({ file, upload: session.uploads[index] }))).pipe(
            concatMap(({ file, upload }): Observable<HttpEvent<Game>> => {
              return this.rawHttp
                .put(upload.url, file, {
                  headers: { 'Content-Type': upload.contentType },
                  reportProgress: true,
                  observe: 'events',
                })
                .pipe(
                  filter(
                    (event): event is HttpProgressEvent | HttpResponse<unknown> =>
                      event.type === HttpEventType.UploadProgress || event.type === HttpEventType.Response,
                  ),
                  concatMap((event): Observable<HttpEvent<Game>> => {
                    if (event.type === HttpEventType.Response) {
                      completedBytes += file.size

                      return of({
                        type: HttpEventType.UploadProgress as const,
                        loaded: completedBytes,
                        total: totalBytes,
                      })
                    }

                    return of({
                      type: HttpEventType.UploadProgress as const,
                      loaded: Math.min(completedBytes + event.loaded, completedBytes + file.size),
                      total: totalBytes,
                    })
                  }),
                  catchError((err: HttpErrorResponse): Observable<never> =>
                    throwError(() =>
                      typeof err.error === 'object' && err.error !== null && 'message' in err.error
                        ? err
                        : new HttpErrorResponse({
                            error: { message: err.message || 'Direct storage upload failed' },
                            status: err.status,
                            statusText: err.statusText,
                            url: err.url ?? undefined,
                          }),
                    ),
                  ),
                )
            }),
          )

          const finalize$ = this.http
            .post<Game>(`${this.apiEndpoint}/admin/games/${slug}/musics/finalize`, {
              uploadId: session.uploadId,
            })
            .pipe(map((body): HttpEvent<Game> => new HttpResponse({ body })))

          return concat(putEvents$, finalize$)
        }),
      )
  }

  purgeGame(slug: string): Observable<null> {
    return this.http.get<null>(`${this.apiEndpoint}/admin/games/${slug}/purge`)
  }

  saveMusic(id: number, data: unknown): Observable<GameToMusic> {
    return this.http.patch<GameToMusic>(`${this.apiEndpoint}/admin/game-to-music/${id}`, data)
  }

  deleteGameMusic(gameMusic: GameToMusic): Observable<null> {
    return this.http.delete<null>(`${this.apiEndpoint}/admin/game-to-music/${gameMusic.id}`)
  }

  toggleGame(game: Game): Observable<Game> {
    return this.http
      .patch<Game>(`${this.apiEndpoint}/admin/games/${game.slug}/toggle`, null)
      .pipe(
        catchError((httpErrorResponse: HttpErrorResponse): Observable<never> => throwError(httpErrorResponse.error)),
      )
  }

  toggleAlternativeName(alternativeName: AlternativeName): Observable<null> {
    return this.http
      .patch<null>(`${this.apiEndpoint}/alternative-names/${alternativeName.id}/toggle`, null)
      .pipe(
        catchError((httpErrorResponse: HttpErrorResponse): Observable<never> => throwError(httpErrorResponse.error)),
      )
  }

  listen(id: number): Observable<Blob> {
    return this.http.get(`${this.apiEndpoint}/admin/game-to-music/${id}/listen`, {
      responseType: 'blob',
    })
  }

  addDerivedGameToMusic(gameToMusicId: number, game: Game): Observable<GameToMusic> {
    return this.http
      .post<null>(`${this.apiEndpoint}/admin/game-to-music/${gameToMusicId}/add-derived`, {
        gameId: game.id,
      })
      .pipe(
        catchError((httpErrorResponse: HttpErrorResponse): Observable<never> => throwError(httpErrorResponse.error)),
      )
  }

  link(originalGameToMusicId: number, derivedGameToMusicId: string): Observable<GameToMusic> {
    return this.http
      .patch<null>(`${this.apiEndpoint}/admin/game-to-music/${originalGameToMusicId}/link`, {
        gameToMusicId: derivedGameToMusicId,
      })
      .pipe(
        catchError((httpErrorResponse: HttpErrorResponse): Observable<never> => throwError(httpErrorResponse.error)),
      )
  }

  unlink(originalGameToMusicId: number, derivedGameToMusicId: number): Observable<GameToMusic> {
    return this.http
      .patch<null>(`${this.apiEndpoint}/admin/game-to-music/${originalGameToMusicId}/unlink`, {
        gameToMusicId: derivedGameToMusicId,
      })
      .pipe(
        catchError((httpErrorResponse: HttpErrorResponse): Observable<never> => throwError(httpErrorResponse.error)),
      )
  }

  createAlbum(slug: string): Observable<Game> {
    return this.http.post<Game>(`${this.apiEndpoint}/admin/games/${slug}/create-album`, null)
  }

  generateAlbums(slug: string): Observable<Game> {
    return this.http.get<Game>(`${this.apiEndpoint}/admin/games/${slug}/generate-albums`)
  }
}
