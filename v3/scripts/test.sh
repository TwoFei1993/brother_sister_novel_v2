#!/usr/bin/env bash
# 全量测试：类型检查 + 三包单测 + 离线评测（自测与基线，不调用模型）。
# 用法：bash scripts/test.sh
#   类型检查与单测的核心在 scripts/lib/verify-core.sh（与发版门禁 scripts/ci-verify.sh 共用，
#   区别是这里多跑离线评测）。终端只回显汇总，完整输出在 logs/test-<步骤>.log。
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/lib/verify-core.sh
verify_typecheck_and_tests test

echo "[test] 检查离线评测基线（不调用模型）..."
bash scripts/checks/evaluation/run-eval.sh --selftest
bash scripts/checks/evaluation/run-eval.sh
echo "[test] 全部通过"
