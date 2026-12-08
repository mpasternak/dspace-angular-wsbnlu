/**
 * The contents of this file are subject to the license and copyright
 * detailed in the LICENSE and NOTICE files at the root of the source
 * tree and available online at
 *
 * http://www.dspace.org/license/
 */
import {
  ApplicationRef,
  Inject,
  inject,
  Injectable,
  NgZone,
  TransferState,
} from '@angular/core';
import {
  NavigationStart,
  Router,
} from '@angular/router';
import {
  APP_CONFIG,
  APP_CONFIG_STATE,
  AppConfig,
} from '@dspace/config/app-config.interface';
import { BuildConfig } from '@dspace/config/build-config.interface';
import { extendEnvironmentWithAppConfig } from '@dspace/config/config.util';
import { DefaultAppConfig } from '@dspace/config/default-app-config';
import { AuthActionTypes } from '@dspace/core/auth/auth.actions';
import { AuthService } from '@dspace/core/auth/auth.service';
import { AuthMethod } from '@dspace/core/auth/models/auth.method';
import { AuthMethodType } from '@dspace/core/auth/models/auth.method-type';
import { OrejimeService } from '@dspace/core/cookies/orejime.service';
import { coreSelector } from '@dspace/core/core.selectors';
import { CorrelationIdService } from '@dspace/core/correlation-id/correlation-id.service';
import { RequestService } from '@dspace/core/data/request.service';
import { RootDataService } from '@dspace/core/data/root-data.service';
import { ServerResponseReplayService } from '@dspace/core/data/server-response-replay.service';
import { LocaleService } from '@dspace/core/locale/locale.service';
import { HeadTagService } from '@dspace/core/metadata/head-tag.service';
import { StoreActionTypes } from '@dspace/core/ngrx/type';
import { HALEndpointService } from '@dspace/core/shared/hal-endpoint.service';
import { LeaveZoneScheduler } from '@dspace/core/utilities/leave-zone.scheduler';
import {
  hasValue,
  isNotEmpty,
} from '@dspace/shared/utils/empty.util';
import {
  Actions,
  ofType,
} from '@ngrx/effects';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import {
  asyncScheduler,
  firstValueFrom,
  lastValueFrom,
  merge,
  race,
  Subscription,
  timer,
} from 'rxjs';
import {
  filter,
  find,
  first,
  map,
} from 'rxjs/operators';

import { logStartupMessage } from '../../../startup-message';
import { AppState } from '../../app/app.reducer';
import { BreadcrumbsService } from '../../app/breadcrumbs/breadcrumbs.service';
import { InitService } from '../../app/init.service';
import { MenuService } from '../../app/shared/menu/menu.service';
import { MenuProviderService } from '../../app/shared/menu/menu-provider.service';
import { ThemeService } from '../../app/shared/theme-support/theme.service';
import { Angulartics2DSpace } from '../../app/statistics/angulartics/dspace-provider';
import { GoogleAnalyticsService } from '../../app/statistics/google-analytics.service';
import { MatomoService } from '../../app/statistics/matomo.service';
import { StoreAction } from '../../app/store.actions';
import { environment } from '../../environments/environment';

/**
 * Authentication methods that can't leave a session cookie of the REST API in the browser.
 * When only these are enabled, the browser's authentication status check (sent with credentials)
 * gets the same answer the server got.
 */
const METHODS_WITHOUT_SESSION_COOKIE: AuthMethodType[] = [
  AuthMethodType.Password,
  AuthMethodType.Ldap,
  AuthMethodType.Ip,
];

/**
 * Upper limit for replaying server responses, in case the app doesn't become stable
 */
const SERVER_RESPONSE_REPLAY_MAX_MS = 10000;

/**
 * Upper limit for waiting for the language file before the app renders anyway
 */
const TRANSLATIONS_MAX_WAIT_MS = 5000;

/**
 * Performs client-side initialization.
 */
@Injectable()
export class BrowserInitService extends InitService {

  sub: Subscription;

  /**
   * Whether the store was rehydrated with the state transferred from the server
   */
  private rehydrated = false;

