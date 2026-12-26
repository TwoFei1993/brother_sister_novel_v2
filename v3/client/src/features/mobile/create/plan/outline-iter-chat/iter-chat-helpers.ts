/**
 * 大纲迭代聊天的类型与纯函数（自 ../OutlineIterChat.tsx 拆出）：章节/会话行类型、失败提示常量、
 * 章节引用整理、后台重写结果槽的键名 / 清理 / 恢复扫描。不含 React 状态；会话/后台任务编排在 OutlineIterChat。
 */
import type { Message } from '@shared/message';

import { loadIterChat, saveIterChat } from '../../../../planner/iter-llm';
import type { IterChapterRef, IterChatLine } from '../../../../planner/iter-llm';

export type ChapterMsg = Message & { chapter: NonNullable<Message['chapter']> };

export type ChatLine = IterChatLine;

/** 大纲迭代生成失败的对话流提示（提交失败 / 轮询失败 / 挂载续跑失败共用） */
export const ITER_FAIL_NOTE = '⚠️ 助手暂时联系不上（网络/模型错误），稍后再试。';

/** 章节引用整理：章号 + 标题 + 当前激活版本摘要（截到 1200 字供目录理解，重写时用全文） */
export function toChapterRefs(chapters: readonly { msg: ChapterMsg }[]): IterChapterRef[] {
  return chapters.map(({ msg }) => ({
    index: msg.chapter!.index,
    title: msg.chapter!.title,
    excerpt: (msg.swipes[msg.swipeId]?.content ?? '').slice(0, 1200),
  }));
}

/** 章节重写的后台任务槽（按书 + 章号分：结果 key 带作品 id，重载后只有本书消费得到） */
export function rewriteSlot(workId: string, chapterIdx: number): string {
  return `outline-rewrite-${workId}-${chapterIdx}`;
}

/** 重写登记键前缀（挂载恢复按它扫描）；完整键 = 前缀 + 章号 */
const APPLY_PREFIX = (workId: string): string => `v3-outline-rewrite-apply-${workId}-`;

/** 重写登记键：提交时写入（meta 持久化 brief/model），挂载恢复据此找到该章的重写结果槽 */
export function rewriteApplyKey(workId: string, chapterIdx: number): string {
  return `${APPLY_PREFIX(workId)}${chapterIdx}`;
}

/**
 * 清掉某章重写结果槽、任务键与登记键（应用后 / 挂载消费后调用）。
 * 不清的话，切到别的分区再切回来（组件重新挂载）时挂载逻辑会读到残留结果再应用一遍——
 * 同一章多出一个内容相同的新版本，onDone 调两次。
 */
export function clearRewriteResult(workId: string, chapterIdx: number): void {
  const slot = rewriteSlot(workId, chapterIdx);
  localStorage.removeItem(`v3-bg-result-${slot}`);
  localStorage.removeItem(`v3-bg-task-${slot}`);
  localStorage.removeItem(rewriteApplyKey(workId, chapterIdx));
}

/**
 * 扫描本书遗留的后台重写（挂载恢复用）：登记 key 形如 rewriteApplyKey(workId, 章号)，
 * 取到结果的即清掉结果 / 任务 / 登记 key 并回调应用；没有结果的留待轮询链续跑。
 * 返回仍在途的章号。倒序扫描（边扫边删 key 不影响未访问的下标），回调在扫描中途执行。
 */
export function consumePendingRewrites(workId: string, apply: (chapterIdx: number, text: string) => void): number[] {
  const pending: number[] = [];
  const prefix = APPLY_PREFIX(workId);
  for (let i = localStorage.length - 1; i >= 0; i -= 1) {
    const k = localStorage.key(i);
    if (!k?.startsWith(prefix)) continue;
    const chapterIdx = Number(k.slice(prefix.length));
    const resultText = localStorage.getItem(`v3-bg-result-${rewriteSlot(workId, chapterIdx)}`);
    if (!resultText) {
      pending.push(chapterIdx);
      continue;
    }
    clearRewriteResult(workId, chapterIdx);
    apply(chapterIdx, resultText);
  }
  return pending;
}

/**
 * 已卸载实例的追加（提交请求在途时切走：提交失败了也要留个交代）。以存储里的最新会话为基准追加，
 * 不碰任何实例的内存状态——此刻挂载着的可能是别的实例，拿旧快照整段落盘会盖掉它之后的对话。
 */
export function appendStoredTurns(workId: string, lines: ChatLine[]): void {
  const stored = loadIterChat(workId);
  saveIterChat(workId, { ...stored, history: [...stored.history, ...lines] });
}
