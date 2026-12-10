#!/usr/bin/env bash
# 竖屏短剧成片超分（SeedVR2 2 倍放大，走本机 ComfyUI）
# 把成片按块切分，逐块超分后无损拼接，再拷回原音轨。输出 yuv420p / H.264 / +faststart，
# 帧数、时长、帧率与输入一致（尾块不足一块时保持原样）。
#
# 用法: bash scripts/fight-upscale.sh <输入.mp4> <输出.mp4> [块秒数=5] [可选参数...]
# 例:   bash scripts/fight-upscale.sh 成片.mp4 成片_超分2x.mp4
#       bash scripts/fight-upscale.sh 成片.mp4 成片_超分2x.mp4 3 --batch-size 5
#
# 可选参数（原样传给 fight-upscale/upscale.py，完整列表加 --help）:
#   --dry-run            只切第一块和最后一块做无损自检并打印工作流，不连 ComfyUI
#   --min-commit-gb N    每块开跑前要求的系统提交内存余量，默认 8（实际取与按块估算的较大值）
#   --min-vram-gb N      每块开跑前要求的空闲显存，默认 8
#   --min-disk-gb N      每块开跑前要求的磁盘余量，默认 3
#   --batch-size N       SeedVR2 每批帧数，必须是 4n+1（1/5/9/…），默认 5
#   --crf N              块与成片的 H.264 质量，默认 14
# 余量不足时每 30 秒重查，超过 10 分钟仍不足就带原因退出，不硬跑。
# 环境变量: COMFY_URL（默认 http://127.0.0.1:8188）、COMFY_HOME（默认 D:\ComfyUI\ComfyUI）、
#           FIGHT_UPSCALE_TMP（中间文件目录，默认 D:\ClaudeCache\upscale_tmp）
# 约定: 输出已存在则拒绝覆盖（要覆盖加 --force）；日志写 v3/logs/fight-upscale_<时间>.log
set -euo pipefail

IN="${1:?用法: bash fight-upscale.sh <输入.mp4> <输出.mp4> [块秒数=5] [可选参数...]}"
OUT="${2:?缺少输出.mp4}"
shift 2
SECS=5
if [[ $# -gt 0 && "$1" != --* ]]; then SECS="$1"; shift; fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# ffmpeg / python 都是 Windows 程序：路径一律转成 Windows 风格再传；-B 不留 __pycache__
exec python -I -B -X utf8 "$(cygpath -w "$SCRIPT_DIR/fight-upscale/upscale.py")" \
  "$(cygpath -a -w "$IN")" "$(cygpath -a -w "$OUT")" --chunk-seconds "$SECS" "$@"
