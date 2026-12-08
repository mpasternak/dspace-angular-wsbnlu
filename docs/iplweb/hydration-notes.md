# SSR hydration and repeated REST requests in dspace-angular 10.1

Notes on the `hydratacja`, `bez-powtorek` and `hydratacja-pelna` branches of this fork
(all based on tag `dspace-10.1`). Written December 2026.

| branch | what it does |
|---|---|
| `hydratacja` | real Angular hydration (server + browser) and the fixes it needs |
| `bez-powtorek` | the browser no longer repeats REST requests the server already made |
| `hydratacja-pelna` | both combined; this is "B" in the benchmark below |

Related, measurement-only prototypes (not meant for merging): branch `page-endpoints` here
(`PagePrefetch` interceptor) and branch `page-endpoints` in mpasternak/DSpace
(`/api/pages` endpoint returning all REST responses a page needs in one call). Result:
browser requests 29 → 5, page only 15–55 ms faster out of ~900 ms. Request count is not
the main cost.

## SSR hydration in dspace-angular 10.1: what we measured

**Finding.** In 10.1, `provideClientHydration()` is registered only in
`browser-app.config.ts`. `server-app.config.ts` does not register it, so the
server never writes hydration annotations: no `ngh` attributes and no
`__nghData__`. The browser therefore cannot hydrate. It throws the SSR DOM
away and renders the whole page again. On the item page, 0 of 54
server-rendered headings, links and images survive client bootstrap. This is
the "full-screen flash" in DSpace/dspace-angular#3867.

**Correction of our first result.** Our first experiment only registered
hydration on both sides (plus `ngSkipHydration` on `ds-file-download-link`).
It reported 25–45% less client CPU and 52/52 SSR nodes kept. Those numbers
were an artifact of a crash: hydration failed at the very top, in the themed
`ds-root`, so almost nothing ran on the client. That crash is also what caused
the dead thumbnail spinner, the missing cookie banner and the ignored language
switch.

### Root causes and fixes

Branch `hydratacja` (on top of tag `dspace-10.1`), six small commits:

1. **`ThemedComponent` removed a DOM node behind Angular's back**
   (`shared/theme-support/themed.component.{ts,html}`). After creating the
   themed component it called `nativeElement.remove()` on its `div#content`
   wrapper. The server HTML therefore had no such `<div>`, while the client
   template still expected one after the `vcr` anchor. Hydration of `ds-root`
   failed with `TypeError: ... reading 'hasAttribute'` (NG0500 in dev mode),
   and the whole app was left unhydrated and inert. Fix: the wrapper is
   dropped through `@if (!contentProjected)` in the template, so Angular knows
   about it. A `PendingTasks` task keeps the app unstable until the lazily
   imported themed component is created, so hydration reuses the SSR DOM for
   it instead of cleaning it up first.
2. **The app never became stable**
   (`system-wide-alert/alert-banner/system-wide-alert-banner.component.ts`).
   The countdown `interval(1000)` ran inside the Angular zone (NG0506).
   Hydration only finishes, and removes unclaimed server DOM, when the app is
   stable. Fix: run the interval outside the zone and re-enter it for the
   update.
3. **`*ngVar` recreates its view when the value changes** (home page and
   item page templates). On the first emission of an `async` pipe it destroys
   the view before that view has claimed its server DOM, and the server DOM
   stays in the page as an orphaned duplicate. Fix: Angular's built-in `@let`
   in the five templates on these pages (`recent-item-list`,
   `top-level-community-list`, `file-section`, `metadata-representation-list`,
   `related-items`). `VarDirective` itself is unchanged.
4. **A class from the SSR markup stuck after hydration**
   (`object-collection`, `related-items`, `recent-item-list`). `NgClass` only
   removes classes it added itself, so `hide-placeholder-text` from the server
   stayed and "No Thumbnail Available" was invisible. Fix: the width is
   measured as before, but the class is switched in `afterNextRender`.
