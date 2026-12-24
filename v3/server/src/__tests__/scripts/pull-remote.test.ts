// 线上作品拉取脚本（scripts/pull-remote.mjs）：上一次拉到一半（消息写成功、work.json 写失败，比如磁盘满）后
// 重跑，必须能覆盖那半成品。修复前用独占创建（wx），撞上已存在的 messages.jsonl 后永久失败，直到手动删文件。
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

const scriptUrl = new URL('../../../../scripts/pull-remote.mjs', import.meta.url).href;
const cwd0 = process.cwd();
let root: string;
let fetchMock: ReturnType<typeof vi.fn>;

const json = (body: unknown, headers?: Record<string, string>): Response =>
  new Response(JSON.stringify(body), { status: 200, headers });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'v3-pull-remote-'));
  process.chdir(root); // 脚本按当前目录定位 data/works
  process.env.REMOTE = 'http://127.0.0.1:3999';
  process.env.PASSWORD = 'pw';
  fetchMock = vi.fn(async (input: string | URL | Request) => {
    const path = new URL(String(input)).pathname + new URL(String(input)).search;
    if (path === '/api/auth/login') return json({ ok: true }, { 'set-cookie': 'token=abc; Path=/' });
    if (path === '/api/works') return json([{ id: 'w1', title: '测试书' }]);
    if (path === '/api/works/w1') return json({ id: 'w1', title: '测试书', mode: 'novel' });
    if (path === '/api/works/w1/messages?tail=1000') return json({ messages: [{ id: 'm1' }, { id: 'm2' }] });
    throw new Error(`未预期的请求 ${path}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  process.chdir(cwd0);
  await rm(root, { recursive: true, force: true });
});

it('上次拉到一半（有 messages.jsonl、没有 work.json）：重跑覆盖半成品并补上 work.json', async () => {
  const dir = resolve(root, 'data/works/w1');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'messages.jsonl'), '{"id":"half"}\n', 'utf8');

  vi.resetModules(); // 脚本在顶层执行，每次都要重新加载
  await import(scriptUrl);
  await new Promise((r) => setTimeout(r, 0)); // 等脚本的顶层 await 跑完

  expect((await readFile(join(dir, 'messages.jsonl'), 'utf8'))).toContain('"m2"'); // 修复前：仍是半成品
  expect(JSON.parse(await readFile(join(dir, 'work.json'), 'utf8')).id).toBe('w1');
});

it('本地已完整的作品（有 work.json）不重复拉、不覆盖', async () => {
  const dir = resolve(root, 'data/works/w1');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'work.json'), '{"id":"w1","title":"本地版"}', 'utf8');
  vi.resetModules();
  await import(scriptUrl);
  await new Promise((r) => setTimeout(r, 0));
  expect(JSON.parse(await readFile(join(dir, 'work.json'), 'utf8')).title).toBe('本地版');
  expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('/messages'))).toBe(false);
});
