#!/usr/bin/env bash
# 只启动后端 server(:3001)（前端已在跑时用；与 dev-client.sh 配对）
# 用法：bash scripts/dev-server.sh
set -euo pipefail

cd "$(dirname "$0")/.."

mkdir -p data logs

if [ ! -d node_modules ]; then
  echo "[dev-server] 未发现 node_modules，先执行 pnpm install ..."
  pnpm install
fi

if curl -s -o /dev/null --max-time 3 http://localhost:3001/api/ping; then
  echo "[dev-server] :3001 已在运行，不重复启动"
  exit 0
fi

export ACCESS_PASSWORD="${ACCESS_PASSWORD:-dev123}"
echo "[dev-server] 启动 server → http://localhost:3001"
exec pnpm --filter @v3/server dev
