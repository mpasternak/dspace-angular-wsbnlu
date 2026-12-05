import {
  HTTP_INTERCEPTORS,
  HttpClient,
  HttpErrorResponse,
  HttpEvent,
  HttpHandler,
  HttpHeaders,
  HttpInterceptor,
  HttpRequest,
  HttpResponse,
  provideHttpClient,
  withInterceptorsFromDi,
} from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { PLATFORM_ID } from '@angular/core';
import {
  fakeAsync,
  TestBed,
  tick,
} from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import {
  concat,
  Observable,
  of,
  Subject,
  Subscription,
  throwError,
} from 'rxjs';
import {
  catchError,
  map,
} from 'rxjs/operators';

import {
  APP_CONFIG,
  AppConfig,
} from '../../../config/app-config.interface';
import { RateLimitRetryConfig } from '../../../config/rate-limit-retry-config.interface';
import { NotificationsService } from '../../shared/notifications/notifications.service';
import { NotificationsServiceStub } from '../../shared/testing/notifications-service.stub';
import {
  parseRetryAfter,
  RATE_LIMIT_ENGLISH_TEXTS,
  RATE_LIMIT_JITTER_MS,
  RATE_LIMIT_NOTICE_INTERVAL_MS,
  RateLimitInterceptor,
} from './rate-limit.interceptor';

/**
 * Stands for the interceptors registered after the RateLimitInterceptor (auth, XSRF, locale...):
 * it sets a header that changes every time it runs.
 */
function stampInterceptor(): HttpInterceptor {
  let runs = 0;
  return {
    intercept(request: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
      runs++;
      return next.handle(request.clone({ setHeaders: { 'X-Stamp': `${runs}` } }));
    },
  };
}

/**
 * Behaves like the AuthInterceptor for authentication endpoints: it turns an error response
 * into an HttpResponse with the same status.
 */
const errorToResponseInterceptor: HttpInterceptor = {
  intercept(request: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    if (!request.url.endsWith('/authn/status')) {
      return next.handle(request);
    }
    return next.handle(request).pipe(
      catchError((error: unknown) => error instanceof HttpErrorResponse
        ? of(new HttpResponse({ body: { authenticated: false }, headers: error.headers, status: error.status }))
        : throwError(() => error)),
    );
  },
};

