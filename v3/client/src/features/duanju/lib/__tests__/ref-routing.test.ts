/** 参考路由 v2：按角色可见面路由（背面全身只喂真正背对的角色；正面出镜的中远景喂正面全身）。 */
import { describe, expect, it } from 'vitest';

import { charFacing, charRouteRef, planFrameRefs } from '../prompts/prompts-storyboard';
import type { DuanjuCharacter, DuanjuProject, DuanjuShot } from '@shared/duanju';

const img = (id: string, path: string, prompt: string) => ({ id, path, prompt, createdAt: 1 });

const char = (over: Partial<DuanjuCharacter> = {}): DuanjuCharacter =>
  ({
    id: 'c1', name: '甲', profile: '测试', updatedAt: 1, refImageId: 'anchor',
    sheetImages: [
      img('anchor', 'anchor.png', '锚点特写'),
      img('front', 'front.png', '【正面全身】x'),
      img('side', 'side.png', '【侧面全身】x'),
      img('back', 'back.png', '【背面全身】x'),
    ],
    ...over,
  }) as unknown as DuanjuCharacter;

const shot = (over: Partial<DuanjuShot> = {}): DuanjuShot =>
  ({ shotSize: '全景', staging: '', gridParts: [], characterIds: ['c1'], ...over }) as unknown as DuanjuShot;

describe('charFacing 按角色逐个判', () => {
  it('站位里谁挨着「背对」谁才是 back', () => {
    const s = shot({ staging: '甲面朝右；乙背对镜头' });
    expect(charFacing({ name: '甲' }, s)).toBe('front');
    expect(charFacing({ name: '乙' }, s)).toBe('back');
  });

  it('画面格文字同样参与判定', () => {
    const s = shot({ gridParts: ['甲侧身闪过', '乙出画'] });
    expect(charFacing({ name: '甲' }, s)).toBe('side');
  });

  it('无背/侧字样默认 front', () => {
    expect(charFacing({ name: '甲' }, shot({ staging: '甲在画面中央' }))).toBe('front');
  });
});

describe('charRouteRef v2', () => {
  const c = char();

  it('近景/特写恒用锚点特写', () => {
    expect(charRouteRef(c, shot({ shotSize: '特写', staging: '甲背对镜头' }))).toBe('anchor.png');
  });

  it('背对镜头的角色喂背面全身', () => {
    expect(charRouteRef(c, shot({ staging: '甲背对镜头爬墙' }))).toBe('back.png');
  });

  it('正面出镜的中远景喂正面全身（全身衣服信息+脸部依据），不是锚点也不是背面', () => {
    expect(charRouteRef(c, shot({ staging: '甲在画面左中，面朝右' }))).toBe('front.png');
  });

  it('缺背面全身回退正面全身（全身衣服信息仍优于特写）', () => {
    const noBack = char({ sheetImages: char().sheetImages.filter((i) => i.id !== 'back') });
    expect(charRouteRef(noBack, shot({ staging: '甲背对镜头' }))).toBe('front.png');
  });
});

describe('planFrameRefs 双人各自路由', () => {
  const b = { ...char({ id: 'c2', name: '乙', refImageId: 'anchor-b' }), sheetImages: char().sheetImages.map((i) => ({ ...i, id: i.id + '-b', path: i.path + '.b' })) };
  const project = { characters: [char(), b] } as unknown as DuanjuProject;

  it('背对的角色拿背面全身、正面角色拿正面全身', () => {
    const plan = planFrameRefs(shot({ staging: '甲在画面左中，面朝右；乙背对镜头扑向院墙', characterIds: ['c1', 'c2'] }), project);
    expect(plan?.mode).toBe('duo');
    expect(plan?.refImagePath).toBe('front.png');
    expect(plan?.secondRefPath).toBe('back.png.b');
  });
});
