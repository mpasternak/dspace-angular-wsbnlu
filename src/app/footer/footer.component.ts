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
import { TranslateModule } from '@ngx-translate/core';
import {
  Observable,
  of,
} from 'rxjs';

import {
  APP_CONFIG,
  AppConfig,
} from '../../config/app-config.interface';
import { NotifyInfoService } from '../core/coar-notify/notify-info/notify-info.service';
import { AuthorizationDataService } from '../core/data/feature-authorization/authorization-data.service';
import { FeatureID } from '../core/data/feature-authorization/feature-id';
import { OrejimeService } from '../shared/cookies/orejime.service';
import { hasValue } from '../shared/empty.util';

/** Serwis indeksujący repozytorium, pokazywany w stopce jako logo z linkiem. */
export interface IndexedInService {
  name: string;
  url: string;
  logo: string;
  /** Napis obok logo, gdy logo nie zawiera nazwy serwisu. */
  label?: string;
}

@Component({
  selector: 'ds-base-footer',
  styleUrls: ['footer.component.scss'],
  templateUrl: 'footer.component.html',
  standalone: true,
  imports: [
    AsyncPipe,
    DatePipe,
    RouterLink,
    TranslateModule,
  ],
})
export class FooterComponent implements OnInit {
  dateObj: number = Date.now();

  /** Serwisy indeksujące repozytorium WSB-NLU (lista od Biblioteki, 18.12.2026). */
  indexedIn: IndexedInService[] = [
    {
      name: 'Google Scholar',
      // Scholar ma rekordy pod starą domeną (dspace. → 301 na repozytorium.)
      // scisbd=1: od najnowszych (Scholar pokazuje wtedy rekordy z ostatniego roku)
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

  showCookieSettings = false;
  showPrivacyPolicy: boolean;
  showEndUserAgreement: boolean;
  showSendFeedback$: Observable<boolean>;
  coarLdnEnabled$: Observable<boolean>;

  constructor(
    @Optional() public cookies: OrejimeService,
    protected authorizationService: AuthorizationDataService,
    protected notifyInfoService: NotifyInfoService,
    @Inject(APP_CONFIG) protected appConfig: AppConfig,
  ) {
  }

  ngOnInit(): void {
    this.showCookieSettings = this.appConfig.info.enableCookieConsentPopup;
    this.showPrivacyPolicy = this.appConfig.info.enablePrivacyStatement;
    this.showEndUserAgreement = this.appConfig.info.enableEndUserAgreement;
    this.coarLdnEnabled$ = this.appConfig.info.enableCOARNotifySupport ? this.notifyInfoService.isCoarConfigEnabled() : of(false);
    this.showSendFeedback$ = this.authorizationService.isAuthorized(FeatureID.CanSendFeedback);
  }

  openCookieSettings() {
    if (hasValue(this.cookies) && this.cookies.showSettings instanceof Function) {
      this.cookies.showSettings();
    }
    return false;
  }
}
