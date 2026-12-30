/**
 * novel-chapter 轮询循环的纯逻辑层（useNovelTask 的伙伴文件：无 React hook）
 *
 * - 恢复锚点（localStorage：taskId + 任务 mode；兼容纯 taskId 的旧格式）读写与写入通知
 * - 轮询节奏与总时长上限（与 server tasksNovel 同口径：每章 20 分钟 + 基础 5 分钟余量）
 * - 写 store 前的书级守卫（切书后当前 store 装着另一本书——旧书章节不得混入）
 * - 终态取回 / 运行中回填（listMessages + upsertLocal）
 * - 提交体构造 / 一轮循环运行态的构造与类型（ActiveLoop、NovelTaskRunInput、NovelTaskOutcome）
 *
 * 轮询循环主体见 novelTaskRunner.ts。
 */
import type { Message } from '@shared/message';
import type { Work } from '@shared/work';

import { ApiError } from '../api/client';
import { listMessages } from '../api/works';
import { taskPrefsOf, type NovelChapterSubmitBody, type NovelTaskProgressPayload } from '../lib/llmTask';
import type { LlmPrefs } from '../stores/settings';
import { useWorkStore } from '../stores/work';

/** 任务恢复的 localStorage 槽键（页面切换/刷新后 mount 重启轮询的锚点） */
export const novelTaskSlotKey = (workId: string): string => `novel-gen-${workId}`;

/**
 * 恢复锚点：taskId 必有；mode / targetId 可选（2026-12 起由书页提交写入，恢复循环据此决定
 * 「失败终态是否保留半成品」）。旧格式是纯 taskId 字符串（书架批量对话框与更早版本写入）——
 * 读不出 mode 时按原行为处理，读出来一律归一化为本类型。
 */
export interface NovelTaskAnchor {
  taskId: string;
  mode?: NovelChapterSubmitBody['mode'];
  targetId?: string;
}

type NovelTaskMode = NonNullable<NovelChapterSubmitBody['mode']>;

/** 读恢复锚点；无锚点 / 不可解析 → null。兼容纯 taskId 字符串的旧格式 */
export function readAnchor(workId: string): NovelTaskAnchor | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(novelTaskSlotKey(workId));
  } catch {
    return null;
  }
  if (raw === null || raw.trim() === '') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null) {
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.taskId === 'string' && obj.taskId) {
        return {
          taskId: obj.taskId,
          ...(isNovelTaskMode(obj.mode) ? { mode: obj.mode } : {}),
          ...(typeof obj.targetId === 'string' && obj.targetId ? { targetId: obj.targetId } : {}),
        };
      }
      return null; // 结构不对的 JSON：当作无锚点（不让一条坏锚点把恢复卡死）
    }
  } catch {
    /* 非 JSON：按旧格式（纯 taskId）处理 */
  }
  return { taskId: raw };
}

function isNovelTaskMode(value: unknown): value is NovelTaskMode {
  return value === 'chapter' || value === 'swipe' || value === 'continue' || value === 'append' || value === 'expand' || value === 'review';
}

/** 锚点写入通知（恢复 effect 订阅）：POST 在途时离开再回来，回页那一刻锚点还没出现——
 *  旧实例事后写入锚点时，通知同书的当前实例立刻接管 */
type AnchorListener = (workId: string) => void;
const anchorListeners = new Set<AnchorListener>();

export function onAnchorWritten(listener: AnchorListener): () => void {
  anchorListeners.add(listener);
  return () => {
    anchorListeners.delete(listener);
  };
}

/** 写恢复锚点（统一走此处：写入成功后通知订阅者） */
export function writeAnchor(workId: string, anchor: NovelTaskAnchor): void {
  try {
    localStorage.setItem(novelTaskSlotKey(workId), JSON.stringify(anchor));
  } catch {
    return; // 隐私模式静默——仅影响刷新恢复
  }
  for (const listener of anchorListeners) listener(workId);
}

