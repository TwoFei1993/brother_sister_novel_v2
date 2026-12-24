import { describe, expect, it } from 'vitest';
import { activeRelations, type Relation } from './relations.js';

/** 构造一条有向关系记录 */
const rel = (from: number, actor: string, target: string, state: string): Relation => ({
  from,
  actor,
  target,
  state,
});

/** 基础时间线：9 条记录，覆盖 20 章内的 5 对有向关系（键首次出现顺序为云舟→小满、林叔→云舟、小满→云舟、小满→林叔、周姨→小满） */
const 基础时间线: readonly Relation[] = [
  rel(1, '云舟', '小满', '疏远'),
  rel(2, '林叔', '云舟', '庇护'),
  rel(3, '小满', '云舟', '提防'),
  rel(5, '云舟', '小满', '信任'),
  rel(6, '小满', '林叔', '求助'),
  rel(8, '小满', '云舟', '亲近'),
  rel(9, '周姨', '小满', '照料'),
  rel(12, '云舟', '小满', '依赖'),
  rel(15, '林叔', '云舟', '决裂'),
];

/** 一段连续章节的期望结果（含生效记录的 from，便于严格比对） */
interface 章节段 {
  readonly 起章: number;
  readonly 止章: number;
  readonly 期望: readonly Relation[];
}

/** 第 1 至 20 章逐章期望：状态推进 + 按键首次生效顺序返回 */
const 二十章期望: readonly 章节段[] = [
  { 起章: 1, 止章: 1, 期望: [rel(1, '云舟', '小满', '疏远')] },
  {
    起章: 2,
    止章: 2,
    期望: [rel(1, '云舟', '小满', '疏远'), rel(2, '林叔', '云舟', '庇护')],
  },
  {
    起章: 3,
    止章: 4,
    期望: [rel(1, '云舟', '小满', '疏远'), rel(2, '林叔', '云舟', '庇护'), rel(3, '小满', '云舟', '提防')],
  },
  {
    起章: 5,
    止章: 5,
    期望: [rel(5, '云舟', '小满', '信任'), rel(2, '林叔', '云舟', '庇护'), rel(3, '小满', '云舟', '提防')],
  },
  {
    起章: 6,
    止章: 7,
    期望: [
      rel(5, '云舟', '小满', '信任'),
      rel(2, '林叔', '云舟', '庇护'),
      rel(3, '小满', '云舟', '提防'),
      rel(6, '小满', '林叔', '求助'),
    ],
  },
  {
    起章: 8,
    止章: 8,
    期望: [
      rel(5, '云舟', '小满', '信任'),
      rel(2, '林叔', '云舟', '庇护'),
      rel(8, '小满', '云舟', '亲近'),
      rel(6, '小满', '林叔', '求助'),
    ],
  },
  {
    起章: 9,
    止章: 11,
    期望: [
      rel(5, '云舟', '小满', '信任'),
      rel(2, '林叔', '云舟', '庇护'),
      rel(8, '小满', '云舟', '亲近'),
      rel(6, '小满', '林叔', '求助'),
      rel(9, '周姨', '小满', '照料'),
    ],
  },
  {
    起章: 12,
    止章: 14,
    期望: [
      rel(12, '云舟', '小满', '依赖'),
      rel(2, '林叔', '云舟', '庇护'),
      rel(8, '小满', '云舟', '亲近'),
      rel(6, '小满', '林叔', '求助'),
      rel(9, '周姨', '小满', '照料'),
    ],
  },
  {
    起章: 15,
    止章: 20,
    期望: [
      rel(12, '云舟', '小满', '依赖'),
      rel(15, '林叔', '云舟', '决裂'),
      rel(8, '小满', '云舟', '亲近'),
      rel(6, '小满', '林叔', '求助'),
      rel(9, '周姨', '小满', '照料'),
    ],
  },
];

/** 按章节号取期望段，缺失时直接报错 */
const 取段 = (章: number): readonly Relation[] => {
  const 段 = 二十章期望.find((s) => 章 >= s.起章 && 章 <= s.止章);
  if (!段) throw new Error(`章节 ${章} 缺少期望段`);
  return 段.期望;
};

describe('activeRelations 二十章时间线', () => {
  it('第 1 至 20 章逐章推进状态并保持首次生效顺序', () => {
    for (let 章 = 1; 章 <= 20; 章++) {
      expect(activeRelations(基础时间线, 章), `第 ${章} 章`).toEqual(取段(章));
    }
  });

  it('同一键被后续章覆盖时取 from<=chapter 的最新记录', () => {
    const 第12章 = activeRelations(基础时间线, 12);
    expect(第12章[0]).toEqual(rel(12, '云舟', '小满', '依赖'));
    const 第15章 = activeRelations(基础时间线, 15);
    expect(第15章[1]).toEqual(rel(15, '林叔', '云舟', '决裂'));
    expect(第15章).toHaveLength(5);
  });
});

