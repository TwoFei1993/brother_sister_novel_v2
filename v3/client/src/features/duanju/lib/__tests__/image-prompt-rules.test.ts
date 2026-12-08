/**
 * 出图提示词规则测试（2026-12-08 规则固化）：本地引擎无负向通道，所有出图模板输出必须零否定词根；
 * 表情行、易漂项正向化、「图N」与实喂图数一致。
 */
import { describe, expect, it } from 'vitest';

import { applyEmotionGuardrails } from '../prompts/prompts-video-guardrails';
import { anchorPortraitPrompt, characterSheetPrompt, characterSheetSplitPrompts, propImagePrompt } from '../prompts/prompts-image';
import { validateImagePrompt } from '../prompts/prompts-image-rules';
import { sceneImagePrompt } from '../prompts/prompts-scene';
import { buildFramePrompt, buildGridPrompt, expressionLine, positiveTabooNotes } from '../prompts/prompts-storyboard';
import type { DuanjuCharacter, DuanjuProject, DuanjuShot } from '@shared/duanju';

const STYLES = ['写实', '国漫', '动漫风', '水墨', '3D 卡通'];

const nie = {
  id: 'c1', name: '聂小倩', profile: '苍白素净脸，乌黑长发松挽半髻', updatedAt: 1, refImageId: null, sheetImages: [],
  identityMark: '乌黑及腰长发松挽半髻，插月白玉簪',
  tabooNotes: '不要全部盘发（应保留松挽半髻与披散垂发）；不要浓妆艳抹（应保持苍白素净脸）',
  expressionBank: ['平静（目光直视、嘴角自然）'],
} as unknown as DuanjuCharacter;
const ning = {
  id: 'c2', name: '宁采臣', profile: '清瘦书生', updatedAt: 1, refImageId: null, sheetImages: [],
  tabooNotes: '不要散发',
} as unknown as DuanjuCharacter;

const project = (style: string): DuanjuProject =>
  ({
    style,
    characters: [nie, ning],
    scenes: [{ id: 's1', name: '僧舍客房', spec: '石墙木梁，窗下旧木榻，烛台', images: [] }],
    props: [],
    episodes: [{ id: 'ep1', index: 1 }],
    shots: [],
  }) as unknown as DuanjuProject;

const shot = {
  id: 'sh1', episodeId: 'ep1', index: 1, shotSize: '中景', cameraMove: '固定',
  actionStart: '起', actionEnd: '终', staging: '聂小倩在右、宁采臣在左', dialog: '',
  gridParts: ['聂小倩俯身，目光落在书页', '宁采臣震惊地抬头', '二人对视', '聂小倩直起身'],
  gridPrompt: '', frames: [], characterIds: ['c1', 'c2'], propIds: [], sceneId: 's1', updatedAt: 1,
} as unknown as DuanjuShot;

describe.each(STYLES)('出图提示词零否定词根：%s', (style) => {
  it('设定图/胸像/双段/道具/场景', () => {
    const outs = [
      characterSheetPrompt(style, '宁采臣', '清瘦书生'),
      anchorPortraitPrompt(style, '宁采臣', '清瘦书生', '青年'),
      characterSheetSplitPrompts(style, '宁采臣', '清瘦书生').portrait,
      characterSheetSplitPrompts(style, '宁采臣', '清瘦书生').triView,
      propImagePrompt(style, '铜灯', '铜绿锈迹'),
      sceneImagePrompt(style, '僧舍客房', '石墙木梁，窗下旧木榻', 'interior-depth'),
    ];
    for (const out of outs) expect(validateImagePrompt(out), out.slice(0, 40)).toEqual([]);
  });

  it('分镜帧（普通 / 参考三档）与四宫格', () => {
    const p = project(style);
    const outs = [
      buildFramePrompt(shot, 1, p),
      buildFramePrompt(shot, 2, p, { refMode: true }),
      buildFramePrompt(shot, 2, p, { refMode: true, triRef: true }),
      buildFramePrompt(shot, 2, p, { refMode: true, duoRef: { aName: '聂小倩', bName: '宁采臣' } }),
      buildGridPrompt(shot, shot.gridParts, p),
    ];
    for (const out of outs) {
      const issues = validateImagePrompt(out);
      // 「震惊」已被微表情转译，不应再作为裸情绪词出现在提示词里
      expect(issues, out.slice(0, 40)).toEqual([]);
    }
  });
});

