import {retryBusyWrite} from './store';
// messages.jsonl 读写策略（设计 §4.5/§4.6）：
// 追加 = 行级 append（调用方须持 per-work 锁）；编辑/删除中间行 = 整文件 tmp+rename 重写；
// 读取支持尾部窗口（tail）、游标分页（before）、增量同步（since）三种窗口。
// 当前实现为整文件读入后切片：单用户场景文件量级可控；文件超大时可再优化为反向块读。

import { appendFile, copyFile, mkdir, open, readFile, rename, writeFile, type FileHandle } from 'node:fs/promises';
import { dirname } from 'node:path';
import { logger } from '../middleware/logger';

/** 行对象约束：必须带唯一 id，游标/增量都以 id 定位 */
type HasId = { id: string };

/**
 * 读取全部行：跳过空行，逐行 JSON.parse；文件不存在返回 []。
 * 单行损坏时跳过该行（原子写保证正常不会有坏行，这里只防单行损坏导致整个作品打不开）。
 */
export async function readAll<T extends HasId>(file: string): Promise<T[]> {
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    return [];
  }
  const out: T[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    try {
      out.push(JSON.parse(trimmed) as T);
    } catch {
      // 坏行跳过，不打断整体读取
    }
  }
  return out;
}

/** 读取窗口模式（§4.6 三窗口）：tail=尾部 n 条；before=锚点前 limit 条；since=锚点后全部 */
export type WindowMode =
  | { kind: 'tail'; n: number }
  | { kind: 'before'; beforeId: string; limit: number }
  | { kind: 'since'; sinceId: string };

/** 窗口结果：hasMore=更早方向是否还有内容（向上翻页判据）；since 模式无此概念 */
export interface WindowResult<T> {
  messages: T[];
  hasMore?: boolean;
}

/**
 * 统一窗口切片——三窗口语义的唯一实现（readTail/readBefore/readSince 是其薄封装）：
 * - tail：尾部 n 条；hasMore = 总行数 > n。
 * - before：锚点前 limit 条；锚点不存在兜底尾部 limit 条；hasMore = 锚点之前还有行。
 * - since：锚点后全部；锚点不存在返回全部行（多端对齐兜底，语义由测试锁定）。
 * readWindow 一次 readAll 后调用本函数；需要「先过滤再切片」的调用方（读者的消息流视图）直接传入已筛好的数组。
 */
export function sliceWindow<T extends HasId>(all: T[], mode: WindowMode): WindowResult<T> {
  if (mode.kind === 'since') {
    const idx = all.findIndex((m) => m.id === mode.sinceId);
    return { messages: idx < 0 ? all : all.slice(idx + 1) };
  }
  if (mode.kind === 'before') {
    const idx = all.findIndex((m) => m.id === mode.beforeId);
    if (idx < 0) return { messages: all.slice(-mode.limit), hasMore: all.length > mode.limit };
    // hasMore = 切片起点之前还有行（锚点前不足 limit 时 sliceStart=0，应报 false 而非 true）
    const sliceStart = Math.max(0, idx - mode.limit);
    return { messages: all.slice(sliceStart, idx), hasMore: sliceStart > 0 };
  }
  return { messages: all.slice(-mode.n), hasMore: all.length > mode.n };
}

export async function readWindow<T extends HasId>(
  file: string,
  mode: WindowMode,
): Promise<WindowResult<T>> {
  return sliceWindow(await readAll<T>(file), mode);
}

/** 尾部 n 条（打开作品的默认视图，设计 §4.6 tail=50） */
export async function readTail<T extends HasId>(file: string, n: number): Promise<T[]> {
  return (await readWindow<T>(file, { kind: 'tail', n })).messages;
}

/**
 * 游标分页：返回 beforeId 之前的 limit 条。
 * beforeId 不存在时返回尾部 limit 条（锚点失效时兜底到最新窗口，语义由测试锁定）。
 */
export async function readBefore<T extends HasId>(
  file: string,
  beforeId: string,
  limit: number,
): Promise<T[]> {
  return (await readWindow<T>(file, { kind: 'before', beforeId, limit })).messages;
}

/**
 * 增量同步：返回 sinceId 之后的全部行。
 * sinceId 不存在时返回全部行（多端对齐兜底，语义由测试锁定）。
 */
export async function readSince<T extends HasId>(file: string, sinceId: string): Promise<T[]> {
  return (await readWindow<T>(file, { kind: 'since', sinceId })).messages;
}

/** 追加一行 JSON（调用方须持 per-work 锁；目录不存在时自动创建）。
 *  追加前检查文件末尾是否是换行符：磁盘满时上一次 appendFile 可能只写了半行，
 *  直接续写会把新行拼进这半行、整条被 readAll 跳过（等于丢一章）——不是换行就先补一个。 */
export async function appendLine<T extends HasId>(file: string, obj: T): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  if (await endsWithoutNewline(file)) await appendFile(file, '\n', 'utf8');
  await appendFile(file, `${JSON.stringify(obj)}\n`, 'utf8');
}

/** 文件存在、非空且最后一个字节不是 \n */
async function endsWithoutNewline(file: string): Promise<boolean> {
  let handle: FileHandle | undefined;
  try {
    handle = await open(file, 'r');
    const { size } = await handle.stat();
    if (size === 0) return false;
    const last = Buffer.alloc(1);
    const { bytesRead } = await handle.read(last, 0, 1, size - 1);
    return bytesRead === 1 && last[0] !== 0x0a;
  } catch {
    return false; // 文件不存在等：没有半行可接
  } finally {
    await handle?.close();
  }
}

/** 非空且解析不了的行 = 坏行（readAll 会跳过它，rewriteAll 若直接重写就永久丢了） */
function hasCorruptLine(raw: string): boolean {
  return raw.split('\n').some((line) => {
    if (line.trim() === '') return false;
    try { JSON.parse(line); return false; } catch { return true; }
  });
}

/** 重写前把含坏行的原文件另存为 <file>.corrupt-<时间戳>；副本写不出来就中止重写（不静默丢弃） */
async function preserveCorruptLines(file: string): Promise<void> {
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    return; // 文件不存在：无事可做
  }
  if (!hasCorruptLine(raw)) return;
  const backup = `${file}.corrupt-${Date.now()}`;
  await copyFile(file, backup);
  logger.warn({ file, backup }, 'JSONL 存在无法解析的行，重写前已另存副本');
}

/** 整文件重写（编辑/删除中间行时用）：tmp+rename 原子替换（rename 可覆盖，review #12），旧行整体被替换。
 *  原文件若有无法解析的非空行，先另存 .corrupt-<时间戳> 再重写（磁盘满留下的半行不静默丢弃）。 */
export async function rewriteAll<T extends HasId>(file: string, objs: T[]): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await preserveCorruptLines(file);
  const tmp = `${file}.tmp`;
  const body = objs.map((o) => JSON.stringify(o)).join('\n');
  await writeFile(tmp, objs.length > 0 ? `${body}\n` : '', 'utf8');
  await retryBusyWrite(()=>rename(tmp, file));
}
