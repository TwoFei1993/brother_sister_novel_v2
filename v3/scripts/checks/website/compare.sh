#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../../server"
mkdir -p ../logs
exec > >(tee ../logs/adaptation-compare.log) 2>&1
exec pnpm exec tsx ../scripts/checks/website/compare.mts "$@"
