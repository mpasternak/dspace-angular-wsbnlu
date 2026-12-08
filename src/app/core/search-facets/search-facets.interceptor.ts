import {
  HttpEvent,
  HttpHandler,
  HttpHeaders,
  HttpInterceptor,
  HttpRequest,
  HttpResponse,
} from '@angular/common/http';
import { Injectable } from '@angular/core';
import {
  asapScheduler,
  Observable,
  of,
  ReplaySubject,
} from 'rxjs';
import {
  catchError,
  observeOn,
  switchMap,
  take,
  tap,
  timeout,
} from 'rxjs/operators';

/** Parameters of a search that do not change its facets. */
const SEARCH_ONLY_PARAMS = ['page', 'size', 'sort', 'embed'];

/** How long the facets of a search response may be used. */
const MAX_AGE_MS = 30 * 1000;

/** How long a facet request waits for a search response still on its way. */
const WAIT_MS = 5 * 1000;

/** Most searches remembered at once. */
const MAX_ENTRIES = 20;

interface SearchFacets {
  started: number;
  /** Facet name → body of the `/discover/facets/<name>` response; null when the search failed. */
  facets$: ReplaySubject<Map<string, unknown> | null>;
}

/**
 * The REST response of a search (`/discover/search/objects`) already holds the first page of
 * every facet for that search. The search sidebar nevertheless asks for each facet separately
 * (`/discover/facets/<name>?page=0&size=<facetLimit>`), with the same search parameters.
 *
 * This interceptor remembers the facets of each search response and answers those requests
 * from them. Requests it cannot answer exactly (another page or size, a prefix, an unknown
 * search, a failed search) go out as before.
 */
@Injectable()
export class SearchFacetsInterceptor implements HttpInterceptor {

  private searches = new Map<string, SearchFacets>();

  intercept(request: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    if (request.method !== 'GET' || request.responseType !== 'json') {
      return next.handle(request);
    }
    const url = request.urlWithParams;
    const parsed = SearchFacetsInterceptor.parse(url);
    if (parsed === null) {
      return next.handle(request);
    }
    if (parsed.facet === null) {
      return this.search(parsed.key, request, next);
    }
    return this.facet(parsed.key, parsed.facet, parsed.params, url, request, next);
  }

  private search(key: string, request: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    const entry: SearchFacets = { started: Date.now(), facets$: new ReplaySubject(1) };
    this.remember(key, entry);
    let done = false;
    const finish = (facets: Map<string, unknown> | null) => {
      if (!done) {
        done = true;
        entry.facets$.next(facets);
        entry.facets$.complete();
      }
    };
    return next.handle(request).pipe(
      tap({
        next: (event) => {
          if (event instanceof HttpResponse) {
            finish(event.ok ? SearchFacetsInterceptor.facetsOf(event.body) : null);
          }
        },
        error: () => finish(null),
        finalize: () => finish(null),
      }),
    );
  }

  private facet(key: string, name: string, params: URLSearchParams, url: string,
                request: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    const entry = this.searches.get(key);
    const page = params.get('page');
    if (entry === undefined || Date.now() - entry.started > MAX_AGE_MS
      || params.has('prefix') || (page !== null && page !== '0')) {
      return next.handle(request);
    }
    return entry.facets$.pipe(
      take(1),
      timeout(WAIT_MS),
      catchError(() => of(null)),
      switchMap((facets) => {
        const body = facets?.get(name) as { facetLimit?: number } | undefined;
        const size = params.get('size');
        if (body === undefined || (size !== null && Number(size) !== body.facetLimit)) {
          return next.handle(request);
        }
        return of(new HttpResponse({
          body,
          headers: new HttpHeaders({ 'Content-Type': 'application/hal+json;charset=UTF-8' }),
          status: 200,
          url,
        })).pipe(
          // HttpClient never answers synchronously, and the code using it relies on that
          observeOn(asapScheduler),
        );
      }),
    );
  }

  private remember(key: string, entry: SearchFacets): void {
    this.searches.delete(key);
    this.searches.set(key, entry);
    while (this.searches.size > MAX_ENTRIES) {
      this.searches.delete(this.searches.keys().next().value);
    }
  }

  /**
   * Splits a REST URL into the search it belongs to: `facet` is null for a search request, the
   * facet name for a facet request, and `key` (the search parameters that decide the facets,
   * sorted) is the same for a search and the facet requests of that search.
   */
  static parse(url: string): { key: string, facet: string | null, params: URLSearchParams } | null {
    const match = /\/api\/discover\/(search\/objects|facets\/([^/?#]+))(?:\?([^#]*))?$/.exec(url);
    if (match === null) {
      return null;
    }
    const params = new URLSearchParams(match[3] ?? '');
    const keyParams = [...params.entries()]
      .filter(([name]) => !SEARCH_ONLY_PARAMS.includes(name) && name !== 'prefix')
      .map(([name, value]) => `${name}=${value}`)
      .sort();
    const facet = match[2] === undefined ? null : decodeURIComponent(match[2]);
    return { key: keyParams.join('&'), facet, params };
  }

  /**
   * Turns the facets embedded in a search response into the bodies the facet endpoint would
   * return for them: the facet itself plus the search fields of the response.
   */
  static facetsOf(body: unknown): Map<string, unknown> {
    const facets = new Map<string, unknown>();
    const search = body as {
      id?: unknown, scope?: unknown, query?: unknown, appliedFilters?: unknown,
      configuration?: unknown, type?: unknown, _embedded?: { facets?: { name: string }[] },
    };
    for (const facet of search?._embedded?.facets ?? []) {
      facets.set(facet.name, {
        id: search.id ?? null,
        scope: search.scope ?? null,
        query: search.query ?? null,
        appliedFilters: search.appliedFilters ?? null,
        sort: null,
        configuration: search.configuration ?? null,
        prefix: null,
        type: search.type ?? 'discover',
        // A facet without values has no page in the search response; the facet endpoint
        // returns the first page for it, and the search sidebar needs it (pageInfo.currentPage)
        page: { number: 0, size: (facet as { facetLimit?: number }).facetLimit },
        ...facet,
      });
    }
    return facets;
  }
}
