/**
 * LLM 后台任务通用客户端（切出 App 后生成继续——手机锁屏/切后台安全）
 *
 * 机制：生成在 server 端后台执行（POST /api/llm/tasks → server 调上游落盘），
 * 浏览器只做轮询——页面冻结/切后台不影响 server 端任务；调用方在 mount/切回时按
 * taskPending/peekResult 自查断点重启轮询；结果写 localStorage（跨页面生命周期存活），消费后清除。
 *
 * 使用模式（调用方）：
 *   submitTask(slot, body)                    提交（slot 隔离）
 *   await waitAndStore(slot, onElapsed?)      轮询至完成，结果写 localStorage 并返回
 *   consumeResult(slot)                       消费结果（读+清），无则 null
 *   taskPending(slot)/peekResult(slot)        mount/切回时自查断点（调用方自行重启轮询，
 *                                             如 BookOutlineChat/OutlineIterChat 的恢复逻辑）
 *
 * novel-chapter 任务（2026-11-21 M2 Chunk 4：书页章节生成走 server 后台任务）见文件后半——
 * 提交/增量轮询/终态取回/取消，回流编排（appendChunk/终态同步）在 hooks/useNovelTask.ts。
 */
import { ApiError, apiFetch } from '../api/client';
import type { LlmPrefs } from '../stores/settings';

const CFG = {
  taskKey: (slot: string): string => `v3-bg-task-${slot}`,
  resultKey: (slot: string): string => `v3-bg-result-${slot}`,
};

export interface BgTaskBody {
  source: string;
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  params?: Record<string, unknown>;
  thinking?: boolean;
  label?: string;
}

// ---------- 内部 HTTP ----------

/** 任务状态响应的最小形状（running/done/failed/lost/expired 共用） */
interface TaskStatusPayload {
  status?: string;
  text?: string;
  error?: string;
}

/** 任务 GET 的兜底超时（轮询请求不该挂到 apiFetch 默认的 10 分钟） */
const TASK_GET_TIMEOUT_MS = 30_000;

/**
 * 任务状态 GET：走 apiFetch——401 自动复用未授权处理（整页跳登录）、网络错误统一包装、带超时兜底。
 * 404/410（任务不存在 / 服务重启后丢失）是 lost/expired 终态的正常表达：转成 payload 交给轮询方
 * 走终态分支，不当抖动重试；其余非 2xx 抛错由轮询方按抖动静默重试。
 */
async function fetchJson(path: string): Promise<TaskStatusPayload> {
  try {
    return await apiFetch<TaskStatusPayload>(path, { timeoutMs: TASK_GET_TIMEOUT_MS });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
      return { status: 'lost', error: err.message || '任务不存在或服务已重启——请重新提交' };
    }
    throw err;
  }
}

async function apiPost(path: string, body: unknown): Promise<{ taskId: string }> {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    throw new Error(`任务提交失败（HTTP ${r.status}）：${t.slice(0, 160)}`);
  }
  return (await r.json()) as { taskId: string };
}

const POLL_MS = 3000;
const TASK_TIMEOUT_MS = 20 * 60 * 1000;

// ---------- 公开 API ----------

/** 提交后台任务（POST /api/llm/tasks），taskId 写 localStorage */
export async function submitTask(slot: string, body: BgTaskBody): Promise<void> {
  const r = await apiPost('/api/llm/tasks', body);
  localStorage.setItem(CFG.taskKey(slot), r.taskId);
}

/** 任务当前状态（pending 文件存在即 running 语义） */
export function taskPending(slot: string): boolean {
  return pendingTaskId(slot) !== null;
}

/** 槽里进行中的任务 id；没有则 null。同一槽先后两个任务靠它区分 */
export function pendingTaskId(slot: string): string | null {
  return localStorage.getItem(CFG.taskKey(slot));
}

/** 读结果（不消费）——done 落盘的全文 */
export function peekResult(slot: string): string | null {
  return localStorage.getItem(CFG.resultKey(slot));
}

/** 消费结果（读+清）——无则 null（尚未完成） */
export function consumeResult(slot: string): string | null {
  const t = localStorage.getItem(CFG.resultKey(slot));
  if (t === null) return null;
  localStorage.removeItem(CFG.resultKey(slot));
  return t;
}

