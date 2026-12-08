import { RestRequestMethod } from '@dspace/config/rest-request-method';

import {
  RequestActionTypes,
  RequestErrorAction,
  RequestSuccessAction,
} from './request.actions';
import { GetRequest } from './request.models';
import { RequestEntryState } from './request-entry-state.model';
import { ServerResponseReplayService } from './server-response-replay.service';

describe('ServerResponseReplayService', () => {
  let service: ServerResponseReplayService;

  const itemHref = 'https://rest.api/core/items/1';
  const statusHref = 'https://rest.api/authn/status';
  const forbiddenHref = 'https://rest.api/core/items/2';

  const transferred: any = {
    'server-1': {
      request: { method: RestRequestMethod.GET, href: itemHref },
      state: RequestEntryState.Success,
      response: { timeCompleted: 1, statusCode: 200, payloadLink: { href: itemHref } },
    },
    'server-2': {
      request: { method: RestRequestMethod.GET, href: forbiddenHref },
      state: RequestEntryState.Error,
      response: { timeCompleted: 1, statusCode: 401, errorMessage: 'Unauthorized' },
    },
    'server-3': {
      request: { method: RestRequestMethod.GET, href: statusHref },
      state: RequestEntryState.Success,
      response: { timeCompleted: 1, statusCode: 200, payloadLink: { href: statusHref } },
    },
    'server-4': {
      request: { method: RestRequestMethod.GET, href: 'https://rest.api/pending' },
      state: RequestEntryState.ResponsePending,
      response: null,
    },
  };

  beforeEach(() => {
    service = new ServerResponseReplayService();
  });

  it('should not replay anything before it is started', () => {
    expect(service.replay(new GetRequest('browser-1', itemHref))).toBeUndefined();
  });

  describe('when started', () => {
    beforeEach(() => {
      service.start(transferred, false);
    });

    it('should complete a GET request the server got a successful response for', () => {
      const action = service.replay(new GetRequest('browser-1', itemHref)) as RequestSuccessAction;
      expect(action.type).toEqual(RequestActionTypes.SUCCESS);
      expect(action.payload.uuid).toEqual('browser-1');
      expect(action.payload.statusCode).toEqual(200);
      expect(action.payload.link).toEqual({ href: itemHref } as any);
    });

    it('should complete a GET request the server got an error response for with the same error', () => {
      const action = service.replay(new GetRequest('browser-2', forbiddenHref)) as RequestErrorAction;
      expect(action.type).toEqual(RequestActionTypes.ERROR);
      expect(action.payload.uuid).toEqual('browser-2');
      expect(action.payload.statusCode).toEqual(401);
    });

    it('should not replay requests the server did not complete or did not send', () => {
      expect(service.replay(new GetRequest('browser-3', 'https://rest.api/pending'))).toBeUndefined();
      expect(service.replay(new GetRequest('browser-4', 'https://rest.api/other'))).toBeUndefined();
    });

    it('should not replay requests that are not GET requests', () => {
      const request = new GetRequest('browser-5', itemHref);
      request.method = RestRequestMethod.POST;
      expect(service.replay(request)).toBeUndefined();
    });

    it('should not replay requests sent with credentials', () => {
      expect(service.replay(new GetRequest('browser-6', statusHref, undefined, { withCredentials: true }))).toBeUndefined();
    });

    it('should not replay anything once stopped', () => {
      service.stop();
      expect(service.isActive).toBeFalse();
      expect(service.replay(new GetRequest('browser-7', itemHref))).toBeUndefined();
    });
  });

  describe('when started with replaying credentialed requests allowed', () => {
    beforeEach(() => {
      service.start(transferred, true);
    });

    it('should replay requests sent with credentials', () => {
      const action = service.replay(new GetRequest('browser-8', statusHref, undefined, { withCredentials: true }));
      expect(action.type).toEqual(RequestActionTypes.SUCCESS);
    });
  });
});
