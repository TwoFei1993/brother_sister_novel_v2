#!/usr/bin/env bash
# 发版门禁（CI 与本地共用同一个入口）：类型检查 + 三包单测全过才算可发布。
#   docker-publish workflow 在构建镜像前先跑它；推送前建议本地也跑一遍。
# 用法：bash scripts/ci-verify.sh
#   三包分包跑（client 关闭文件并行），规避 pnpm -r 递归跑偶发的 tinypool IPC 崩溃；
#   各包完整输出落在 logs/ci-verify-<包名>.log，失败时在终端回显尾部。
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/lib/test-env.sh
mkdir -p logs

echo "[verify] 类型检查 ..."
bash scripts/typecheck.sh

for pkg in shared server client; do
  log="logs/ci-verify-$pkg.log"
  echo "[verify] 测试 $pkg（完整输出见 $log）..."
  if ! bash scripts/test-pkg.sh "$pkg" >"$log" 2>&1; then
    sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -a -v -E "^stdout \||^\s*$" | tail -80
    echo "[verify] 失败：$pkg"
    exit 1
  fi
  # 只回显 vitest 的汇总行
  sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -a -E "Test Files|Tests  " || true
done

echo "[verify] 全部通过"
