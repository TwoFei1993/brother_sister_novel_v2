/**
 * serial-twenty：独立 20 章离线真实生成编排测试（fixture 与 memory-recovery.test.ts 同源隔离模式）。
 * 模拟上游按脚本序列应答，跑完整 orchestrateNovelChapters 20 章连续编排链（无 semanticReview/润色）：
 * - 第 12 章记忆抽取注入一次故障（401，全链唯一故障）：验证第 15 章抽取补读故障窗口（10..15）、
 *   第 18 章不再重读已快照章节、快照序列 [3,6,9,15,18]、章节顺序与用量计量。
 * - 改写第 5 章后：指纹级联失效边界（仅第 3 章快照存活）、手工伏笔与期限保护、
 *   补抽提示词不得混入旧状态（失效快照链的人物状态不得出现）。
 */
import { expect, it } from 'vitest';
import type { NovelSettings } from '@shared/work';
import {
  calls,
  mkWork,
  mockUpstream,
  PREFS,
  readMessages,
  runOrchestrate,
  seedMessages,
  seedWork,
  WID,
} from './novel-fixture';
import { memoryView } from '../services/novel-gen/steps/history';
import { extractAndStoreMemoryServer } from '../services/novel-gen/finalize';
import { readWork } from '../routes/works/works';
import { usageSummary } from '../services/usage';

type Fore = NonNullable<NovelSettings['foreshadows']>[number];

/** 作者手工维护的伏笔：一条带回收期限（埋于第4章），一条埋于第13章（改写第5章时不得越界泄露） */
const MANUAL: Fore[] = [
  { id: 'manual-7', desc: '手工线索：哥哥的旧信', plantedAt: 4, dueAt: 10 },
  { id: 'manual-8', desc: '手工线索：妹妹身世的信物', plantedAt: 13 },
];

function extract(index: number): { json: string } {
  return { json: JSON.stringify({ characterState: '人物状态' + index, event: '事件' + index, foreshadows: [] }) };
}
const marker = (n: number): string => '渡口标记【' + n + '】';
function body(n: number): string {
  return marker(n) + Array.from({ length: 1890 }, (_, i) => (i % 17 === 0 ? '，' : String.fromCharCode(0x4e00 + n * 7 + i))).join('') + '。';
}

interface Entry {
  sse?: { text: string; finish?: string };
  json?: string;
  status?: number;
}

/** 20 章上游脚本：每 3 章后一次记忆抽取（3/6/9/12/15/18）；第 12 章抽取注入 401 故障 */
function twentyScript(): Entry[] {
  return Array.from({ length: 20 }, (_, i): Entry[] => {
    const n = i + 1;
    const prose: Entry = { sse: { text: body(n), finish: 'stop' } };
    return n % 3 ? [prose] : [prose, n === 12 ? { status: 401 } : extract(n)];
  }).flat();
}

/** 跑完整 20 章编排（book 已带手工伏笔），返回编排结果供逐项断言 */
async function runTwenty(): Promise<Awaited<ReturnType<typeof runOrchestrate>>> {
  await seedWork(mkWork({ foreshadows: MANUAL }));
  mockUpstream(twentyScript());
  const result = await runOrchestrate({ chapters: 20, prefs: { ...PREFS, maxContext: 200000 } });
  expect(result.failed).toBeUndefined();
  expect(result.done).toBe(20);
  expect(result.messageIds).toHaveLength(20);
  return result;
}

