#!/usr/bin/env bash
# webpack resolved @ng-dynamic-forms/* through tsconfig "paths" everywhere, including inside
# node_modules; esbuild applies tsconfig paths only to project files, so the published
# @4science_ng-dynamic-forms/ui-ng-bootstrap cannot find '@ng-dynamic-forms/core'.
# Prototype fix: expose the packages under the name they import each other by (run after npm ci).
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p node_modules/@ng-dynamic-forms
ln -sfn ../@4science_ng-dynamic-forms/core node_modules/@ng-dynamic-forms/core
ln -sfn ../@4science_ng-dynamic-forms/ui-ng-bootstrap node_modules/@ng-dynamic-forms/ui-ng-bootstrap
