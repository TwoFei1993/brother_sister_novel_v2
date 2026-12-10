/** 武戏分镜机检：长单元 / 静态落点 / 离场无落点 / 特效绿 / 角色没挂 / 人物参考槽。 */
import { describe, expect, it } from 'vitest';

import { checkFightShots } from '../fight-check';
import { checkEpisodeStoryboard } from '../storyboard-check';
import type { DuanjuShot } from '@shared/duanju';

const shot = (extra: Partial<DuanjuShot> = {}): DuanjuShot =>
  ({
    index: 1, shotSize: '全景', cameraMove: '推', staging: '甲在左，乙在右', durationSec: 3, characterIds: ['c1', 'c2'],
    gridParts: ['甲抽剑横斩，剑锋划过乙胸前', '乙被力道带得后滑一步，反手抓向甲手腕', '乙踉跄撞上廊柱'],
    actionStart: '甲抽剑横斩', actionEnd: '乙踉跄撞上廊柱', ...extra,
  }) as unknown as DuanjuShot;

const chars = [{ id: 'c1', name: '甲' }, { id: 'c2', name: '乙' }, { id: 'c3', name: '夜叉' }];

describe('武戏分镜机检', () => {
  it('合规的 3 秒武戏单元零提示', () => {
    expect(checkFightShots([shot()], chars)).toEqual([]);
  });

  it('站位没写左右/朝向提示补轴线；全景超单元上限提示表情落点', () => {
    const noAxis = checkFightShots([shot({ staging: '两人对峙' })], chars);
    expect(noAxis.join()).toContain('轴线');
    const longWide = checkFightShots([shot({ durationSec: 8, staging: '甲在左，乙在右' })], chars);
    expect(longWide.join()).toContain('表情落点');
    const ok = checkFightShots([shot({ durationSec: 5.2, shotSize: '近景', staging: '甲在左，乙在右' })], chars);
    expect(ok.join()).not.toContain('表情落点');
  });

  it('非武戏镜不检查', () => {
    expect(checkFightShots([shot({ durationSec: 12, gridParts: ['甲在窗边看信', '甲抬头', '甲起身'], actionStart: '看信', actionEnd: '起身' })], chars)).toEqual([]);
  });

  it('时长 >5 秒提示拆单元', () => {
    expect(checkFightShots([shot({ durationSec: 8 })], chars).join()).toContain('武戏拆成 ≤5.2 秒');
    expect(checkFightShots([shot({ durationSec: 5.2 })], chars)).toEqual([]);
  });

  it('慢动作/缓慢措辞提示删除', () => {
    const out = checkFightShots([shot({ gridParts: ['甲抽剑横斩，缓慢推近', '乙反手格挡', '乙后滑'] })], chars);
    expect(out.join()).toContain('慢动作');
  });

  it('扫断廊柱（前景物体）提示改成背景固定物', () => {
    const out = checkFightShots([shot({ gridParts: ['甲抽剑横斩', '乙反手扫断身旁廊柱，碎石飞溅', '乙后滑'] })], chars);
    expect(out.join()).toContain('黑条');
    // 撞上廊柱（落点）不触发
    expect(checkFightShots([shot()], chars)).toEqual([]);
  });

  it('对手全程没有还手/格挡/闪避提示单方面挨打', () => {
    const out = checkFightShots([shot({ gridParts: ['甲抽剑横斩，剑锋划过乙胸前', '乙被击中后滑一步', '乙踉跄撞上廊柱'] })], chars);
    expect(out.join()).toContain('还手');
  });

  it('鬼火/惨绿提示改物理特效色', () => {
    const out = checkFightShots([shot({ gridParts: ['甲抽剑横斩', '惨绿鬼火炸开', '乙后退'] })], chars);
    expect(out.join()).toContain('鬼火');
  });

  it('离场没写画内落点提示；写了落点则通过', () => {
    const bad = checkFightShots([shot({ gridParts: ['甲抽剑横斩', '乙捂眼', '乙跃出画面'], actionEnd: '乙跃出画面' })], chars);
    expect(bad.join()).toContain('画内落点');
    const ok = checkFightShots([shot({ gridParts: ['甲抽剑横斩', '乙捂眼', '乙跃起，落向廊柱暗处'], actionEnd: '乙落向廊柱暗处' })], chars);
    expect(ok.join()).not.toContain('画内落点');
  });

  it('段末静态落点提示', () => {
    const out = checkFightShots([shot({ gridParts: ['甲抽剑横斩', '乙后退', '甲收剑回到弓步'] })], chars);
    expect(out.join()).toContain('静态落点');
  });

  it('文字里的角色没挂进本镜提示先建档案；第 3 个角色提示参考槽', () => {
    const out = checkFightShots([shot({ staging: '夜叉在右侧面朝左' })], chars);
    expect(out.join()).toContain('夜叉');
    const three = checkFightShots([shot({ characterIds: ['c1', 'c2', 'c3'] })], chars);
    expect(three.join()).toContain('人物参考槽');
  });

  it('整集机检入口接入武戏检查（传 characters 时生效）', () => {
    const out = checkEpisodeStoryboard([shot({ durationSec: 8 })], undefined, chars);
    expect(out.join()).toContain('武戏拆成');
  });
});
