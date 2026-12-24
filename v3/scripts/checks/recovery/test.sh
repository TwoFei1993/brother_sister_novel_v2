#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
mkdir -p logs
exec > >(tee -a logs/recovery-test.log) 2>&1
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
export DATA_DIR="$root/target"
mkdir -p "$root/data/factions" "$DATA_DIR/works/test" "$DATA_DIR/factions"
printf '%s' '{"factionIds":["a","b","c"]}' > "$DATA_DIR/works/test/work.json"
printf '%s' '{"id":"a","name":"甲","description":"原始"}' > "$root/data/factions/a.json"
printf '%s' '{"id":"x","name":"乙","description":"错号"}' > "$root/data/factions/b.json"
printf '%s' '{"id":"c","name":"丙","description":"旧版"}' > "$root/data/factions/c.json"
printf '%s' '{"id":"c","name":"丙","description":"新版"}' > "$DATA_DIR/factions/c.json"
tar -C "$root" -czf "$root/test.tar.gz" data
bash scripts/checks/recovery/audit.sh "$root/test.tar.gz"
test ! -e "$DATA_DIR/factions/a.json"
if bash scripts/checks/recovery/audit.sh --check; then echo '未检出缺失资料'; exit 1; fi
bash scripts/checks/recovery/audit.sh --apply "$root/test.tar.gz"
cmp "$DATA_DIR/factions/a.json" "$root/data/factions/a.json"
test ! -e "$DATA_DIR/factions/b.json"
grep -q '新版' "$DATA_DIR/factions/c.json"
printf '%s' '{"id":"b","name":"乙","description":"补齐"}' > "$DATA_DIR/factions/b.json"
bash scripts/checks/recovery/audit.sh --check
echo '预览、同 ID 恢复、错号拒绝、保留已有资料均通过'