/** 清 pending 标记（消费/失败/过期后） */
export function clearPending(slot: string): void {
  localStorage.removeItem(CFG.taskKey(slot));
}

/**
 * 轮询至完成并把结果写 localStorage（跨页面生命周期存活）。
 * 页面冻结/切后台时本 promise 链会断——断点安全：结果在 server draft 永久保留，
 * mount/切回可见时调用方按 taskPending/peekResult 自查断点并重启轮询续完。
 */
export async function waitAndStore(slot: string, onElapsed?: (sec: number) => void): Promise<string> {
  const taskId = localStorage.getItem(CFG.taskKey(slot));
  if (!taskId) throw new Error('无进行中的后台任务');
  const t0 = Date.now();
  /** 槽里还是这条链在等的任务，才动它的标记与结果槽。提交请求在途时切走，新旧两个实例可能先后往同一槽
   *  提交——旧任务的链完成时若照常落盘，会清掉新任务的标记、把旧回复写进新任务的结果槽 */
  const owns = (): boolean => localStorage.getItem(CFG.taskKey(slot)) === taskId;
  /** 超时退出：清 pending 标记并抛错（成功/失败路径共用） */
  const timeout = (): never => {
    if (owns()) localStorage.removeItem(CFG.taskKey(slot));
    throw new Error('超时（20 分钟未完成）');
  };
  for (;;) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const elapsedSec = Math.round((Date.now() - t0) / 1000);
    onElapsed?.(elapsedSec);
    let j: { status?: string; text?: string; error?: string };
    try {
      j = await fetchJson(`/api/llm/tasks/${taskId}`);
    } catch {
      // 抖动静默重试；但持续失败也必须能按总时长退出——否则 catch → continue 会跳过下方超时检查永久轮询
      if (Date.now() - t0 > TASK_TIMEOUT_MS) timeout();
      continue;
    }
    if (j.status === 'done') {
      if (owns()) {
        localStorage.setItem(CFG.resultKey(slot), j.text ?? '');
        localStorage.removeItem(CFG.taskKey(slot));
      }
      return j.text ?? '';
    }
    if (j.status === 'failed') {
      if (owns()) localStorage.removeItem(CFG.taskKey(slot));
      throw new Error(j.error ?? '生成失败');
    }
    if (j.status === 'lost' || j.status === 'expired') {
      if (owns()) localStorage.removeItem(CFG.taskKey(slot));
      throw new Error(j.error ?? '任务丢失，请重新提交');
    }
    if (Date.now() - t0 > TASK_TIMEOUT_MS) timeout();
  }
}

// ---------- novel-chapter 任务（M2 Chunk 4：书页章节生成走 server 后台任务） ----------

/** 单次任务章数上限（与 server novelChapterSchema chapters.max 同步，双侧同改） */
export const NOVEL_CHAPTERS_MAX = 50;

/** 章节生成参数（非敏感字段；与 server prefsSchema 一一对应，漏传 repetitionPenalty 会漂移 server 生成行为） */
export interface NovelTaskPrefs {
  source: import('@shared/llm/source').LlmSource;
  model: string;
  temperature?: number;
  maxContext?: number;
  maxTokens?: number;
  thinking?: boolean;
  polishModel?: string;
  semanticReview?: boolean;
  frequencyPenalty?: number;
  presencePenalty?: number;
  repetitionPenalty?: number;
}

/** novel-chapter 提交体（server routes/llm/tasks.ts novelChapterSchema 的客户端镜像） */
export interface NovelChapterSubmitBody {
  kind: 'novel-chapter';
  workId: string;
  prefs: NovelTaskPrefs;
  mode: 'chapter' | 'swipe' | 'continue' | 'append' | 'expand' | 'review';
  versionId?: string;
  directive: string;
  chapters: number;
  outline?: boolean;
  targetId?: string;
  partial?: string;
  /** 批量发起的期望并发数（1-4，书架 BatchGenerateDialog）：server 端 novelChapterSchema
   *  已消费——应用到全局并发编排器（novelQueue 动态 desired limit，最近一次提交的设置
   *  生效；调高主动放行排队任务，server 重启回落 env NOVEL_GEN_PARALLEL 基线） */
  parallel?: number;
}

