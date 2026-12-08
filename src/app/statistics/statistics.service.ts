import {
  ApplicationRef,
  Injectable,
  NgZone,
} from '@angular/core';
import { RequestService } from '@dspace/core/data/request.service';
import { RestRequest } from '@dspace/core/data/rest-request.model';
import { DSpaceObject } from '@dspace/core/shared/dspace-object.model';
import { HALEndpointService } from '@dspace/core/shared/hal-endpoint.service';
import { SearchOptions } from '@dspace/core/shared/search/models/search-options.model';
import { XSRFService } from '@dspace/core/xsrf/xsrf.service';
import {
  hasValue,
  isNotEmpty,
} from '@dspace/shared/utils/empty.util';
import {
  combineLatest,
  Observable,
  race,
} from 'rxjs';
import {
  first,
  map,
  switchMap,
  take,
} from 'rxjs/operators';

import { TrackRequest } from './track-request.model';

/**
 * How long a statistics event waits at most for the app to become stable or the browser to be idle
 */
const MAX_DELAY_MS = 5000;

/**
 * The statistics service
 */
@Injectable({ providedIn: 'root' })
export class StatisticsService {

  constructor(
    protected requestService: RequestService,
    protected halService: HALEndpointService,
    protected appRef: ApplicationRef,
    protected xsrfService: XSRFService,
    protected zone: NgZone,
  ) {
  }

  /**
   * Send the event once the page has been rendered, so that statistics never compete with the
   * requests the page needs. The event is sent outside of Angular's zone, so it doesn't keep the app
   * from becoming stable either. It also waits for the XSRF token, without which the POST request
   * would not be sent at all.
   */
  private sendEvent(linkPath: string, body: any) {
    const requestId = this.requestService.generateRequestId();
    this.zone.runOutsideAngular(() => {
      this.pageRendered$().pipe(
        switchMap(() => this.halService.getEndpoint(linkPath)),
        map((endpoint: string) => new TrackRequest(requestId, endpoint, JSON.stringify(body))),
        take(1), // otherwise the previous events will fire again
      ).subscribe((request: RestRequest) => this.zone.runOutsideAngular(() => this.requestService.send(request)));
    });
  }

  /**
   * Emits once the XSRF token has been initialized and either the app is stable or the browser
   * has been idle (at the latest after {@link MAX_DELAY_MS}). The app doesn't always become stable
   * (e.g. when some component polls), hence the idle callback.
   */
  private pageRendered$(): Observable<unknown> {
    return combineLatest([
      race(
        this.appRef.isStable.pipe(first((stable: boolean) => stable)),
        this.browserIdle$(),
      ),
      this.xsrfService.tokenInitialized$.pipe(first((initialized: boolean) => initialized)),
    ]).pipe(take(1));
  }

  /**
   * Emits once, when the browser is idle, or after {@link MAX_DELAY_MS} where idle callbacks are
   * not supported
   */
  private browserIdle$(): Observable<void> {
    return new Observable<void>((subscriber) => {
      const done = () => {
        subscriber.next();
        subscriber.complete();
      };
      if (typeof requestIdleCallback === 'function') {
        const handle = requestIdleCallback(done, { timeout: MAX_DELAY_MS });
        return () => cancelIdleCallback(handle);
      }
      const handle = setTimeout(done, MAX_DELAY_MS);
      return () => clearTimeout(handle);
    });
  }

  /**
   * To track a page view
   * @param dso: The dso which was viewed
   * @param referrer: The referrer used by the client to reach the dso page
   */
  trackViewEvent(
    dso: DSpaceObject,
    referrer: string,
  ) {
    this.sendEvent('/statistics/viewevents', {
      targetId: dso.uuid,
      targetType: (dso as any).type,
      referrer,
    });
  }

  /**
   * To track a search
   * @param searchOptions: The query, scope, dsoType and configuration of the search. Filters from this object are ignored in favor of the filters parameter of this method.
   * @param page: An object that describes the pagination status
   * @param sort: An object that describes the sort status
   * @param filters: An array of search filters used to filter the result set
   * @param clickedObject: UUID of object clicked
   */
  trackSearchEvent(
    searchOptions: SearchOptions,
    page: { size: number, totalElements: number, totalPages: number, number: number },
    sort: { by: string, order: string },
    filters?: { filter: string, operator: string, value: string, label: string }[],
    clickedObject?: string,
  ) {
    const body = {
      query: searchOptions.query,
      page: {
        size: page.size,
        totalElements: page.totalElements,
        totalPages: page.totalPages,
        number: page.number,
      },
      sort: {
        by: sort.by,
        order: sort.order.toLowerCase(),
      },
    };
    if (hasValue(searchOptions.configuration)) {
      Object.assign(body, { configuration: searchOptions.configuration });
    }
    if (isNotEmpty(searchOptions.dsoTypes)) {
      Object.assign(body, { dsoType: searchOptions.dsoTypes[0].toLowerCase()  });
    }
    if (hasValue(searchOptions.scope)) {
      Object.assign(body, { scope: searchOptions.scope });
    }
    if (isNotEmpty(filters)) {
      const bodyFilters = [];
      for (let i = 0, arrayLength = filters.length; i < arrayLength; i++) {
        const filter = filters[i];
        bodyFilters.push({
          filter: filter.filter,
          operator: filter.operator,
          value: filter.value,
          label: filter.label,
        });
      }
      Object.assign(body, { appliedFilters: bodyFilters });
    }
    if (hasValue(clickedObject)) {
      Object.assign(body, { clickedObject });
    }
    this.sendEvent('/statistics/searchevents', body);
  }

}
