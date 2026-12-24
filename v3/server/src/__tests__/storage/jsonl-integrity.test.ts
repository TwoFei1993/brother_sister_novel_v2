// R9：JSONL 整行保证——磁盘满时 appendFile 可能只写了半行，后续追加不能与之拼成一条坏行；
// rewriteAll 重写前发现无法解析的非空行，先把原文件另存 .corrupt-<时间戳> 再重写，不静默丢弃。
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { appendLine, readAll, rewriteAll } from '../../storage/jsonl';

type Line = { id: string; text: string };

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'v3-jsonl-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it('文件以半行结尾时，appendLine 先补换行：新行能被读出，半行单独作废', async () => {
  const file = join(root, 'messages.jsonl');
  await writeFile(file, '{"id":"m1","text":"第1章完整"}\n{"id":"m2","text":"写到一半磁盘满了', 'utf8');
  await appendLine(file, { id: 'm3', text: '第3章' });
  const all = await readAll<Line>(file);
  expect(all.map((m) => m.id)).toEqual(['m1', 'm3']);
  const raw = await readFile(file, 'utf8');
  expect(raw).toContain('写到一半磁盘满了\n{"id":"m3"');
});

it('文件正常以换行结尾时，appendLine 不多插空行', async () => {
  const file = join(root, 'ok.jsonl');
  await appendLine(file, { id: 'a', text: '1' });
  await appendLine(file, { id: 'b', text: '2' });
  expect(await readFile(file, 'utf8')).toBe('{"id":"a","text":"1"}\n{"id":"b","text":"2"}\n');
  expect((await readAll<Line>(file)).map((m) => m.id)).toEqual(['a', 'b']);
});

it('空文件 / 不存在的文件直接追加', async () => {
  const empty = join(root, 'empty.jsonl');
  await writeFile(empty, '');
  await appendLine(empty, { id: 'a', text: '1' });
  const fresh = join(root, 'fresh.jsonl');
  await appendLine(fresh, { id: 'b', text: '2' });
  expect((await readAll<Line>(empty)).map((m) => m.id)).toEqual(['a']);
  expect((await readAll<Line>(fresh)).map((m) => m.id)).toEqual(['b']);
});

it('rewriteAll 遇到坏行：原文件另存 .corrupt-<时间戳> 后再重写，坏行内容可从副本找回', async () => {
  const file = join(root, 'edit.jsonl');
  const broken = '{"id":"a","text":"好行"}\n{"id":"b","text":"坏行没写完"\n';
  await writeFile(file, broken, 'utf8');
  await rewriteAll(file, [{ id: 'c', text: '重写后的行' }]);
  expect((await readAll<Line>(file)).map((m) => m.id)).toEqual(['c']);
  const copies = (await readdir(root)).filter((n) => n.startsWith('edit.jsonl.corrupt-'));
  expect(copies).toHaveLength(1);
  expect(copies[0]).toMatch(/^edit\.jsonl\.corrupt-\d{13}$/);
  expect(await readFile(join(root, copies[0]!), 'utf8')).toBe(broken);
});

it('rewriteAll 文件没有坏行时不留 .corrupt 副本（回归）', async () => {
  const file = join(root, 'clean.jsonl');
  await appendLine(file, { id: 'a', text: '1' });
  await appendLine(file, { id: 'b', text: '2' });
  await rewriteAll(file, [{ id: 'b', text: '改' }]);
  expect((await readdir(root)).filter((n) => n.startsWith('clean.jsonl'))).toEqual(['clean.jsonl']);
  expect((await readAll<Line>(file)).map((m) => m.id)).toEqual(['b']);
});

it('rewriteAll 对不存在的文件直接写（回归）', async () => {
  const file = join(root, 'new.jsonl');
  await rewriteAll(file, [{ id: 'x', text: '1' }]);
  expect((await readAll<Line>(file)).map((m) => m.id)).toEqual(['x']);
});
