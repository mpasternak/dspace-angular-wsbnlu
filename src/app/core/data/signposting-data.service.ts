import {
  isPlatformBrowser,
  isPlatformServer,
} from '@angular/common';
import {
  Inject,
  inject,
  Injectable,
  makeStateKey,
  PLATFORM_ID,
  StateKey,
  TransferState,
} from '@angular/core';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import {
  Observable,
  of,
} from 'rxjs';
import {
  catchError,
  map,
  tap,
} from 'rxjs/operators';

import { DspaceRestService } from '../dspace-rest/dspace-rest.service';
import { RawRestResponse } from '../dspace-rest/raw-rest-response.model';
import { SignpostingLink } from './signposting-links.model';

/**
 * Service responsible for handling requests related to the Signposting endpoint
 */
@Injectable({
  providedIn: 'root',
})
export class SignpostingDataService {

  private readonly transferState = inject(TransferState);
  private readonly platformId = inject(PLATFORM_ID);

  constructor(@Inject(APP_CONFIG) protected appConfig: AppConfig, private restService: DspaceRestService) {
  }

  /**
   * Retrieve the list of signposting links related to the given resource's id
   *
   * @param uuid
   */
  getLinks(uuid: string): Observable<SignpostingLink[]> {
    const baseUrl = `${this.appConfig.rest.baseUrl}`;
    const stateKey: StateKey<SignpostingLink[]> = makeStateKey<SignpostingLink[]>(`signposting-links-${uuid}`);

    // The links of a server-side rendered page are passed on to the browser, so that it doesn't
    // request them again while bootstrapping the same page. Later navigations request them as usual.
    if (isPlatformBrowser(this.platformId) && this.transferState.hasKey(stateKey)) {
      const links = this.transferState.get(stateKey, []);
      this.transferState.remove(stateKey);
      return of(links);
    }

    return this.restService.get(`${baseUrl}/signposting/links/${uuid}`).pipe(
      catchError((err: unknown) => {
        return of([]);
      }),
      map((res: RawRestResponse) => res.statusCode === 200 ? res.payload as SignpostingLink[] : []),
      tap((links: SignpostingLink[]) => {
        if (isPlatformServer(this.platformId)) {
          this.transferState.set(stateKey, links);
        }
      }),
    );
  }

}
