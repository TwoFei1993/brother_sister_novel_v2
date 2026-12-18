#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p logs
exec > >(tee -a logs/ui-smoke.log) 2>&1
test -e server/public/index.html || bash scripts/build.sh
pnpm --filter @v3/server exec tsx ../client/e2e/check-ui.mts
