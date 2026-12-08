/** 台词读音修正：同音字替换（道具→到具）+ 数字转汉字，只作用于视频提示词的 <d> 台词，字幕原文不动。 */
import { describe, expect, it } from 'vitest';

import { applyVoiceFixes, numbersToChinese } from '../prompts/prompts-voice-fix';
import { buildLocalVideoPrompt } from '../prompts/prompts-video';
import { parseVoiceFixes } from '../../storyboard/VoiceFixEditor';
import type { DuanjuShot } from '@shared/duanju';

const shot = (dialog: string, speaker = '林晚'): DuanjuShot =>
  ({
    gridParts: ['林晚站在窗边，目光落在桌上的信封，右手按住信封一角', '林晚拿起信封'],
    actionStart: '起', actionEnd: '终', cameraMove: '固定', staging: '画面中央', dialog, speaker,
    durationSec: 5, shotSize: '中景',
  }) as unknown as DuanjuShot;

describe('同音字替换', () => {
  it('内置：道具→到具', () => {
    expect(applyVoiceFixes('他们把我的脸，当成了道具')).toBe('他们把我的脸，当成了到具');
  });

  it('作品自定义表生效，且优先于内置', () => {
    expect(applyVoiceFixes('沈知予来了', [{ from: '沈知予', to: '沈知鱼' }])).toBe('沈知鱼来了');
  });

  it('无命中原样返回', () => {
    expect(applyVoiceFixes('这一次，我不再等着被安排')).toBe('这一次，我不再等着被安排');
  });
});

describe('数字转汉字', () => {
  it.each([
    ['22 岁', '二十二 岁'],
    ['22岁', '二十二岁'],
    ['第3集', '第三集'],
    ['105块', '一百零五块'],
    ['1200元', '一千二百元'],
    ['2024年', '二零二四年'],
    ['10个', '十个'],
    ['520000', '五二零零零零'],
  ])('%s → %s', (raw, want) => {
    expect(numbersToChinese(raw)).toBe(want);
  });
});

describe('接入视频提示词', () => {
  it('<d> 里是同音写法，字幕/剧本原文不变', () => {
    const s = shot('他们把我的脸，当成了道具');
    const p = buildLocalVideoPrompt(s, [{ name: '林晚', profile: '青年女子' }]);
    expect(p).toContain('<d>[Chinese] 他们把我的脸，当成了到具</d>');
    expect(p).not.toContain('当成了道具');
    expect(s.dialog).toBe('他们把我的脸，当成了道具');
  });

  it('作品自定义表经 opts 传入', () => {
    const p = buildLocalVideoPrompt(shot('沈知予，你来了'), [{ name: '林晚', profile: '青年女子' }], {
      voiceFixes: [{ from: '沈知予', to: '沈知鱼' }],
    });
    expect(p).toContain('沈知鱼，你来了');
  });

  it('说话人未配齐走兜底分支时同样转写', () => {
    const p = buildLocalVideoPrompt(shot('我今年22岁', ''), []);
    expect(p).toContain('<d>[Chinese] 我今年二十二岁</d>');
  });
});

describe('修正表编辑器解析', () => {
  it('每行「原词=同音写法」，忽略空行与无效行', () => {
    expect(parseVoiceFixes('沈知予=沈知鱼\n\n乱写\n甲=甲\n 道具 = 到具 ')).toEqual([
      { from: '沈知予', to: '沈知鱼' },
      { from: '道具', to: '到具' },
    ]);
  });
});
