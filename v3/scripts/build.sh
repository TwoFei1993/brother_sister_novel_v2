#!/usr/bin/env bash
# 全量构建：
#   server → tsc 产物 dist/（类型校验 + 产物）
#   client → vite build 产物 server/public/（生产由 server 同源托管）
# 用法：bash scripts/build.sh
set -euo pipefail

cd "$(dirname "$0")/.."

echo "[build] 递归构建全部子包 ..."
# 内存紧张时按包串行构建，避免前后端同时运行类型检查。
if [[ "${BUILD_SERIAL:-0}" == 1 ]]; then
  export GOMAXPROCS="${GOMAXPROCS:-2}"
  pnpm -r --workspace-concurrency=1 build
else
  pnpm -r build
fi

echo "[build] 完成：server/dist（tsc 校验产物）+ server/public（客户端静态资源）"
