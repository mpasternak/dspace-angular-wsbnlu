#!/usr/bin/env bash
# webpack resolved `import(`../../themes/${themeName}/app/x/x.component`)` through a context
# module with extension resolution. esbuild turns the template into a glob, which matches files
# literally, so without the ".ts" extension no theme override is ever bundled
# ("Module not found in bundle" at runtime). Add the extension (spec files left alone).
set -euo pipefail
cd "$(dirname "$0")/../.."
grep -rlZ 'import(`[^`]*\${' src --include=*.ts --exclude=*.spec.ts |
  xargs -0 perl -0pi -e 's/import\(`([^`]*\$\{[^`]*?)(?<!\.ts)`\)/import(`$1.ts`)/g'
