/** 武戏视频提示词规则：0 秒发力 / 每击必有结果 / 冲击物理 / 换位锚词 / 打斗声音远近；全文正向。 */
import { describe, expect, it } from 'vitest';

import { FIGHT_RE, fighterAnchorLine } from '../prompts/prompts-video-fight';
import { buildLocalVideoPrompt } from '../prompts/prompts-video';
import { validateImagePrompt } from '../prompts/prompts-image-rules';
import type { DuanjuShot } from '@shared/duanju';

const shot = (parts: string[], extra: Partial<DuanjuShot> = {}): DuanjuShot =>
  ({
    gridParts: parts, actionStart: parts[0], actionEnd: parts[parts.length - 1], cameraMove: '跟',
    staging: '燕赤霞在右、夜叉在中', dialog: '', speaker: '', durationSec: 5, shotSize: '全景', ...extra,
  }) as unknown as DuanjuShot;

const FIGHT = ['夜叉利爪扣住燕赤霞剑锋，燕赤霞压腕抽剑', '燕赤霞横斩，夜叉后仰', '灯盏掷中夜叉右眼炸裂', '夜叉捂眼跃入廊柱阴影'];
const chars = [
  { name: '燕赤霞', profile: '剑客', identityMark: '暗红剑穗' },
  { name: '宁采臣', profile: '书生', identityMark: '旧青布冠' },
];

describe('打斗镜检测', () => {
  it('明确的战斗动词命中，日常单字「击/拳/挡」不误触', () => {
    expect(FIGHT_RE.test('燕赤霞压腕抽剑横斩')).toBe(true);
    expect(FIGHT_RE.test('夜叉利爪扣住剑锋')).toBe(true);
    expect(FIGHT_RE.test('她挡在门前，击掌三下')).toBe(false);
    expect(FIGHT_RE.test('他打了个拳套的广告')).toBe(false);
  });
});

describe('武戏视频提示词', () => {
  const p = buildLocalVideoPrompt(shot(FIGHT), chars);

  it('0 秒即发力，不站桩', () => {
    expect(p).toContain('already in full motion from the very first frame');
  });

  it('动作持续到最后一帧，末态仍在运动', () => {
    expect(p).toContain('keeps moving until the very last frame');
  });

  it('每击有结果 + 对手应对次数', () => {
    expect(p).toContain('a hit, a block, a dodge, a parry or a counter');
    expect(p).toContain('two to four effective responses');
  });

  it('节奏：正常速度不写慢动作、动作密度、双方都出手', () => {
    expect(p).toContain('natural full speed in real time');
    expect(p).toContain('a new effective action lands every half second to one second');
    expect(p).toContain('both fighters keep attacking and answering');
  });

  it('四拍节奏句（2026-12-11 120 分镜手册对照补：交手间留一拍停顿）', () => {
    expect(p).toContain('four-beat measures');
    expect(p).toContain('one short visible beat');
  });

  it('单人持械镜走轻量戒备规则，不挂对手应对/冲击物理（2026-12-14 镜 1 实测 4/10 教训：文戏被空气砍带偏）', () => {
    const solo = buildLocalVideoPrompt(shot(FIGHT), [chars[0]!]);
    expect(solo).toContain('no strikes thrown and no opponent engaging');
    expect(solo).toContain('already in full motion from the very first frame');
    expect(solo).toContain('keeps moving until the very last frame');
    expect(solo).not.toContain('a hit, a block, a dodge, a parry or a counter');
    expect(solo).not.toContain('air compresses into a ring-shaped shock');
  });

  it('轴线/微运镜/兵器守恒三句（2026-12-10 六篇对照固化）', () => {
    expect(p).toContain('one fixed side of the action axis');
    expect(p).toContain('subtle push-in of about five percent');
    expect(p).toContain('Weapons stay constant');
  });

  it('冲击物理项：空气压缩环、火花碎片扇形、地面凹痕', () => {
    expect(p).toContain('air compresses into a ring-shaped shock');
    expect(p).toContain('fan outward');
    expect(p).toContain('fresh dent');
  });

  it('两名战斗者带外貌锚词', () => {
    expect(p).toContain('燕赤霞: 暗红剑穗');
    expect(p).toContain('宁采臣: 旧青布冠');
  });

  it('声音写远近与回响', () => {
    expect(p).toMatch(/overall_soundscape: .*0\.2-0\.4 second echo/);
  });

  it('非打斗镜不注入武戏句，也不换声音', () => {
    const calm = buildLocalVideoPrompt(shot(['甲站在窗边', '甲拿起信封', '甲拆开封口', '甲抬眼看向门口']), chars);
    expect(calm).not.toContain('first frame');
    expect(calm).toContain('overall_soundscape: ambient sound and action sound only');
  });

  it('只有一个角色有锚词时不出锚词行', () => {
    expect(fighterAnchorLine([{ name: '甲', identityMark: '红巾' }, { name: '乙' }])).toBeNull();
  });
});

describe('夜景月光光源', () => {
  it('场景写月光时，视频与出图提示词的光源都是冷月光，不被窗台误判成窗光', async () => {
    const { cnLightLine } = await import('../prompts/prompts-dimensions');
    const { lightingLine } = await import('../prompts/prompts-video');
    expect(lightingLine('夜晚小院，月光洒在窗台与青砖上')).toContain('cold moonlight');
    expect(cnLightLine('夜晚小院，月光洒在窗台与青砖上')).toContain('冷月光');
  });
});

describe('视频提示词里无否定句', () => {
  it('t2v 写实/动漫、静场、有画内文字、闭嘴，全部不含「not/never/no X/must never」', () => {
    const outs = [
      buildLocalVideoPrompt(shot(FIGHT), chars, { textToVideo: true, styleGuard: 'A cinematic live-action style footage', sceneSpec: '烛台' }),
      buildLocalVideoPrompt(shot(FIGHT, { dialog: '追！', speaker: '燕赤霞' }), chars),
      buildLocalVideoPrompt(shot(FIGHT, { onScreenText: '三日后' }), chars),
    ];
    for (const out of outs) {
      expect(out, out.slice(0, 60)).not.toMatch(/\bnot live-action|\bnever\b|\bmust never|\bno real actors|\bdoes not\b|\bdo not\b/);
      // 视频提示词与出图提示词共用同一套否定词根扫描（中文部分）
      expect(validateImagePrompt(out.replace(/[A-Za-z][^\n]*/g, ''))).toEqual([]);
    }
  });
});