/** 清恢复锚点。给了 onlyTaskId 时只清「指向该任务」的锚点——终态循环不得顺手清掉别的任务的锚点 */
export function clearAnchor(workId: string, onlyTaskId?: string): void {
  try {
    const key = novelTaskSlotKey(workId);
    const current = readAnchor(workId);
    if (onlyTaskId !== undefined && current !== null && current.taskId !== onlyTaskId) return;
    localStorage.removeItem(key);
  } catch {
    /* 隐私模式静默 */
  }
}

/** 一次任务提交的编排入参（prefs 从 settings store 现读——非敏感字段全量透传） */
export interface NovelTaskRunInput {
  work: Work;
  mode: NovelChapterSubmitBody['mode'];
  directive: string;
  chapters?: number;
  outline?: boolean;
  /** swipe/append/expand 目标消息 id（chapter 模式不传；Chunk 5 起重roll/加长任务消费） */
  targetId?: string;
  /** continue 半成品基底（Chunk 5 起断流续写任务消费） */
  versionId?: string;
  partial?: string;
  /** 批量进度回调（轮询 done 计数驱动 setBatch） */
  onProgress?: (p: { done: number; chapterTotal: number; phase: NovelTaskProgressPayload['phase'] }) => void;
}

/** 任务终局：messages=入库消息（按 resultMessageIds 序，已 upsertLocal）；stopped=用户取消 */
export interface NovelTaskOutcome {
  messages: Message[];
  stopped: boolean;
  failed: boolean;
}

/** 提交体（server novelChapterSchema 的客户端镜像；缺省章数 1） */
export function buildSubmitBody(input: NovelTaskRunInput, prefs: LlmPrefs): NovelChapterSubmitBody {
  return {
    kind: 'novel-chapter',
    workId: input.work.id,
    prefs: taskPrefsOf(prefs),
    mode: input.mode,
    directive: input.directive,
    chapters: input.chapters ?? 1,
    ...(input.outline !== undefined ? { outline: input.outline } : {}),
    ...(input.targetId ? { targetId: input.targetId } : {}),
    ...(input.versionId ? {versionId:input.versionId} : {}),
    ...(input.partial ? { partial: input.partial } : {}),
  };
}

/** 轮询间隔（1.5s：进度节流落盘 1s，略滞后一拍保证每拍都有增量） */
export const POLL_MS = 1500;

/** 每章预算 + 任务基础余量：与 server routes/llm/tasksNovel.ts 的 CHAPTER_TASK_TIMEOUT_MS / TASK_TIMEOUT_BASE_MS 同口径 */
const CHAPTER_BUDGET_MS = 20 * 60 * 1000;
const TASK_BASE_BUDGET_MS = 5 * 60 * 1000;
/** 客户端再留 1 分钟：让 server 先超时并给出准确的「生成超时」终态，客户端上限只做兜底 */
const CLIENT_GRACE_MS = 60 * 1000;

/** 连续轮询失败上限（20 拍 ≈ 30 秒）：超过即判服务不可达，停止等待（偶发抖动成功一拍即归零） */
export const MAX_CONSECUTIVE_FAILURES = 20;

/** 本循环总时长上限：章数取进度里的 chapterTotal（拿不到按 1 章） */
export function loopBudgetMs(chapterTotal: number): number {
  const chapters = Number.isFinite(chapterTotal) && chapterTotal > 0 ? Math.ceil(chapterTotal) : 1;
  return chapters * CHAPTER_BUDGET_MS + TASK_BASE_BUDGET_MS + CLIENT_GRACE_MS;
}

/** 当前 store 是否就是目标书：切书后 store 装着另一本书，旧书的章节不得写进来 */
export function isCurrentWork(workId: string): boolean {
  return useWorkStore.getState().work?.id === workId;
}

