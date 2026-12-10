#!/usr/bin/env bash
# 武戏快剪成片：从多条样片里挑段拼成片 + 冷夜调色 + 配乐混音
# 用法: bash scripts/fight-final.sh <素材目录> <输出.mp4> <配乐.mp3> <剪单.txt> [音乐音量=0.30]
# 剪单每行: 文件名|起点秒|终点秒   （按行序拼接，硬切；文件名相对素材目录）
# 例:   S2_劈臂反击PF_双人帧_LoRA_seed777.mp4|0|2.2
set -euo pipefail

DIR="${1:?素材目录}"; OUT="${2:?输出文件}"; BGM="${3:?配乐文件}"; LIST="${4:?剪单文件}"
VOL="${5:-0.30}"
# ffmpeg 是 Windows 程序：素材目录/输出/临时目录一律转成 Windows 风格路径
DIR="$(cygpath -w "$DIR" 2>/dev/null || echo "$DIR")"
OUT="$(cygpath -w "$OUT" 2>/dev/null || echo "$OUT")"
LIST="$(cygpath -w "$LIST" 2>/dev/null || echo "$LIST")"
TMP="$(cygpath -w "${TMPDIR:-/tmp}")/fftmp_$$"
mkdir -p "$TMP"

# 1) 逐段裁剪（统一规格；第 4 列可选：本段附加调色，如 eq=brightness=-0.03:saturation=0.88）
i=0
while IFS='|' read -r f ss ts extra; do
  [ -z "${f:-}" ] && continue
  case "$f" in \#*) continue ;; esac
  i=$((i+1))
  ffmpeg -y -v error -ss "$ss" -to "$ts" -i "$DIR/$f" \
    -vf "scale=768:1344:force_original_aspect_ratio=increase,crop=768:1344,setsar=1,fps=24,\
colortemperature=6500,eq=saturation=0.94:contrast=1.04,unsharp=5:5:0.4${extra:+,$extra},format=yuv420p" \
    -c:v libx264 -profile:v high \
    -an "$TMP/seg_$(printf '%02d' "$i").mp4"
done < "$LIST"

# 2) 拼接（硬切）：concat 列表里写相对文件名
ls "$TMP" | grep '^seg_' | sed "s/^/file '/; s/$/'/" > "$TMP/list.txt"
ffmpeg -y -v error -f concat -safe 0 -i "$TMP/list.txt" -c copy "$TMP/joined.mp4"

# 3) 混配乐（段是 -an 纯视频，音轨只用音乐：淡入淡出压到成片长度）
DUR=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$TMP/joined.mp4")
ffmpeg -y -v error -i "$TMP/joined.mp4" -i "$BGM" \
  -filter_complex "[1:a]volume=${VOL},afade=t=in:d=0.6,afade=t=out:st=$(python -I -c "print(max(0,float('${DUR}')-1.2))"):d=1.2,atrim=0:${DUR},asetpts=PTS-STARTPTS[aout]" \
  -map 0:v -map "[aout]" -shortest -c:v copy -c:a aac -b:a 160k -movflags +faststart "$OUT"

echo "成片: $OUT（${DUR}s，${i} 段）"
