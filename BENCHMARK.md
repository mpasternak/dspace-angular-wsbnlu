# Build memory: webpack vs esbuild (`@angular/build:application`) for dspace-angular

Prototype benchmark for issue #4784 ("Move from webpack to vite/esbuild") and the discussion in
PR #6625 (default Node heap of 4 GB). **Not a PR.** Branch `esbuild-bench`, based on
`origin/main` at a0335848f ("Merge tag 'dspace-10.2'", version 11.0.0-next).

## Result in one paragraph

With the esbuild-based application builder, `build:prod` (browser + SSR) **succeeds with Node's
default heap** (2096 MiB inside a 12 GiB cgroup) and even with 1536 MiB. The webpack build needs
somewhere between 2560 (fails) and 3072 MiB (passes). The esbuild build is also **about 8 times
faster**: 24 s instead of 184 s from a cold cache. The **total RAM is not lower** on this
32-thread machine, though. The cgroup peak is 6.9 GiB at the default heap and 7.4 GiB at 4096,
against 7.0 GiB for webpack at 4096. The build runs many things in parallel: worker threads with
their own heaps inside the node process, plus the esbuild Go process (about 1.25 GiB). A bigger
heap does not make either build faster: esbuild takes 23.7–24.4 s at every heap size from 2096 to
16384 MiB. For webpack, 3072, 3584 and 4096 MiB took 203, 195 and 184 s; no runs above 4096 on
this commit (see Caveats).

## Machine and method

* bequiet: AMD Ryzen 9 9950X (32 threads), 60 GiB RAM, Ubuntu 26.04, kernel 7.0.0-48,
  Node v22.22.1, npm 9.2.0, Angular CLI / build 20.3.4x, `@angular-builders/custom-webpack` 20.0.
* Each run was in a fresh `systemd-run --user --scope --slice=pytest.slice -p MemoryMax=<cap>
  -p MemorySwapMax=0` (12G cap for heaps up to 4096, 16G for 8192/16384), started only when CPU
  user+system was below 25 % over 10 s (`bench/waitquiet.sh`).
* `bench/measure.sh` records:
  * wall time;
  * `memory.peak` of the scope ("cgroup peak": all processes, **includes page cache** of files
    read and written);
  * from `bench/sample.py`, polling every 0.25 s: the largest summed RSS of all processes in the
    scope, the largest RSS of a node process and of the `esbuild` Go process.
* Command: `npm run build:prod` in both trees. webpack: `ng build --configuration production &&
  ng run dspace-angular:server:production`. esbuild: prebuild script + `ng build --configuration
  production`, which builds browser and server in one go.
* "cold" = `dist` and `.angular/cache` removed before the run; "warm" = only `dist` removed.
  First run of each builder = warm-up (not in the medians). Medians with (min–max) below.
* "default" heap = `NODE_OPTIONS` unset. In a 12 GiB cgroup that gives a V8 heap limit of
  2096 MiB, the same as on a small machine. `--max-old-space-size=N` gives a limit of N+48 MiB.
* webpack baseline: separate worktree `~/Programowanie/dspace-angular-webpack-bench` (detached
  `origin/main`, untouched).

## Results

| | webpack (main) | esbuild (prototype) |
|---|---|---|
| Wall time, cold, heap 4096 (n=3) | **184.1 s** (180.7–189.2) | **23.8 s** (23.7–31.3) |
| Wall time, warm `.angular/cache`, heap 4096 (n=3) | 52.9 s (51.5–63.1) | 21.4 s (21.4–21.6) |
| Wall time, cold, default heap 2096 (n=3) | fails (heap OOM after 59 s) | 23.7 s (23.5–23.9) |
| cgroup peak, cold, heap 4096 | 6963 MiB (6879–7271) | 7406 MiB (7352–7739) |
| cgroup peak, cold, default heap | (OOM at 2622 MiB) | 6915 MiB (6837–6945) |
| cgroup peak, warm, heap 4096 | 4743 MiB (4700–5602) | 5082 MiB (4978–5159) |
| Max summed RSS, cold, heap 4096 | 6401 MiB | 7428 MiB |
| Max node RSS, cold, heap 4096 | 5803 MiB (5769–6218) | 5982 MiB (5942–6187) |
| Max node RSS, cold, default heap | — | 5415 MiB (5367–5463) |
| Max esbuild (Go) RSS | 277 MiB (the webpack builder uses esbuild too, for minification) | 1268 MiB |
| Smallest heap that works (cold) | **3072 MiB**; 2560 fails (heap OOM after 118 s), 2048 and default fail | **1536 MiB**; 1024, 768 and 512 fail (heap OOM) |
| Initial browser bundle (raw / estimated transfer) | 2.69 MB / 604 kB (main, polyfills, styles; + 13 kB runtime) | 2.55 MB / 719 kB (269 initial files) |
| Server output | `dist/server/main.js`, 7.05 MB, one file; `dist/server` 63 MB (with assets) | `dist/server/server.mjs` 1.77 MB + chunks; `dist/server` 12 MB |

