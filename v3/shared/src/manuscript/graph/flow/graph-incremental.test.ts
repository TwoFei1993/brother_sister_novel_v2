import {describe, expect, it} from 'vitest';
import {blankPolicy, type Policy} from '../../policy';
import type {BookRow, Finding} from '../../inspect';
import {checkLinks} from '../../story/events';
import {mindAudit} from '../mind';
import {auditChapter} from './incremental';

// 增量体检合同：与全书体检按本章过滤等价，且无关历史章节不读 text。
// 等价基准由测试自身用 checkLinks + mindAudit 现算，不依赖 ancestors 的实现。

type Hints = {id: string; desc: string}[];

const 玉佩 = '玉佩是宫中之物';
const 密信 = '密信藏在暗格';
const hints: Hints = [{id: 'key', desc: '铜锁'}];

const links: Policy['links'] = [
  {from: 2, cause: '拿到密钥', due: 4, effect: '开启地宫', hintId: 'key'},
  {from: 1, cause: '救下林川', due: 2, effect: '拿到密钥'},
  {from: 1, cause: '救下林川', due: 3, effect: '结为兄弟'},
  {from: 5, cause: '拾到断刃', due: 9, effect: '重铸断刃'},
];
// 沈青的玉佩来自尚不知情的赵三：认知链在第 3 章断开；阿禾第 8 章才获知密信。
const knowledge: Policy['knowledge'] = [
  {name: '林川', from: 1, fact: 玉佩, source: ''},
  {name: '沈青', from: 3, fact: 玉佩, source: '赵三'},
  {name: '阿禾', from: 8, fact: 密信, source: ''},
];
const policy: Policy = {...blankPolicy, links, knowledge};

const row = (chapter: number, text: string): BookRow => ({chapter, text});
const full = (p: Policy, current: BookRow, history: readonly BookRow[], h?: Hints): Finding[] =>
  [...checkLinks(p.links, [...history, current], h), ...mindAudit(p, [...history, current])]
    .filter((f) => f.chapter === current.chapter);
/** 只保留 keep 中各章的正文，其余章节一旦读取 text 立即抛错 */
const guarded = (rows: readonly BookRow[], keep: readonly number[]): BookRow[] =>
  rows.map((r) => keep.includes(r.chapter) ? r : {chapter: r.chapter, get text(): string {
    throw new Error('读取了无关章节正文：第' + r.chapter + '章');
  }});
const split = (rows: readonly BookRow[], n: number) => {
  const current = rows.find((r) => r.chapter === n);
  if (!current) throw new Error('缺少第' + n + '章');
  return {current, history: rows.filter((r) => r.chapter < n)};
};
const at = (list: Finding[], kind: string) => list.filter((f) => f.kind === kind);

const book: BookRow[] = [
  row(1, '林川救下林川，捡到玉佩。'),
  // 第 3 章：正常承接「结为兄弟」，同时「开启地宫」早于计划的第 4 章出现
  row(2, '拿到密钥'),
  row(3, '结为兄弟。\n开启地宫的消息传开。\n沈青说出' + 玉佩 + '。'),
  row(4, '雨停了\n开启地宫'),
  row(5, '拾到断刃'),
  // 第 6 章：与因果无关，但阿禾提前知道第 8 章才获知的密信
  row(6, '阿禾知道' + 密信 + '。'),
  row(7, '一夜无话。'),
  row(8, '阿禾说出' + 密信 + '。'),
];

describe('auditChapter 与全书体检等价', () => {
  for (let n = 1; n <= 8; n++) {
    it('第 ' + n + ' 章：有、无 hints 均与全书结果按本章过滤一致', () => {
      const {current, history} = split(book, n);
      expect(auditChapter(policy, current, history)).toEqual(full(policy, current, history));
      expect(auditChapter(policy, current, history, hints)).toEqual(full(policy, current, history, hints));
    });
  }
  it('空策略与无历史章节返回空', () => {
    expect(auditChapter(blankPolicy, row(1, '开篇。'), [])).toEqual([]);
  });
});

describe('auditChapter 不读无关章节正文', () => {
  const cases: readonly (readonly [number, readonly number[]])[] = [
    [4, [1, 2, 4]],   // 两层因果祖先
    [3, [1, 3]],      // 起点章
    [6, [6]],         // 只做认知检查
    [8, [8]],
  ];
  for (const [n, keep] of cases) {
    it('第 ' + n + ' 章只读第 ' + keep.join('、') + ' 章', () => {
      const {current, history} = split(guarded(book, keep), n);
      expect(() => full(policy, current, history)).toThrow();
      expect(auditChapter(policy, current, history, hints)).toEqual(
        full(policy, current, book.filter((r) => r.chapter < n), hints));
    });
  }
});

describe('增量命中各类问题', () => {
  it('提前出现：结果早于计划章写出，报在当前章并定位行号', () => {
    const {current, history} = split(book, 3);
    const hits = at(auditChapter(policy, current, history), '剧情因果');
    expect(hits).toContainEqual(expect.objectContaining({
      chapter: 3, line: 2, detail: '「开启地宫」早于计划的第4章出现',
    }));
  });
  it('断链认知：来源尚不知情就转告，报在转告章', () => {
    const {current, history} = split(book, 3);
    const list = auditChapter(policy, current, history);
    expect(at(list, '认知来源')).toEqual([expect.objectContaining({
      chapter: 3, detail: expect.stringContaining('沈青'),
    })]);
  });
  it('提前知情：当前章人物早于登记章知道事实', () => {
    const {current, history} = split(book, 6);
    expect(at(auditChapter(policy, current, history), '提前知情')).toEqual([
      expect.objectContaining({chapter: 6, line: 1, detail: expect.stringContaining('阿禾')}),
    ]);
  });
  it('多层中间缺失：起点缺失沿两层传到本章，关联伏笔说明一并带出', () => {
    const broken = [row(1, '林川离开了。'), row(2, '拿到密钥'), row(4, '开启地宫')];
    const {current, history} = split(broken, 4);
    const list = auditChapter(policy, current, history, hints);
    expect(list).toContainEqual(expect.objectContaining({
      chapter: 4, kind: '伏笔可能失效',
      detail: expect.stringMatching(/第2层影响.*救下林川.*拿到密钥.*开启地宫.*关联伏笔：铜锁/),
    }));
    expect(list).toEqual(full(policy, current, history, hints));
  });
  it('伏笔已移除时提示重新关联，仍与全书结果一致', () => {
    const broken = [row(1, '林川离开了。'), row(2, '拿到密钥'), row(4, '开启地宫')];
    const {current, history} = split(broken, 4);
    const list = auditChapter(policy, current, history, []);
    expect(at(list, '伏笔可能失效')[0]?.detail).toContain('已移除，请重新关联');
    expect(list).toEqual(full(policy, current, history, []));
  });
  it('后续章节的问题不混入本章', () => {
    const {current, history} = split(book, 2);
    expect(auditChapter(policy, current, history, hints).every((f) => f.chapter === 2)).toBe(true);
  });
});
