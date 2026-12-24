/**
 * LLM 兜底抽取 · 兜底启发式与 token 估算（从 lib/outline/llm.ts 拆出）
 * 规则抽取结果是否贫瘠到值得调 LLM 的判定，以及展板变体条目头探测、token 消耗粗估。
 */

/**
 * 是否应兜底到 LLM：
 * 1) 规则抽取 0 条目 && 文本 >500 字（散文式文档，正则无从下手）；
 * 2) 展板路径：条目数 <3 && 文本含 ≥3 个「序号+分隔符+｜」疑似条目头（展板变体格式）。
 * 规则成功（≥3 条）或文本过短时不兜底（规则优先原则）。
 */
export function shouldFallbackToLLM(
  ruleCount: number,
  textLength: number,
  suspectHeads = 0,
  /** 普通大纲路径的背景抽取是否成功（真实文档实测：有人物无背景=规则结果贫瘠，也应兜底） */
  backgroundOk = true,
): boolean {
  if (ruleCount === 0 && textLength > 500) return true;
  if (textLength > 500 && !backgroundOk) return true; // 有人物但背景缺失：规则结果贫瘠
  return ruleCount < 3 && suspectHeads >= 3;
}

/** 疑似展板条目头统计：行首序号 + 分隔符，且行内含「｜」（比 ENTRY_LINE 宽松的变体探测） */
export function countSuspectEntryHeads(text: string): number {
  let count = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const m = /^(?:\d{1,3}|[一二三四五六七八九十]{1,3})\s*[.、．)）]\s*(.+)$/.exec(line);
    if (m && (m[1]?.length ?? 0) <= 40 && /[｜|]/.test(m[1] ?? '')) count += 1;
  }
  return count;
}

/** token 消耗粗估（千 token）：中文约 1 字 ≈ 0.5-1 token，向上取整供 UI 提示 */
export function estimateTokenKilo(textLength: number): number {
  return Math.max(1, Math.round(textLength / 1000));
}
