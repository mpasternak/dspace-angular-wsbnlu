import {
  isPlatformBrowser,
  PlatformLocation,
} from '@angular/common';
import {
  HttpClient,
  HttpContext,
  HttpContextToken,
  HttpErrorResponse,
  HttpHeaders,
  HttpResponse,
} from '@angular/common/http';
import {
  Inject,
  Injectable,
  Injector,
  makeStateKey,
  PLATFORM_ID,
  TransferState,
} from '@angular/core';
import {
  NavigationStart,
  Router,
} from '@angular/router';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import { hasValue } from '@dspace/shared/utils/empty.util';
import {
  Observable,
  of,
} from 'rxjs';
import {
  catchError,
  map,
  shareReplay,
  timeout,
} from 'rxjs/operators';

import { TOKENITEM } from '../auth/models/auth-token-info.model';
import { CookieService } from '../cookies/cookie.service';
import { ServerResponseReplayService } from '../data/server-response-replay.service';

/** The key of the store state the server transfers (see InitService.NGRX_STATE). */
const NGRX_STATE = makeStateKey('NGRX_STATE');

/**
 * Marks the request for the page endpoint itself, so that the interceptor lets it through.
 */
export const PAGE_PREFETCH_BYPASS = new HttpContextToken<boolean>(() => false);

/** One response from the page endpoint. */
interface PageResource {
  href: string;
  status: number;
  body?: unknown;
}

interface PageResponse {
  path: string;
  resources: PageResource[];
}

/** UI paths the page endpoint has a recipe for (kept in step with the backend's PageRecipes). */
const PAGE_PATHS = [
  /^\/?$/,
  /^\/home\/?$/,
  /^\/(?:items|entities\/[^/]+)\/[0-9a-fA-F-]{36}(?:\/full)?\/?$/,
];

/** How long the responses of a page may be used. */
const MAX_AGE_MS = 30 * 1000;

/** How long requests wait for the page endpoint before going out on their own. */
const WAIT_MS = 5 * 1000;

interface Prefetch {
  path: string;
  started: number;
  responses$: Observable<Map<string, PageResource>>;
}

/**
 * Asks the backend's page endpoint (`/api/pages`) for all REST responses a page needs, in one
 * request, when navigation to the page starts. {@link PagePrefetchInterceptor} then answers
 * the page's requests from them.
 *
 * Prototype for a "page-level endpoint" in DSpace: see the backend's PageRestController.
 */
@Injectable({ providedIn: 'root' })
export class PagePrefetchService {

  private current: Prefetch = null;
  private appRequested = false;
  private started = false;

  constructor(
    private injector: Injector,
    private platformLocation: PlatformLocation,
    @Inject(APP_CONFIG) private appConfig: AppConfig,
    @Inject(PLATFORM_ID) private platformId: object,
  ) {
  }

  /**
   * The responses prefetched for the current page, or `null` if there are none.
   */
  responses(): Observable<Map<string, PageResource>> | null {
    this.start();
    if (this.current === null || Date.now() - this.current.started > MAX_AGE_MS) {
      return null;
    }
    return this.current.responses$;
  }

  /**
   * Turns a REST URL into the key the page endpoint's responses are stored under:
   * the path below `/server`, with the query parameters decoded and sorted.
   */
  static key(url: string): string | null {
    const apiStart = url.indexOf('/api');
    if (apiStart < 0) {
      return null;
    }
    const rest = url.substring(apiStart);
    const q = rest.indexOf('?');
    const path = decodeURIComponent(q < 0 ? rest : rest.substring(0, q));
    if (q < 0) {
      return path;
    }
    const params = rest.substring(q + 1).split('&')
      .filter((pair) => pair.length > 0)
      .map((pair) => decodeURIComponent(pair.replace(/\+/g, ' ')))
      .sort();
    return `${path}?${params.join('&')}`;
  }

  /**
   * Turns a prefetched response into what HttpClient would have produced.
   */
  static toHttp(resource: PageResource, url: string): HttpResponse<unknown> | HttpErrorResponse {
    const headers = new HttpHeaders({ 'Content-Type': 'application/hal+json;charset=UTF-8' });
    if (resource.status >= 400) {
      return new HttpErrorResponse({ error: resource.body ?? null, headers, status: resource.status, url });
    }
    return new HttpResponse({ body: resource.body ?? null, headers, status: resource.status, url });
  }

  private start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    // Prototype switch for comparisons: ?pagePrefetch=off turns the endpoint off until reload
    if (/[?&]pagePrefetch=off\b/.test(this.platformLocation.search ?? '')) {
      return;
    }
    // After a server-side render, the browser gets the responses of the app and of the first page
    // with the transferred state (and ServerResponseReplayService), so it doesn't ask again.
    const stateFromServer = this.isStateFromServer();
    if (stateFromServer) {
      this.appRequested = true;
    } else {
      // The first page: where the application started
      this.prefetch(this.platformLocation.pathname);
    }
    // Later pages: on every navigation
    this.injector.get(Router).events.subscribe((event) => {
      if (event instanceof NavigationStart && !(stateFromServer && event.id === 1)) {
        this.prefetch(event.url);
      }
    });
  }

  /**
   * Whether the browser app was started on top of a server-rendered page with a transferred state.
   * The state key is still there while the app initializes (the first request, for the CSRF token,
   * is sent before the store is rehydrated); afterwards the replay of the server's responses is.
   */
  private isStateFromServer(): boolean {
    if (!isPlatformBrowser(this.platformId)) {
      return false;
    }
    return this.injector.get(TransferState).hasKey(NGRX_STATE)
      || this.injector.get(ServerResponseReplayService).isActive;
  }

  private hasAuthTokenCookie(): boolean {
    return hasValue(this.injector.get(CookieService).get(TOKENITEM));
  }

  private prefetch(url: string): void {
    const path = (url ?? '').replace(/[?#].*$/, '');
    if (this.current?.path === path && Date.now() - this.current.started <= MAX_AGE_MS) {
      return;
    }
    // The recipes are the requests of an anonymous visitor. For a logged-in user, the first
    // requests of the app go out before the token is in the store, so the page endpoint would
    // answer as for an anonymous visitor (e.g. no AdministratorOf on /admin/search: 403).
    if (this.hasAuthTokenCookie()) {
      this.current = null;
      return;
    }
    const app = !this.appRequested;
    // Pages without a recipe still get the requests the app makes once, when it starts
    // (configuration properties, Site authorizations, root and statistics endpoints): one
    // request instead of ~15 on the first page (e.g. browse or search pages).
    if (!app && !PAGE_PATHS.some((pattern) => pattern.test(path))) {
      this.current = null;
      return;
    }
    this.appRequested = true;
    const endpoint = `${this.appConfig.rest.baseUrl}/api/pages`;
    const responses$ = this.injector.get(HttpClient).get<PageResponse>(endpoint, {
      params: { path, app: String(app) },
      context: new HttpContext().set(PAGE_PREFETCH_BYPASS, true),
    }).pipe(
      timeout(WAIT_MS),
      map((page) => {
        const byKey = new Map<string, PageResource>();
        for (const resource of page.resources) {
          // A failed request in the page (5xx) is sent again by the client itself
          if (resource.status < 500) {
            byKey.set(PagePrefetchService.key(resource.href), resource);
          }
        }
        return byKey;
      }),
      // Without the page endpoint the page works as before
      catchError(() => of(new Map<string, PageResource>())),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    this.current = { path, started: Date.now(), responses$ };
    responses$.subscribe();
  }
}