describe('逆向章节查询', () => {
  it('第 20 至 1 章逆序查询结果与期望表一致', () => {
    for (let 章 = 20; 章 >= 1; 章--) {
      expect(activeRelations(基础时间线, 章), `逆序第 ${章} 章`).toEqual(取段(章));
    }
  });

  it('早于全部生效章时返回空数组', () => {
    expect(activeRelations(基础时间线, 0)).toEqual([]);
  });

  it('空输入恒返回空数组', () => {
    expect(activeRelations([], 10)).toEqual([]);
  });
});

describe('乱序输入', () => {
  // 打乱基础时间线，但保持同键记录的相对顺序（云→小: idx1,6,8；林→云: idx3,7；小→云: idx0,5）
  const 乱序输入: readonly Relation[] = [
    rel(3, '小满', '云舟', '提防'),
    rel(1, '云舟', '小满', '疏远'),
    rel(9, '周姨', '小满', '照料'),
    rel(2, '林叔', '云舟', '庇护'),
    rel(6, '小满', '林叔', '求助'),
    rel(8, '小满', '云舟', '亲近'),
    rel(5, '云舟', '小满', '信任'),
    rel(15, '林叔', '云舟', '决裂'),
    rel(12, '云舟', '小满', '依赖'),
  ];

  it('状态取值不受输入顺序影响（第 20 章）', () => {
    expect(activeRelations(乱序输入, 20)).toEqual([
      rel(8, '小满', '云舟', '亲近'),
      rel(12, '云舟', '小满', '依赖'),
      rel(9, '周姨', '小满', '照料'),
      rel(15, '林叔', '云舟', '决裂'),
      rel(6, '小满', '林叔', '求助'),
    ]);
  });

  it('未生效与刚生效的键在乱序下仍正确（第 7、8 章）', () => {
    expect(activeRelations(乱序输入, 7)).toEqual([
      rel(3, '小满', '云舟', '提防'),
      rel(5, '云舟', '小满', '信任'),
      rel(2, '林叔', '云舟', '庇护'),
      rel(6, '小满', '林叔', '求助'),
    ]);
    expect(activeRelations(乱序输入, 8)).toEqual([
      rel(8, '小满', '云舟', '亲近'),
      rel(5, '云舟', '小满', '信任'),
      rel(2, '林叔', '云舟', '庇护'),
      rel(6, '小满', '林叔', '求助'),
    ]);
  });
});

describe('键冲突', () => {
  it('同一对键在同一章多次变更时取最后一条', () => {
    const rows: readonly Relation[] = [rel(4, '云舟', '小满', '争执'), rel(4, '云舟', '小满', '和解')];
    expect(activeRelations(rows, 4)).toEqual([rel(4, '云舟', '小满', '和解')]);
    expect(activeRelations(rows, 20)).toEqual([rel(4, '云舟', '小满', '和解')]);
  });

  it('同一对键跨章变更时取不超过当前章的最新状态', () => {
    const rows: readonly Relation[] = [
      rel(1, '云舟', '小满', '疏远'),
      rel(5, '云舟', '小满', '信任'),
      rel(9, '云舟', '小满', '依赖'),
    ];
    expect(activeRelations(rows, 0)).toEqual([]);
    expect(activeRelations(rows, 3)).toEqual([rel(1, '云舟', '小满', '疏远')]);
    expect(activeRelations(rows, 5)).toEqual([rel(5, '云舟', '小满', '信任')]);
    expect(activeRelations(rows, 9)).toEqual([rel(9, '云舟', '小满', '依赖')]);
  });

  it('方向相反的有向键互不干扰', () => {
    const rows: readonly Relation[] = [rel(2, '云舟', '小满', '照看'), rel(4, '小满', '云舟', '躲避')];
    expect(activeRelations(rows, 3)).toEqual([rel(2, '云舟', '小满', '照看')]);
    expect(activeRelations(rows, 4)).toEqual([
      rel(2, '云舟', '小满', '照看'),
      rel(4, '小满', '云舟', '躲避'),
    ]);
  });

  it('同章冲突之后又被后续章更新', () => {
    const rows: readonly Relation[] = [
      rel(3, '小满', '云舟', '亲近'),
      rel(3, '小满', '云舟', '疏远'),
      rel(7, '小满', '云舟', '决裂'),
    ];
    expect(activeRelations(rows, 3)).toEqual([rel(3, '小满', '云舟', '疏远')]);
    expect(activeRelations(rows, 6)).toEqual([rel(3, '小满', '云舟', '疏远')]);
    expect(activeRelations(rows, 7)).toEqual([rel(7, '小满', '云舟', '决裂')]);
  });
});

describe('不可变', () => {
  it('输入被冻结时调用不抛错且结果正确', () => {
    const rows: readonly Relation[] = Object.freeze(基础时间线.map((r) => Object.freeze({ ...r })));
    expect(activeRelations(rows, 15)).toEqual(取段(15));
  });

  it('调用后输入数组与元素内容保持不变', () => {
    const rows: Relation[] = [rel(2, '云舟', '小满', '照看'), rel(5, '云舟', '小满', '信任'), rel(4, '小满', '云舟', '躲避')];
    const 快照: readonly Relation[] = rows.map((r) => ({ ...r }));
    activeRelations(rows, 10);
    expect(rows.map((r) => ({ ...r }))).toEqual(快照);
    expect(rows).toHaveLength(3);
  });
});
