#!/usr/bin/env bash
# 完整备份含密钥，只保留在私有目录；还原时先解压到独立目录核对。
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
dest=${BACKUP_DIR:-backups}
mkdir -p "$dest" logs
exec > >(tee -a logs/backup.log) 2>&1
[[ -d data ]] || { echo '找不到 data，未创建空备份'; exit 1; }
reserve=${BACKUP_RESERVE_KB:-524288}
[[ $reserve =~ ^[0-9]+$ ]] || { echo 'BACKUP_RESERVE_KB 必须是非负整数'; exit 1; }
available=$(df -Pk "$dest" | awk 'END{print $4}')
size=$(du -sk data | awk '{print $1}')
if (( available < size + size / 20 + reserve )); then
  echo '备份空间不足，请先释放磁盘空间或更换备份盘'
  exit 1
fi
mode=${BACKUP_MODE:-full}
case "$mode" in
  full) paths=(data) ;;
  works) paths=(data/works)
    for dir in characters factions items presets regex-scripts worldbooks duanju-assets; do
      if [[ -d "data/$dir" ]]; then paths+=("data/$dir"); fi
    done ;;
  *) echo 'BACKUP_MODE 仅支持 full 或 works'; exit 1 ;;
esac
out="$dest/backup-$mode-$(date +%Y%m%d-%H%M%S)-$$.tar.gz"
tmp=$(mktemp "$dest/.backup.XXXXXXXX")
trap 'rm -f -- "$tmp" "$tmp.sha256"' EXIT
tar -czf "$tmp" "${paths[@]}"
tar -tzf "$tmp" >/dev/null
digest=$(sha256sum "$tmp")
printf '%s  %s\n' "${digest%% *}" "$out" > "$tmp.sha256"
mv "$tmp" "$out"
mv "$tmp.sha256" "$out.sha256"
sha256sum -c "$out.sha256"
echo "[backup] 已生成并校验 $out"
