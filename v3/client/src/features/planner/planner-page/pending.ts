/**
 * 向导 bg 任务的提交上下文持久化（localStorage）。
 * 页面卸载/重挂后 onDone 回调靠它找回「这次结果属于哪个会话」——ref 方案会丢结果。
 * 纯函数与常量；从 ../PlannerPage.tsx 拆出（原文件超 300 行）。
 */

/** 向导 bg 任务的提交上下文（持久化 localStorage——跨页面卸载/重挂恢复，ref 方案会丢结果） */
export const PENDING_KEY = 'planner-pending-active';

export interface PlannerPendingCtx {
  sessionId: string;
  messages: Array<{ role: string; content: string }>;
  retried: boolean;
  draft: string;
  fromInput: boolean;
}

export function readPending(): PlannerPendingCtx | null {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as PlannerPendingCtx | null;
  } catch {
    return null;
  }
}

export function clearPending(): void {
  localStorage.removeItem(PENDING_KEY);
}
