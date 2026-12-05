# Configuration

Default configuration file is located at `config/config.yml`. All configuration options should be listed in the default typescript file `src/config/default-app-config.ts`. Please do not change this file directly! To override the default configuration values, create local files that override the parameters you need to change. You can use `config.example.yml` as a starting point.

-	Create a new `config.(dev or development).yml` file in `config/` for `development` environment;
-	Create a new `config.(prod or production).yml` file in `config/` for `production` environment;

Alternatively, create a desired app config file at an external location and set the path as environment variable `DSPACE_APP_CONFIG_PATH`.

e.g.
```
DSPACE_APP_CONFIG_PATH=/usr/local/dspace/config/config.yml
```

Configuration options can be overridden by setting environment variables.

## Nodejs server
When you start dspace-angular on node, it spins up an http server on which it listens for incoming connections. You can define the ip address and port the server should bind itself to, and if ssl should be enabled not. By default it listens on `localhost:4000`. If you want it to listen on all your network connections, configure it to bind itself to `0.0.0.0`.

To change this configuration, change the options `ui.host`, `ui.port` and `ui.ssl` in the appropriate configuration file (see above):

```yaml
ui:
  ssl: false
  host: localhost
  port: 4000
  nameSpace: /
```

Alternately you can set the following environment variables. If any of these are set, it will override all configuration files:
```
  DSPACE_SSL=true
  DSPACE_HOST=localhost
  DSPACE_PORT=4000
  DSPACE_NAMESPACE=/
```
or
```
  DSPACE_UI_SSL=true
  DSPACE_UI_HOST=localhost
  DSPACE_UI_PORT=4000
  DSPACE_UI_NAMESPACE=/
```

## DSpace's REST endpoint
dspace-angular connects to your DSpace installation by using its REST endpoint. To do so, you have to define the ip address, port and if ssl should be enabled. You can do this in a configuration file (see above) by adding the following options:

```yaml
rest:
  ssl: true
  host: demo.dspace.org
  port: 443
  nameSpace: /server
}
```

Alternately you can set the following environment variables. If any of these are set, it will override all configuration files:
```
  DSPACE_REST_SSL=true
  DSPACE_REST_HOST=demo.dspace.org
  DSPACE_REST_PORT=443
  DSPACE_REST_NAMESPACE=/server
```

## Retrying REST requests after HTTP 429 (Too Many Requests)
If a rate limiter or bot protection in front of the REST API answers with HTTP 429, the UI retries GET, HEAD and OPTIONS requests to the REST API. It waits as long as the `Retry-After` header says (seconds, or a date like `Sat, 05 Dec 2026 12:00:05 GMT`), or 1, 2, 4... seconds if the header is missing or has another format, and shows a notification while it waits. Other requests are not retried.

```yaml
rateLimitRetry:
  enabled: true        # set to false to turn retrying off
  maxRetries: 3        # retries of a single request
  maxWaitSeconds: 20   # a longer Retry-After makes the request fail at once
  totalWaitSeconds: 30 # total wait of a single request, over all its retries
```

All limits apply to each request on its own. When a page sends requests one after another (e.g. a request that needs the response of an earlier one), their waits add up.

During server-side rendering each request is retried at most once, after a wait of at most 1 second, so a busy REST API does not hold up the response for long.

Note that the rate limiter must answer with status 429 (some, like Apache's mod_evasive, return 403 by default). If the UI and the REST API are on different origins, the 429 response also needs CORS headers, and `Retry-After` must be listed in `Access-Control-Expose-Headers`. Otherwise the browser cannot read the status or the header.

## Environment variable naming convention

Settings can be set using the following convention for naming the environment variables:

1. replace all `.` with `_`
2. convert all characters to upper case
3. prefix with `DSPACE_`

e.g.

```
cache.msToLive.default => DSPACE_CACHE_MSTOLIVE_DEFAULT
auth.ui.timeUntilIdle => DSPACE_AUTH_UI_TIMEUNTILIDLE
```

## Supporting analytics services other than Google Analytics
This project makes use of [Angulartics](https://angulartics.github.io/angulartics2/) to track usage events and send them to Google Analytics. 

Angulartics can be configured to work with a number of other services besides Google Analytics as well, e.g. [Piwik](https://github.com/angulartics/angulartics2/tree/master/src/lib/providers/piwik), [Google Tag Manager](https://github.com/angulartics/angulartics2/tree/master/src/lib/providers/gtm), or [Azure Application Insights](https://azure.microsoft.com/en-us/services/application-insights/) to name a few.

In order to start using one of these services, select it from the [Angulartics Providers page](https://angulartics.github.io/angulartics2/#providers), and follow the instructions on how to configure it.

The Google Analytics script was added in [`main.browser.ts`](https://github.com/DSpace/dspace-angular/blob/ff04760f4af91ac3e7add5e7424a46cb2439e874/src/main.browser.ts#L33) instead of the `<head>` tag in `index.html` to ensure events get sent when the page is shown in a client's browser, and not when it's rendered on the universal server. Likely you'll want to do the same when adding a new service.

