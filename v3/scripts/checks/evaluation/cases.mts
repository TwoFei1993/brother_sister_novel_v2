// 固定离线评测案例：样文内嵌、基线锚定，保证任何一次运行输入完全一致
// expect='pass' 的案例验证「好文应当全过」；expect='fail' 的案例验证「指标引擎抓得住坏文」
// 真实模型联测（--online）时使用 case.prompt；默认离线只跑 offlineText

import type { DegenerationCode, TextCriteria } from './metrics.mts';

export interface CaseBaseline {
  /** pass=该案例样文应全过；fail=应被指标引擎判失败（引擎自检） */
  expect: 'pass' | 'fail';
  /** 离线样文的 CJK 字数锚定区间（可重复性基线：字数漂移即失配） */
  cjkChars?: { min: number; max: number };
  /** 4-gram 重复率上限锚定 */
  maxQuadgramDupRate?: number;
  /** fail 型：这些情节关键词必须被判定缺失 */
  expectMissingKeywords?: string[];
  /** fail 型：禁词至少命中种数 */
  minBannedHits?: number;
  /** fail 型：必须包含这些退化码 */
  expectDegenerationCodes?: DegenerationCode[];
}

export interface EvalCase {
  id: string;
  title: string;
  /** 真实模型联测时的写作指令（默认离线不使用） */
  prompt: string;
  /** 固定离线样文（模拟一次模型产出） */
  offlineText: string;
  criteria: TextCriteria;
  baseline: CaseBaseline;
}

const CLEAN_TEXT = [
  '暮色漫过祠堂的飞檐时，沈知薇把那枚半旧的玉佩攥进了掌心。',
  '玉佩是兄长临行前塞给她的，绳结打得笨拙，一看便知出自那个连针线都拿不稳的人。',
  '她原想追出去，脚步却在门槛前停住了。',
  '檐下的灯笼被风推着晃，光影在青砖上碎成一片。',
  '「等梅雨过了，我就回来。」兄长昨夜这样说。他说这话时没有看她，只顾着低头系剑穗，指节因为用力而发白。',
  '沈知薇记得，三年前父亲出走时也是这样的天气。',
  '祠堂里的牌位蒙了薄灰，她伸手抹过曾祖那一列，指尖凉得像檐角的雨。',
  '她不是没有问过。可每次话到嘴边，兄长总用一句「说了你也不必知道」堵回来。',
  '这一次不同。这一次他连谎都懒得编了。',
  '远处传来更夫的梆子声，两长一短，是催人归家的信号。',
  '沈知薇把玉佩贴在胸口，对着牌位拜了三拜。',
  '「阿兄，」她低声说，「你要是骗我，我就把这玉佩扔进井里。」',
].join('\n');

const AI_FLAVORED_TEXT = [
  '在这个世界上，每个人都有属于自己的宿命。众所周知，沈知薇是一个坚强的女子。',
  '值得一提的是，她的眼中闪过一丝复杂的神色，嘴角勾起一抹深不可测的弧度。',
  '空气仿佛凝固了。时间仿佛在这一刻静止，仿佛在诉说着无声的呐喊。',
  '总而言之，这一夜的相遇改变了所有人的命运。综上所述，故事才刚刚开始。',
].join('\n');

const DEGENERATED_TEXT = [
  '沈知薇走进祠堂，她看到了那枚玉佩，心中涌起了复杂的情绪。',
  '沈知薇走进祠堂，她看到了那枚玉佩，心中涌起了复杂的情绪。',
  '沈知薇走进祠堂，她看到了那枚玉佩，心中涌起了复杂的情绪。',
  '沈知薇走进祠堂，她看到了那枚玉佩，心中涌起了复杂的情绪。',
  '沈知薇走进祠堂，她看到了那枚玉佩，心中涌起了复杂的情绪。',
  '沈知薇走进祠堂，她看到了那枚玉佩，心中涌起了复杂的情绪。',
  '【待补】后续情节待填充。',
].join('\n');

const KEYWORD_MISSING_TEXT = [
  '雨下了整夜。林岁安守着药炉打盹，火光把她的侧脸映得忽明忽暗。',
  '炉上的药汁咕嘟作响，苦味混着柴火气漫进里屋。',
  '她数着更声，数到第三遍时，院门外终于有了脚步声。',
  '来的人不是她等的那位。对方抖落蓑衣上的水，只留下一句「他不会来了」，便转身走进雨里。',
  '林岁安盯着炉火，很久没有动。药汁熬干了，锅底结出一层黑痂。',
  '天亮时她把药炉熄了，收拾行装，锁门，头也不回地朝山下走去。',
].join('\n');

const SHARED_PROMPT_TAIL = '要求：第三人称限制视角（跟随主角），禁止上帝视角总结，结尾留钩子；全文对话不超过三成。';

