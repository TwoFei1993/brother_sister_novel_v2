#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
mkdir -p logs
exec > >(tee -a logs/recovery-pull.log) 2>&1
node --check scripts/pull-remote.mjs
if [[ "${1:-}" == --check ]]; then
  # 模拟空列表，不发送请求，走完同一条验收路径。
  REMOTE=https://offline.invalid PASSWORD=offline node --input-type=module <<'JS'
globalThis.fetch = async () => Response.json([]);
await import('./scripts/pull-remote.mjs');
JS
  exit 0
fi
node scripts/pull-remote.mjs