5. **Two templates whose DOM cannot round-trip through HTML** (NG0500): a
   nested `[dsMetadata]` in `[dsMetadata]` in the person search result (the
   outer one overwrites `innerHTML` anyway), and a single space inside the
   feedback form `<textarea>`.

Kept as is: `provideClientHydration(withNoHttpTransferCache())` on both sides
(DSpace has its own TransferState), `ngSkipHydration` on
`ds-file-download-link` (its themed child has `<ng-content>`, NG0503), and
`withEnabledBlockingInitialNavigation()`. Without blocking navigation the
route spinner would be shown and the outlet hidden during hydration; the
dev-mode warning NG05001 about this combination is only a heuristic.

### Verification

Production build, same DSpace backend for both builds, Chromium via Playwright.

- 26 routes checked in a dev build (home, community, collection, publication,
  full item, person, orgunit, project, journal, volume, issue, browse, search,
  login, info pages): no hydration errors, no leftover `ngh` (orphaned) nodes.
  Dev mode reports e.g. 129 components hydrated and 1 skipped on the item page.
- Thumbnails load (no spinners), the cookie banner appears, the language switch
  to Polish is applied, client-side navigation works.
- Console: only messages that stock 10.1 shows too.
- Screenshots (home, community, collection, two items) are pixel-identical to
  stock 10.1, except the minute digit of the alert countdown.
- Karma: 5923 of 5929 specs pass in the full suite. The 4
  `AdvancedWorkflowActionRatingComponent` failures came from an earlier variant
  of the `ngVar` fix that is no longer on the branch (642 targeted specs pass
  now). The 2 `LocaleService` failures depend on the browser locale of the test
  machine (`pl-PL`) and are unrelated.

**Client work** (REST replayed from a recording, median of 7 runs):

| page | build | browser CPU | JS | SSR nodes kept | DOM nodes added / removed |
|---|---|---|---|---|---|
| item | stock 10.1 | 455 ms | 349 ms | 0 / 54 | 286 / 67 |
| item | hydration | 439 ms | 322 ms | 50 / 54 | 84 / 76 |
| home | stock 10.1 | 429 ms | 301 ms | 0 / 43 | 273 / 68 |
| home | hydration | 425 ms | 245 ms | 33 / 43 | 115 / 91 |
| community | stock 10.1 | 529 ms | 292 ms | 0 / 26 | 363 / 97 |
| community | hydration | 553 ms | 295 ms | 24 / 26 | 246 / 98 |
| collection | stock 10.1 | 460 ms | 273 ms | 0 / 27 | 263 / 64 |
| collection | hydration | 481 ms | 274 ms | 24 / 27 | 127 / 67 |

**SSR time without cache:** item 366 ms vs 376 ms stock, home 260 vs 263 ms.
The HTML grows by about 1.6%.

### What this means

- The visible gain is the flash: the server DOM now stays on screen and is
  taken over, instead of being replaced.
- The CPU gain is small (0–20% less JS on item and home, none on community and
  collection). The client still has to load and create every component;
  hydration only saves the DOM work. Large parts of community and collection
  pages are rendered on the client only.

### Still open

- Elements that are still re-created: menu items, `ngb-pagination` links,
  thumbnails (the server renders an empty `img`), and the skipped file
  download link.
- `ThemedComponent` still creates and then removes its content `div` on the
  client for every themed component (stock does the same).
- Other `*ngVar` usages were left alone; none caused orphaned DOM on the
  checked routes, but `@let` is the safer pattern for SSR pages.
- Lint was not run (the ESLint plugins in the shared `node_modules` are
  broken); import order was checked by hand.

## SSR: the browser repeats the REST requests the server already made

**Branch:** `bez-powtorek` (on top of the `hydratacja` experiment), commit `0227819be0`.

### What we measured

With SSR and hydration enabled, the browser bootstraps the same page the server just rendered.
On an item page the server sent 38 REST requests. The browser then sent 23 more, and 15 of those
were exact repeats of server requests.

Setup: Chromium (Playwright), a fresh context per page. A logging proxy sits between the SSR
server and the REST API, so the server's requests can be matched URL by URL against the browser's.

