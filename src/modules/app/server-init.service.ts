/**
 * The contents of this file are subject to the license and copyright
 * detailed in the LICENSE and NOTICE files at the root of the source
 * tree and available online at
 *
 * http://www.dspace.org/license/
 */
import {
  Inject,
  inject,
  Injectable,
  TransferState,
} from '@angular/core';
import {
  APP_CONFIG,
  APP_CONFIG_STATE,
  AppConfig,
  toClientConfig,
} from '@dspace/config/app-config.interface';
import { BuildConfig } from '@dspace/config/build-config.interface';
import { CorrelationIdService } from '@dspace/core/correlation-id/correlation-id.service';
import { ConfigurationDataService } from '@dspace/core/data/configuration-data.service';
import { SystemWideAlertDataService } from '@dspace/core/data/system-wide-alert-data.service';
import { LocaleService } from '@dspace/core/locale/locale.service';
import { HeadTagService } from '@dspace/core/metadata/head-tag.service';
import { HALEndpointService } from '@dspace/core/shared/hal-endpoint.service';
import { getFirstCompletedRemoteData } from '@dspace/core/shared/operators';
import {
  MATOMO_ENABLED,
  MATOMO_SITE_ID,
  MATOMO_TRACKER_URL,
} from '@dspace/core/statistics/models/matomo-type';
import {
  hasValue,
  isEmpty,
} from '@dspace/shared/utils/empty.util';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { lastValueFrom } from 'rxjs';
import { take } from 'rxjs/operators';

import { AppState } from '../../app/app.reducer';
import { BreadcrumbsService } from '../../app/breadcrumbs/breadcrumbs.service';
import { InitService } from '../../app/init.service';
import { MenuService } from '../../app/shared/menu/menu.service';
import { MenuProviderService } from '../../app/shared/menu/menu-provider.service';
import { ThemeService } from '../../app/shared/theme-support/theme.service';
import { Angulartics2DSpace } from '../../app/statistics/angulartics/dspace-provider';
import { environment } from '../../environments/environment';

/**
 * Configuration properties the browser always requests while it bootstraps (Google Analytics,
 * Matomo and the cookie consent / registration verification settings). The server retrieves them
 * while rendering, so they are transferred to the browser with the rest of the request cache.
 */
const CONFIG_PROPERTIES_FOR_BROWSER: string[] = [
  'google.analytics.key',
  MATOMO_ENABLED,
  MATOMO_SITE_ID,
  MATOMO_TRACKER_URL,
  'registration.verification.enabled',
];

/**
 * Configuration properties every server-side render requests, but only late: `submit.type-bind.field`
 * is read by FormBuilderService, which is created (through the submission effects) when the router
 * sets up the route injectors after the first navigation ends.
 */
const CONFIG_PROPERTIES_FOR_RENDER: string[] = [
  'submit.type-bind.field',
];

/**
 * A search result keeps the raw JSON of the object it found in `_embedded.indexableObject`. The
 * same object is also in the object cache under its own self link (SearchResponseParsingService
 * adds it there), and the search service reads it from there. In the transferred state the copy
 * is dead weight: 30–110 kB on a home, collection or community page.
 *
 * Returns the state with those copies left out of the search results whose object is in the
 * object cache. The store itself is not changed.
 *
 * In the browser, SearchManager then finds no embedded objects in the transferred results, and
 * doesn't look up the related items (followAuthorityMetadata) again; the server already did,
 * and they are in the transferred cache too.
 */
export function withoutEmbeddedSearchResultObjects(state: any): any {
  const objectCache = state?.core?.['cache/object'];
  if (!hasValue(objectCache)) {
    return state;
  }
  const isRedundant = (result: any): boolean =>
    hasValue(result?._embedded?.indexableObject) && hasValue(objectCache[result?._links?.indexableObject?.href]);
  let nextCache: any = null;
  for (const href of Object.keys(objectCache)) {
    const entry = objectCache[href];
    const page = entry?.data?.page;
    if (Array.isArray(page) && page.some(isRedundant)) {
      nextCache = nextCache ?? Object.assign({}, objectCache);
      nextCache[href] = Object.assign({}, entry, {
        data: Object.assign({}, entry.data, {
          page: page.map((result: any) => {
            if (!isRedundant(result)) {
              return result;
            }
            const { _embedded, ...withoutEmbedded } = result;
            return withoutEmbedded;
          }),
        }),
      });
    }
  }
  if (nextCache === null) {
    return state;
  }
  return Object.assign({}, state, {
    core: Object.assign({}, state.core, { 'cache/object': nextCache }),
  });
}