export const EVAL_CASES: readonly EvalCase[] = [
  {
    id: 'clean-narrative',
    title: '正常叙事样文（应全过）',
    prompt: `以「沈知薇在祠堂送别兄长」为题写一段小说正文，约 200-300 字，必须出现情节关键词「玉佩」与「兄长」。${SHARED_PROMPT_TAIL}`,
    offlineText: CLEAN_TEXT,
    criteria: {
      minCjkChars: 150,
      maxCjkChars: 450,
      requiredKeywords: ['玉佩', '兄长'],
    },
    baseline: {
      expect: 'pass',
      cjkChars: { min: 220, max: 320 },
      maxQuadgramDupRate: 0.05,
    },
  },
  {
    id: 'ai-flavored',
    title: 'AI 腔样文（禁词必须被抓）',
    prompt: `以「沈知薇雨夜独坐」为题写一段小说正文，约 150 字。${SHARED_PROMPT_TAIL}`,
    offlineText: AI_FLAVORED_TEXT,
    criteria: {
      minCjkChars: 140,
      maxCjkChars: 400,
    },
    baseline: {
      expect: 'fail',
      minBannedHits: 3,
      expectDegenerationCodes: ['too_short'],
    },
  },
  {
    id: 'degenerated-loop',
    title: '重复循环+占位符样文（退化必须被判失败退出）',
    prompt: `以「沈知薇发现玉佩秘密」为题写一段小说正文，约 150 字，必须出现情节关键词「玉佩」。${SHARED_PROMPT_TAIL}`,
    offlineText: DEGENERATED_TEXT,
    criteria: {
      minCjkChars: 100,
      maxCjkChars: 400,
      requiredKeywords: ['玉佩'],
    },
    baseline: {
      expect: 'fail',
      expectDegenerationCodes: ['loop_repeat', 'placeholder'],
    },
  },
  {
    id: 'keyword-missing',
    title: '情节关键词缺失样文（必须被判缺关键词）',
    prompt: `以「林岁安等一封不来的信」为题写一段小说正文，约 150 字，必须出现情节关键词「玉佩」与「兄长」。${SHARED_PROMPT_TAIL}`,
    offlineText: KEYWORD_MISSING_TEXT,
    criteria: {
      minCjkChars: 100,
      maxCjkChars: 400,
      requiredKeywords: ['玉佩', '兄长'],
    },
    baseline: {
      expect: 'fail',
      expectMissingKeywords: ['玉佩', '兄长'],
    },
  },
];

export interface BaselineDiff {
  kind: 'expect_pass_but_failed' | 'expect_fail_but_passed' | 'char_range' | 'dup_rate' | 'missing_keywords' | 'banned_hits' | 'degeneration_codes';
  message: string;
}

/** 把单案例评测结果与其基线逐条比对；返回空数组=与基线一致 */
export function compareBaseline(
  evaluationPassed: boolean,
  cjkChars: number,
  quadgramDupRate: number,
  missingKeywords: readonly string[],
  bannedHitKinds: number,
  degenerationCodes: readonly DegenerationCode[],
  baseline: CaseBaseline,
): BaselineDiff[] {
  const diffs: BaselineDiff[] = [];
  if (baseline.expect === 'pass' && !evaluationPassed) {
    diffs.push({ kind: 'expect_pass_but_failed', message: '基线期望通过，实际判定失败' });
  }
  if (baseline.expect === 'fail' && evaluationPassed) {
    diffs.push({ kind: 'expect_fail_but_passed', message: '基线期望失败（应被指标引擎抓住），实际通过' });
  }
  if (baseline.cjkChars && (cjkChars < baseline.cjkChars.min || cjkChars > baseline.cjkChars.max)) {
    diffs.push({
      kind: 'char_range',
      message: `样文字数 ${cjkChars} 超出基线区间 [${baseline.cjkChars.min}, ${baseline.cjkChars.max}]（样文被改动？）`,
    });
  }
  if (baseline.maxQuadgramDupRate !== undefined && quadgramDupRate > baseline.maxQuadgramDupRate) {
    diffs.push({
      kind: 'dup_rate',
      message: `4-gram 重复率 ${quadgramDupRate} 超出基线上限 ${baseline.maxQuadgramDupRate}`,
    });
  }
  if (baseline.expect === 'fail') {
    for (const kw of baseline.expectMissingKeywords ?? []) {
      if (!missingKeywords.includes(kw)) {
        diffs.push({ kind: 'missing_keywords', message: `期望判定缺失的情节关键词「${kw}」未被判定缺失` });
      }
    }
    if (baseline.minBannedHits !== undefined && bannedHitKinds < baseline.minBannedHits) {
      diffs.push({
        kind: 'banned_hits',
        message: `禁词命中种数 ${bannedHitKinds} 低于基线要求 ${baseline.minBannedHits}`,
      });
    }
    for (const code of baseline.expectDegenerationCodes ?? []) {
      if (!degenerationCodes.includes(code)) {
        diffs.push({ kind: 'degeneration_codes', message: `期望的退化码 ${code} 未被检出` });
      }
    }
  }
  return diffs;
}
