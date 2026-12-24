import {describe, expect, it} from 'vitest';
import {applySuggestion} from './apply';
import {blankPolicy} from '../policy';
import type {Policy} from '../policy';
import type {Foreshadow} from '../../engine/prompt/novel/memory-extract';
import type {Suggestion, Verified} from './schema';

/** 构造已验证建议：line/effectLine 指向单行原文 */
function verified(s: Suggestion, line = 3, effectLine?: number): Verified {
  return {...s, line, effectLine};
}

function policyWith(partial: Partial<Policy>): Policy {
  return {...blankPolicy, ...partial};
}

const hints = (...fs: Foreshadow[]): Foreshadow[] => fs;

describe('applySuggestion：四类采纳', () => {
  it('alias：写入 policy.aliases，from=发生章，hints 不变', () => {
    const p = blankPolicy;
    const item = verified({chapter: 7, quote: '众人唤他阿七。', kind: 'alias', name: '林七', alias: '阿七', role: '称谓'});
    const {policy, hints: outHints} = applySuggestion(p, [], item);
    expect(policy.aliases).toHaveLength(1);
    expect(policy.aliases?.[0]).toMatchObject({name: '林七', alias: '阿七', kind: '称谓', from: 7});
    expect(outHints).toEqual([]);
  });

  it('knowledge：亲历（source 空串）写入 policy.knowledge，from=发生章', () => {
    const item = verified({chapter: 4, quote: '沈青认出赵三。', kind: 'knowledge', name: '沈青', fact: '赵三是杀父仇人', source: ''});
    const {policy} = applySuggestion(blankPolicy, [], item);
    expect(policy.knowledge).toHaveLength(1);
    expect(policy.knowledge?.[0]).toMatchObject({name: '沈青', from: 4, fact: '赵三是杀父仇人', source: ''});
  });

  it('cause：写入 policy.links，from=前因章、due=结果章', () => {
    const item = verified(
      {chapter: 2, quote: '他吞下解药。', kind: 'cause', cause: '吞下解药', due: 9, effect: '毒发身死', effectQuote: '毒气攻心倒地。'},
      5, 8,
    );
    const {policy} = applySuggestion(blankPolicy, [], item);
    expect(policy.links).toHaveLength(1);
    expect(policy.links?.[0]).toMatchObject({from: 2, cause: '吞下解药', due: 9, effect: '毒发身死'});
  });

  it('hint：新伏笔 manual- 前缀、plantedAt=真实发生章（而非 due），policy 不变', () => {
    const p = blankPolicy;
    const item = verified({chapter: 7, quote: '玉佩裂了一道缝。', kind: 'hint', desc: '裂纹玉佩暗藏身世秘密'});
    const {policy, hints: outHints} = applySuggestion(p, [], item);
    expect(policy).toEqual(p);
    expect(outHints).toHaveLength(1);
    const added = outHints[0]!;
    expect(added.id).toMatch(/^manual-/);
    expect(added.desc).toBe('裂纹玉佩暗藏身世秘密');
    expect(added.plantedAt).toBe(7);
    expect(added.resolved).toBeFalsy();
  });
});

describe('applySuggestion：不可变', () => {
  it('不改动入参，返回新对象', () => {
    const p = policyWith({aliases: [{name: '林七', alias: '阿七', kind: '称谓', from: 3}]});
    const hs = hints({id: 'a1', desc: '旧伏笔', plantedAt: 1});
    const pSnap = structuredClone(p);
    const hSnap = structuredClone(hs);
    const r = applySuggestion(p, hs, verified({chapter: 5, quote: '他自称赵三。', kind: 'alias', name: '赵三', alias: '赵老板', role: '伪装'}));
    expect(p).toEqual(pSnap);
    expect(hs).toEqual(hSnap);
    expect(r.policy).not.toBe(p);
    // 未变更的数组允许共享引用，只要求原值未被改动
    expect(r.hints).toEqual(hSnap);
    // 已有条目原样保留
    expect(r.policy.aliases?.[0]).toEqual(pSnap.aliases?.[0]);
  });
});

