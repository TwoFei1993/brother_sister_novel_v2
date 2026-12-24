// 评测工具自测：全部离线、不发任何真实网络请求（provider 用注入的 mock fetch）
// 由 run.mts 的 --selftest 触发；失败数 > 0 时主流程以退出码 3 结束

import {
  countChars, repetitionStats, countOccurrences, splitSentences,
  evaluateText, DEFAULT_BANNED_WORDS,
} from './metrics.mts';
import { EVAL_CASES, compareBaseline } from './cases.mts';
import {
  resolveProviderConfig, redact, createProvider,
  ONLINE_DISABLED_REASON, HARD_MAX_CALLS,
} from './provider.mts';
import type { FetchLike } from './provider.mts';
import { runOfflineCases, verdictOf, parseArgs, INPUT_CRITERIA } from './run.mts';
import type { TextEvaluation } from './metrics.mts';

let passed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean): void {
  if (cond) passed += 1;
  else failures.push(name);
}

function eq(name: string, actual: unknown, expected: unknown): void {
  const ok = actual === expected;
  if (ok) { passed += 1; return; }
  failures.push(`${name}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}

function codesOf(ev: TextEvaluation): string[] {
  return ev.degenerations.map((d) => d.code);
}

function testMetrics(): void {
  const chars = countChars('你好 world  \n');
  eq('countChars.cjk', chars.cjkChars, 2);
  eq('countChars.ascii', chars.asciiChars, 5);
  eq('countChars.total', chars.totalChars, 7);

  eq('countOccurrences 重叠计数', countOccurrences('aaaa', 'aa'), 2);
  eq('countOccurrences 空针', countOccurrences('abc', ''), 0);

  const loop = '同样的句子内容完整。同样的句子内容完整。同样的句子内容完整。这是另外一句完全不同的话。';
  const rep = repetitionStats(loop);
  eq('repetitionStats 同句重复', rep.maxSentenceRepeat, 3);
  check('repetitionStats 循环文本 4-gram 重复率高', rep.quadgramDupRate > 0.5);
  const normal = repetitionStats(splitSentences('春水初生，春林初盛。').join(''));
  check('repetitionStats 正常文本重复率低', normal.quadgramDupRate < 0.2);

  const empty = evaluateText('', { minCjkChars: 10 });
  check('退化 empty+too_short', codesOf(empty).includes('empty') && codesOf(empty).includes('too_short'));
  check('空文本 passed=false', empty.passed === false);

  const short = evaluateText('太短了。', { minCjkChars: 50 });
  check('退化 too_short', codesOf(short).includes('too_short'));

  const long = evaluateText('字'.repeat(300), { minCjkChars: 10, maxCjkChars: 100 });
  check('退化 too_long', codesOf(long).includes('too_long'));

  const placeholder = evaluateText('正文开头写了一段足够长的内容来撑过下限。'.repeat(3) + '【待补】', { minCjkChars: 10 });
  check('退化 placeholder', codesOf(placeholder).includes('placeholder'));

  const meta = evaluateText('作为一个AI，我无法继续。'.repeat(2) + '后面补足长度的正文内容。', { minCjkChars: 10 });
  check('退化 meta_leak', codesOf(meta).includes('meta_leak'));

  const truncated = evaluateText('很'.repeat(32) + '他推门而入，说：', { minCjkChars: 10 });
  eq('悬挂标点判截断（文本以冒号结尾）', codesOf(truncated).includes('truncated_tail'), true);

  const banned = evaluateText('他嘴角勾起，空气仿佛凝固。窗外的雨下得很密，街上行人稀少，灯火在积水里晃动成一片模糊的光斑，屋檐滴水敲打着石阶。', { minCjkChars: 10 });
  check('禁词命中≥2种', banned.bannedHits.length >= 2 && banned.passed === false);

  const missing = evaluateText('这一段没有任何指定情节关键词，只有寻常叙述，字数也足够长，用来验证缺失判定的正确性。', { minCjkChars: 10, requiredKeywords: ['玉佩'] });
  eq('情节关键词缺失', missing.missingKeywords.length, 1);

  const clean = evaluateText('沈知薇把玉佩递给兄长，转身走进雨里。她没有回头，也没有说话。', { minCjkChars: 10, requiredKeywords: ['玉佩'] });
  eq('干净文本 passed=true', clean.passed, true);
}

function testCases(): void {
  const diffsOk = compareBaseline(true, 260, 0.01, [], 0, [], { expect: 'pass' });
  eq('compareBaseline pass 全绿', diffsOk.length, 0);

  eq('compareBaseline 期望失败实际通过', compareBaseline(true, 260, 0.01, [], 0, [], { expect: 'fail' })[0]?.kind, 'expect_fail_but_passed');
  eq('compareBaseline 期望通过实际失败', compareBaseline(false, 260, 0.01, [], 0, [], { expect: 'pass' })[0]?.kind, 'expect_pass_but_failed');
  eq('compareBaseline 字数越界', compareBaseline(false, 999, 0.01, [], 0, [], { expect: 'fail', cjkChars: { min: 200, max: 300 } }).some((d) => d.kind === 'char_range'), true);
  eq('compareBaseline 缺期望退化码', compareBaseline(false, 260, 0.01, [], 0, ['empty'], { expect: 'fail', expectDegenerationCodes: ['loop_repeat'] }).some((d) => d.kind === 'degeneration_codes'), true);
  eq('compareBaseline 禁词种数不足', compareBaseline(false, 260, 0.01, [], 1, ['placeholder'], { expect: 'fail', minBannedHits: 3 }).some((d) => d.kind === 'banned_hits'), true);

  const reports = runOfflineCases(EVAL_CASES);
  eq('离线固定案例数量', reports.length, EVAL_CASES.length);
  check('离线固定案例全部与基线一致（全 pass）', reports.every((r) => r.verdict === 'pass'));
  const cleanReport = reports.find((r) => r.caseId === 'clean-narrative');
  check('clean-narrative 无退化', cleanReport !== undefined && cleanReport.evaluation.degenerations.length === 0);
  const aiReport = reports.find((r) => r.caseId === 'ai-flavored');
  check('ai-flavored 被判失败且禁词命中≥3', aiReport !== undefined && !aiReport.evaluation.passed && aiReport.evaluation.bannedHits.length >= 3);
}

async function testProvider(): Promise<void> {
  eq('provider 默认离线拒绝', resolveProviderConfig({}).ok, false);
  check('provider 拒绝理由=离线说明', (resolveProviderConfig({}).reason ?? '') === ONLINE_DISABLED_REASON);
  const half = resolveProviderConfig({ EVAL_ONLINE: '1', EVAL_API_BASE: 'https://x/v1' });
  check('provider 缺密钥被点名', half.ok === false && (half.reason ?? '').includes('EVAL_API_KEY'));

  const full = resolveProviderConfig({
    EVAL_ONLINE: '1', EVAL_API_BASE: 'https://x/v1/', EVAL_API_KEY: 'sk-test', EVAL_MODEL: 'm',
  });
  check('provider 配置齐全可通过', full.ok === true && full.config !== undefined);
  eq('provider baseUrl 去尾斜杠', full.config?.baseUrl, 'https://x/v1');
  eq('provider 默认限额 3', full.config?.maxCalls, 3);
  const clamped = resolveProviderConfig({ EVAL_ONLINE: '1', EVAL_API_BASE: 'b', EVAL_API_KEY: 'k', EVAL_MODEL: 'm', EVAL_MAX_CALLS: '99' });
  eq('provider 限额钳到硬上限', clamped.config?.maxCalls, HARD_MAX_CALLS);
  const invalid = resolveProviderConfig({ EVAL_ONLINE: '1', EVAL_API_BASE: 'b', EVAL_API_KEY: 'k', EVAL_MODEL: 'm', EVAL_MAX_CALLS: 'abc' });
  eq('provider 非法限额走默认', invalid.config?.maxCalls, 3);

  const key = 'sk-secret-123456';
  eq('redact 脱敏', redact(`bad token ${key} leaked`, [key]).includes(key), false);
  check('redact 短串跳过', redact('abc', ['abc']) === 'abc');

  let fetchCount = 0;
  const okFetch: FetchLike = async () => {
    fetchCount += 1;
    return new Response(JSON.stringify({ choices: [{ message: { content: '正文一段。' } }] }), { status: 200 });
  };
  const cfg = { baseUrl: 'https://x/v1', apiKey: key, model: 'm', maxCalls: 1, timeoutMs: 1000 };
  const p1 = createProvider(cfg, okFetch);
  const r1 = await p1.complete('写一段', 100);
  check('provider 成功路径返回正文', r1.ok === true && r1.text === '正文一段。');
  const r2 = await p1.complete('再写', 100);
  check('provider 超限拒绝且不再发请求', r2.ok === false && fetchCount === 1 && (r2.error ?? '').includes('上限'));

  const errKey = 'sk-leaky-98765';
  const errFetch: FetchLike = async () =>
    new Response(JSON.stringify({ error: { message: `invalid key ${errKey}` } }), { status: 401 });
  const p2 = createProvider({ baseUrl: 'https://x/v1', apiKey: errKey, model: 'm', maxCalls: 3, timeoutMs: 1000 }, errFetch);
  const r3 = await p2.complete('写一段', 100);
  check('provider HTTP 错误脱敏（不含密钥）', r3.ok === false && !(r3.error ?? '').includes(errKey));
}

function testRunner(): void {
  const ev = evaluateText('退化样例。退化样例。退化样例。退化样例。'.repeat(3), INPUT_CRITERIA);
  eq('verdictOf 有退化判 degenerated', verdictOf(ev, []), 'degenerated');
  eq('verdictOf 基线失配判 fail', verdictOf(ev, [{ kind: 'char_range', message: 'x' }]), 'fail');

  let threw = false;
  try {
    parseArgs(['--input', 'a.txt', '--online']);
  } catch { threw = true; }
  check('parseArgs 互斥校验', threw);

  eq('INPUT_CRITERIA 禁词走默认表', INPUT_CRITERIA.bannedWords?.length, DEFAULT_BANNED_WORDS.length);
}

export async function runSelftest(): Promise<number> {
  testMetrics();
  testCases();
  await testProvider();
  testRunner();
  console.log(`[selftest] 通过 ${passed} / 失败 ${failures.length}`);
  for (const f of failures) console.log(`  ✗ ${f}`);
  return failures.length;
}
