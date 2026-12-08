import {
  HttpErrorResponse,
  HttpEvent,
  HttpHandler,
  HttpInterceptor,
  HttpRequest,
} from '@angular/common/http';
import { Injectable } from '@angular/core';
import {
  asapScheduler,
  Observable,
  of,
  throwError,
} from 'rxjs';
import {
  observeOn,
  switchMap,
  take,
} from 'rxjs/operators';

import {
  PAGE_PREFETCH_BYPASS,
  PagePrefetchService,
} from './page-prefetch.service';

/**
 * Answers REST GET requests from the responses {@link PagePrefetchService} got from the
 * page endpoint for the current page. Requests it has no response for go out as before.
 */
@Injectable()
export class PagePrefetchInterceptor implements HttpInterceptor {

  constructor(private prefetch: PagePrefetchService) {
  }

  intercept(request: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    if (request.method !== 'GET' || request.context.get(PAGE_PREFETCH_BYPASS)
      || request.responseType !== 'json') {
      return next.handle(request);
    }
    const url = request.urlWithParams;
    const key = PagePrefetchService.key(url);
    const responses$ = key === null ? null : this.prefetch.responses();
    if (responses$ === null) {
      return next.handle(request);
    }
    return responses$.pipe(
      take(1),
      switchMap((responses) => {
        const resource = responses.get(key);
        if (resource === undefined) {
          return next.handle(request);
        }
        const response = PagePrefetchService.toHttp(resource, url);
        return response instanceof HttpErrorResponse ? throwError(() => response) : of(response);
      }),
      // HttpClient never answers synchronously, and the code using it relies on that
      observeOn(asapScheduler),
    );
  }
}