### Root causes

1. **`AuthEffects.invalidateAuthorizationsRequestCache$`** marks every `/authz/authorizations`
   cache entry stale on `REHYDRATE`, even for anonymous users and even when the browser has the
   same token the server used. This caused 8–11 repeated authorization checks per page. The effect
   dates from 2021, as a workaround for logins through an external IdP. `checkTokenCookie$` has
   handled that case since then (commit 7fa87c3418).
2. **`BrowserInitService.listenForRouteChanges`** invalidates the root endpoint before the first
   navigation, so `GET /api` is sent again.
3. **Requests sent with `useCachedVersionIfAvailable = false`** go to the network even when the
   transferred cache holds the answer. Examples: `GET authn/status` (both the token check and the
   cookie check) and `version?embed=versionhistory` from `hasDraftVersion$`. Error responses are
   transferred, but nothing reuses them.
4. **Signposting links** are fetched with `DspaceRestService` directly, so they are not cached, and
   the route resolver runs again in the browser.
5. **Requests only the browser makes**, which the server could make cheaply:
   - `google.analytics.key`, `matomo.*` and `registration.verification.enabled`;
   - the `/api/statistics` endpoint map.
6. **The statistics view event** is a POST sent while the page is still bootstrapping. Inside
   Angular's zone it keeps the app from becoming stable. If it fires before the CSRF token
   arrives, `RequestEffects` drops it silently.
7. **`SubscribeMenuProvider`** asks about `canSubscribe` for anonymous users. The menu entry is
   never shown to them.

### Fixes

- **`ServerResponseReplayService`** (new). It is the DSpace counterpart of Angular's
  `HttpTransferCache`, which DSpace cannot use because it transfers its own NgRx cache.
  - **What it replays:** while it is active, a GET request whose URL the server already fetched,
    including 4xx responses, is completed in `RequestEffects.execute` with the server's response.
  - **When it starts:** in `BrowserInitService.loadAppState`, only when the browser's token
    cookie matches the token in the transferred auth state.
  - **When it stops:** as soon as the first of these happens: the app becomes stable, a
    user navigation starts (`NavigationStart` with id > 1), an action changes authentication,
    `checkTokenCookie$` detects an external login, or 10 s pass.
  - **Requests with credentials:** `authn/status` is sent with credentials. It is replayed only
    when every configured auth method is password, LDAP or IP. Shibboleth, OIDC, ORCID and SAML
    can leave a REST session cookie that the server cannot see.
- **`REHYDRATE`** invalidates authorizations only when the browser's token differs from the
  server's, via the new `AuthService.hasSameTokenAsServer`.
- **The first root invalidation** is skipped when the state came from the server. Later
  navigations invalidate the root as before.
- **Signposting links** are passed from the server to the browser through `TransferState`.
- **`ServerInitService`** prefetches the browser-only configuration properties and the
  statistics endpoint, so they are part of the transferred cache.
- **`StatisticsService`** sends events once the app is stable or the browser is idle, at most
  5 s after the page loads. It sends them outside Angular's zone and only after the XSRF token
  is ready.
- **`SubscribeMenuProvider`** checks `canSubscribe` only for logged-in users.

### Numbers

Same dist and the same port, before and after. "Repeats" are browser requests whose
method and URL the server had already sent for that page load.

| page | SSR before → after | browser before → after | repeats before → after |
|---|---|---|---|
| home | 28 → 34 | 19 → 2 | 11 → 0 |
| item | 38 → 44 | 23 → 2 | 15 → 0 |
| item (full) | 33 → 39 | 23 → 2 | 15 → 0 |
| community | 26 → 32 | 21 → 2 | 12 → 0 |
| collection | 26 → 32 | 21 → 2 | 12 → 0 |
| item, logged in (admin) | 37 → 43 | 23 → 2 | 15 → 0 |
| browse (not server-rendered) | 0 → 0 | 30 → 30 | 0 → 0 |

On every server-rendered page the browser now sends only two requests:

