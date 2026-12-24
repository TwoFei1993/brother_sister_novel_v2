#!/usr/bin/env node
// 从 v3 目录拉取缺少的作品。通过 scripts/checks/recovery/pull.sh 启动，结束时核验本地资产。
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REMOTE = (process.env.REMOTE ?? "").replace(/\/$/, "");
const PASSWORD = process.env.PASSWORD;
if (!REMOTE || !PASSWORD) throw new Error("请设置 REMOTE 和 PASSWORD");
const url = new URL(REMOTE);
if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost","127.0.0.1","[::1]"].includes(url.hostname))) {
  throw new Error("请使用 HTTPS 或本地 SSH 隧道");
}
const WORKS_DIR = resolve(process.cwd(), 'data/works');

async function api(path, opts = {}, cookie = '') {
  const res = await fetch(`${REMOTE}${path}`, {
    ...opts, redirect: "error",
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(opts.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`${path} → HTTP ${res.status}`);
  return res.json();
}

// 1. 登录
const loginRes = await fetch(`${REMOTE}/api/auth/login`, {
  method: 'POST', redirect: 'error',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD }),
});
if (!loginRes.ok) throw new Error(`登录失败 HTTP ${loginRes.status}`);
const setCookie = loginRes.headers.get('set-cookie') ?? '';
const cookie = setCookie.split(';')[0];
console.log('✅ 登录成功');

// 2. 列作品
const works = await api('/api/works', {}, cookie);
console.log(`线上共 ${works.length} 部作品`);

let pulled = 0;
let skipped = 0;
const failed = [];

for (const w of works) {
  if (typeof w.id !== 'string' || !/^[\w-]+$/.test(w.id)) throw new Error('作品 ID 无效');
  const dir = join(WORKS_DIR, w.id);
  if (existsSync(join(dir, 'work.json'))) {
    skipped += 1;
    continue; // 本地已存在同 id（不覆盖本地）
  }
  try {
    const full = await api(`/api/works/${w.id}`, {}, cookie);
    mkdirSync(dir, { recursive: true });

    // 达到接口请求上限时无法证明已取全，拒绝把截断的数据标成完整作品。
    // work.json 是完成标志（上面已按它跳过完整作品）：走到这里还没有它，说明上次拉到一半——
    // 消息写成功、work.json 写失败（比如磁盘满）。重跑必须能覆盖那半成品，否则撞上 EEXIST 永久失败
    const flag = 'w';
    if (full.mode !== 'duanju') {
      const msgs = await api(`/api/works/${w.id}/messages?tail=1000`, {}, cookie);
      if (!Array.isArray(msgs.messages) || msgs.messages.length >= 1000) throw new Error('消息不完整或达到上限，请使用完整备份');
      const lines = msgs.messages.map((m) => JSON.stringify(m)).join('\n');
      writeFileSync(join(dir, 'messages.jsonl'), lines ? lines + '\n' : '', { encoding: 'utf8', flag });
    } else {
      // duanju：project.json 一并拉（剧本/角色/场景/分镜全在里面）
      try {
        const project = await api(`/api/works/${w.id}/duanju`, {}, cookie);
        mkdirSync(join(dir, 'duanju'), { recursive: true });
        writeFileSync(join(dir, 'duanju', 'project.json'), JSON.stringify(project, null, 2), { encoding: 'utf8', flag });
      } catch (e) {
        failed.push({ title: w.title, err: e.message });
        continue;
      }
    }
    writeFileSync(join(dir, 'work.json'), JSON.stringify(full, null, 2), { encoding: 'utf8', flag });
    pulled += 1;
    console.log(`  ✅ [${full.mode}] ${full.title}`);
  } catch (e) {
    failed.push({ title: w.title, err: e.message });
    console.log(`  ❌ ${w.title}: ${e.message}`);
  }
}

console.log(`\n作品拉取统计：拉取 ${pulled} 部 · 跳过（本地已有）${skipped} 部 · 失败 ${failed.length} 部`);
if (failed.length > 0) for (const f of failed) console.log(`  失败: ${f.title} — ${f.err}`);

try {
  execFileSync('bash', ['scripts/checks/recovery/audit.sh', '--check'], {
    stdio: 'inherit', env: { ...process.env, DATA_DIR: resolve(WORKS_DIR, '..'), PASSWORD: '' },
  });
} catch {
  console.error('迁移未通过资产检查。请检查日志，缺失资料可用 scripts/checks/recovery/source.sh 找回。');
  process.exitCode = 1;
}
if (failed.length) process.exitCode = 1;