The transfer estimates are summed per file by the CLI, so with 269 small esbuild chunks they are
not directly comparable with webpack's 3 files. Budgets (3 MB warning) are not exceeded by either.

Heap sweep (cold, single runs except where n is given):

| Heap (`--max-old-space-size`) | webpack | esbuild |
|---|---|---|
| 512 | — | heap OOM, 10 s, peak 1451 MiB |
| 768 | — | heap OOM, 17 s, peak 1825 MiB |
| 1024 | — | heap OOM, 27 s, peak 3069 MiB |
| 1536 | — | OK, 25.1 s, peak 5981 MiB, node RSS 4571 MiB |
| default (2096) | heap OOM, 59 s, peak 2622 MiB | OK (n=3), 23.7 s, peak 6915 MiB |
| 2048 | heap OOM, 60 s, peak 2667 MiB | — |
| 2560 | heap OOM, 118 s, peak 3351 MiB | — |
| 3072 | OK, 202.7 s, peak 5785 MiB, node RSS 4802 MiB | — |
| 3584 | OK, 195.3 s, peak 6394 MiB, node RSS 5357 MiB | — |
| 4096 | OK (n=3), 184.1 s, peak 6963 MiB | OK (n=3), 23.8 s, peak 7406 MiB |
| 8192 | not run on this commit | OK (n=3), 24.2 s (23.8–24.7), peak 7314 MiB |
| 16384 | not run on this commit | OK (n=3), 24.4 s (23.8–24.5), peak 7190 MiB |

Earlier numbers in PR #6625 (at bc555df, a slightly older `main`) showed the same webpack picture:
4096 → 186 s, 6144 → 197 s, 8192 → 193 s. **More heap does not make webpack faster either**;
it only moves the point where the build runs out of memory, and the process grows into it
(max RSS 5.7 GiB at 4096, 7.3 GiB at 8192).

Raw data: `bench/results/runs.jsonl` (one JSON line per run, top processes included),
`bench/results/summary.md` (`bench/summarize.py`), logs `bench/results/*.log` (not committed).

## SSR sanity check

`bench/ssr-check.sh` boots `dist/server/server.mjs` (esbuild) and `dist/server/main.js`
(webpack) against the public REST API at sandbox.dspace.org and fetches a few pages.

**Correction.** An earlier version of this section said that on a second render the esbuild
page had the same `ds-*` components as webpack. That was wrong: without the fix below the
esbuild SSR output was incomplete in every render. On `/home` the recent submissions list stayed
"Loading recent submissions..." (51 kinds of `ds-*` components against 66 with webpack, 6 of 6
renders), and an item page had no author list. The cause: the application builder keeps each
lazy `import()` in the server chunks as a native dynamic import, which Zone.js does not track,
so Angular counted the page as stable while lazily loaded (themed) components were still
loading. webpack's `import()` resolved through a promise inside the zone.

**Fix (in this branch):** `bench/esbuild/zone-imports.mjs` runs after `ng build` (part of
`build:ssr`, 0.08 s) and wraps every `import("./chunk-*.mjs")` of `dist/server` in
`globalThis.__dspaceZoneImport(...)`, defined in `src/esm-shims.server.ts`: it keeps a Zone.js
macrotask pending until the module is loaded and resolves through a zone-aware promise (550
imports in 96 files). A post-build rewrite is a prototype shortcut; a real migration would do
this at build time (an esbuild plugin through a custom builder) or wait for a fix in Angular.

With the fix, `/home`, an item page and its full view have the same `ds-*` components (66, 67,
45 kinds) and the same text as the webpack build in 6 of 6 renders; the only difference is the
stylesheet file name. Both return 404 for an unknown page. `/search` and `/community-list` are
SSR-excluded by default config and return the CSR shell in both. Not checked: hydration and
behaviour in a real browser, login, submission, Mirador.

## What the migration changed, stubbed or dropped

The prototype is committed in this worktree as two commits on `esbuild-bench`.

