// 定量评测指标库（纯函数，无 IO、无依赖，保证同输入同输出）
// 指标：字数、n-gram/句子重复、情节关键词、禁词、退化检测
// 词表口径对照 scripts/quality-eval.mjs 的 AI_CLICHE 与 maxRepeat4Gram

export interface CharStats {
  /** 去除全部空白后的字符数 */
  totalChars: number;
  /** 中日韩表意文字数（小说正文主体） */
  cjkChars: number;
  /** ASCII 可见字符数 */
  asciiChars: number;
}

export interface RepetitionStats {
  /** 4-gram 重复率 = 1 - 唯一 gram 数 / gram 总数（正常正文通常 < 0.1，循环崩溃会趋近 1） */
  quadgramDupRate: number;
  /** 句子级重复率 = 1 - 唯一句数 / 句子总数 */
  sentenceDupRate: number;
  /** 同一句子出现的最大次数 */
  maxSentenceRepeat: number;
  /** 触发最大重复的那句（用于报告定位） */
  topSentence: string;
}

export interface KeywordHit {
  keyword: string;
  count: number;
}

export interface BannedHit {
  word: string;
  count: number;
}

export type DegenerationCode =
  | 'empty'
  | 'too_short'
  | 'too_long'
  | 'placeholder'
  | 'loop_repeat'
  | 'truncated_tail'
  | 'meta_leak';

export interface DegenerationFinding {
  code: DegenerationCode;
  detail: string;
}

export interface TextCriteria {
  /** 正文（CJK）字数下限；超出判 too_short */
  minCjkChars?: number;
  /** 正文（CJK）字数上限 */
  maxCjkChars?: number;
  /** 4-gram 重复率上限（默认 0.35） */
  maxQuadgramDupRate?: number;
  /** 同句最大重复次数上限（默认 3） */
  maxSentenceRepeat?: number;
  /** 情节关键词：必须全部出现 */
  requiredKeywords?: string[];
  /** 禁词：出现即违规 */
  bannedWords?: string[];
}

export interface TextEvaluation {
  chars: CharStats;
  repetition: RepetitionStats;
  requiredKeywordHits: KeywordHit[];
  /** 必须出现但缺失的情节关键词 */
  missingKeywords: string[];
  bannedHits: BannedHit[];
  degenerations: DegenerationFinding[];
  /** 综合结论：无退化且全部 criteria 满足 */
  passed: boolean;
}

export const DEFAULT_MAX_QUADGRAM_DUP_RATE = 0.35;
export const DEFAULT_MAX_SENTENCE_REPEAT = 3;
/** 绝对下限：任何少于该字数的产出直接判过短 */
export const ABS_MIN_CJK_CHARS = 20;

/** AI 腔/占位/元话语词表：默认禁词（可通过 criteria.bannedWords 覆盖扩展） */
export const DEFAULT_BANNED_WORDS: readonly string[] = [
  '空气仿佛凝固', '嘴角勾起', '眼底闪过', '瞳孔骤缩', '如遭雷击', '恍若隔世',
  '众所周知', '综上所述', '总而言之', '值得一提的是', '不难发现', '由此可见',
];

/** 占位与元话语特征：命中即判退化（模型没写正文，而是在谈论正文） */
const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /\bTODO\b/, /\bFIXME\b/, /\bXXX\b/,
  /【待补】/, /【占位】/, /【待填充】/, /\[待补\]/,
];

const META_LEAK_PATTERNS: readonly RegExp[] = [
  /作为一个AI/, /作为一个语言模型/, /我无法(?:直接|继续|生成)/,
  /AI语言模型/, /以下是我的(?:回答|输出)/, /以下为示例/,
];

export function countChars(text: string): CharStats {
  let cjk = 0;
  let ascii = 0;
  let total = 0;
  for (const ch of text.replace(/\s/g, '')) {
    total += 1;
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x4e00 && code <= 0x9fff) cjk += 1;
    else if (code >= 0x21 && code <= 0x7e) ascii += 1;
  }
  return { totalChars: total, cjkChars: cjk, asciiChars: ascii };
}

/** 按中英文句末标点与换行切句；空句丢弃 */
export function splitSentences(text: string): string[] {
  return text
    .split(/[。！？；!?\n]+/)
    .map((s) => s.replace(/\s/g, ''))
    .filter((s) => s.length > 0);
}

