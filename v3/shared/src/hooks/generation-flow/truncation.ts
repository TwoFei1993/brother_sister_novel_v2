/**
 * 生成流截断判据与续写（自 shared/src/hooks/generation-flow.ts 拆出，§9.2 继续语义）：
 * - looksTruncated：续写触发的单一真相
 * - isReplayedContinuation / isChapterRestart：续写轮重放检测 / 重新开章检测
 * - withPartialInHistory：续写轮 grounding（半章原文进历史）
 * - buildContinueDirective：「继续」指令（半成品尾部作衔接锚点）
 */
import { randomUUIDSafe, type Message } from '@shared/message';

import { isTruncatedText } from '../../lib/truncation';

/** Gemini 返回大写 MAX_TOKENS，兼容通道也可能使用小写。 */
export function hitOutputLimit(finish: string | null | undefined): boolean {
  const reason = finish?.toLowerCase();
  return reason === 'length' || reason === 'max_tokens';
}

/**
 * 截断判据（续写触发的单一真相）：
 * 1) finish_reason='length'/'max_tokens' —— 上游明示腰斩，决定性；
 * 2) finish 帧缺失（null，流异常断开的典型形态）且启发式/字数任一命中：
 *    - isTruncatedText：结尾无句末标点的连续叙述；
 *    - 字数 < 目标×0.7：覆盖「截断恰好落在句号边界」的启发式盲区（启发式对此漏检）。
 * finish='stop' 时尊重模型（可能作者指令就是短章），不做字数推断。
 */
export function looksTruncated(finish: string | null, content: string, targetWords: number): boolean {
  if (hitOutputLimit(finish)) return true;
  if (finish?.toLowerCase() === 'stop') return false;
  if (isTruncatedText(content)) return true;
  return typeof content === 'string' && content.length > 0 && content.length < targetWords * 0.7;
}

/**
 * 续写轮重放检测（e2e 深度测试抓出）：looksTruncated 的字数兜底对「上游每轮从头重放全文」的
 * 短输出流会误判截断并循环 MAX_TRUNCATE_ROUNDS 轮——每轮 content = partial + 全文重放，
 * 内容重复膨胀多倍入库（mock 流实测 6 遍重复）。判据：新增片段无实质增长，或新增尾部
 * 大段文字在已有内容中出现（复述而非续写）。
 */
export function isReplayedContinuation(partial: string, next: string): boolean {
  const added = next.length > partial.length ? next.slice(partial.length) : '';
  if (added.trim().length < 8) return true; // 空转轮（微增≈无产出；阈值压到 8 字防误伤合法短补全）
  const probe = added.trim().slice(-60); // 新增尾段探针：复述而非续写的决定性形态
  return partial.includes(probe);
}

/** 续写新增段以章标题行开头 = 模型重新开章（用户反馈③：已写半章 + 模型重新输出标题
 *  从开头另写，拼接后一章两个开头）。捕获形态：`# 第N章 …` / `第N章 …`（冒号/间隔号/
 *  空白分隔均可）。正常续写绝不会以章标题开头，该信号误报率趋近于零。 */
const RESTART_TITLE_RE = /^#?\s*第\s*\d+\s*章\s*[:：·\s]/;

export function isChapterRestart(added: string): boolean {
  return RESTART_TITLE_RE.test(added.trimStart());
}

/**
 * 续写轮 grounding（用户反馈③根因修复）：半章原文以伪 assistant 消息进历史——
 * 此前续写轮上下文只有指令里带的 200 字尾部锚点，模型不知道本章已写了什么，
 * 叠加末尾「输出章标题」类残留指令就会被带偏而重新开章。伪消息不带 chapter 元数据
 * （nextChapterIndex 不受影响、不入库），仅进本轮提示词历史。
 */
export function withPartialInHistory(messages: readonly Message[], partial: string): Message[] {
  if (!partial || !partial.trim()) return [...messages];
  return [
    ...messages,
    {
      id: `partial-${randomUUIDSafe()}`,
      role: 'assistant',
      name: '小说家',
      content: partial,
      createdAt: Date.now(),
      swipes: [],
      swipeId: 0,
      extra: {},
    },
  ];
}

/** 「继续」指令：以半成品尾部 200 字作衔接锚点（§9.2 重组上下文再发起，非续传） */
const CONTINUE_TAIL_CHARS = 200;

export function buildContinueDirective(partial: string): string {
  const tail = partial.trimEnd().slice(-CONTINUE_TAIL_CHARS);
  return `接着写完这一章：从下面已写内容的结尾自然续写，保持行文连贯；不要重复已有文字，不要重新开始本章，不要输出章节标题：\n\n…${tail}`;
}
