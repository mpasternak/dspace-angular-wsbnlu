import {
  AsyncPipe,
  DatePipe,
} from '@angular/common';
import {
  Component,
  Inject,
  OnInit,
  Optional,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import { NotifyInfoService } from '@dspace/core/coar-notify/notify-info/notify-info.service';
import { OrejimeService } from '@dspace/core/cookies/orejime.service';
import { AuthorizationDataService } from '@dspace/core/data/feature-authorization/authorization-data.service';
import { FeatureID } from '@dspace/core/data/feature-authorization/feature-id';
import { SiteDataService } from '@dspace/core/data/site-data.service';
import { LocaleService } from '@dspace/core/locale/locale.service';
import { hasValue } from '@dspace/shared/utils/empty.util';
import { TranslateModule } from '@ngx-translate/core';
import {
  combineLatest,
  map,
  Observable,
  of,
  take,
} from 'rxjs';

import { MarkdownViewerComponent } from '../shared/markdown-viewer/markdown-viewer.component';

/** Serwis indeksujący repozytorium, pokazywany w stopce jako logo z linkiem. */
export interface IndexedInService {
  name: string;
  url: string;
  logo: string;
  /** Napis obok logo, gdy logo nie zawiera nazwy serwisu. */
  label?: string;
}

/**
 * Serwisy indeksujące repozytorium WSB-NLU (lista od Biblioteki, 18.12.2026);
 * url = strona repozytorium w danym serwisie, logo jako lokalne pliki.
 */
export const INDEXED_IN_SERVICES: IndexedInService[] = [
  {
    name: 'Google Scholar',
    url: 'https://scholar.google.com/scholar?q=site%3Adspace.wsb-nlu.edu.pl&hl=pl&scisbd=1',
    logo: 'assets/images/indexed-in/google-scholar.png',
  },
  {
    name: 'BASE',
    url: 'https://www.base-search.net/Search/Results?lookfor=repozytorium.wsb-nlu.edu.pl',
    logo: 'assets/images/indexed-in/base.svg',
  },
  {
    name: 'OpenAIRE',
    url: 'https://explore.openaire.eu/search/dataprovider'
      + '?datasourceId=opendoar____::7f7c351ee977c765aa8cd5c7020bc38f',
    logo: 'assets/images/indexed-in/openaire.png',
  },
  {
    name: 'OpenDOAR',
    url: 'https://opendoar.ac.uk/repository/2734',
    logo: 'assets/images/indexed-in/opendoar-jisc.svg',
    label: 'OpenDOAR',
  },
];

@Component({
  selector: 'ds-base-footer',
  styleUrls: ['footer.component.scss'],
  templateUrl: 'footer.component.html',
  imports: [
    AsyncPipe,
    DatePipe,
    MarkdownViewerComponent,
    RouterLink,
    TranslateModule,
  ],
})
export class FooterComponent implements OnInit {
  dateObj: number = Date.now();

  indexedIn: IndexedInService[] = INDEXED_IN_SERVICES;

  /**
   * A boolean representing if to show or not the top footer container
   * (not rendered by the WSB-NLU footer template)
   */
  showTopFooter = false;
  showCookieSettings = false;
  showPrivacyPolicy: boolean;
  showEndUserAgreement: boolean;
  showSendFeedback$: Observable<boolean>;
  coarLdnEnabled$: Observable<boolean>;
  footerMetadataValue$: Observable<string>;

  constructor(
    @Optional() public cookies: OrejimeService,
    protected authorizationService: AuthorizationDataService,
    protected notifyInfoService: NotifyInfoService,
    @Inject(APP_CONFIG) protected appConfig: AppConfig,
    private siteService: SiteDataService,
    private locale: LocaleService,
  ) {
  }

  ngOnInit(): void {
    this.showCookieSettings = this.appConfig.info.enableCookieConsentPopup;
    this.showPrivacyPolicy = this.appConfig.info.enablePrivacyStatement;
    this.showEndUserAgreement = this.appConfig.info.enableEndUserAgreement;
    this.coarLdnEnabled$ = this.appConfig.info.enableCOARNotifySupport ? this.notifyInfoService.isCoarConfigEnabled() : of(false);
    this.showSendFeedback$ = this.authorizationService.isAuthorized(FeatureID.CanSendFeedback);
    this.showTopFooter = this.appConfig.homePage.showTopFooter;

    this.footerMetadataValue$ = combineLatest({
      site$: this.siteService.find().pipe(
        take(1),
      ),
      language$: this.locale.getCurrentLanguageCode(),
    }).pipe(
      take(1),
      map(({ site$, language$ }) => site$?.firstMetadataValue('dspace.cms.footer', { language: language$ })),
    );
  }

  openCookieSettings() {
    if (hasValue(this.cookies) && this.cookies.showSettings instanceof Function) {
      this.cookies.showSettings();
    }
    return false;
  }
}
