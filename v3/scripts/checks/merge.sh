#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p logs
pnpm --filter @v3/server exec tsx checks/merge.mts 2>&1 | tee logs/merge-check.log
