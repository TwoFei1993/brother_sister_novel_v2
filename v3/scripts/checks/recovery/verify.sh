#!/usr/bin/env bash
# 检查 source.sh 生成的资料包与已恢复的本地文件是否逐字节一致。
set -euo pipefail
cd "$(dirname "$0")/../../.."
mkdir -p logs
exec > >(tee -a logs/recovery-verify.log) 2>&1
file=${1:?请传入资料包文件名}
[[ "$file" =~ ^assets-[0-9]+-[0-9]+-[0-9]+\.tar\.gz$ ]] || exit 2
archive="backups/$file"
expected=$(cut -d ' ' -f 1 "$archive.sha256")
[[ "$expected" =~ ^[a-f0-9]{64}$ ]] || exit 2
echo "$expected  $archive" | sha256sum -c -
tar -tzf "$archive" | while IFS= read -r member; do
  [[ "$member" =~ ^(characters|worldbooks|items|factions|presets|regex-scripts)/[A-Za-z0-9_-]+\.json$ ]] || exit 2
  tar -xOzf "$archive" "$member" | cmp - "data/$member"
  echo "${member%%/*}"
done | sort | uniq -c
echo '资料包校验通过，本地文件与原件逐字节相同'
bash scripts/checks/recovery/audit.sh "../$archive"
