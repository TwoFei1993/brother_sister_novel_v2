#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
mkdir -p logs
pnpm --filter @v3/server exec tsx checks/recover.mts "$@" 2>&1 | tee -a logs/recovery.log
