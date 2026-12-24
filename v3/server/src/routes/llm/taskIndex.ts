import { copyFile, link, mkdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { logger } from '../../middleware/logger';
import { listDir, readJson, writeJsonAtomicRetry } from '../../storage/store';
import type { TaskFile } from './tasks';
import { enqueueTaskWrite, llmTasksDir } from './tasksNovel';
import { purgeExpiredSnapshots, trashRetentionDays } from '../works/trash';

const DAY = 86_400_000;
export const TASK_ID_RE = /^[0-9a-f-]{36}$/i;

export function taskFile(id: string): string {
  return join(llmTasksDir(), id + '.json');
}

function archivedFile(dir: string, id: string): string {
  return join(dir, 'archive', id.slice(0, 2), id + '.json');
}

// 磁盘满到连失败状态也写不下时，阻止客户端无限轮询。下次启动再修复原文件。
const failedWrites = new Set<string>();
export function noteFailedWrite(id: string, err: unknown): void {
  logger.error({ err, id }, '任务终态无法写入');
  failedWrites.add(id);
}

export async function readTaskFile(id: string): Promise<TaskFile | null> {
  try {
    const task = (await readJson<TaskFile>(taskFile(id))) ?? await readJson<TaskFile>(archivedFile(llmTasksDir(), id));
    if (failedWrites.has(id) && (task?.status === 'pending' || task?.status === 'running')) {
      return { id, status: 'failed', createdAt: task.createdAt, error: '任务状态保存失败，请检查磁盘空间和已保存章节后重试' };
    }
    return task;
  } catch (err) {
    logger.warn({ err, id }, '任务文件损坏，按缺失处理');
    return null;
  }
}

// 单进程。仅索引任务 ID 和书 ID，进度一律按需读盘。进程重启前端可复查历史结果。
class ActiveIndex {
  readonly ids = new Set<string>();
  private readonly books = new Map<string, string>();

  reserveMemory(id:string){
    if(this.books.has(id))return;
    this.books.set(id,'memory');
    return ()=>{if(this.books.get(id)==='memory')this.books.delete(id)};
  }

  claim(task: TaskFile): boolean {
    if (task.kind === 'novel-chapter' && task.workId) {
      if (this.books.has(task.workId)) return false;
      this.books.set(task.workId, task.id);
    }
    this.ids.add(task.id);
    return true;
  }

  finish(task: TaskFile): void {
    this.ids.delete(task.id);
    if (task.workId && this.books.get(task.workId) === task.id) this.books.delete(task.workId);
  }

  /** 某本书当前占用的 novel-chapter 任务 id（books 只记 novel-chapter；reserveMemory 的 'memory' 哨兵不是任务 id） */
  taskIdsForWork(workId: string): string[] {
    const id = this.books.get(workId);
    return id && TASK_ID_RE.test(id) ? [id] : [];
  }
}

let current: { dir: string; index: Promise<ActiveIndex> } | undefined;

async function* records(dir: string) {
  for (const name of await listDir(dir)) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -5);
    if (!TASK_ID_RE.test(id)) continue;
    const task = await readJson<TaskFile>(join(dir, name)).catch(err => {
      logger.warn({ err, id }, '任务索引跳过损坏文件');
      return null;
    });
    if (task?.id === id) yield task;
  }
}

// 直接挂载 Router 的场景（无 main.ts 清扫）首次访问共用一次初始化。
async function hydrate(dir: string): Promise<ActiveIndex> {
  const index = new ActiveIndex();
  for await (const t of records(dir)) {
    if (t.status === 'pending' || t.status === 'running') index.claim(t);
  }
  return index;
}

export function activeIndex(): Promise<ActiveIndex> {
  const dir = llmTasksDir();
  if (current?.dir !== dir) current = { dir, index: hydrate(dir) };
  return current.index;
}

export async function activeTasks(): Promise<TaskFile[]> {
  const index = await activeIndex();
  const tasks = await Promise.all(Array.from(index.ids, readTaskFile));
  return tasks.filter((t): t is TaskFile => t?.status === 'pending' || t?.status === 'running');
}

/**
 * 删书前取消该书进行中的生成任务：pending/running 置 cancelRequested（与 POST /:id/cancel 同一
 * 串行写队列、同一合并语义——不回滚执行期间并发落盘的其他字段）。返回置位的任务数。
 * 不取消的话任务会继续消耗模型额度；期间若从回收站恢复作品，旧任务还会接着往里写。
 */