**Build config**
* `angular.json` `build`: `@angular-builders/custom-webpack:browser` →
  `@angular/build:application`, configured as follows.
  * Entries: `browser: src/main.browser.ts`, `server: src/main.server.ts`,
    `ssr.entry: server.ts`, `outputPath: dist`, `polyfills` as an array.
  * `prerender: false` (webpack did not prerender either).
  * `buildOptimizer`/`vendorChunk` removed (not options of the new builder).
  * `defaultConfiguration: production`.
* `serve` → `@angular/build:dev-server` (**not tested**). The webpack dev-server hook
  `setupMiddlewares → buildAppConfig(src/assets/config.json)` is **dropped**: `ng serve` needs
  `config.json` generated some other way.
* Targets `server`, `serve-ssr` and `prerender` removed (`server` is now part of `build`).
* **Not touched / not tested**:
  * `test`: Karma still runs `@angular-builders/custom-webpack:karma` with
    `webpack/webpack.test.ts`. It now also sees the explicit SCSS imports, so the global
    variables are imported twice there.
  * `extract-i18n`, `e2e` and the Cypress targets, `lint` (still lists `webpack/**/*.ts`).
  * `build:mirador`: a separate webpack config, left as is.
  * `build:stats` / `analyze`: webpack-bundle-analyzer is not ported. esbuild has
    `--stats-json` with a different format.
* `package.json` scripts:
  * `build` and `build:ssr` = `npm run gen:esbuild-assets && ng build …`; `build:ssr` then
    runs `node bench/esbuild/zone-imports.mjs dist/server`.
  * `gen:esbuild-assets` = `node bench/esbuild/prebuild.mjs && npm run
    generate:decorator:registries`.
  * `serve:ssr` = `node dist/server/server.mjs`.
* `tsconfig.app.json` now also covers the server: it adds `src/main.server.ts`, `server.ts`,
  `src/esm-shims.server.ts` and `types: node`. `tsconfig.server.json` is unused.

**webpack plugins / loaders → replacements**
* `GenerateDecoratorRegistriesPlugin`: the registries are generated once before the build.
  **Gap:** nothing regenerates them in watch mode or in the dev-server.
* `EnvironmentPlugin` (`process.env.languageHashes`, `process.env.themeLanguages`): the prebuild
  script computes them and writes them into the `define` option of `angular.json` (it rewrites the
  tracked file on every build; a real port should pass them differently).
  Server-only `process.env.NODE_ENV` / `AOT` from `webpack.prod.ts` are dropped; `NODE_ENV` is
  read at run time.
* `CopyWebpackPlugin` → the `assets` option:
  * `src/assets` (including the raw `.json5`), copied as is.
  * Font Awesome webfonts → `assets/fonts`.
  * Theme assets go to `assets/<theme>`. The entries **name `custom` and `dspace` by hand**;
    webpack used a glob over `src/themes/*/assets`, so every new theme needs a new entry, or the
    prebuild has to generate them.
  * `robots.txt.ejs` → `assets/`.
  * The JSON5 → JSON transform with the md5 suffix in production is done by
    `bench/esbuild/prebuild.mjs` into `.esbuild-gen/assets`, which is then copied as an asset.
  * `src/robots.txt` (listed in the old `assets`, but the file does not exist) is dropped.
* **Assets are no longer copied into `dist/server/assets`.**
  `src/modules/app/server-app.config.ts` now reads i18n from `dist/browser/assets/i18n/`, and
  theme i18n overrides from `dist/browser/assets/<theme>/i18n/`.
* `CompressionPlugin` (gzip + brotli `.gz`/`.br` for js/css/html/svg/json) is **dropped**.
  `dist/browser` therefore has no precompressed files. `express-static-gzip` then serves the
  uncompressed files, and the hashed theme CSS gets no `.br`/`.gz` copies. Parity needs a
  post-build compression step on `dist/browser`.
* `sass-resources-loader` (injects `_variables.scss` and `_mixins.scss` into every stylesheet):
  replaced by a codemod, `bench/esbuild/codemod-scss.sh`. It prepends
  `@import 'src/styles/_variables.scss'; @import 'src/styles/_mixins.scss';` to:
  * all 563 component `.scss` files;
  * `src/styles/base-theme.scss` and `startup.scss`.

  Partials, the rest of `src/styles/**` and `src/themes/*/styles/**` are left alone, as in
  webpack. The SCSS options get `includePaths: ["."]` and `silenceDeprecations` (import,
  color-functions, mixed-decls, global-builtin), because Bootstrap is imported by a relative
  path and otherwise prints over 1100 deprecation warnings.
* `~node_modules/…` imports → `node_modules/…` in `src/styles/_vendor.scss` and
  `src/styles/helpers/_font_awesome_imports.scss`.
