#!/usr/bin/env bash
# 发版门禁（CI 与本地共用同一个入口）：类型检查 + 三包单测全过才算可发布。
#   docker-publish workflow 在构建镜像前先跑它；推送前建议本地也跑一遍。
# 用法：bash scripts/ci-verify.sh
#   核心在 scripts/lib/verify-core.sh（与全量测试 scripts/test.sh 共用，区别是这里不跑离线评测）。
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/lib/verify-core.sh
verify_typecheck_and_tests ci-verify
