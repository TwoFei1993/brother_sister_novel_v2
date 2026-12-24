import {describe, expect, it} from 'vitest';
import {blankPolicy, type Policy} from '../policy';
import type {BookRow, Finding} from '../inspect';
import {canonical, mindAudit, mindPrompt} from './mind';

// 本文件独占心智图谱接口的自动化验收（分工见会话任务书）。
// 合同要点：canonical 未登记原样返回、歧义 undefined、别名直接指向真名、含起止章；
// mindPrompt 只显示生效别名与截至本章的已知事实及来源，不泄露未来；
// mindAudit 检测别名歧义、未获知就转告（来源须此前已知，同章按登记顺序）、
// 正文「某人知道事实」早于首次登记（支持别名，定位行号）；
// 错误转告不得让下游自动通过。kind 文案未进合同，故只断言位置与 detail 关键词。

const 密信 = '密信藏在暗格';
const 玉佩 = '玉佩是宫中之物';

/** 在 blankPolicy 基底上叠加 aliases / knowledge */
const p = (aliases?: Policy['aliases'], knowledge?: Policy['knowledge']): Policy =>
  ({...blankPolicy, aliases, knowledge});
const row = (chapter: number, text: string): BookRow => ({chapter, text});
/** n 章「一夜无话」的无触发正文，避免混入正文检测 */
const 无话 = (n: number): BookRow[] => Array.from({length: n}, (_, i) => row(i + 1, '一夜无话。'));
const at = (list: Finding[], chapter: number) => list.filter((f) => f.chapter === chapter);

/** 基础别名表：黑衣人→林川（3 起无止）、阿妹→沈青（2..5）、赵先生→赵三（4..8） */
const 基础别名: Policy['aliases'] = [
  {name: '林川', alias: '黑衣人', kind: '化名', from: 3},
  {name: '沈青', alias: '阿妹', kind: '称谓', from: 2, until: 5},
  {name: '赵三', alias: '赵先生', kind: '伪装', from: 4, until: 8},
];
/** 基础知识表：林川亲历玉佩(1)、沈青自林川转告玉佩(3)、沈青第6章亲历密信、阿禾自沈青转告密信(7)，链路完整 */
const 基础知识: Policy['knowledge'] = [
  {name: '林川', from: 1, fact: 玉佩, source: ''},
  {name: '沈青', from: 3, fact: 玉佩, source: '林川'},
  {name: '沈青', from: 6, fact: 密信, source: ''},
  {name: '阿禾', from: 7, fact: 密信, source: '沈青'},
];

describe('canonical 别名解析', () => {
  it('未登记名字与真名本身原样返回', () => {
    expect(canonical(p(基础别名), '周扒皮', 5)).toBe('周扒皮');
    expect(canonical(p(基础别名), '林川', 5)).toBe('林川');
    expect(canonical(blankPolicy, '黑衣人', 5)).toBe('黑衣人');
  });
  it('生效区间内别名直接指向真名', () => {
    expect(canonical(p(基础别名), '黑衣人', 5)).toBe('林川');
    expect(canonical(p(基础别名), '阿妹', 3)).toBe('沈青');
    expect(canonical(p(基础别名), '赵先生', 6)).toBe('赵三');
  });
  it('起止章均含边界：from 当章生效，until 当章仍生效，次章失效', () => {
    expect(canonical(p(基础别名), '黑衣人', 3)).toBe('林川');
    expect(canonical(p(基础别名), '黑衣人', 2)).toBe('黑衣人');
    expect(canonical(p(基础别名), '阿妹', 5)).toBe('沈青');
    expect(canonical(p(基础别名), '阿妹', 6)).toBe('阿妹');
    expect(canonical(p(基础别名), '赵先生', 8)).toBe('赵三');
    expect(canonical(p(基础别名), '赵先生', 9)).toBe('赵先生');
  });
  it('无 until 的别名一直生效', () => {
    expect(canonical(p(基础别名), '黑衣人', 99)).toBe('林川');
  });
  it('同一别名重叠区间指向不同真名即歧义，返回 undefined', () => {
    const 歧义: Policy['aliases'] = [
      {name: '林川', alias: '黑衣人', kind: '化名', from: 3, until: 8},
      {name: '赵三', alias: '黑衣人', kind: '伪装', from: 4, until: 6},
    ];
    expect(canonical(p(歧义), '黑衣人', 5)).toBeUndefined();
  });
  it('歧义只落在重叠章，两端独占章各自生效', () => {
    const 歧义: Policy['aliases'] = [
      {name: '林川', alias: '黑衣人', kind: '化名', from: 3, until: 8},
      {name: '赵三', alias: '黑衣人', kind: '伪装', from: 4, until: 6},
    ];
    expect(canonical(p(歧义), '黑衣人', 3)).toBe('林川');
    expect(canonical(p(歧义), '黑衣人', 6)).toBeUndefined();
    expect(canonical(p(歧义), '黑衣人', 7)).toBe('林川');
  });
  it('同一别名先后不重叠使用不算歧义，按章切换真名', () => {
    const 接力: Policy['aliases'] = [
      {name: '林川', alias: '夜行人', kind: '化名', from: 1, until: 3},
      {name: '赵三', alias: '夜行人', kind: '伪装', from: 5, until: 8},
    ];
    expect(canonical(p(接力), '夜行人', 2)).toBe('林川');
    expect(canonical(p(接力), '夜行人', 6)).toBe('赵三');
    expect(canonical(p(接力), '夜行人', 4)).toBe('夜行人');
  });
  it('多个别名指向同一真名互不冲突', () => {
    const 双别名: Policy['aliases'] = [
      {name: '林川', alias: '黑衣人', kind: '化名', from: 1},
      {name: '林川', alias: '林公子', kind: '称谓', from: 2},
    ];
    expect(canonical(p(双别名), '黑衣人', 3)).toBe('林川');
    expect(canonical(p(双别名), '林公子', 3)).toBe('林川');
  });
});

