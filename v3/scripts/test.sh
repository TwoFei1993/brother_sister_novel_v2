#!/usr/bin/env bash
# 全 workspace 测试：各子包的 test 脚本（vitest run）
# 尚无测试的包自动跳过（--if-present），后续任务接入 vitest 后自动生效
# 用法：bash scripts/test.sh
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/lib/test-env.sh

echo "[test] 运行全部子包测试 ..."
pnpm -r --if-present test

echo "[test] 检查离线评测基线（不调用模型）..."
bash scripts/checks/evaluation/run-eval.sh --selftest
bash scripts/checks/evaluation/run-eval.sh
echo "[test] 全部通过"