/** settings.llmPrefs → 任务 prefs（非敏感字段全量，repetitionPenalty 治重复循环防线不可漏）。
 *  书页（useNovelTask）与书架批量（BatchGenerateDialog）共用同一映射，避免字段清单漂移。 */
export function taskPrefsOf(prefs: LlmPrefs): NovelTaskPrefs {
  return {
    source: prefs.source,
    model: prefs.model,
    ...(prefs.temperature !== undefined ? { temperature: prefs.temperature } : {}),
    ...(prefs.maxContext !== undefined ? { maxContext: prefs.maxContext } : {}),
    ...(prefs.maxTokens !== undefined ? { maxTokens: prefs.maxTokens } : {}),
    thinking: prefs.thinking !== false,
    ...(prefs.semanticReview ? { semanticReview: true } : {}),
    ...(prefs.polishModel ? { polishModel: prefs.polishModel } : {}),
    ...(prefs.frequencyPenalty !== undefined ? { frequencyPenalty: prefs.frequencyPenalty } : {}),
    ...(prefs.presencePenalty !== undefined ? { presencePenalty: prefs.presencePenalty } : {}),
    ...(prefs.repetitionPenalty !== undefined ? { repetitionPenalty: prefs.repetitionPenalty } : {}),
  };
}

/** 执行期增量（GET ?since=N 的 running 响应；progressText=当前章全文 slice(since)） */
export interface NovelTaskProgressPayload {
  status: 'running';
  progressLen: number;
  progressText: string;
  done: number;
  chapterTotal: number;
  phase: 'assembling' | 'generating' | 'continuing' | 'polishing' | 'saving';
  chapterIndex: number;
}

/** 终态（done/failed/lost/expired；failed 也带 resultMessageIds=已完成章的入库 id） */
export interface NovelTaskTerminalPayload {
  status: 'done' | 'failed' | 'lost' | 'expired';
  error?: string;
  resultMessages?: number;
  resultMessageIds?: string[];
}

export type NovelTaskPoll = NovelTaskProgressPayload | NovelTaskTerminalPayload;

/**
 * 提交 novel-chapter 任务（POST /api/llm/tasks → 202 {taskId}）。
 * 同书互斥命中 → 409 GEN_BUSY：apiFetch 抛 ApiError{status:409, code:'conflict'}，
 * 调用方（useNovelTask）据 status 转槽 fail「该书已有生成任务进行中」。
 */
export async function submitNovelChapter(body: NovelChapterSubmitBody): Promise<string> {
  const r = await apiFetch<{ taskId: string }>('/api/llm/tasks', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!r.taskId) throw new Error('任务提交响应缺少 taskId'); // 防御：缺失时按提交失败处理，不进轮询
  return r.taskId;
}

/** 单次增量轮询（GET /api/llm/tasks/:id?since=N）：running 带增量切片；终态带 resultMessageIds。
 *  网络/服务抖动（非 2xx）抛错——轮询方静默重试下一拍。 */
export async function pollNovelProgress(taskId: string, since: number): Promise<NovelTaskPoll> {
  const j = await fetchJson(`/api/llm/tasks/${taskId}?since=${since}`);
  return j as unknown as NovelTaskPoll;
}

/** 终态取回（无 since 的幂等 GET）：done/failed 的 resultMessageIds（结果永久保留可复查） */
export async function fetchTaskResult(taskId: string): Promise<NovelTaskTerminalPayload> {
  const j = await fetchJson(`/api/llm/tasks/${taskId}`);
  return j as unknown as NovelTaskTerminalPayload;
}

/** 取消（POST /:id/cancel）：段间/章间生效——当前段跑完即停（D6），已入库章保留。
 *  非 2xx 抛 ApiError（404=任务已不存在；401 复用 apiFetch 的未授权处理）——调用方按需 catch。 */
export async function cancelTask(taskId: string): Promise<void> {
  await apiFetch(`/api/llm/tasks/${taskId}/cancel`, { method: 'POST' });
}