* `$fa-font-path: "^assets/fonts"` (webpack: leave the URL alone) → `"/assets/fonts"`, a URL from
  the site root. **Gap:** this breaks the fonts when the UI is not served from `/` (a non-root
  baseHref or namespace). It needs a relative-URL solution, or the fonts could be bundled through
  `media/`.
* `@ng-dynamic-forms/*`: webpack resolved the tsconfig `paths` also inside `node_modules`;
  esbuild does not. The paths are removed from `tsconfig.json`, and
  `bench/esbuild/link-ng-dynamic-forms.sh` symlinks `node_modules/@ng-dynamic-forms/{core,
  ui-ng-bootstrap}` → `@4science_ng-dynamic-forms/*`. **It has to be run after every `npm ci`**
  (not wired into postinstall). A proper fix is an npm alias dependency.

**Source changes needed for esbuild semantics**
* **Themed components.** 110 `themed-*.component.ts` files use
  `` import(`../../themes/${themeName}/app/…/x.component`) ``. webpack builds a context with
  extension resolution; esbuild expands the template into a glob that matches files literally.
  Without `.ts` **no theme override would be bundled**: the build succeeds and SSR fails at run
  time with "Module not found in bundle". `bench/esbuild/codemod-themed-imports.sh` adds `.ts`.
  One more file (`themed-user-menu.component.ts`, `import((…))`) was fixed by hand.
* `ThemedComponent.resolveThemedComponent`: esbuild's glob import **throws synchronously** for a
  theme without that component; webpack returned a rejected promise. `fromPromise(...)` →
  `defer(() => ...)`, so the fallback to the parent theme still works.
* `server.ts` (the bundle is now ESM):
  * `import * as morgan` / `compression` → default imports;
  * the `__non_webpack_require__.main` check → `isMainModule(import.meta.url)` from
    `@angular/ssr/node`;
  * first import `src/esm-shims.server.ts`, which defines `globalThis.__dirname/__filename`
    (bundled CJS dependencies such as `pem` read them; without it the server crashes at start);
    it also defines `globalThis.__dspaceZoneImport` for the SSR fix (see "SSR sanity check");
  * `index.html` → `index.csr.html` (see below).

  The remaining `require()` calls work through the `createRequire` banner Angular adds.

**Output layout differences (matter for scripts that post-process `dist/`)**
* Server entry: `dist/server/main.js` (one CJS file) → `dist/server/server.mjs` (ESM), plus
  `chunk-*.mjs`, `polyfills.server.mjs`, `angular-app-manifest.mjs`,
  `angular-app-engine-manifest.mjs` and `assets-chunks/` (seen in the listing; the full layout was not recorded).
* Browser index: `dist/browser/index.html` → **`dist/browser/index.csr.html`** (the builder
  renames it when SSR is on). `ServerHashedFileMapping` now reads and rewrites that file.
* Browser file names: `main.<16 hex>.js` → `main-<8 upper-case>.js`, plus about 1000
  `chunk-*.js` (269 of them initial). Images and fonts referenced from CSS go to
  `dist/browser/media/`. `3rdpartylicenses.txt` moves to `dist/`, and a new
  `dist/prerendered-routes.json` appears.
* The theme stylesheets keep their unhashed names (`base-theme.css`, `custom-theme.css`,
  `dspace-theme.css`), so `addThemeStyle()` works unchanged.
* `webpack.records.json` is no longer written.

**Not measured**: the development build (`npm run build`) and the dev-server's initial compile.

## Caveats

* One machine with 32 threads. esbuild and the Angular worker pool scale with the CPU count, so
  the total RAM on a 4–8 core box is probably lower, and the time difference smaller. Not tested
  (`AllowedCPUs=` / `NG_BUILD_MAX_WORKERS` would be the next run).
* The cgroup peak includes page cache. Summed RSS (sampled every 0.25 s) can miss short spikes.
* The minimum heaps are single runs, and the steps are coarse: webpack fails at 2560 and passes at
  3072; esbuild fails at 1024 and passes at 1536.
* The GC share was not measured: `--trace-gc` is not allowed in `NODE_OPTIONS`, so those runs
  failed immediately and were discarded. Bigger heaps were answered with wall time only. The
  webpack 8192/16384 runs on this commit were skipped when the plan changed; the PR #6625
  numbers (older `main`) cover 6144 and 8192.
* The prototype compiles the whole app with both default themes (`custom` and `dspace`, all theme
  overrides included after the `.ts` fix). It is not a finished migration: see the gaps above,
  especially compression, the font URL, the hand-written theme asset entries, the dev-server
  config and tests.
