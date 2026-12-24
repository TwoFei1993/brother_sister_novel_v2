// 评测主流程：默认离线跑固定案例并与基线比对；可选在线真实模型 / 外部文本输入
// 用法见 run-eval.sh；退出码：0 通过 / 1 基线或指标失配 / 2 检出退化产出 / 3 自测失败 / 4 配置错误
// 日志：logs/evaluation/<时间戳>-eval.log

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateText, DEFAULT_BANNED_WORDS, DEFAULT_MAX_QUADGRAM_DUP_RATE, DEFAULT_MAX_SENTENCE_REPEAT } from './metrics.mts';
import { EVAL_CASES, compareBaseline, type BaselineDiff, type EvalCase } from './cases.mts';
import { resolveProviderConfig, createProvider, type OnlineProvider } from './provider.mts';
import type { TextCriteria, TextEvaluation } from './metrics.mts';

export type CaseVerdict = 'pass' | 'fail' | 'degenerated';

export interface CaseReport {
  caseId: string;
  title: string;
  /** offline=固定样文 / online=真实模型 / input=外部文本文件 */
  source: 'offline' | 'online' | 'input';
  evaluation: TextEvaluation;
  baselineDiffs: BaselineDiff[];
  verdict: CaseVerdict;
}

export interface EvalSummary {
  mode: 'offline' | 'online' | 'input';
  total: number;
  passed: number;
  failed: number;
  degenerated: number;
  model?: string;
  onlineCallsUsed: number;
  exitCode: 0 | 1 | 2 | 3 | 4;
  configError?: string;
}

export interface CliArgs {
  selftest: boolean;
  json: boolean;
  online: boolean;
  inputFile?: string;
  caseId?: string;
}

export function parseArgs(argv: readonly string[]): CliArgs {
  const args: CliArgs = { selftest: false, json: false, online: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--selftest') args.selftest = true;
    else if (a === '--json') args.json = true;
    else if (a === '--online') args.online = true;
    else if (a === '--input' && i + 1 < argv.length) { i += 1; args.inputFile = argv[i]; }
    else if (a === '--case' && i + 1 < argv.length) { i += 1; args.caseId = argv[i]; }
    else throw new Error(`未知参数：${a}`);
  }
  if (args.inputFile && args.online) throw new Error('--input 与 --online 不能同时使用');
  return args;
}

/** 在线/外部输入共用的宽松判据：无情节关键词要求，禁词用默认表 */
export const INPUT_CRITERIA: TextCriteria = {
  minCjkChars: 50,
  maxQuadgramDupRate: DEFAULT_MAX_QUADGRAM_DUP_RATE,
  maxSentenceRepeat: DEFAULT_MAX_SENTENCE_REPEAT,
  bannedWords: [...DEFAULT_BANNED_WORDS],
};

export function verdictOf(evaluation: TextEvaluation, baselineDiffs: readonly BaselineDiff[]): CaseVerdict {
  if (baselineDiffs.length > 0) return 'fail';
  if (evaluation.degenerations.length > 0) return 'degenerated';
  if (!evaluation.passed) return 'fail';
  return 'pass';
}

export function runOfflineCases(cases: readonly EvalCase[]): CaseReport[] {
  return cases.map((c) => {
    const ev = evaluateText(c.offlineText, c.criteria);
    const diffs = compareBaseline(
      ev.passed, ev.chars.cjkChars, ev.repetition.quadgramDupRate,
      ev.missingKeywords, ev.bannedHits.length,
      ev.degenerations.map((d) => d.code), c.baseline,
    );
    return { caseId: c.id, title: c.title, source: 'offline' as const, evaluation: ev, baselineDiffs: diffs, verdict: diffs.length ? 'fail' as const : 'pass' as const };
  });
}

export async function runOnlineCases(
  cases: readonly EvalCase[], provider: OnlineProvider,
): Promise<{ reports: CaseReport[]; callsUsed: number }> {
  const reports: CaseReport[] = [];
  for (const c of cases) {
    if (provider.callsRemaining() <= 0) {
      reports.push(makeUnavailableReport(c, 'online', `调用额度已用尽（上限 ${provider.callsUsed()} 次已达成），剩余案例跳过真实调用`));
      continue;
    }
    const call = await provider.complete(c.prompt, c.criteria.maxCjkChars ?? 400);
    if (!call.ok || call.text === undefined) {
      reports.push(makeUnavailableReport(c, 'online', call.error ?? '在线调用失败'));
      continue;
    }
    reports.push(evaluateProducedText(c.id, c.title, 'online', call.text, {...INPUT_CRITERIA,...c.criteria}));
  }
  return { reports, callsUsed: provider.callsUsed() };
}

export function evaluateInputFile(text: string): CaseReport {
  return evaluateProducedText('input-file', '外部文本输入', 'input', text, INPUT_CRITERIA);
}

function evaluateProducedText(
  id: string, title: string, source: 'online' | 'input',
  text: string, criteria: TextCriteria,
): CaseReport {
  const ev = evaluateText(text, criteria);
  return { caseId: id, title, source, evaluation: ev, baselineDiffs: [], verdict: verdictOf(ev, []) };
}

function makeUnavailableReport(c: EvalCase, source: 'online' | 'input', reason: string): CaseReport {
  const ev = evaluateText('', { minCjkChars: Number.POSITIVE_INFINITY });
  return {
    caseId: c.id, title: c.title, source,
    evaluation: { ...ev, degenerations: [...ev.degenerations, { code: 'empty', detail: reason }] },
    baselineDiffs: [], verdict: 'fail',
  };
}

