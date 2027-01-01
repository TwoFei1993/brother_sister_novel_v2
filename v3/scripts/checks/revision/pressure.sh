#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../../server"
mkdir -p ../logs
exec > >(tee ../logs/trim-pressure.log) 2>&1
exec pnpm exec tsx ../scripts/checks/revision/pressure.mts "$@"
