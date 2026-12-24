/**
 * 向导会话的标题补全：首条用户消息发出后自动生成一次标题（之后不再改）。
 * 纯函数；从 ../PlannerPage.tsx 拆出（原文件超 300 行）。
 */
import { titleOf, type PlannerSession } from '../sessions';

/** 会话标题：首条用户消息后自动生成（一次） */
export function ensureTitle(s: PlannerSession): PlannerSession {
  if (s.title !== '新对话') return s;
  return { ...s, title: titleOf(s.turns) };
}
