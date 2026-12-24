/**
 * 关系时间线：根据关系变更记录，推导某一章正在生效的有向关系。
 *
 * 一条 Relation 表示「自第 from 章起，actor 对 target 的关系状态为 state」。
 * 同一有向对（actor → target）可以有多条记录，章节推进后较新的记录覆盖较旧的记录。
 */

/** 一条关系变更记录，同时是 activeRelations 返回列表的元素 */
export interface Relation {
  /** 开始生效的章节号 */
  from: number;
  /** 关系的发出方 */
  actor: string;
  /** 关系的承受方；actor → target 与 target → actor 是相互独立的两条关系 */
  target: string;
  /** 自 from 章起的关系状态 */
  state: string;
}

/** 单个有向对的归并结果 */
interface RelationSlot {
  /** 首次生效的章节号：该对已生效记录中 from 的最小值 */
  firstFrom: number;
  /** 首次生效那条记录在输入中的位置，决定输出顺序；from 相同时取输入中靠前者 */
  firstIndex: number;
  /** 本章生效的最新记录：from 最大，from 相同时取输入中靠后者 */
  current: Relation;
}

/**
 * 返回第 chapter 章正在生效的关系。
 *
 * - 只采纳 from <= chapter 的记录，尚未到起始章的变更不生效；
 * - 每个有向对取最新记录：from 越大越新，from 相同时输入中靠后的记录优先；
 * - 结果按各对首次生效那条记录在输入中的先后排列，之后的更新不会改变位置；
 * - 不修改 rows 及其中任何记录。
 */
export function activeRelations(rows: readonly Relation[], chapter: number): Relation[] {
  const timeline = new RelationTimeline(chapter);
  rows.forEach((row, index) => timeline.absorb(row, index));
  return timeline.snapshot();
}

/**
 * 单次遍历即可完成归并的关系时间线。
 *
 * 每个有向对占一个槽位，槽位同时记住「首次生效」与「最新」两条记录，
 * 因此即使输入没有按章节排序，输出结果依然稳定。
 */
class RelationTimeline {
  /** 目标章节号：只有 from 不超过它的记录才生效 */
  private readonly chapter: number;
  /** actor → target → 槽位 的两级索引；按字段逐级定位，任意角色名都不会撞键 */
  private readonly byActor = new Map<string, Map<string, RelationSlot>>();
  /** 全部槽位 */
  private readonly slots: RelationSlot[] = [];

  constructor(chapter: number) {
    this.chapter = chapter;
  }

  /** 吸收一条记录；尚未到起始章的记录直接忽略 */
  absorb(row: Relation, index: number): void {
    if (row.from > this.chapter) {
      return;
    }
    const slot = this.byActor.get(row.actor)?.get(row.target);
    if (slot === undefined) {
      this.slots.push(this.openSlot(row, index));
      return;
    }
    if (row.from < slot.firstFrom) {
      slot.firstFrom = row.from;
      slot.firstIndex = index;
    }
    if (row.from >= slot.current.from) {
      slot.current = row;
    }
  }

  /** 按首次生效的先后，输出各对关系在本章的最新记录 */
  snapshot(): Relation[] {
    return this.slots
      .sort((left, right) => left.firstIndex - right.firstIndex)
      .map((slot) => slot.current);
  }

  /** 为首次出现的有向对建立槽位并登记到索引 */
  private openSlot(row: Relation, index: number): RelationSlot {
    const slot: RelationSlot = { firstFrom: row.from, firstIndex: index, current: row };
    const byTarget = this.byActor.get(row.actor);
    if (byTarget === undefined) {
      this.byActor.set(row.actor, new Map<string, RelationSlot>([[row.target, slot]]));
    } else {
      byTarget.set(row.target, slot);
    }
    return slot;
  }
}