describe('mindPrompt 信息墙', () => {
  it('第 2 章：含本章生效别名与已有亲历，不泄露未来', () => {
    const s = mindPrompt(p(基础别名, 基础知识), 2);
    expect(s).toContain('阿妹');
    expect(s).toContain(玉佩);
    expect(s).not.toContain('黑衣人');
    expect(s).not.toContain('赵先生');
    expect(s).not.toContain(密信);
    expect(s).not.toContain('阿禾');
  });
  it('本章新登记即纳入：第 3 章含黑衣人与沈青的转告事实', () => {
    const s = mindPrompt(p(基础别名, 基础知识), 3);
    expect(s).toContain('黑衣人');
    expect(s).toContain(玉佩);
    expect(s).not.toContain(密信);
  });
  it('过期别名不再出现，仍生效的别名与本章新增事实保留', () => {
    const s = mindPrompt(p(基础别名, 基础知识), 6);
    expect(s).not.toContain('阿妹');
    expect(s).toContain('黑衣人');
    expect(s).toContain('赵先生');
    expect(s).toContain(密信);
    expect(s).not.toContain('阿禾');
  });
  it('亲历与转告的事实均在截至本章时出现', () => {
    const s = mindPrompt(p(基础别名, 基础知识), 8);
    expect(s).toContain(玉佩);
    expect(s).toContain(密信);
    expect(s).toContain('阿禾');
  });
  it('空策略不输出任何人物信息', () => {
    expect(mindPrompt(blankPolicy, 3)).not.toContain('林川');
    expect(mindPrompt(p(undefined, undefined), 3)).not.toContain(玉佩);
  });
});

describe('mindAudit 别名歧义', () => {
  it('干净别名表与完整转告链不报任何问题', () => {
    expect(mindAudit(p(基础别名, 基础知识), 无话(10))).toEqual([]);
  });
  it('重叠区间同别名不同真名报歧义，detail 指明别名', () => {
    const 歧义: Policy['aliases'] = [
      {name: '林川', alias: '黑衣人', kind: '化名', from: 3, until: 8},
      {name: '赵三', alias: '黑衣人', kind: '伪装', from: 4, until: 6},
    ];
    const list = mindAudit(p(歧义), 无话(10));
    expect(list.length).toBeGreaterThan(0);
    expect(list.some((f) => f.detail.includes('黑衣人'))).toBe(true);
  });
  it('同别名先后接力不重叠不报歧义', () => {
    const 接力: Policy['aliases'] = [
      {name: '林川', alias: '夜行人', kind: '化名', from: 1, until: 3},
      {name: '赵三', alias: '夜行人', kind: '伪装', from: 5, until: 8},
    ];
    expect(mindAudit(p(接力), 无话(10))).toEqual([]);
  });
});

describe('mindAudit 转告链', () => {
  it('来源从未获知该事实即转告，报在转告章', () => {
    const list = mindAudit(p(undefined, [{name: '沈青', from: 3, fact: 玉佩, source: '赵三'}]), 无话(5));
    expect(at(list, 3).length).toBeGreaterThan(0);
    expect(list.some((f) => f.detail.includes('沈青'))).toBe(true);
  });
  it('同章按登记顺序：先亲历后转告合法', () => {
    const 知识: Policy['knowledge'] = [
      {name: '林川', from: 2, fact: 玉佩, source: ''},
      {name: '沈青', from: 2, fact: 玉佩, source: '林川'},
    ];
    expect(mindAudit(p(undefined, 知识), 无话(4))).toEqual([]);
  });
  it('同章登记顺序颠倒即断链：转告先于亲历登记', () => {
    const 知识: Policy['knowledge'] = [
      {name: '沈青', from: 2, fact: 玉佩, source: '林川'},
      {name: '林川', from: 2, fact: 玉佩, source: ''},
    ];
    const list = mindAudit(p(undefined, 知识), 无话(4));
    expect(at(list, 2).length).toBeGreaterThan(0);
    expect(list.some((f) => f.detail.includes('沈青'))).toBe(true);
  });
  it('多级转告链路完整时不报', () => {
    expect(mindAudit(p(undefined, 基础知识), 无话(10))).toEqual([]);
  });
  it('上游断链时下游不得自动通过：两级转告各自报出', () => {
    const 知识: Policy['knowledge'] = [
      {name: '林川', from: 1, fact: 玉佩, source: ''},
      {name: '沈青', from: 3, fact: 玉佩, source: '赵三'},
      {name: '阿禾', from: 5, fact: 玉佩, source: '沈青'},
    ];
    const list = mindAudit(p(undefined, 知识), 无话(8));
    expect(at(list, 3).length).toBeGreaterThan(0);
    expect(at(list, 5).length).toBeGreaterThan(0);
    expect(list.some((f) => f.detail.includes('阿禾'))).toBe(true);
  });
  it('不同人物各自亲历互不干扰', () => {
    const 知识: Policy['knowledge'] = [
      {name: '林川', from: 1, fact: 玉佩, source: ''},
      {name: '沈青', from: 4, fact: 密信, source: ''},
    ];
    expect(mindAudit(p(undefined, 知识), 无话(6))).toEqual([]);
  });
});

