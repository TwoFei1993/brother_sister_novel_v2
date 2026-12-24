#!/usr/bin/env bash
# 仅比较章节序号与正文摘要。远端不输出原文，不写入文件。
set -euo pipefail
cd "$(dirname "$0")/../../.."
mkdir -p logs
exec > >(tee -a logs/recovery-compare.log) 2>&1
host=${NOVEL_SSH_HOST:?请指定已登记的生产服务器}
[[ "$host" =~ ^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$ && "${1:-}" =~ ^[a-zA-Z0-9_-]+$ ]] || exit 2
program=$(cat <<'JS'
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const rows = readFileSync(process.argv[2], 'utf8').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
console.log(rows.length, digest(rows.map(m=>[m.role,m.chapter?.index,m.content])));
JS
)
local=$(node --input-type=module - "data/works/$1/messages.jsonl" <<< "$program" | tr -d '\r')
remote=$(ssh -T -o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=15 -o UpdateHostKeys=no "$host" \
  "sudo -n docker exec -i -w /app/data novel-app node --input-type=module - works/$1/messages.jsonl" <<< "$program")
if [[ "$local" != "$remote" ]]; then echo '消息数量、顺序、角色、章号或正文有差异'; exit 1; fi
echo "共 ${local%% *} 条消息，顺序、角色、章号与正文一致"