  private readonly serverResponseReplay = inject(ServerResponseReplayService);
  private readonly appRef = inject(ApplicationRef);
  private readonly actions$ = inject(Actions);
  private readonly zone = inject(NgZone);

  constructor(
    protected store: Store<AppState>,
    protected correlationIdService: CorrelationIdService,
    protected transferState: TransferState,
    @Inject(APP_CONFIG) protected appConfig: BuildConfig,
    protected translate: TranslateService,
    protected localeService: LocaleService,
    protected angulartics2DSpace: Angulartics2DSpace,
    protected googleAnalyticsService: GoogleAnalyticsService,
    protected headTagService: HeadTagService,
    protected breadcrumbsService: BreadcrumbsService,
    protected orejimeService: OrejimeService,
    protected authService: AuthService,
    protected themeService: ThemeService,
    protected menuService: MenuService,
    private rootDataService: RootDataService,
    protected router: Router,
    private requestService: RequestService,
    private halService: HALEndpointService,
    private matomoService: MatomoService,
    protected menuProviderService: MenuProviderService,
  ) {
    super(
      store,
      correlationIdService,
      appConfig,
      translate,
      localeService,
      angulartics2DSpace,
      headTagService,
      breadcrumbsService,
      themeService,
      menuService,
      menuProviderService,
    );
  }

  protected static resolveAppConfig(
    transferState: TransferState,
  ) {
    if (transferState.hasKey<AppConfig>(APP_CONFIG_STATE)) {
      const appConfig = transferState.get<AppConfig>(APP_CONFIG_STATE, new DefaultAppConfig());
      // extend environment with app config for browser
      extendEnvironmentWithAppConfig(environment, appConfig);
    }
  }

  protected init(): () => Promise<boolean> {
    return async () => {
      await this.loadAppState();
      this.checkAuthenticationToken();
      this.externalAuthCheck();
      this.initCorrelationId();

      this.checkEnvironment();
      logStartupMessage(environment);

      this.initI18n();
      const translationsReady = this.translationsReady();
      this.initAngulartics();
      this.initGoogleAnalytics();
      this.initMatomo();
      this.initRouteListeners();
      this.themeService.listenForThemeChanges(true);
      this.trackAuthTokenExpiration();

      this.initOrejime();

      await lastValueFrom(this.authenticationReady$());
      this.menuProviderService.initPersistentMenus(false);

      // Don't render (or hydrate the server DOM) before the messages are there, otherwise every
      // translated text would be replaced by an empty string until the language file arrives.
      await translationsReady;

      return true;
    };
  }

  // Browser-only initialization steps

  /**
   * Retrieve server-side application state from the {@link NGRX_STATE} key and rehydrate the store.
   * Resolves once the store is no longer empty.
   * @private
   */
  private async loadAppState(): Promise<boolean> {
    // The app state can be transferred only when SSR and CSR are using the same base url for the REST API
    if (this.appConfig.ssr.transferState) {
      const state = this.transferState.get<any>(InitService.NGRX_STATE, null);
      this.transferState.remove(InitService.NGRX_STATE);
      this.startServerResponseReplay(state);
      this.store.dispatch(new StoreAction(StoreActionTypes.REHYDRATE, state));
      return lastValueFrom(
        this.store.select(coreSelector).pipe(
          find((core: any) => isNotEmpty(core)),
          map(() => true),
        ),
      );
    } else {
      return Promise.resolve(true);
    }
  }