describe('mindAudit 正文提前知晓', () => {
  it('正文出现「某人知道事实」早于首次登记，报在正文章并定位行号', () => {
    const 知识: Policy['knowledge'] = [{name: '阿禾', from: 5, fact: 密信, source: ''}];
    const list = mindAudit(p(undefined, 知识), [row(3, '夜里阿禾知道' + 密信 + '。')]);
    expect(at(list, 3).length).toBeGreaterThan(0);
    expect(list[0]?.line).toBe(1);
    expect(list.some((f) => f.detail.includes('阿禾'))).toBe(true);
  });
  it('行号按正文行定位', () => {
    const 知识: Policy['knowledge'] = [{name: '阿禾', from: 5, fact: 密信, source: ''}];
    const list = mindAudit(p(undefined, 知识), [row(2, '夜深了。\n后来阿禾知道' + 密信 + '。')]);
    expect(list[0]?.line).toBe(2);
  });
  it('正文章不早于登记章（含当章）不报', () => {
    const 知识: Policy['knowledge'] = [{name: '阿禾', from: 5, fact: 密信, source: ''}];
    expect(mindAudit(p(undefined, 知识), [row(5, '阿禾知道' + 密信 + '。')])).toEqual([]);
    expect(mindAudit(p(undefined, 知识), [row(6, '阿禾知道' + 密信 + '。')])).toEqual([]);
  });
  it('正文以生效别名指认人物同样检出（支持别名）', () => {
    const 别名: Policy['aliases'] = [{name: '阿禾', alias: '小孤女', kind: '称谓', from: 1}];
    const 知识: Policy['knowledge'] = [{name: '阿禾', from: 5, fact: 密信, source: ''}];
    const list = mindAudit(p(别名, 知识), [row(2, '小孤女知道' + 密信 + '。')]);
    expect(at(list, 2).length).toBeGreaterThan(0);
    expect(list.some((f) => f.detail.includes('阿禾') || f.detail.includes('小孤女'))).toBe(true);
  });
  it('别名未生效的章节正文不指认人物（起止章同 canonical）', () => {
    const 别名: Policy['aliases'] = [{name: '林川', alias: '黑衣人', kind: '化名', from: 3}];
    const 知识: Policy['knowledge'] = [{name: '林川', from: 1, fact: 玉佩, source: ''}];
    expect(mindAudit(p(别名, 知识), [row(2, '黑衣人知道' + 玉佩 + '。')])).toEqual([]);
    const list = mindAudit(p(别名, 知识), [row(4, '黑衣人知道' + 玉佩 + '。')]);
    expect(list).toEqual([]);
  });
  it('多章重复提前知晓逐章报出', () => {
    const 知识: Policy['knowledge'] = [{name: '阿禾', from: 7, fact: 密信, source: ''}];
    const list = mindAudit(p(undefined, 知识), [
      row(3, '阿禾知道' + 密信 + '。'),
      row(4, '次日阿禾知道' + 密信 + '。'),
    ]);
    expect(at(list, 3).length).toBeGreaterThan(0);
    expect(at(list, 4).length).toBeGreaterThan(0);
  });
  it('全书体检场景：歧义、断链、提前知晓一次报全', () => {
    const 别名: Policy['aliases'] = [
      {name: '林川', alias: '黑衣人', kind: '化名', from: 3, until: 8},
      {name: '赵三', alias: '黑衣人', kind: '伪装', from: 4, until: 6},
    ];
    const 知识: Policy['knowledge'] = [
      {name: '林川', from: 1, fact: 玉佩, source: ''},
      {name: '沈青', from: 3, fact: 玉佩, source: '赵三'},
    ];
    const list = mindAudit(p(别名, 知识), [
      row(2, '沈青知道' + 玉佩 + '。'),
      row(6, '一夜无话。'),
    ]);
    expect(list.length).toBeGreaterThanOrEqual(3);
    expect(list.some((f) => f.detail.includes('黑衣人'))).toBe(true);
    expect(at(list, 3).length).toBeGreaterThan(0);
    expect(at(list, 2).length).toBeGreaterThan(0);
  });
});