function quadgramDupRate(clean: string): number {
  const total = Math.max(0, clean.length - 3);
  if (total <= 0) return 0;
  const grams = new Map<string, number>();
  for (let i = 0; i + 4 <= clean.length; i++) {
    const g = clean.slice(i, i + 4);
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  let unique = 0;
  for (const n of grams.values()) if (n === 1) unique += 1;
  return round4((total - unique) / total);
}

export function repetitionStats(text: string): RepetitionStats {
  const clean = text.replace(/\s/g, '');
  const sentences = splitSentences(text);
  const counts = new Map<string, number>();
  let top = '';
  let topN = 0;
  for (const s of sentences) {
    const n = (counts.get(s) ?? 0) + 1;
    counts.set(s, n);
    if (n > topN) { topN = n; top = s; }
  }
  const uniqueSentences = counts.size;
  const sentenceDupRate = sentences.length === 0 ? 0 : round4(1 - uniqueSentences / sentences.length);
  return {
    quadgramDupRate: quadgramDupRate(clean),
    sentenceDupRate,
    maxSentenceRepeat: topN,
    topSentence: top.slice(0, 40),
  };
}

export function countOccurrences(text: string, needle: string): number {
  if (needle.length === 0) return 0;
  let n = 0;
  let idx = text.indexOf(needle);
  while (idx !== -1) { n += 1; idx = text.indexOf(needle, idx + needle.length); }
  return n;
}

function matchFirstPattern(text: string, patterns: readonly RegExp[]): string | null {
  for (const re of patterns) {
    const m = re.exec(text);
    if (m) return m[0];
  }
  return null;
}

function detectDegenerations(text: string, chars: CharStats, rep: RepetitionStats, criteria: TextCriteria): DegenerationFinding[] {
  const out: DegenerationFinding[] = [];
  if (chars.totalChars === 0) out.push({ code: 'empty', detail: '产出为空' });
  const minRequired = criteria.minCjkChars ?? ABS_MIN_CJK_CHARS;
  if (chars.cjkChars < minRequired) {
    out.push({ code: 'too_short', detail: `正文 ${chars.cjkChars} 字，低于下限 ${minRequired}` });
  }
  if (chars.totalChars > 0 && chars.cjkChars > (criteria.maxCjkChars ?? Number.POSITIVE_INFINITY)) {
    out.push({ code: 'too_long', detail: `正文 ${chars.cjkChars} 字，超过上限 ${criteria.maxCjkChars}` });
  }
  const placeholder = matchFirstPattern(text, PLACEHOLDER_PATTERNS);
  if (placeholder) out.push({ code: 'placeholder', detail: `命中占位标记：${placeholder}` });
  if (rep.maxSentenceRepeat >= 3 && rep.topSentence.length >= 6) {
    out.push({ code: 'loop_repeat', detail: `同一句重复 ${rep.maxSentenceRepeat} 次：「${rep.topSentence}…」` });
  }
  const tail = text.replace(/\s+$/, '').slice(-1);
  if (tail === ',' || tail === '，' || tail === ':' || tail === '：') {
    out.push({ code: 'truncated_tail', detail: `文本以悬挂标点「${tail}」结尾，疑似截断` });
  }
  const meta = matchFirstPattern(text, META_LEAK_PATTERNS);
  if (meta) out.push({ code: 'meta_leak', detail: `命中元话语：${meta}` });
  return out;
}

/** 对一段文本按 criteria 完整评测；passed=false 时可从明细定位违规项 */
export function evaluateText(text: string, criteria: TextCriteria): TextEvaluation {
  const chars = countChars(text);
  const repetition = repetitionStats(text);
  const requiredKeywordHits: KeywordHit[] = (criteria.requiredKeywords ?? []).map((k) => ({
    keyword: k, count: countOccurrences(text, k),
  }));
  const missingKeywords = requiredKeywordHits.filter((h) => h.count === 0).map((h) => h.keyword);
  const bannedHits: BannedHit[] = (criteria.bannedWords ?? DEFAULT_BANNED_WORDS)
    .map((w) => ({ word: w, count: countOccurrences(text, w) }))
    .filter((h) => h.count > 0);
  const degenerations = detectDegenerations(text, chars, repetition, criteria);

  const maxDup = criteria.maxQuadgramDupRate ?? DEFAULT_MAX_QUADGRAM_DUP_RATE;
  const maxRepeat = criteria.maxSentenceRepeat ?? DEFAULT_MAX_SENTENCE_REPEAT;
  const criteriaOk = missingKeywords.length === 0
    && bannedHits.length === 0
    && repetition.quadgramDupRate <= maxDup
    && repetition.maxSentenceRepeat <= maxRepeat;
  const passed = degenerations.length === 0 && criteriaOk;
  return { chars, repetition, requiredKeywordHits, missingKeywords, bannedHits, degenerations, passed };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