/** 401（apiFetch 抛 ApiError，且已触发跳登录）：不是抖动，轮询应直接失败退出 */
export function isUnauthorized(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** 一轮轮询循环的运行态（cancelled=卸载/切书作废；stopRequested=用户取消） */
export interface ActiveLoop {
  taskId: string;
  workId: string;
  stopRequested: boolean;
  cancelled: boolean;
  /** 翻章拍回填上一章进行中：期间不回流、since 保持 0（清空 buffer 后从 0 重收当前章全文） */
  resetting: boolean;
  /** 已见到的最大章序（任务内序，1 起；0=尚未收到进度）——区分「翻章」与「同章重写」 */
  chapterIndex: number;
  /** 进度回落后的下一拍：全文到达时整体替换 buffer（不追加） */
  replaceNext: boolean;
  /** 本循环是否持有本书槽的 UX（回流 appendChunk/终态收束）：槽已停止/失败态时 false——
   *  只同步终态入库消息，不碰「继续」buffer（D6 半成品保留） */
  ownsSlot: boolean;
  /** 连续轮询失败计数（成功一拍归零） */
  failures: number;
  /** 本循环起算时刻（总时长上限基准） */
  startedAt: number;
  /** 已知总章数（提交时=chapters；恢复路径由进度拍回填）——决定总时长上限 */
  chapterTotal: number;
  /** 任务类型（提交路径=入参 mode；恢复路径=锚点里的 mode，旧格式锚点读不出来为 null）——
   *  决定失败终态是否保留半成品 */
  mode: NovelChapterSubmitBody['mode'] | null;
  onProgress?: (p: { done: number; chapterTotal: number; phase: NovelTaskProgressPayload['phase'] }) => void;
}

/** 新建一轮循环的运行态（提交路径与本页恢复路径共用；起算时刻=现在） */
export function newLoop(
  taskId: string,
  workId: string,
  ownsSlot: boolean,
  chapterTotal: number,
  onProgress?: ActiveLoop['onProgress'],
  mode: NovelChapterSubmitBody['mode'] | null = null,
): ActiveLoop {
  return {
    taskId,
    workId,
    stopRequested: false,
    cancelled: false,
    resetting: false,
    chapterIndex: 0,
    replaceNext: false,
    ownsSlot,
    failures: 0,
    startedAt: Date.now(),
    chapterTotal,
    mode,
    ...(onProgress ? { onProgress } : {}),
  };
}

/**
 * 终态取回：按 resultMessageIds 拉取入库消息。resultMessageIds 是任务内追加序；同书任务互斥（409）
 * 保证无并发插行，tail 窗口取 ids.length+20（容错幂等覆盖场景）后按 id 匹配、按 ids 序返回。
 */
export async function syncResultMessages(workId: string, ids: string[]): Promise<Message[]> {
  if (ids.length === 0) return [];
  const page = await listMessages(workId, { tail: Math.min(1000, ids.length + 20) });
  const byId = new Map(page.messages.map((m) => [m.id, m] as const));
  let cursor = page;
  while (cursor.hasMore && cursor.messages.length && ids.some((id) => !byId.has(id))) {
    const before = cursor.messages[0].id;
    cursor = await listMessages(workId, { before, limit: 100 });
    if (cursor.messages[0]?.id === before) break;
    for (const m of cursor.messages) byId.set(m.id, m);
  }
  return ids.map((id) => byId.get(id)).filter((m): m is Message => m !== undefined);
}

/**
 * 运行中回填：把已入库的章同步进本地视图（翻章拍调用）。只追加本地没有的消息。
 * 不等任务终态——否则上一章的正文随 buffer 清空而在界面上「消失」、章数提示停在旧值
 * （用户实测 2026-11-26）。tail 取 done + 30。写 store 前校验当前书（见 isCurrentWork）。
 */
export async function backfillStored(workId: string, done: number): Promise<void> {
  if (done <= 0) return;
  const page = await listMessages(workId, { tail: done + 30 });
  if (!isCurrentWork(workId)) return; // 卸载/切书后的孤儿回填：另一本书的列表里不得混入
  const known = new Set(useWorkStore.getState().messages.map((m) => m.id));
  for (const m of page.messages) {
    if (!known.has(m.id)) useWorkStore.getState().upsertLocal(m);
  }
}

/** 终态入库消息同步进本地视图（同样带书级守卫） */
export function syncTerminalMessages(workId: string, messages: Message[]): void {
  if (!isCurrentWork(workId)) return;
  for (const m of messages) useWorkStore.getState().upsertLocal(m);
}
