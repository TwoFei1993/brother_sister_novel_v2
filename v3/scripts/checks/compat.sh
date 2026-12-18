#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p logs
pnpm --filter @v3/server exec tsx checks/compat.mts 2>&1 | tee logs/compat-check.log
