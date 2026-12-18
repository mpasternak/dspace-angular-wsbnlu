#!/usr/bin/env bash
# Replaces sass-resources-loader: prepend the global variables and mixins imports to every
# component stylesheet (what webpack.common.ts injected at build time). Partials (_*.scss),
# src/styles/** (except the two global entries) and src/themes/*/styles/** are left alone, as webpack excluded/never loaded them.
set -euo pipefail
cd "$(dirname "$0")/../.."
# The global entry stylesheets src/styles/{base-theme,startup}.scss got the injection too.
{ find src -name '*.scss' -not -name '_*' -not -path 'src/styles/*' -not -path 'src/themes/*/styles/*' -print0
  printf '%s\0' src/styles/base-theme.scss src/styles/startup.scss; } |
  while IFS= read -r -d '' f; do
    grep -q "^@import 'src/styles/_variables.scss';" "$f" && continue
    printf "@import 'src/styles/_variables.scss';\n@import 'src/styles/_mixins.scss';\n" | cat - "$f" > "$f.tmp"
    mv "$f.tmp" "$f"
  done
