/**
 * 启动清扫：进程崩溃 / 被 kill -9 后没人清理的临时产物。
 * - store.ts / jsonl.ts 的 <file>.tmp（原子写的中转文件）
 * - media.ts 的 .upload-<uuid><ext>（媒体落盘的中转文件）
 * - merge.ts 在系统临时目录下的 duanju-merge-*（成片合成的工作目录，含配音与字幕）
 * 只删修改时间超过 10 分钟的：进行中的写（中转文件 mtime 很新）不会被误删。
 * 数据目录递归扫描；系统临时目录只看第一层（那里还有别的程序的文件）。
 */
import { lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { logger } from '../middleware/logger';

/** 文件类残留：超过这个时长才视为残留（分钟级任务的写中转文件 mtime 始终很新） */
export const STALE_TEMP_MS = 10 * 60 * 1000;
/** 目录类残留（成片合成的工作目录等）：阈值放宽到一天。目录的 mtime 只在直接子项增删时才变，
 *  一个合成了很久、期间没有新增顶层文件的在途工作目录，mtime 可能已经很旧——按 10 分钟会被误判 */
export const STALE_DIR_MS = 24 * 60 * 60 * 1000;

const TEMP_FILE_RE = /(\.tmp$|^\.upload-)/;
const TEMP_DIR_RE = /^duanju-merge-/;

export interface SweepRoots {
  /** 数据根目录（递归） */
  dataDir: string;
  /** 系统临时目录（只看第一层） */
  tmpDir: string;
}

async function stale(path: string, cutoff: number): Promise<boolean> {
  const info = await lstat(path).catch(() => null);
  // 符号链接不碰（lstat 看链接本身的 mtime，删它没意义，误删目标更糟）
  if (!info || info.isSymbolicLink()) return false;
  return info.mtimeMs < cutoff;
}

/** 目录下（含自身）最新的修改时间；任何一个文件最近被写过，这个目录就还在用 */
async function newestMtime(dir: string, depth = 0): Promise<number> {
  const info = await lstat(dir).catch(() => null);
  if (!info || info.isSymbolicLink()) return 0;
  let newest = info.mtimeMs;
  if (depth >= 6) return newest;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) newest = Math.max(newest, await newestMtime(join(dir, entry.name), depth + 1));
    else {
      const stat = await lstat(join(dir, entry.name)).catch(() => null);
      if (stat) newest = Math.max(newest, stat.mtimeMs);
    }
  }
  return newest;
}

/** 递归找数据目录下的临时产物（文件与目录都标出种类）；不跟随符号链接，目录读不到就跳过。
 *  目录类在清扫时按更长的阈值、并看其下最新文件的修改时间来判断（见 STALE_DIR_MS） */
async function* walk(dir: string): AsyncGenerator<{ kind: 'file' | 'dir'; path: string }> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (TEMP_FILE_RE.test(entry.name)) yield { kind: 'dir' as const, path };
      else yield* walk(path);
    } else if (TEMP_FILE_RE.test(entry.name)) {
      yield { kind: 'file' as const, path };
    }
  }
}

/** 清扫两组根目录下的残留，返回已删除的路径；单个删除失败只告警不中断 */
export async function sweepStaleTempFiles(
  roots: SweepRoots,
  olderThanMs = STALE_TEMP_MS,
  now = Date.now(),
): Promise<string[]> {
  const removed: string[] = [];
  const candidates: Array<{ kind: 'file' | 'dir'; path: string }> = [];
  for await (const item of walk(roots.dataDir)) candidates.push(item);
  const top = await readdir(roots.tmpDir, { withFileTypes: true }).catch(() => []);
  for (const entry of top) {
    if (entry.isDirectory() && !entry.isSymbolicLink() && TEMP_DIR_RE.test(entry.name)) {
      candidates.push({ kind: 'dir', path: join(roots.tmpDir, entry.name) });
    }
  }
  for (const { kind, path } of candidates) {
    if (kind === 'file') {
      if (!(await stale(path, now - olderThanMs))) continue;
    } else {
      // 目录：看其下所有文件里最新的那个，并且阈值至少是一天
      if ((await newestMtime(path)) >= now - Math.max(olderThanMs, STALE_DIR_MS)) continue;
    }
    await rm(path, { recursive: true, force: true }).then(
      () => { removed.push(path); },
      (err: unknown) => { logger.warn({ err, path }, '临时文件清扫失败'); },
    );
  }
  return removed;
}