- `GET /security/csrf`, which sets the CSRF cookie on the REST API's domain;
- `POST /statistics/viewevents`, sent once and after the page has rendered.

The server sends 6 more requests (5 configuration properties and the statistics endpoint).
In exchange the browser sends 17–21 fewer. On the item page that is 46 REST requests in total
instead of 61.

Browse and search pages are excluded from SSR by default, so there is nothing to transfer.

### Correctness checks

- **Navigating to another item in the client** refreshes the root endpoint, requests the
  authorizations and signposting links for that item, and sends one view event.
- **After a login,** the page is reloaded and rendered by the server with the new token. The
  admin sidebar and the edit menu come from the transferred authorizations, and the browser does
  not request them again.
- **The language switch** still works.
- **A stale or foreign token in the cookie:** the browser checks the authentication again and
  refetches the root and the authorizations, as it did before this change.
- **Specs:**
  - new spec for `ServerResponseReplayService`;
  - new cases for `invalidateAuthorizationsRequestCache$` and `SubscribeMenuProvider`;
  - the `StatisticsService` spec is updated;
  - 100 specs in the affected files pass.

The login and language-switch checks needed the ThemedComponent hydration fix, which is still in
progress on `hydratacja`. They were run on a temporary build that included it.

### Caveat for test setups

When `rest.ssrBaseUrl` differs from the public REST URL, the backend builds its links from the
`Host` header it receives. Authorization searches then carry
`uri=<ssrBaseUrl>/api/core/…`, and the backend answers them with 400. Those 400s are transferred
and then requested again. Setting `dspace.server.ssr.url` on the backend should avoid this (not verified here). In our
setup, the logging proxy rewrote `Host` instead.

## Browser benchmark: stock 10.1 vs. full hydration (same backend, same data)

**Method.** A = dspace-angular built from tag `dspace-10.1` (no changes); B = 10.1 + real Angular hydration + no repeated REST calls after SSR. Both run `node dist/server/main` (production build, SSR caches off) on the same machine against the same DSpace 10.1 backend and database; the browser talks to the backend directly. Headless Chromium (Playwright), 7 runs per cell with A/B order alternated, medians reported. "Cold" = fresh browser context; "warm" = second load of the same URL in that context. Profiles: `local` (no throttling), `net` (CDP: 100 ms latency, 10 Mbit/s down/up), `net+cpu4` (same + 4x CPU slowdown, roughly a mid-range phone).

Metric definitions: TTFB = navigation `responseStart`; HTML kB = transferred bytes of the document (brotli); FCP/LCP from Paint Timing / `PerformanceObserver`; **SSR content lost** = the visible text of `<main>` (and its `<h1>`, where the page has one) sampled every 50 ms: "7/7" = in how many runs the content disappeared after it had been painted, ms = median time it stayed gone; **stable** = max(load event end, last resource response end, last long-task end), measured after Playwright `networkidle` + 1.5 s of quiet; Task/Script ms = CDP `Performance.getMetrics` `TaskDuration`/`ScriptDuration` deltas until stable; REST req = requests the browser sent to `/server/`; JS kB = transferred JavaScript (not from cache). All times in ms.


**local, cold cache**

| page | build | TTFB | HTML kB | FCP | LCP | SSR content lost (ms) | stable | Task ms | Script ms | REST req | JS kB |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| home | A | 339 | 94 | 576 | 944 | 7/7: 133 | 982 | 458 | 256 | 45 | 808 |
| home | B | 271 | 101 | 484 | 484 | 0/7: 0 | 839 | 382 | 180 | 5 | 1018 |
| item | A | 384 | 95 | 624 | 1332 | 7/7: 102 | 1023 | 462 | 334 | 59 | 791 |
| item | B | 314 | 104 | 540 | 540 | 0/7: 0 | 921 | 386 | 189 | 7 | 996 |
| community | A | 346 | 89 | 592 | 592 | 7/7: 133 | 1209 | 620 | 321 | 84 | 830 |
| community | B | 304 | 95 | 560 | 560 | 0/7: 0 | 1092 | 540 | 243 | 40 | 1042 |
| collection | A | 337 | 89 | 536 | 1160 | 7/7: 299 | 1158 | 621 | 321 | 83 | 831 |
| collection | B | 285 | 94 | 556 | 1080 | 0/7: 0 | 1095 | 532 | 243 | 39 | 1044 |

