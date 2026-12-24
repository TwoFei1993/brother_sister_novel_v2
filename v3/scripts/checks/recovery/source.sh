#!/usr/bin/env bash
# 生产站只读。只带回本地引用中缺失的资料，不拉取密钥、作品正文或其他用户信息。
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
mkdir -p logs backups
exec > >(tee -a logs/recovery-source.log) 2>&1
tmp=$(mktemp backups/.asset-recovery-XXXXXXXX)
trap 'rm -f -- "$tmp" "$tmp.ids" "$tmp.received" "$tmp.missing"' EXIT
pnpm --filter @v3/server exec tsx checks/recover.mts --list-missing | tr -d '\r' | LC_ALL=C sort -u > "$tmp.ids"
if [[ ! -s "$tmp.ids" ]]; then echo '没有缺失的引用'; exit 0; fi
host=${NOVEL_SSH_HOST:?请指定已登记的生产服务器}
[[ "$host" =~ ^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$ ]] || exit 2
if grep -Evq '^(characters|worldbooks|items|factions|presets|regex-scripts)/[A-Za-z0-9_-]+\.json$' "$tmp.ids"; then
  echo '清单中存在无效条目，停止'; exit 1
fi
echo "需要核对 $(wc -l < "$tmp.ids") 项"
# 远端 shell 程序固定，不把清单内容插入命令行。仅允许读取普通文件。
remote=$(cat <<'REMOTE'
sudo -n docker exec -i -w /app/data novel-app sh -c '
set --
while IFS= read -r f; do
  if [ -f "$f" ] && [ ! -L "$f" ]; then set -- "$@" "$f"; fi
done
[ "$#" -gt 0 ] || exit 3
exec tar -czf - "$@"
'
REMOTE
)
ssh -T -o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=15 -o UpdateHostKeys=no "$host" "$remote" < "$tmp.ids" > "$tmp"
tar -tzf "$tmp" | LC_ALL=C sort -u > "$tmp.received"
if [[ -n "$(LC_ALL=C comm -13 "$tmp.ids" "$tmp.received")" ]]; then echo '收到清单外文件，拒绝归档'; exit 1; fi
# 清单内却没收到的（远端已不存在）：明确报出来，不当作「全部取回」；随后的只读校验会因此不通过
LC_ALL=C comm -23 "$tmp.ids" "$tmp.received" > "$tmp.missing" || true
if [[ -s "$tmp.missing" ]]; then
  echo "注意：清单里有 $(wc -l < "$tmp.missing") 项远端不存在、未能取回："
  sed 's/^/  /' "$tmp.missing"
fi
out="backups/assets-$(date +%Y%m%d-%H%M%S)-$$.tar.gz"
mv "$tmp" "$out"
sha256sum "$out" > "$out.sha256"
sha256sum -c "$out.sha256"
echo "已取回 $(wc -l < "$tmp.received") 项，开始只读校验"
bash scripts/checks/recovery/audit.sh "../$out"
