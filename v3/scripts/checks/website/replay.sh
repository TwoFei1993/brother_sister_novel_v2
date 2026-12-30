#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
mkdir -p logs
exec > >(tee logs/offline-evidence.log) 2>&1
test -s logs/recheck-143/online.jsonl || { echo '缺少只读复核存档'; exit 1; }
REPLAY_REVIEW=1 bash scripts/test-pkg.sh shared continuity/replay.test
