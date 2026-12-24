#!/usr/bin/env bash
# 只核对本机 Claude Code 会话元数据，不向模型发请求。
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
mkdir -p logs
pnpm --filter @v3/server exec tsx checks/glm-proof.mts "$@" 2>&1 | tee logs/glm-proof.log
