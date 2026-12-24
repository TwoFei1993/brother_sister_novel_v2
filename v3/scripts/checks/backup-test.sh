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

cp "$OLDPWD/scripts/backup-cycle.sh" scripts/
export BACKUP_DIR="cycles" BACKUP_WEEK=2026-W01
bash scripts/backup-cycle.sh
bash scripts/backup-cycle.sh
test "$(find cycles -name '*.tar.gz'|wc -l)" -eq 1
printf '新章' > data/works/测试/next
bash scripts/backup-cycle.sh --now
test "$(find cycles -name '*.tar.gz'|wc -l)" -eq 2
bash scripts/backup-cycle.sh --restore "$PWD/review"
cmp review/data/works/测试/text data/works/测试/text
cmp review/data/works/测试/next data/works/测试/next
test ! -e review/data/secrets.json
echo '周期全量、同日去重、增量还原通过'

# 只在临时库内制造故障，不修改实际备份。
week=cycles/$BACKUP_WEEK
mkdir -p gap/$BACKUP_WEEK
cp -r "$week"/000001-* "gap/$BACKUP_WEEK/"
if BACKUP_DIR=gap bash scripts/backup-cycle.sh --restore "$PWD/gap-review"; then exit 1; fi
test ! -e gap/.lock
if BACKUP_DIR=gap bash scripts/backup-cycle.sh --now; then echo '断档后仍然追加'; exit 1; fi
test ! -e gap-review
cp -r cycles bad-base
printf x >> bad-base/"$BACKUP_WEEK"/000000-*/archive.tar.gz
if BACKUP_DIR=bad-base bash scripts/backup-cycle.sh --now; then echo '损坏基线仍然追加'; exit 1; fi
test "$(find bad-base -name '*.tar.gz' | wc -l)" -eq 2
printf x >> "$week"/000001-*/archive.tar.gz
if bash scripts/backup-cycle.sh --now; then exit 1; fi
test "$(find cycles -name '*.tar.gz' | wc -l)" -eq 2
test -z "$(find cycles -name '.writing-*')"
test ! -e cycles/.lock
if bash scripts/backup-cycle.sh --restore "$PWD/broken-review"; then exit 1; fi
test ! -e cycles/.lock
test ! -e broken-review
echo '编号断档、损坏增量拒绝还原、基线和锁保护均通过'