describe('RateLimitInterceptor', () => {
  const baseUrl = 'http://api.example.com/server';
  const url = `${baseUrl}/api/core/items`;
  let httpMock: HttpTestingController;
  let httpClient: HttpClient;
  let notificationsService: NotificationsServiceStub;
  let translateService: jasmine.SpyObj<TranslateService>;
  let interceptor: RateLimitInterceptor;

  /**
   * @param platform 'browser' or 'server'
   * @param config   the rateLimitRetry settings, or null to leave the section out
   */
  function setUp(platform: string, config: Partial<RateLimitRetryConfig> | null = {}) {
    notificationsService = new NotificationsServiceStub();
    notificationsService.warning.and.callFake(() => ({ id: 'retry-notice' }));
    translateService = jasmine.createSpyObj('translateService', ['stream']);
    translateService.stream.and.callFake((key: string) => of(`${key} (en)`));
    const appConfig: Partial<AppConfig> = {
      rest: { ssl: false, host: 'api.example.com', port: 80, nameSpace: '/server', baseUrl },
    };
    if (config !== null) {
      appConfig.rateLimitRetry = { enabled: true, maxRetries: 3, maxWaitSeconds: 20, totalWaitSeconds: 30, ...config };
    }
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptorsFromDi()),
        provideHttpClientTesting(),
        { provide: HTTP_INTERCEPTORS, useClass: RateLimitInterceptor, multi: true },
        { provide: HTTP_INTERCEPTORS, useValue: stampInterceptor(), multi: true },
        { provide: HTTP_INTERCEPTORS, useValue: errorToResponseInterceptor, multi: true },
        { provide: NotificationsService, useValue: notificationsService },
        { provide: TranslateService, useValue: translateService },
        { provide: APP_CONFIG, useValue: appConfig },
        { provide: PLATFORM_ID, useValue: platform },
      ],
    });

    httpMock = TestBed.inject(HttpTestingController);
    httpClient = TestBed.inject(HttpClient);
    interceptor = TestBed.inject(HTTP_INTERCEPTORS)
      .find((i) => i instanceof RateLimitInterceptor) as RateLimitInterceptor;
    // no jitter, so the specs can tick exact delays
    spyOn(interceptor as any, 'random').and.returnValue(0);
  }

  function answer429(retryAfter?: string, requestUrl = url): void {
    const headers = retryAfter === undefined ? {} : { 'Retry-After': retryAfter };
    httpMock.expectOne(requestUrl).flush('Too Many Requests', {
      status: 429,
      statusText: 'Too Many Requests',
      headers,
    });
  }

  function textOf(content: Observable<string>): string {
    let text: string;
    content.subscribe((t) => text = t).unsubscribe();
    return text;
  }

  describe('parseRetryAfter', () => {
    const now = Date.UTC(2026, 11, 5, 12, 0, 0);

    it('should read delay-seconds', () => {
      expect(parseRetryAfter('7', now)).toBe(7000);
      expect(parseRetryAfter(' 0 ', now)).toBe(0);
    });

    it('should return a very large delay-seconds as it is', () => {
      expect(parseRetryAfter('86400', now)).toBe(86400000);
    });

    it('should read an IMF-fixdate', () => {
      expect(parseRetryAfter('Sat, 05 Dec 2026 12:00:05 GMT', now)).toBe(5000);
    });

    it('should treat the obsolete RFC 850 and asctime date formats as invalid', () => {
      expect(parseRetryAfter('Saturday, 05-Dec-26 12:00:05 GMT', now)).toBeNull();
      expect(parseRetryAfter('Sat Dec  5 12:00:05 2026', now)).toBeNull();
    });

    it('should reject dates that do not exist', () => {
      expect(parseRetryAfter('Tue, 31 Feb 2026 12:00:05 GMT', now)).toBeNull();
      expect(parseRetryAfter('Sat, 05 Dec 2026 25:00:05 GMT', now)).toBeNull();
      expect(parseRetryAfter('Sat, 05 Dec 2026 12:61:05 GMT', now)).toBeNull();
      // 5 Dec 2026 is a Saturday
      expect(parseRetryAfter('Fri, 05 Dec 2026 12:00:05 GMT', now)).toBeNull();
    });

    it('should return 0 for a date in the past', () => {
      expect(parseRetryAfter('Sat, 05 Dec 2026 11:59:00 GMT', now)).toBe(0);
    });

    it('should return null for a missing or invalid value', () => {
      for (const value of [null, '', 'soon', '-5', '1.5', '+3', 'Jan 1', '2026-12-05T12:00:05Z',
        'Sat, 05 Dec 2026 12:00:05', 'Sat, 5 Dec 2026 12:00:05 GMT', 'Sat, 05 Dec 2026 12:00:05 CET']) {
        expect(parseRetryAfter(value, now)).withContext(String(value)).toBeNull();
      }
    });
  });

  describe('in the browser', () => {
    beforeEach(() => setUp('browser'));
    afterEach(() => httpMock.verify());

    it('should retry a GET after the delay-seconds in Retry-After', fakeAsync(() => {
      let body: unknown;
      httpClient.get(url).subscribe((b) => body = b);

      answer429('3');
      tick(2999);
      httpMock.expectNone(url);
      tick(1);
      httpMock.expectOne(url).flush({ ok: true });

      expect(body).toEqual({ ok: true });
      expect(notificationsService.error).not.toHaveBeenCalled();
    }));

    it('should retry a GET at the HTTP-date in Retry-After', fakeAsync(() => {
      let body: unknown;
      // an HTTP-date has whole seconds, so start on a whole second
      tick(1000 - Date.now() % 1000);
      httpClient.get(url).subscribe((b) => body = b);

      answer429(new Date(Date.now() + 5000).toUTCString());
      tick(4999);
      httpMock.expectNone(url);
      tick(1);
      httpMock.expectOne(url).flush({ ok: true });

      expect(body).toEqual({ ok: true });
    }));

    it('should back off exponentially when Retry-After is missing or invalid', fakeAsync(() => {
      let body: unknown;
      httpClient.get(url).subscribe((b) => body = b);

      for (const [wait, header] of [[1000, undefined], [2000, 'Jan 1'], [4000, '-5']] as [number, string][]) {
        answer429(header);
        tick(wait - 1);
        httpMock.expectNone(url);
        tick(1);
      }
      httpMock.expectOne(url).flush({ ok: true });

      expect(body).toEqual({ ok: true });
    }));

    it('should retry HEAD and OPTIONS requests', fakeAsync(() => {
      for (const method of ['HEAD', 'OPTIONS']) {
        let done = false;
        httpClient.request(method, url).subscribe(() => done = true);
        answer429('1');
        tick(1000);
        httpMock.expectOne(url).flush(null);
        expect(done).withContext(method).toBeTrue();
      }
    }));

    it('should give each retry fresh headers from the following interceptors', fakeAsync(() => {
      httpClient.get(url).subscribe();

      const first = httpMock.expectOne(url);
      expect(first.request.headers.get('X-Stamp')).toBe('1');
      first.flush('Too Many Requests', { status: 429, statusText: 'Too Many Requests', headers: { 'Retry-After': '1' } });
      tick(1000);
      const retried = httpMock.expectOne(url);

      expect(retried.request.headers.get('X-Stamp')).toBe('2');
      retried.flush({});
    }));

    it('should retry a 429 that a following interceptor turned into a response', fakeAsync(() => {
      const statusUrl = `${baseUrl}/api/authn/status`;
      const responses: HttpResponse<unknown>[] = [];
      httpClient.get(statusUrl, { observe: 'response' }).subscribe((r) => responses.push(r));

      answer429('1', statusUrl);
      tick(1000);
      httpMock.expectOne(statusUrl).flush({ authenticated: true });

      expect(responses.length).toBe(1);
      expect(responses[0].status).toBe(200);
    }));

    it('should pass on a 429 response from a following interceptor when it gives up', fakeAsync(() => {
      const statusUrl = `${baseUrl}/api/authn/status`;
      const responses: HttpResponse<unknown>[] = [];
      httpClient.get(statusUrl, { observe: 'response' }).subscribe((r) => responses.push(r));

      answer429('3600', statusUrl);

      expect(responses.length).toBe(1);
      expect(responses[0].status).toBe(429);
    }));

    it('should give up after maxRetries retries and tell the user', fakeAsync(() => {
      let error: HttpErrorResponse;
      httpClient.get(url).subscribe({ error: (e: unknown) => error = e as HttpErrorResponse });

      for (let i = 0; i < 3; i++) {
        answer429('1');
        tick(1000);
      }
      answer429('1');

      expect(error.status).toBe(429);
      expect(notificationsService.error).toHaveBeenCalledTimes(1);
      const [title, content] = notificationsService.error.calls.mostRecent().args;
      expect(textOf(title)).toBe('rate-limit.failed.title (en)');
      expect(textOf(content)).toBe('rate-limit.failed.content (en)');
      expect(notificationsService.remove).toHaveBeenCalledWith({ id: 'retry-notice' });
    }));

    it('should fail at once when Retry-After is over maxWaitSeconds', fakeAsync(() => {
      let error: HttpErrorResponse;
      httpClient.get(url).subscribe({ error: (e: unknown) => error = e as HttpErrorResponse });

      answer429('21');

      expect(error.status).toBe(429);
      expect(notificationsService.warning).not.toHaveBeenCalled();
      expect(notificationsService.error).toHaveBeenCalledTimes(1);
    }));

    it('should give up when the total wait would go over totalWaitSeconds', fakeAsync(() => {
      let error: HttpErrorResponse;
      httpClient.get(url).subscribe({ error: (e: unknown) => error = e as HttpErrorResponse });

      answer429('12');
      tick(12000);
      answer429('12');
      tick(12000);
      // 24 s waited, another 12 s would make 36 s > 30 s
      answer429('12');

      expect(error.status).toBe(429);
      expect(notificationsService.error).toHaveBeenCalledTimes(1);
    }));

    it('should let each request wait for its own Retry-After', fakeAsync(() => {
      const fast = `${url}/fast`;
      const slow = `${url}/slow`;
      const done: string[] = [];
      httpClient.get(fast).subscribe(() => done.push('fast'));
      httpClient.get(slow).subscribe(() => done.push('slow'));

      answer429('2', fast);
      answer429('15', slow);
      tick(2000);
      httpMock.expectOne(fast).flush({});
      httpMock.expectNone(slow);
      expect(done).toEqual(['fast']);
      tick(13000);
      httpMock.expectOne(slow).flush({});
      expect(done).toEqual(['fast', 'slow']);
    }));

    it('should show one static warning while parallel requests are retried', fakeAsync(() => {
      const urls = [1, 2, 3].map((i) => `${url}/${i}`);
      urls.forEach((u) => httpClient.get(u).subscribe());

      answer429('2', urls[0]);
      answer429('5', urls[1]);
      answer429(undefined, urls[2]);

      expect(notificationsService.warning).toHaveBeenCalledTimes(1);
      const [title, content, options] = notificationsService.warning.calls.mostRecent().args;
      expect(textOf(title)).toBe('rate-limit.retry.title (en)');
      expect(textOf(content)).toBe('rate-limit.retry.content (en)');
      expect(options.timeOut).toBe(0);

      tick(1000);
      httpMock.expectOne(urls[2]).flush({});
      tick(1000);
      httpMock.expectOne(urls[0]).flush({});
      // one request still waits, so the warning stays
      expect(notificationsService.remove).not.toHaveBeenCalled();
      tick(3000);
      httpMock.expectOne(urls[1]).flush({});
      expect(notificationsService.remove).toHaveBeenCalledOnceWith({ id: 'retry-notice' });
      expect(notificationsService.warning).toHaveBeenCalledTimes(1);
    }));

    it('should keep the warning until the retry with jitter has been answered', fakeAsync(() => {
      (interceptor as any).random.and.returnValue(0.99);
      httpClient.get(url).subscribe();
      const jitter = Math.floor(0.99 * RATE_LIMIT_JITTER_MS);

      answer429('1');
      tick(1000 + jitter - 1);
      httpMock.expectNone(url);
      tick(1);
      expect(notificationsService.remove).not.toHaveBeenCalled();
      httpMock.expectOne(url).flush({});

      expect(notificationsService.remove).toHaveBeenCalledTimes(1);
    }));

    it('should show the English text when there is no translation', fakeAsync(() => {
      // what ngx-translate gives for a key that is only in en.json5, with the current language
      // 'pl' and no fallback language set yet
      translateService.stream.and.callFake((key: string) => of(key));
      httpClient.get(url).subscribe({ error: () => undefined });
      answer429('1');
      tick(1000);
      answer429('3600');

      const [warningTitle, warningContent] = notificationsService.warning.calls.mostRecent().args;
      const [errorTitle, errorContent] = notificationsService.error.calls.mostRecent().args;
      expect(textOf(warningTitle)).toBe(RATE_LIMIT_ENGLISH_TEXTS['rate-limit.retry.title']);
      expect(textOf(warningContent)).toBe('Too many requests were sent to the server. Retrying shortly…');
      expect(textOf(errorTitle)).toBe(RATE_LIMIT_ENGLISH_TEXTS['rate-limit.failed.title']);
      expect(textOf(errorContent)).toBe(RATE_LIMIT_ENGLISH_TEXTS['rate-limit.failed.content']);
    }));

    it('should switch to the translation when it arrives', fakeAsync(() => {
      const languageLoaded = new Subject<void>();
      translateService.stream.and.callFake((key: string) => concat(
        of(key),
        languageLoaded.pipe(map(() => `${key} (pl)`)),
      ));
      httpClient.get(url).subscribe();
      answer429('5');

      const content = notificationsService.warning.calls.mostRecent().args[1] as Observable<string>;
      const texts: string[] = [];
      content.subscribe((t: string) => texts.push(t));
      languageLoaded.next();
      expect(texts).toEqual([RATE_LIMIT_ENGLISH_TEXTS['rate-limit.retry.content'], 'rate-limit.retry.content (pl)']);

      tick(5000);
      httpMock.expectOne(url).flush({});
    }));

    it('should not let the jitter make a wait longer than maxWaitSeconds', fakeAsync(() => {
      (interceptor as any).random.and.returnValue(0.999);
      let body: unknown;
      httpClient.get(url).subscribe((b) => body = b);

      answer429('20');
      tick(19999);
      httpMock.expectNone(url);
      tick(1);
      httpMock.expectOne(url).flush({ ok: true });

      expect(body).toEqual({ ok: true });
    }));

    it('should count the jitter towards totalWaitSeconds', fakeAsync(() => {
      (interceptor as any).random.and.returnValue(0.999);
      let error: HttpErrorResponse;
      httpClient.get(url).subscribe({ error: (e: unknown) => error = e as HttpErrorResponse });
      const jitter = Math.floor(0.999 * RATE_LIMIT_JITTER_MS);

      answer429('10');
      tick(10000 + jitter);
      answer429('10');
      tick(10000 + jitter);
      // 2 * (10 s + jitter) waited; another 10 s would go over 30 s
      answer429('10');

      expect(error.status).toBe(429);
    }));

    it('should give each subscription its own wait budget', fakeAsync(() => {
      let calls = 0;
      const handler = {
        handle: () => {
          calls++;
          return throwError(() => new HttpErrorResponse({ status: 429, url, headers: new HttpHeaders({ 'Retry-After': '10' }) }));
        },
      };
      const request = new HttpRequest('GET', url);
      const response$ = interceptor.intercept(request, handler);
      for (const run of [1, 2]) {
        calls = 0;
        response$.subscribe({ error: () => undefined });
        // 3 retries after 10 s each use up the whole 30 s budget
        tick(30000);
        expect(calls).withContext(`subscription ${run}`).toBe(4);
      }
    }));

    it('should stop waiting and remove the warning when the caller unsubscribes', fakeAsync(() => {
      const subscription: Subscription = httpClient.get(url).subscribe();

      answer429('5');
      expect(notificationsService.warning).toHaveBeenCalledTimes(1);
      tick(1000);
      subscription.unsubscribe();

      expect(notificationsService.remove).toHaveBeenCalledWith({ id: 'retry-notice' });
      tick(10000);
      httpMock.expectNone(url);
    }));

    it('should show the warning at most once per notice interval', fakeAsync(() => {
      for (let i = 0; i < 3; i++) {
        httpClient.get(url).subscribe();
        answer429('1');
        tick(1000);
        httpMock.expectOne(url).flush({});
        tick(5000);
      }
      expect(notificationsService.warning).toHaveBeenCalledTimes(1);

      tick(RATE_LIMIT_NOTICE_INTERVAL_MS);
      httpClient.get(url).subscribe();
      answer429('1');
      tick(1000);
      httpMock.expectOne(url).flush({});
      expect(notificationsService.warning).toHaveBeenCalledTimes(2);
    }));

    it('should show the failure error at most once per notice interval', fakeAsync(() => {
      const fail = () => {
        httpClient.get(url).subscribe({ error: () => undefined });
        answer429('3600');
      };
      fail();
      fail();
      tick(RATE_LIMIT_NOTICE_INTERVAL_MS - 1);
      fail();
      expect(notificationsService.error).toHaveBeenCalledTimes(1);

      tick(1);
      fail();
      expect(notificationsService.error).toHaveBeenCalledTimes(2);
    }));

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      it(`should not retry a ${method} request`, fakeAsync(() => {
        let error: HttpErrorResponse;
        httpClient.request(method, url, { body: {} })
          .subscribe({ error: (e: unknown) => error = e as HttpErrorResponse });

        answer429('1');
        tick(10000);
        httpMock.expectNone(url);

        expect(error.status).toBe(429);
        expect(notificationsService.warning).not.toHaveBeenCalled();
        expect(notificationsService.error).not.toHaveBeenCalled();
      }));
    }

    it('should not retry requests outside the REST API', fakeAsync(() => {
      for (const other of ['/assets/i18n/en.json5', 'http://other.example.com/server/api',
        'http://api.example.com/server-other/api']) {
        let error: HttpErrorResponse;
        httpClient.get(other).subscribe({ error: (e: unknown) => error = e as HttpErrorResponse });
        answer429('1', other);
        tick(10000);
        httpMock.expectNone(other);
        expect(error.status).withContext(other).toBe(429);
      }
      expect(notificationsService.warning).not.toHaveBeenCalled();
    }));

    it('should not retry other errors', fakeAsync(() => {
      for (const status of [0, 401, 403, 404, 500, 503]) {
        let error: HttpErrorResponse;
        httpClient.get(url).subscribe({ error: (e: unknown) => error = e as HttpErrorResponse });
        httpMock.expectOne(url).flush('error', { status, statusText: 'error', headers: { 'Retry-After': '1' } });
        tick(10000);
        httpMock.expectNone(url);
        expect(error.status).toBe(status);
      }
      expect(notificationsService.warning).not.toHaveBeenCalled();
    }));
  });

  describe('when disabled in the configuration', () => {
    beforeEach(() => setUp('browser', { enabled: false }));
    afterEach(() => httpMock.verify());

    it('should not retry', fakeAsync(() => {
      let error: HttpErrorResponse;
      httpClient.get(url).subscribe({ error: (e: unknown) => error = e as HttpErrorResponse });

      answer429('1');
      tick(10000);
      httpMock.expectNone(url);

      expect(error.status).toBe(429);
    }));
  });

  describe('without a rateLimitRetry section in the configuration', () => {
    beforeEach(() => setUp('browser', null));
    afterEach(() => httpMock.verify());

    it('should use the default settings', fakeAsync(() => {
      let body: unknown;
      httpClient.get(url).subscribe((b) => body = b);

      answer429('20');
      tick(20000);
      httpMock.expectOne(url).flush({ ok: true });

      expect(body).toEqual({ ok: true });
    }));
  });

  describe('with a custom configuration', () => {
    beforeEach(() => setUp('browser', { maxRetries: 1, maxWaitSeconds: 60, totalWaitSeconds: 120 }));
    afterEach(() => httpMock.verify());

    it('should use the configured limits', fakeAsync(() => {
      let error: HttpErrorResponse;
      httpClient.get(url).subscribe({ error: (e: unknown) => error = e as HttpErrorResponse });

      answer429('50');
      tick(50000);
      answer429('1');

      expect(error.status).toBe(429);
    }));

  });

  describe('during server-side rendering', () => {
    beforeEach(() => setUp('server'));
    afterEach(() => httpMock.verify());

    it('should retry once after a short wait, without a notification', fakeAsync(() => {
      let body: unknown;
      httpClient.get(url).subscribe((b) => body = b);

      answer429('1');
      tick(1000);
      httpMock.expectOne(url).flush({ ok: true });

      expect(body).toEqual({ ok: true });
      expect(notificationsService.warning).not.toHaveBeenCalled();
    }));

    it('should give up after one retry, without a notification', fakeAsync(() => {
      let error: HttpErrorResponse;
      httpClient.get(url).subscribe({ error: (e: unknown) => error = e as HttpErrorResponse });

      answer429();
      tick(1000);
      answer429();

      expect(error.status).toBe(429);
      expect(notificationsService.warning).not.toHaveBeenCalled();
      expect(notificationsService.error).not.toHaveBeenCalled();
    }));

    it('should not wait at all when Retry-After is longer than a second', fakeAsync(() => {
      let error: HttpErrorResponse;
      httpClient.get(url).subscribe({ error: (e: unknown) => error = e as HttpErrorResponse });

      answer429('5');

      expect(error.status).toBe(429);
      expect(notificationsService.error).not.toHaveBeenCalled();
    }));
  });
});
