import { Injectable } from '@angular/core'
import { HttpClient } from '@angular/common/http'
import { Observable } from 'rxjs'
import { environment } from '../../../environments/environment'

@Injectable({
  providedIn: 'root',
})
export class LobbyMusicHttpService {
  private apiEndpoint = environment.apiEndpoint

  constructor(private http: HttpClient) {}

  get(id: string): Observable<Blob> {
    return this.http.get(`${this.apiEndpoint}/lobby-music/${id}`, {
      responseType: 'blob',
    })
  }
}
