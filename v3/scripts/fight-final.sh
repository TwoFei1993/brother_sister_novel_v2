#!/usr/bin/env bash
# 武戏快剪成片：多条样片拼成片 + 冷夜调色 + 保留原生声（loudnorm 拉齐）+ 配乐 ducking 混音
# 用法: bash scripts/fight-final.sh <素材目录> <输出.mp4> <配乐.mp3> <剪单.txt> [配乐目标LUFS=-24] [段原声目标LUFS=-16]
# 剪单每行: 文件名|起点秒|终点秒[|附加vf][|冲击点秒(逗号分隔,段内相对,配乐在该点 ducking)]
# 例:   S2_劈臂反击PF_双人帧_LoRA_seed777.mp4|0|2.2||1.2
set -euo pipefail

DIR="${1:?素材目录}"; OUT="${2:?输出文件}"; BGM="${3:?配乐文件}"; LIST="${4:?剪单文件}"
BGM_LUFS="${5:--24}"; SEG_LUFS="${6:--16}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# ffmpeg 是 Windows 程序：素材目录/输出/临时目录一律转成 Windows 风格路径
DIR="$(cygpath -w "$DIR" 2>/dev/null || echo "$DIR")"
OUT="$(cygpath -w "$OUT" 2>/dev/null || echo "$OUT")"
LIST="$(cygpath -w "$LIST" 2>/dev/null || echo "$LIST")"
BGM="$(cygpath -w "$BGM" 2>/dev/null || echo "$BGM")"
TMP="$(cygpath -w "${TMPDIR:-/tmp}")/fftmp_$$"
mkdir -p "$TMP"

# 1) 逐段裁剪画面（统一规格；第 4 列可选：本段附加调色）。音频由 mix_audio.py 单独处理。
i=0
while IFS='|' read -r f ss ts extra _hits; do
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

# 3) 音频：逐段原生声 loudnorm + 配乐 ducking 混音（mix_audio.py，强类型 CutSpec）
DUR=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$TMP/joined.mp4")
AUDIO_OUT="${OUT%.mp4}.m4a"
python -I "$SCRIPT_DIR/fight-final/mix_audio.py" "$LIST" "$DIR" "$BGM" "$AUDIO_OUT" "$DUR" "$BGM_LUFS" "$SEG_LUFS"

# 4) 音画合成
ffmpeg -y -v error -i "$TMP/joined.mp4" -i "$AUDIO_OUT" \
  -map 0:v -map 1:a -shortest -c:v copy -c:a copy -movflags +faststart "$OUT"
rm -f "$AUDIO_OUT"

echo "成片: $OUT（${DUR}s，${i} 段，保留原生声+配乐 ducking）"