export function summarize(reports: readonly CaseReport[], mode: EvalSummary['mode'], onlineCallsUsed = 0, configError?: string): EvalSummary {
  const passed = reports.filter((r) => r.verdict === 'pass').length;
  const degenerated = reports.filter((r) => r.verdict === 'degenerated').length;
  const failed = reports.length - passed - degenerated;
  let exitCode: EvalSummary['exitCode'] = 0;
  if (configError) exitCode = 4;
  else if (degenerated > 0) exitCode = 2;
  else if (failed > 0) exitCode = 1;
  return { mode, total: reports.length, passed, failed, degenerated, onlineCallsUsed, exitCode, configError };
}

function fmtEvaluation(ev: TextEvaluation): string {
  const miss = ev.missingKeywords.length > 0 ? ev.missingKeywords.join('、') : '无';
  const banned = ev.bannedHits.length > 0 ? ev.bannedHits.map((h) => `${h.word}×${h.count}`).join('、') : '无';
  const degen = ev.degenerations.length > 0 ? ev.degenerations.map((d) => d.code).join('、') : '无';
  return `字数 ${ev.chars.cjkChars}(CJK)/${ev.chars.totalChars}(总) | 4-gram重复率 ${ev.repetition.quadgramDupRate} | 同句最多重复 ${ev.repetition.maxSentenceRepeat} | 缺关键词 ${miss} | 禁词 ${banned} | 退化 ${degen}`;
}

export function renderTextReport(reports: readonly CaseReport[], summary: EvalSummary): string {
  const lines: string[] = [];
  lines.push(`== 小说生成定量评测（模式：${summary.mode}） ==`);
  if (summary.mode === 'online') lines.push('模型 '+summary.model+' · 已调用 '+summary.onlineCallsUsed+' 次');
  for (const r of reports) {
    lines.push(`\n[${r.verdict.toUpperCase()}] ${r.caseId}（${r.title}，来源 ${r.source}）`);
    lines.push(`  ${fmtEvaluation(r.evaluation)}`);
    for (const d of r.baselineDiffs) lines.push(`  ✗ 基线失配：${d.message}`);
    if (r.verdict !== 'pass') {
      for (const d of r.evaluation.degenerations) lines.push(`  ⚠ 退化：${d.code} — ${d.detail}`);
    }
  }
  lines.push('\n== 汇总 ==');
  lines.push(`共 ${summary.total} 案例：通过 ${summary.passed} / 失败 ${summary.failed} / 退化 ${summary.degenerated}`);
  if (summary.configError) lines.push(`配置错误：${summary.configError}`);
  lines.push(`退出码 ${summary.exitCode}`);
  return lines.join('\n');
}

export function buildJsonReport(reports: readonly CaseReport[], summary: EvalSummary): string {
  return JSON.stringify({
    summary,
    cases: reports.map((r) => ({
      caseId: r.caseId, title: r.title, source: r.source, verdict: r.verdict,
      chars: r.evaluation.chars, repetition: r.evaluation.repetition,
      missingKeywords: r.evaluation.missingKeywords, bannedHits: r.evaluation.bannedHits,
      degenerations: r.evaluation.degenerations, baselineDiffs: r.baselineDiffs,
    })),
  }, null, 2);
}

const V3_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export async function main(): Promise<void> {
  let args: CliArgs;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[evaluation] 参数错误：${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 4;
    return;
  }

  if (args.caseId && !EVAL_CASES.some(c=>c.id===args.caseId)) {
    console.error('未找到指定案例'); process.exitCode=4; return;
  }

  mkdirSync(join(V3_ROOT, 'logs', 'evaluation'), { recursive: true });

  if (args.inputFile) {
    const text = readFileSync(args.inputFile, 'utf-8');
    const report = evaluateInputFile(text);
    const summary = summarize([report], 'input');
    finish([report], summary, args);
    return;
  }

  if (args.online) {
    const resolution = resolveProviderConfig(process.env);
    if (!resolution.ok || !resolution.config) {
      const summary = summarize([], 'online', 0, resolution.reason);
      finish([], summary, args);
      return;
    }
    const provider = createProvider(resolution.config);
    const selected = args.caseId ? EVAL_CASES.filter((c) => c.id === args.caseId) : [...EVAL_CASES];
    const { reports, callsUsed } = await runOnlineCases(selected, provider);
    const summary = {...summarize(reports, 'online', callsUsed), model:provider.model};
    finish(reports, summary, args);
    return;
  }

  const selected = args.caseId ? EVAL_CASES.filter((c) => c.id === args.caseId) : [...EVAL_CASES];
  const reports = runOfflineCases(selected);
  finish(reports, summarize(reports, 'offline'), args);
}

function finish(reports: readonly CaseReport[], summary: EvalSummary, args: CliArgs): void {
  const textReport = renderTextReport(reports, summary);
  console.log(textReport);
  if (args.json) console.log(buildJsonReport(reports, summary));
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '');
  writeFileSync(join(V3_ROOT, 'logs', 'evaluation', `${stamp}-eval.log`), `${textReport}\n`, 'utf-8');
  writeFileSync(join(V3_ROOT,'logs','evaluation',`${stamp}-${summary.mode}.json`),buildJsonReport(reports,summary),'utf8');
  process.exitCode = summary.exitCode;
}
