#!/usr/bin/env bash
# 将可信的本机周期备份还原到新建的临时目录，全量对照当前作品库。不要在写入中运行。
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
mkdir -p logs backups
exec > >(tee -a logs/backup-compare.log) 2>&1
base=$(cd backups && pwd -P)
review=$(mktemp -d "$base/.review-XXXXXXXX")
cleanup() {
  [[ "$review" == "$base"/.review-???????? && ! -L "$review" ]] || return 1
  rm -rf -- "$review"
}
trap cleanup EXIT
bash scripts/backup-cycle.sh --restore "$review/snapshot"
data="$review/snapshot/data"
test -d "$data/works"
test ! -e "$data/secrets.json"
for name in works characters factions items presets regex-scripts worldbooks duanju-assets trash; do
  if [[ -d data/$name || -d "$data/$name" ]]; then
    diff -qr "data/$name" "$data/$name" >/dev/null || { echo "不一致 $name"; exit 1; }
    echo "一致 $name"
  fi
done
echo "已核验 $(find "$data" -type f | wc -l) 个文件"
