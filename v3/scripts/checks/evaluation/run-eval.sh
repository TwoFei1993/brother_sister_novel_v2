#!/usr/bin/env bash
# 小说生成定量评测（可重复、默认离线，不产生任何费用）
# 用法：bash v3/scripts/checks/evaluation/run-eval.sh [选项]
#   （无参数）        离线跑全部固定案例并与基线比对
#   --selftest        评测工具自测（指标/基线/在线通道 mock，不发真实请求）
#   --input <file>    评测一个外部文本文件（UTF-8）
#   --case <id>       只跑指定案例（配合 --online 可控调用量）
#   --json            额外输出 JSON 报告（stdout）
#   --online          允许真实模型调用；仍需 EVAL_ONLINE=1 与 EVAL_API_BASE/EVAL_API_KEY/EVAL_MODEL
#                     （单轮默认最多 3 次，可用 EVAL_MAX_CALLS 调低，硬上限 10；密钥不会出现在任何输出中）
# 退出码：0 通过 / 1 基线或指标失配 / 2 检出退化产出 / 3 自测失败 / 4 参数或配置错误
# 日志：logs/evaluation/<时间戳>-eval.log
set -euo pipefail
cd "$(dirname "$0")/../../.."
mkdir -p logs/evaluation
LOG="logs/evaluation/$(date +%Y%m%d-%H%M%S)-run.log"
pnpm --filter @v3/server exec tsx ../scripts/checks/evaluation/cli.mts "$@" 2>&1 | tee "$LOG"
