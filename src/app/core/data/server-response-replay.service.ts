import { Injectable } from '@angular/core';
import { RestRequestMethod } from '@dspace/config/rest-request-method';
import {
  hasNoValue,
  hasValue,
} from '@dspace/shared/utils/empty.util';

import {
  RequestErrorAction,
  RequestSuccessAction,
} from './request.actions';
import { RequestEntry } from './request-entry.model';
import {
  isError,
  isSuccess,
} from './request-entry-state.model';
import { RestRequest } from './rest-request.model';

/**
 * Replays, in the browser, the responses the server already received while rendering the page.
 *
 * After server-side rendering the browser bootstraps the same page again. Most requests are then
 * answered from the request cache that was transferred with the NgRx state, but every request that
 * is sent with useCachedVersionIfAvailable = false, or whose cache entry was invalidated during
 * bootstrap, would be sent to the REST API a second time. While the replay window is open such a
 * GET request is completed with the response the server got for the same URL, including error
 * responses (e.g. 401 or 404), instead of going over the network.
 *
 * This is the DSpace equivalent of Angular's HTTP transfer cache, which can't be used because
 * DSpace transfers its own NgRx request cache. The window is opened by the browser init service
 * after the store has been rehydrated, only when the browser uses the same session as the server,
 * and closed as soon as the app is stable, the user navigates, or the authentication changes.
 */
@Injectable({ providedIn: 'root' })
export class ServerResponseReplayService {

  private responses: Map<string, RequestEntry> = new Map();

  /**
   * Whether requests sent with credentials (cookies of the REST API domain) may be replayed.
   * The server doesn't have those cookies, so it's only safe when no authentication method can
   * create a session cookie in the browser.
   */
  private replayCredentialed = false;

  /**
   * Open the replay window with the request cache transferred from the server.
   *
   * @param transferredRequests   the 'data/request' slice of the transferred core state
   * @param replayCredentialed    whether requests sent with credentials may be replayed
   */
  start(transferredRequests: { [uuid: string]: RequestEntry }, replayCredentialed: boolean): void {
    this.responses.clear();
    this.replayCredentialed = replayCredentialed;
    if (hasNoValue(transferredRequests)) {
      return;
    }
    Object.values(transferredRequests)
      .filter((entry: RequestEntry) => hasValue(entry?.request) && hasValue(entry.response)
        && entry.request.method === RestRequestMethod.GET
        && (isSuccess(entry.state) || isError(entry.state)))
      .forEach((entry: RequestEntry) => {
        const known = this.responses.get(entry.request.href);
        if (hasNoValue(known) || known.response.timeCompleted <= entry.response.timeCompleted) {
          this.responses.set(entry.request.href, entry);
        }
      });
  }

  /**
   * Close the replay window: from now on every request goes to the REST API.
   */
  stop(): void {
    this.responses.clear();
  }

  /**
   * Whether the replay window is open
   */
  get isActive(): boolean {
    return this.responses.size > 0;
  }

  /**
   * Return the action that completes the given request with the response the server received
   * for the same URL, or undefined if the request has to be sent to the REST API.
   *
   * @param request the request about to be sent
   */
  replay(request: RestRequest): RequestSuccessAction | RequestErrorAction | undefined {
    if (!this.isActive || request.method !== RestRequestMethod.GET) {
      return undefined;
    }
    if (request.options?.withCredentials === true && !this.replayCredentialed) {
      return undefined;
    }
    const entry = this.responses.get(request.href);
    if (hasNoValue(entry)) {
      return undefined;
    }
    const response = entry.response;
    if (isSuccess(entry.state)) {
      return new RequestSuccessAction(request.uuid, response.statusCode, response.payloadLink, response.unCacheableObject);
    } else {
      return new RequestErrorAction(request.uuid, response.statusCode, response.errorMessage, response.errors);
    }
  }
}
