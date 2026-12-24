/**
 * 生成流章号与计划（自 shared/src/hooks/generation-flow.ts 拆出）：
 * - nextChapterIndex / remainingChapters：章号推算
 * - BATCH_CHUNK_SIZE / BatchProgress / batchProgressText：⚡连写批量与进度文案
 * - OUTLINE_DIRECTIVE / outlineRunPlan：📖按大纲生成的固定指令与计划
 */
import type { Message } from '@shared/message';

/** 下一章号：现有最大 chapter.index + 1；无章节消息则 1 */
export function nextChapterIndex(messages: Message[]): number {
  return messages.reduce((mx, m) => Math.max(mx, m.chapter?.index ?? 0), 0) + 1;
}

/** 连写剩余章数：目标章数 − 已写到的最大章号（负数归零；断号章节由下一轮补齐语义自然衔接） */
export function remainingChapters(messages: Message[], targetCount: number): number {
  return Math.max(0, targetCount - (nextChapterIndex(messages) - 1));
}

/** 每次 ⚡连写 的章数：深度测试实测长批次（10+ 章连续）第 6 章起出现重复循环退化，
 *  短批次控风险；仍受目标章节数上界约束（写到 target 即停） */
export const BATCH_CHUNK_SIZE = 3;

/** 批量生成进度（null = 空闲）：done=已完成章数（chunk 语义=已写到的最大章号），total=目标章数 */
export interface BatchProgress {
  done: number;
  total: number;
  /** chunk=⚡连写（缺省）；outline=📖按大纲 */
  mode?: 'chunk' | 'outline';
}

/** 批量进度文案（⏹ 停止按钮消费；大纲模式带「按大纲」前缀与连写区分） */
export function batchProgressText(b: BatchProgress): string {
  return b.mode === 'outline' ? `按大纲 ${b.done}/${b.total}` : `${b.done}/${b.total}`;
}

/** 📖按大纲生成的固定指令：本章要点由 scanAndAssemble 的 chapterOutlineDirective 按章号自动注入 */
export const OUTLINE_DIRECTIVE = '按本章大纲写';

/**
 * 📖按大纲生成计划（反馈⑤）：从「下一章」起写到 chapterOutlines 覆盖的最大章号
 * （区别于 desiredChapterCount——大纲写完即停，不凑目标章数）。
 * 无大纲（空/缺省）或下一章已超过最大章号（大纲覆盖完）→ null（无可写）。
 */
export function outlineRunPlan(
  messages: Message[],
  outlines: readonly { index: number }[] | undefined,
): { start: number; end: number; total: number } | null {
  const maxIndex = outlines?.reduce((mx, o) => Math.max(mx, o.index), 0) ?? 0;
  if (maxIndex <= 0) return null;
  const start = nextChapterIndex(messages);
  if (start > maxIndex) return null;
  return { start, end: maxIndex, total: maxIndex - start + 1 };
}