  /**
   * Let the requests the app sends while it bootstraps on top of the server-rendered page be
   * answered with the responses the server got for them, see {@link ServerResponseReplayService}.
   * Only done when the browser has the same session as the server. The replay stops when the app
   * becomes stable, when the user navigates, or when the authentication changes.
   *
   * @param state the state transferred from the server
   */
  private startServerResponseReplay(state: any): void {
    const core = state?.core;
    if (!hasValue(core) || !this.authService.hasSameTokenAsServer(core.auth?.authToken)) {
      return;
    }
    this.rehydrated = true;
    const authMethods: AuthMethod[] = core.auth?.authMethods ?? [];
    const replayCredentialed = isNotEmpty(authMethods) && authMethods.every(
      (method: AuthMethod) => METHODS_WITHOUT_SESSION_COOKIE.includes(method.authMethodType));
    this.serverResponseReplay.start(core['data/request'], replayCredentialed);

    merge(
      this.appRef.isStable.pipe(filter((stable: boolean) => stable)),
      this.router.events.pipe(filter((event) => event instanceof NavigationStart && (event as NavigationStart).id > 1)),
      this.actions$.pipe(ofType(
        AuthActionTypes.AUTHENTICATE,
        AuthActionTypes.AUTHENTICATED_ERROR,
        AuthActionTypes.RETRIEVE_TOKEN,
        AuthActionTypes.REFRESH_TOKEN,
        AuthActionTypes.LOG_OUT,
      )),
      // outside of Angular's zone, otherwise the timer itself would keep the app from becoming stable
      timer(SERVER_RESPONSE_REPLAY_MAX_MS, new LeaveZoneScheduler(this.zone, asyncScheduler)),
    ).pipe(first()).subscribe(() => this.serverResponseReplay.stop());
  }

  /**
   * Resolves once the language chosen in {@link initI18n} is loaded (or after
   * {@link TRANSLATIONS_MAX_WAIT_MS}, so a failing download doesn't keep the app from starting).
   * The server no longer puts the messages into the TransferState; it adds a preload link for
   * the language file instead.
   */
  private translationsReady(): Promise<unknown> {
    if (isNotEmpty(this.translate.getCurrentLang())) {
      return Promise.resolve();
    }
    return firstValueFrom(race(
      this.translate.onLangChange.pipe(first()),
      timer(TRANSLATIONS_MAX_WAIT_MS),
    ));
  }

  private trackAuthTokenExpiration(): void {
    this.authService.trackTokenExpiration();
  }

  /**
   * Initialize Orejime (once authentication is resolved)
   * @protected
   */
  protected initOrejime() {
    this.authenticationReady$().subscribe(() => {
      this.orejimeService.initialize();
    });
  }

  protected initGoogleAnalytics() {
    this.googleAnalyticsService.addTrackingIdToPage();
  }

  protected initMatomo(): void {
    this.matomoService.init();
  }

  /**
   * During an external authentication flow invalidate the
   * data in the cache. This allows the app to fetch fresh content.
   * @private
   */
  private externalAuthCheck() {
    this.sub = this.authService.isExternalAuthentication().pipe(
      filter((externalAuth: boolean) => externalAuth),
    ).subscribe(() => {
      this.requestService.setStaleByHrefSubstring(this.halService.getRootHref());
      this.authService.setExternalAuthStatus(false);
    },
    );

    this.closeAuthCheckSubscription();
  }

  /**
   * Unsubscribe the external authentication subscription
   * when authentication is no longer blocking.
   * @private
   */
  private closeAuthCheckSubscription() {
    void firstValueFrom(this.authenticationReady$()).then(() => {
      this.sub.unsubscribe();
    });
  }

  /**
   * Start route-listening subscriptions
   * @protected
   */
  protected initRouteListeners(): void {
    super.initRouteListeners();
    this.listenForRouteChanges();
    this.menuProviderService.listenForRouteChanges(false);
  }

  /**
   * Listen to all router events. Every time a new navigation starts, invalidate the cache
   * for the root endpoint. That way we retrieve it once per routing operation to ensure the
   * backend is not down. But if the guard is called multiple times during the same routing
   * operation, the cached version is used.
   */
  protected listenForRouteChanges(): void {
    // we'll always be too late for the first NavigationStart event with the router subscribe below,
    // so this statement is for the very first route operation. When the store was rehydrated, the
    // server has just retrieved the root endpoint for this route, so there's no need to check again.
    if (!this.rehydrated) {
      this.rootDataService.invalidateRootCache();
    }

    this.router.events.pipe(
      filter(event => event instanceof NavigationStart),
    ).subscribe(() => {
      this.rootDataService.invalidateRootCache();
    });
  }

}