it('二十章连续生成：第12章记忆故障后第15章补读故障窗口，顺序、快照、用量全部到位', async () => {
  const result = await runTwenty();
  expect(result.done).toBe(20);
  // 20 次正文 + 6 次抽取调用（第 12 章失败那次也占一次调用，且不自动重试）
  expect(calls).toHaveLength(26);
  const messages = await readMessages();
  // 章节顺序：1..20 严格递增，消息 id 唯一，全部通过本地校审
  expect(messages.map((m) => m.chapter?.index)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  expect(new Set(messages.map((m) => m.id)).size).toBe(20);
  expect(messages.every((m) => m.swipes[m.swipeId]?.review?.status === 'checked')).toBe(true);
  const work = await readWork(WID);
  // 快照序列：3/6/9/15/18——第 12 章故障无快照，第 15 章补上后链条恢复每 3 章节奏
  expect(work.memoryHistory?.map((s) => s.chapter)).toEqual([3, 6, 9, 15, 18]);
  expect(work.settings.characterState).toBe('人物状态18');
  // 手工伏笔穿过全部 5 个有效抽取点，id 与回收期限原样保留
  expect(work.settings.foreshadows).toEqual(MANUAL);
  expect((await usageSummary()).find((r) => r.unit === 'passed')?.quantity).toBe(20);
  // 故障点读取窗口：第 12 章抽取请求确已按快照 9 之后发出（10..12），仅应答失败
  const atFailure = JSON.stringify(calls[15]?.messages);
  for (let i = 10; i <= 12; i++) expect(atFailure).toContain(marker(i));
  // 补读：第 15 章抽取从最后有效快照 9 之后重读故障窗口 10..15
  const refill = JSON.stringify(calls[19]?.messages);
  for (let i = 10; i <= 15; i++) expect(refill).toContain(marker(i));
  expect(refill).not.toContain(marker(9));
  expect(refill).not.toContain(marker(3));
  // 故障未留残迹：失效的第 12 章状态不得混入补读提示词
  expect(refill).toContain('人物状态9');
  expect(refill).not.toContain('人物状态12');
  // 第 18 章抽取只读 16..18：补读成功后不重复消费已快照章节
  const tail = JSON.stringify(calls[23]?.messages);
  for (let i = 16; i <= 18; i++) expect(tail).toContain(marker(i));
  expect(tail).not.toContain(marker(15));
  // 旧状态不混入：第 18 章抽取的【原人物状态】已是 15 章状态，而非故障前遗留的 9 章状态
  expect(tail).toContain('人物状态15');
  expect(tail).not.toContain('人物状态9');
}, 90000);

it('改写第5章后：快照级联失效边界清晰，手工伏笔与期限保留，补抽不混入旧状态', async () => {
  await runTwenty();
  const work = await readWork(WID);
  const rows = await readMessages();
  // 作者改写第 5 章（仅正文变化 → 第 5 章起指纹级联失效）
  const rewritten = rows.map((m) =>
    m.chapter?.index === 5 ? { ...m, content: '改写后的第五章：哥哥在渡口烧掉了旧信。' } : m,
  );
  await seedMessages(rewritten);
  // 失效边界（实时视图）：仅第 3 章快照存活；人物状态回滚到第 3 章快照，不残留旧链末端的 18 章状态
  const live = memoryView(work, rewritten);
  expect(live.memoryHistory?.map((s) => s.chapter)).toEqual([3]);
  expect(live.settings.characterState).toBe('人物状态3');
  expect(live.settings.foreshadows?.map((f) => f.id)).toEqual(['manual-7', 'manual-8']);
  // 生成边界（before=5）：改写第 5 章时只见第 3 章快照与埋设早于第 5 章的手工伏笔
  const at5 = memoryView(work, rewritten, 5);
  expect(at5.memoryHistory?.map((s) => s.chapter)).toEqual([3]);
  expect(at5.settings.foreshadows?.map((f) => f.id)).toEqual(['manual-7']);
  // 补抽第 9 章（第 9 章现稿为抽取对象）
  mockUpstream([extract(9)]);
  await extractAndStoreMemoryServer(WID, rewritten.find((m) => m.chapter?.index === 9)?.content ?? '', 9, PREFS);
  const saved = await readWork(WID);
  // 依赖旧第 5 章的快照（6/9/15/18）全部失效剔除，新链仅存 [3,9]
  expect(saved.memoryHistory?.map((s) => s.chapter)).toEqual([3, 9]);
  expect(saved.settings.characterState).toBe('人物状态9');
  // 手工伏笔与 dueAt 期限穿过补抽，自动抽取不覆盖作者维护项
  expect(saved.settings.foreshadows).toEqual(MANUAL);
  // 补抽提示词按第 3 章后补读 4..9：旧链快照章与后续章均不进窗口
  const prompt = JSON.stringify(calls[0]?.messages);
  for (const i of [4, 6, 7, 8, 9]) expect(prompt).toContain(marker(i));
  // 改写后的第 5 章以新稿进入补读窗口：旧稿标记不得残留（不得混入旧状态）
  expect(prompt).toContain('改写后的第五章');
  expect(prompt).not.toContain(marker(5));
  expect(prompt).not.toContain(marker(3));
  expect(prompt).not.toContain(marker(15));
  // 不得混入旧状态：失效快照链的人物状态（18/15）不得出现在补抽提示词
  expect(prompt).toContain('人物状态3');
  expect(prompt).not.toContain('人物状态18');
  expect(prompt).not.toContain('人物状态15');
}, 90000);