export async function requestCancelForWork(workId: string): Promise<number> {
  const index = await activeIndex();
  let count = 0;
  for (const id of index.taskIdsForWork(workId)) {
    const ok = await enqueueTaskWrite(id, async () => {
      const task = await readTaskFile(id);
      if (!task || task.status === 'done' || task.status === 'failed') return false;
      await writeJsonAtomicRetry(taskFile(id), { ...task, cancelRequested: true });
      return true;
    });
    if (ok) count += 1;
  }
  return count;
}

/** EEXIST 之外的一切 link 失败都回退为复制；EEXIST 时只在新旧是同一文件时移除旧目录项 */
function isErrno(err: unknown, code: string): boolean {
  return err instanceof Error && 'code' in err && (err as NodeJS.ErrnoException).code === code;
}

async function isSameFile(a: string, b: string): Promise<boolean> {
  const [sa, sb] = await Promise.all([stat(a).catch(() => null), stat(b).catch(() => null)]);
  return !!sa && !!sb && sa.ino !== 0 && sa.ino === sb.ino && sa.dev === sb.dev;
}

/** 先硬链接再移除旧目录项；文件系统不支持硬链接（部分 Docker 卷 / NFS）时复制后删除原文件。
 *  目标已存在且不是同一文件时保留原文件，不覆盖历史。 */
async function archive(dir: string, id: string): Promise<void> {
  const file = join(dir, id + '.json');
  if ((await stat(file)).mtimeMs > Date.now() - 30 * DAY) return;
  const target = archivedFile(dir, id);
  await mkdir(join(dir, 'archive', id.slice(0, 2)), { recursive: true });
  try {
    await link(file, target);
  } catch (err) {
    if (await isSameFile(file, target)) {
      await unlink(file); // 上次 link 成功、unlink 前中断：补完归档
      return;
    }
    if (isErrno(err, 'EEXIST')) return;
    await copyFile(file, target);
  }
  await unlink(file);
}

async function maintain(dir: string, startup: boolean): Promise<number> {
  let count = 0;
  for await (const task of records(dir)) {
    if (task.status === 'done' || task.status === 'failed') {
      await archive(dir, task.id).catch(err => logger.warn({ err, id: task.id }, '历史任务归档失败'));
    } else if (startup && (task.status === 'pending' || task.status === 'running')) {
      try {
        await writeJsonAtomicRetry(join(dir, task.id + '.json'), {
          ...task, status: 'failed', error: '服务重启中断，请重新提交',
          messages: undefined, params: undefined, progress: undefined,
        } satisfies TaskFile);
        failedWrites.delete(task.id);
        count++;
      } catch (err) {
        noteFailedWrite(task.id, err);
      }
    }
  }
  return count;
}

export async function sweepInterruptedTasks(): Promise<number> {
  const dir = llmTasksDir();
  const count = await maintain(dir, true);
  current = { dir, index: Promise.resolve(new ActiveIndex()) };
  return count;
}

/** 每日维护：归档 30 天前的终态任务；TRASH_RETENTION_DAYS 设置后顺带清理过期的回收站快照（未设置不动） */
export async function archiveTick(): Promise<void> {
  await maintain(llmTasksDir(), false);
  const days = trashRetentionDays();
  if (days !== undefined) await purgeExpiredSnapshots(days);
}

export function scheduleArchive(): void {
  const tick = () => {
    void archiveTick()
      .catch(err => logger.warn({ err }, '每日归档失败'))
      .finally(() => setTimeout(tick, DAY).unref());
  };
  setTimeout(tick, DAY).unref();
}

/** 仅读最近更新的任务，避免把历史正文发给前端。 */
export async function recentTasks() {
  const dir = llmTasksDir();
  const files = (await listDir(dir)).filter(n => n.endsWith('.json') && TASK_ID_RE.test(n.slice(0,-5)));
  const dates = await Promise.all(files.map(async name => ({
    id:name.slice(0,-5), time: await stat(join(dir,name)).then(s => s.mtimeMs, () => 0),
  })));
  const tasks = await Promise.all(dates.sort((a,b)=>b.time-a.time).slice(0,40).map(t=>readTaskFile(t.id)));
  return tasks.flatMap(t => t && (t.status === 'done' || t.status === 'failed') ? [{
    id:t.id, workId:t.workId, label:t.label, createdAt:t.createdAt,
    status:t.status, done:t.resultMessages, note:(t.error || t.warning)?.slice(0,200),
  }] : []).slice(0,20);
}
