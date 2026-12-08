#!/usr/bin/env bash
# 武戏后期：把视频模型出的单元砍成「只留动作段」，在冲击点加推近、震屏、白闪与低频撞击声，整体调冷并超到 1080 宽后拼接。
# 依据（2026-12-09 兰若寺 S2 样片实测）：视频模型在前 2 秒做完主冲击后站桩、镜头不动，
# 所以后期要 ① 砍掉站桩尾巴 ② 用推近/震屏/白闪补冲击感 ③ 撞击声补打击感。
#
# 用法：bash v3/scripts/fight-post.sh <输出.mp4> <规格文件>
# 规格文件每行一个片段：  视频路径|起点秒|终点秒|冲击点秒(相对该片段起点，逗号分隔，可空)|取景横向位置(0=靠左 1=靠右，缺省 0.5)
# 例：  a.mp4|0.0|1.8|0.7,1.3|0.75   （夜叉在画面右侧时取景右移，避免推近后被切出画框）
set -euo pipefail

OUT="${1:?用法: fight-post.sh <输出.mp4> <规格文件>}"
SPEC="${2:?缺规格文件}"
W=1080; H=1920   # 输出画幅（9:16）
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

i=0
: > "$WORK/list.txt"
while IFS='|' read -r SRC T0 T1 PUNCH FX; do
  FX="${FX:-0.5}"
  [ -z "${SRC// }" ] && continue
  i=$((i + 1))
  DUR=$(awk -v a="$T0" -v b="$T1" 'BEGIN{printf "%.3f", b-a}')

  # 视频滤镜：先超到略大于输出的尺寸，再按冲击点做 推近(scale) + 震屏(crop 偏移) + 白闪(eq)
  ZOOM="1"; SHAKE="0"; FLASH="0"
  IFS=',' read -ra PS <<< "${PUNCH:-}"
  for p in "${PS[@]:-}"; do
    [ -z "$p" ] && continue
    ZOOM="$ZOOM+0.10*max(0,1-abs(t-$p)/0.22)"
    SHAKE="$SHAKE+max(0,1-abs(t-$p)/0.28)"
    FLASH="$FLASH+0.35*max(0,1-abs(t-$p)/0.05)"
  done
  VF="scale=${W}*1.3:-2:flags=lanczos,"
  VF+="scale=w='trunc(iw*(${ZOOM})/2)*2':h=-2:eval=frame,"
  VF+="crop=${W}:${H}:x='(in_w-${W})*${FX}+14*(${SHAKE})*sin(t*95)':y='(in_h-${H})/2+10*(${SHAKE})*cos(t*83)',"
  VF+="eq=contrast=1.12:saturation=0.9:brightness='${FLASH}':eval=frame,"
  VF+="colorbalance=bs=0.06:bm=0.04:rs=-0.04,vignette=PI/5,setsar=1,fps=24"

  # 音频：原声 + 每个冲击点叠一记低频撞击（正弦 55Hz 指数衰减）
  AF_IN="[0:a]aresample=48000,volume=1.0[a0]"
  MIX="[a0]"; N=1; EXTRA=""
  for p in "${PS[@]:-}"; do
    [ -z "$p" ] && continue
    MS=$(awk -v p="$p" 'BEGIN{printf "%d", p*1000}')
    EXTRA+=";sine=f=55:d=0.35:r=48000,afade=t=out:st=0:d=0.35,volume=0.9,adelay=${MS}|${MS}[k${N}]"
    MIX+="[k${N}]"; N=$((N + 1))
  done
  AF="${AF_IN}${EXTRA};${MIX}amix=inputs=${N}:duration=first:normalize=0,alimiter=limit=0.95[aout]"

  ffmpeg -y -loglevel error -ss "$T0" -t "$DUR" -i "$SRC" \
    -filter_complex "[0:v]${VF}[v];${AF}" -map "[v]" -map "[aout]" \
    -c:v libx264 -crf 16 -preset medium -pix_fmt yuv420p -c:a aac -ar 48000 -b:a 192k \
    "$WORK/seg${i}.mp4"
  echo "file 'seg${i}.mp4'" >> "$WORK/list.txt"
done < "$SPEC"

ffmpeg -y -loglevel error -f concat -safe 0 -i "$WORK/list.txt" -c copy "$OUT"
echo "[fight-post] 完成：$OUT（${i} 段）"