describe('applySuggestion：重复采纳去重', () => {
  it('同一 alias/knowledge/hint 重复应用不产生第二条', () => {
    const item = verified({chapter: 7, quote: '众人唤他阿七。', kind: 'alias', name: '林七', alias: '阿七', role: '称谓'});
    const first = applySuggestion(blankPolicy, [], item);
    const second = applySuggestion(first.policy, first.hints, item);
    expect(second.policy.aliases).toHaveLength(1);
    expect(second.hints).toHaveLength(0);

    const kItem = verified({chapter: 4, quote: '沈青认出赵三。', kind: 'knowledge', name: '沈青', fact: '赵三是杀父仇人', source: ''});
    const k1 = applySuggestion(blankPolicy, [], kItem);
    const k2 = applySuggestion(k1.policy, k1.hints, kItem);
    expect(k2.policy.knowledge).toHaveLength(1);

    const hItem = verified({chapter: 7, quote: '玉佩裂了。', kind: 'hint', desc: '裂纹玉佩暗藏身世'});
    const h1 = applySuggestion(blankPolicy, [], hItem);
    const h2 = applySuggestion(h1.policy, h1.hints, hItem);
    expect(h2.hints).toHaveLength(1);

    const cItem = verified({chapter: 2, quote: '吞下解药。', kind: 'cause', cause: '吞下解药', due: 9, effect: '毒发身死', effectQuote: '毒发倒地。'});
    const c1 = applySuggestion(blankPolicy, [], cItem);
    const c2 = applySuggestion(c1.policy, c1.hints, cItem);
    expect(c2.policy.links).toHaveLength(1);
  });
});

describe('applySuggestion：抛错', () => {
  it('冲突别名抛错：alias 已登记给另一 name', () => {
    const p = policyWith({aliases: [{name: '林七', alias: '阿七', kind: '称谓', from: 3}]});
    expect(() => applySuggestion(p, [], verified({chapter: 7, quote: '赵三化名阿七。', kind: 'alias', name: '赵三', alias: '阿七', role: '化名'}))).toThrow();
  });

  it('容量溢出抛错：aliases 满 120 条', () => {
    const full = Array.from({length: 120}, (_, i) => ({name: `人${i}`, alias: `化${i}`, kind: '化名' as const, from: 1}));
    const p = policyWith({aliases: full});
    expect(() => applySuggestion(p, [], verified({chapter: 7, quote: '唤他阿九。', kind: 'alias', name: '林七', alias: '阿九', role: '称谓'}))).toThrow();
  });

  it('认知来源无依据抛错：source 人物不在既有名单中', () => {
    const p = blankPolicy;
    expect(() => applySuggestion(p, [], verified({chapter: 4, quote: '听王五说的。', kind: 'knowledge', name: '沈青', fact: '赵三通官府', source: '王五'}))).toThrow();
  });

  it('认知来源有依据不抛：来源人物已有同一条事实的 known 记录（亲历）', () => {
    // 王五第 2 章亲历获知该事实（people.known + knowledge 登记在案），第 4 章才可告知沈青
    const p = policyWith({
      people: [{name: '王五', from: 1, state: '船夫', known: '赵三通官府', unknown: ''}],
      knowledge: [{name: '王五', from: 2, fact: '赵三通官府', source: ''}],
    });
    const r = applySuggestion(p, [], verified({chapter: 4, quote: '听王五说的。', kind: 'knowledge', name: '沈青', fact: '赵三通官府', source: '王五'}));
    expect(r.policy.knowledge).toHaveLength(2);
    expect(r.policy.knowledge?.at(-1)).toMatchObject({name: '沈青', from: 4, fact: '赵三通官府', source: '王五'});
  });
});

describe('applySuggestion：已有伏笔保留', () => {
  it('resolved 的与手改（manual- 前缀）的伏笔原样保留', () => {
    const existing: Foreshadow[] = [
      {id: 'h-resolved', desc: '旧信物', plantedAt: 1, resolved: true},
      {id: 'manual-old', desc: '手改伏笔', plantedAt: 2},
    ];
    const item = verified({chapter: 7, quote: '玉佩裂了。', kind: 'hint', desc: '裂纹玉佩暗藏身世'});
    const {hints: out} = applySuggestion(blankPolicy, existing, item);
    expect(out).toHaveLength(3);
    expect(out[0]).toEqual(existing[0]);
    expect(out[1]).toEqual(existing[1]);
    expect(out[2].id).toMatch(/^manual-/);
  });

  it('与已有未回收伏笔同描述去重，不新增', () => {
    const existing: Foreshadow[] = [{id: 'h1', desc: '裂纹玉佩暗藏身世秘密', plantedAt: 6}];
    const item = verified({chapter: 7, quote: '玉佩裂了一道缝。', kind: 'hint', desc: '裂纹玉佩暗藏身世秘密'});
    const {hints: out} = applySuggestion(blankPolicy, existing, item);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe('h1');
  });
});