**net, cold cache**

| page | build | TTFB | HTML kB | FCP | LCP | SSR content lost (ms) | stable | Task ms | Script ms | REST req | JS kB |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| home | A | 330 | 94 | 844 | 1928 | 7/7: 301 | 2084 | 522 | 343 | 45 | 808 |
| home | B | 307 | 101 | 816 | 816 | 0/7: 0 | 2033 | 439 | 215 | 5 | 1018 |
| item | A | 378 | 95 | 860 | 2184 | 7/7: 200 | 2059 | 537 | 394 | 59 | 791 |
| item | B | 305 | 104 | 768 | 768 | 0/7: 0 | 1978 | 420 | 212 | 7 | 996 |
| community | A | 340 | 89 | 840 | 840 | 7/7: 200 | 2744 | 695 | 437 | 84 | 830 |
| community | B | 304 | 95 | 872 | 872 | 0/7: 0 | 2821 | 648 | 286 | 40 | 1042 |
| collection | A | 323 | 89 | 788 | 2396 | 7/7: 650 | 2717 | 703 | 434 | 83 | 831 |
| collection | B | 278 | 94 | 772 | 2488 | 0/7: 0 | 2779 | 650 | 285 | 39 | 1044 |

**net+cpu4, cold cache**

| page | build | TTFB | HTML kB | FCP | LCP | SSR content lost (ms) | stable | Task ms | Script ms | REST req | JS kB |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| home | A | 326 | 94 | 844 | 2804 | 7/7: 578 | 2896 | 1827 | 1232 | 45 | 808 |
| home | B | 270 | 101 | 804 | 804 | 0/7: 0 | 2695 | 1536 | 715 | 5 | 1018 |
| item | A | 373 | 95 | 896 | 3144 | 7/7: 799 | 2942 | 1914 | 1459 | 59 | 791 |
| item | B | 290 | 104 | 800 | 800 | 0/7: 0 | 2587 | 1464 | 722 | 7 | 996 |
| community | A | 336 | 89 | 864 | 864 | 7/7: 746 | 3861 | 2458 | 1583 | 84 | 830 |
| community | B | 261 | 95 | 892 | 892 | 0/7: 0 | 3485 | 2206 | 943 | 40 | 1042 |
| collection | A | 311 | 89 | 808 | 3536 | 7/7: 1247 | 3779 | 2424 | 1587 | 83 | 831 |
| collection | B | 254 | 94 | 776 | 3152 | 0/7: 0 | 3482 | 2231 | 952 | 39 | 1044 |

**warm cache (second load in same context)**

| page | profile | FCP A / B | LCP A / B | content lost ms A / B | stable A / B | Task ms A / B | REST A / B |
|---|---|--:|--:|--:|--:|--:|--:|
| home | local | 344 / 308 | 708 / 308 | 147 / 0 | 723 / 676 | 445 / 374 | 23 / 3 |
| item | local | 396 / 324 | 1116 / 324 | 98 / 0 | 798 / 727 | 452 / 364 | 31 / 4 |
| community | local | 364 / 324 | 1072 / 504 | 160 / 0 | 979 / 846 | 603 / 525 | 59 / 25 |
| collection | local | 336 / 296 | 956 / 828 | 164 / 0 | 956 / 827 | 607 / 521 | 57 / 24 |
| home | net | 324 / 288 | 888 / 312 | 124 / 0 | 1076 / 764 | 468 / 360 | 23 / 3 |
| item | net | 388 / 320 | 396 / 336 | 163 / 0 | 1248 / 800 | 494 / 362 | 31 / 4 |
| community | net | 348 / 300 | 560 / 552 | 149 / 0 | 1742 / 1381 | 638 / 547 | 58 / 25 |
| collection | net | 312 / 292 | 1364 / 1036 | 149 / 0 | 1708 / 1370 | 636 / 539 | 57 / 24 |
| home | net+cpu4 | 368 / 340 | 1904 / 340 | 575 / 0 | 2009 / 1714 | 1745 / 1415 | 23 / 3 |
| item | net+cpu4 | 432 / 360 | 2464 / 360 | 803 / 0 | 2238 / 1743 | 1851 / 1426 | 31 / 4 |
| community | net+cpu4 | 388 / 356 | 536 / 508 | 748 / 0 | 2913 / 2516 | 2412 / 2094 | 59 / 25 |
| collection | net+cpu4 | 360 / 340 | 2652 / 2296 | 741 / 0 | 2860 / 2461 | 2391 / 2076 | 59 / 24 |

