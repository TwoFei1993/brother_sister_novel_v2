#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p logs
exec > >(tee -a logs/backup-test.log) 2>&1
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
mkdir -p "$root/scripts" "$root/data/works/测试"
cp scripts/backup.sh "$root/scripts/"
cd "$root"
printf '样章' > data/works/测试/text
bash scripts/backup.sh
sha256sum -c backups/*.sha256
mkdir restore
tar -xzf backups/*.tar.gz -C restore
cmp data/works/测试/text restore/data/works/测试/text
if BACKUP_RESERVE_KB=999999999999 bash scripts/backup.sh; then exit 1; fi
test "$(find backups -type f | wc -l)" -eq 2
touch data/secrets.json
BACKUP_MODE=works BACKUP_DIR="other disk" bash scripts/backup.sh
tar -tzf "other disk"/*.tar.gz > entries
grep -q 'data/works/' entries
if grep -q secrets entries; then exit 1; fi
echo '备份还原和空间不足保护均通过'
