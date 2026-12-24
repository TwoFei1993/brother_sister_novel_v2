#!/usr/bin/env bash
# 作品及资产每周一份完整包，之后按日追加。每组保留快照索引，故障不推进基线。
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
mkdir -p logs
exec >>logs/backup-cycle.log 2>&1
if [[ ${1:-} == --watch ]]; then
  sleeper=''
  trap 'if [[ -n "$sleeper" ]]; then kill "$sleeper" 2>/dev/null || true; fi; exit 0' INT TERM
  while true; do
    bash scripts/backup-cycle.sh || echo "$(date) 备份失败，下个整轮重试"
    sleep 3600 & sleeper=$!
    wait "$sleeper"
    sleeper=''
  done
fi
dest=${BACKUP_DIR:-backups/cycles}
mkdir -p "$dest"
dest=$(cd "$dest" && pwd -P)
[[ "$dest/" != "$(pwd -P)/data/"* ]] || exit 2
# 备份锁：mkdir 原子抢锁，锁目录里记 pid。进程被 kill -9 或主机重启后 trap 不执行，锁目录会残留，
# 之后每小时一次的备份都静默退出。所以发现锁已存在时读出 pid，用 kill -0 判断进程是否还活着——
# 活着就退出，不活着就清掉旧锁重试一次。pid 文件还没写（对方刚拿到锁的瞬间）先等一拍再读一次。
# Git Bash 与 Linux 通用：只依赖 mkdir / cat / kill -0，$$ 与 kill 用的是同一套 bash 进程号。
acquire_lock() {
  local pid
  for attempt in 1 2; do
    if mkdir "$dest/.lock" 2>/dev/null; then
      echo $$ > "$dest/.lock/pid"
      return 0
    fi
    pid=$(cat "$dest/.lock/pid" 2>/dev/null || true)
    if [[ -z "$pid" ]]; then
      sleep 2
      pid=$(cat "$dest/.lock/pid" 2>/dev/null || true)
    fi
    if [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null; then
      echo "已有备份任务在跑（pid $pid），本次跳过"
      return 1
    fi
    echo "清理遗留锁（pid ${pid:-未知} 已不存在）"
    rm -f -- "$dest/.lock/pid"
    rmdir "$dest/.lock" 2>/dev/null || true
  done
  echo '备份锁被占用，重试后仍拿不到'
  return 1
}
acquire_lock || exit 1
tmp=''
trap 'if [[ -n "$tmp" ]]; then rm -f -- "$tmp/archive.tar.gz" "$tmp/digest" "$tmp/index"; rmdir "$tmp"; fi; rm -f -- "$dest/.lock/pid"; rmdir "$dest/.lock" 2>/dev/null || true' EXIT
week=${BACKUP_WEEK:-$(date +%G-W%V)}
[[ "$week" =~ ^[0-9]{4}-W[0-9]{2}$ ]] || exit 2
dir="$dest/$week"
mkdir -p "$dir"
shopt -s nullglob
last=''
parts=("$dir"/[0-9][0-9][0-9][0-9][0-9][0-9]-*)
# 新增增量前需验证从基线到末包的整条链，还原目标仅在全部校验通过后创建。
today=$(date +%Y%m%d)
mode=${1:-}
[[ -z "$mode" || "$mode" == --restore || "$mode" == --now ]] || exit 2
n=0
for part in "${parts[@]}"; do
  [[ -d "$part" && ! -L "$part" && ${part##*/} == "$(printf '%06d' "$n")-"* ]] || { echo '备份编号不连续'; exit 1; }
  n=$((n+1))
done
if (( n )); then
  last=${parts[-1]}
  if [[ $last == *-"$today" && -z "$mode" ]]; then exit 0; fi
fi
for part in "${parts[@]}"; do
  (cd "$part"; sha256sum -c digest)
done
if [[ "$mode" == --restore ]]; then
  target=${2:?请提供新的空目录}
  (( n )) || { echo '本周暂无备份'; exit 1; }
  mkdir -- "$target"
  target=$(cd "$target" && pwd -P)
  for part in "${parts[@]}"; do
    tar --listed-incremental=/dev/null -xzf "$part/archive.tar.gz" -C "$target"
  done
  echo "还原到独立目录，共 $n 包"
  exit 0
fi
[[ -d data/works ]] || exit 1
free=$(df -Pk "$dest" | awk 'END{print $4}')
size=$(du -sk data | awk 'END{print $1}')
(( free > size+524288 )) || { echo '磁盘余量不足'; exit 1; }
tmp=$(mktemp -d "$dir/.writing-XXXXXXXX")
if [[ -n ${last:-} ]]; then cp "$last/index" "$tmp/index"; fi
paths=(data/works)
for name in characters factions items presets regex-scripts worldbooks duanju-assets trash; do
  if [[ -d data/$name ]]; then paths+=("data/$name"); fi
done
tar --listed-incremental="$tmp/index" -czf "$tmp/archive.tar.gz" "${paths[@]}"
(cd "$tmp"; tar -tzf archive.tar.gz >/dev/null; sha256sum archive.tar.gz index >digest; sha256sum -c digest)
mv -T "$tmp" "$dir/$(printf '%06d' "${#parts[@]}")-$today"
tmp=''
echo "$(date) 已备份，周期 $week，之前已有 ${#parts[@]} 包"