describe('易漂项正向化', () => {
  it('「不要X（应Y）」只留「应Y」，纯否定条目丢弃，本就正向的保留', () => {
    expect(positiveTabooNotes('不要全部盘发（应保留松挽半髻）；不要散发；长发披肩')).toEqual(['应保留松挽半髻', '长发披肩']);
  });

  it('帧提示词里角色要点只含正向句', () => {
    const out = buildFramePrompt(shot, 1, project('写实'), { refMode: true });
    expect(out).toContain('应保留松挽半髻与披散垂发');
    expect(out).not.toContain('不要全部盘发');
    expect(out).not.toContain('【角色禁忌】');
  });
});

describe('表情行', () => {
  it('帧描述没写面部细节时给表情行（优先资产卡表情，否则克制默认）', () => {
    const line = expressionLine([nie, ning], '二人隔桌对坐');
    expect(line).toContain('聂小倩：平静（目光直视、嘴角自然）');
    expect(line).toContain('宁采臣：双唇自然闭合');
  });

  it('帧描述已写了面部肌肉/视线时不叠默认表情（避免两句冲突）', () => {
    expect(expressionLine([nie], '聂小倩细弯眉轻抬，唇线微启')).toBe('');
  });

  it('震惊类裸情绪词进帧提示词前转微表情，且输出不含会画到最大档的词', () => {
    const out = buildFramePrompt(shot, 2, project('写实'), { refMode: true });
    expect(out).not.toContain('震惊');
    expect(out).toMatch(/lips pressed together/);
    expect(validateImagePrompt(out)).toEqual([]);
  });
});

describe('帧提示词「图N」与实喂参考图数一致', () => {
  const p = project('写实');
  it('三档 × 有/无场景图：提示词引用的最大图号不超过实际参考图数', () => {
    const cases: Array<[string, Parameters<typeof buildFramePrompt>[3], number]> = [
      ['双参考有场景', { refMode: true, hasScene: true }, 2],
      ['双参考无场景', { refMode: true, hasScene: false }, 1],
      ['三参考有场景', { refMode: true, triRef: true, hasScene: true }, 3],
      ['三参考无场景', { refMode: true, triRef: true, hasScene: false }, 2],
      ['双人有场景', { refMode: true, duoRef: { aName: '聂小倩', bName: '宁采臣' }, hasScene: true }, 3],
      ['双人无场景', { refMode: true, duoRef: { aName: '聂小倩', bName: '宁采臣' }, hasScene: false }, 2],
    ];
    for (const [name, opts, refCount] of cases) {
      const out = buildFramePrompt(shot, 1, p, opts);
      expect(validateImagePrompt(out, { refCount }), name).toEqual([]);
    }
  });

  it('无场景图时场景改用文字描述兜底', () => {
    const out = buildFramePrompt(shot, 1, p, { refMode: true, triRef: true, hasScene: false });
    expect(out).toContain('【场景】僧舍客房');
    expect(out).not.toContain('图3');
  });
});

describe('validateImagePrompt', () => {
  it('抓否定词根，放行文字水印类杂物', () => {
    expect(validateImagePrompt('不要盘发，无文字水印')).toHaveLength(1);
    expect(validateImagePrompt('保留松挽半髻，无文字水印')).toEqual([]);
  });

  it('抓夸张表情词与裸情绪词', () => {
    expect(validateImagePrompt('eyes widening, lips parting')).toHaveLength(1);
    expect(validateImagePrompt('她愤怒地回头')).toHaveLength(1);
  });

  it('「图N」不得超过实际参考图数', () => {
    expect(validateImagePrompt('把图1放进图3的场景里', { refCount: 2 })).toHaveLength(1);
    expect(validateImagePrompt('把图1放进图2的场景里', { refCount: 2 })).toEqual([]);
  });
});

describe('情绪护栏输出', () => {
  it('不含 widening / parting', () => {
    const all = applyEmotionGuardrails('瞪眼 惊恐 震惊 愤怒 崩溃 狂喜 紧张 伤心 害怕');
    expect(all).not.toMatch(/widen|parting|parted/);
  });
});