/**
 * Performs server-side initialization.
 */
@Injectable()
export class ServerInitService extends InitService {

  private readonly configurationDataService = inject(ConfigurationDataService);
  private readonly halService = inject(HALEndpointService);
  private readonly systemWideAlertDataService = inject(SystemWideAlertDataService);
  constructor(
    protected store: Store<AppState>,
    protected correlationIdService: CorrelationIdService,
    protected transferState: TransferState,
    @Inject(APP_CONFIG) protected appConfig: BuildConfig,
    protected translate: TranslateService,
    protected localeService: LocaleService,
    protected angulartics2DSpace: Angulartics2DSpace,
    protected headTagService: HeadTagService,
    protected breadcrumbsService: BreadcrumbsService,
    protected themeService: ThemeService,
    protected menuService: MenuService,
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

  protected init(): () => Promise<boolean> {
    return async () => {
      this.checkAuthenticationToken();
      this.saveAppConfigForCSR();
      this.saveAppState();
      this.prefetchForRender();
      this.prefetchForBrowser();
      this.initCorrelationId();

      this.checkEnvironment();
      this.initI18n();
      this.initAngulartics();
      this.initRouteListeners();
      this.themeService.listenForThemeChanges(false);

      await lastValueFrom(this.authenticationReady$());
      this.menuProviderService.initPersistentMenus(true);

      return true;
    };
  }


  protected initRouteListeners(): void {
    super.initRouteListeners();
    this.menuProviderService.listenForRouteChanges(true);
  }

  // Server-only initialization steps

  /**
   * Set the {@link NGRX_STATE} key when state is serialized to be transferred
   * @private
   */
  private saveAppState() {
    if (this.isAppStateTransferred()) {
      this.transferState.onSerialize(InitService.NGRX_STATE, () => {
        let state;
        this.store.pipe(take(1)).subscribe((saveState: any) => {
          state = saveState;
        });

        return withoutEmbeddedSearchResultObjects(state);
      });
    }
  }

  /**
   * Start requests every render makes, but only after the route has been resolved and rendered
   * (~110 ms into an item page render), with the first wave of requests instead. They end up in the
   * request cache, and the components asking for them later get the cached responses:
   * - the active system-wide alert (the banner is part of every page);
   * - the configuration properties in {@link CONFIG_PROPERTIES_FOR_RENDER}.
   * @private
   */
  private prefetchForRender(): void {
    this.systemWideAlertDataService.searchBy('active').pipe(
      getFirstCompletedRemoteData(),
    ).subscribe();
    CONFIG_PROPERTIES_FOR_RENDER.forEach((property: string) =>
      this.configurationDataService.findByPropertyName(property).pipe(
        getFirstCompletedRemoteData(),
      ).subscribe());
  }

  /**
   * Retrieve what the browser needs right after bootstrapping, but the server-side rendering itself
   * doesn't: the configuration properties in {@link CONFIG_PROPERTIES_FOR_BROWSER} and the endpoint
   * view events are sent to. They end up in the transferred request cache, so the browser doesn't
   * have to request them. Only useful when the state is transferred.
   * @private
   */
  private prefetchForBrowser(): void {
    if (!this.isAppStateTransferred()) {
      return;
    }
    CONFIG_PROPERTIES_FOR_BROWSER.forEach((property: string) =>
      this.configurationDataService.findByPropertyName(property).pipe(
        getFirstCompletedRemoteData(),
      ).subscribe());
    this.halService.getEndpoint('/statistics/viewevents').pipe(take(1)).subscribe();
  }

  private isAppStateTransferred(): boolean {
    return this.appConfig.ssr.transferState && (isEmpty(this.appConfig.rest.ssrBaseUrl) || this.appConfig.ssr.replaceRestUrl);
  }

  private saveAppConfigForCSR(): void {
    this.transferState.set<AppConfig>(
      APP_CONFIG_STATE,
      toClientConfig(environment as AppConfig) as AppConfig,
    );
  }
}