Note: emulated latency did not increase TTFB. Chrome's throttling seems to apply the 100 ms as a minimum per request, so it is hidden by the ~300 ms server-side render. The network profile therefore mainly slows the JS and REST traffic after the HTML.

**Conclusion.** The clearest difference is visual. In every stock run (84/84 cold) the server-rendered content disappeared after first paint and was rebuilt: for 100–300 ms on localhost and 0.6–1.2 s with 4x CPU. With hydration this never happened (0/84), and LCP equals FCP on home and item pages instead of coming 0.4–2.3 s later. B also sends far fewer REST requests from the browser (home 45→5, item 59→7, community/collection ~84→40), spends 25–50% less main-thread script time and 8–24% less total task time. On cold loads it reaches "stable" 5–15% earlier on localhost and 7–12% earlier with 4x CPU throttling. With network throttling alone the difference is within ±4% either way. B also has costs: about 210 kB (~26%) more compressed JavaScript and 6–10% larger HTML, which offset part of the gain on a slow network. Measured on one test repository with little data; treat absolute numbers as indicative.

## Running it locally (what we used)

- Build: `NODE_OPTIONS=--max-old-space-size=6144 npm run build:prod` (the default heap
  runs out of memory on the combined branch).
- CommonEngine's `allowedHosts` is the build-time `ui.baseUrl` hostname (`localhost`).
  Requests with any other `Host` get an empty CSR shell ("URL with hostname … is not
  allowed"). Behind a real hostname, either build with the right `ui.baseUrl` or put a
  proxy in front that rewrites `Host`.
- When `rest.ssrBaseUrl` differs from the public REST URL, the backend builds links from
  the `Host` header and authorization searches return 400 (see the caveat above). Setting
  `DSPACE_REST_SSRBASEURL` to the public REST URL avoided it in our setup.

## TODO

- [ ] Find out why `hydratacja-pelna` ships ~210 kB (+26%) more compressed JavaScript than
      stock 10.1 (bundle diff of `main`/lazy chunks; probably hydration runtime + new
      services pulled into the initial chunk).
- [ ] Check the extra `primaryBitstream` request the browser still sends on item pages.
- [ ] Elements still re-created on hydration: menu items, `ngb-pagination` links,
      thumbnails (server renders an empty `img`), the skipped `ds-file-download-link`.
- [ ] `ThemedComponent` still creates and removes its content `div` on the client for every
      themed component (stock does the same).
- [ ] Replace remaining `*ngVar` on SSR-rendered pages with `@let`.
- [ ] Verify `dspace.server.ssr.url` on the backend instead of the `DSPACE_REST_SSRBASEURL`
      workaround.
- [ ] Possible language mismatch between UI and the cookie banner after hydration
      (seen once, not verified).
- [ ] Run lint (ESLint plugins in the shared `node_modules` were broken) and the full Karma
      suite on `hydratacja-pelna`.
- [ ] Rebase onto current `main` of DSpace/dspace-angular and split into upstream PRs
      (hydration fixes; `REHYDRATE` invalidation; `ServerResponseReplayService`;
      statistics event; signposting via TransferState) — waiting for feedback from
      Martin Walk (TU Berlin), offered on 8 Dec 2026.
