/**
 * 12-08 新增护栏与机检的单测（审计发现这一整批零测试）：情绪护栏 / 危险运镜 / 状态承接 / 10 维度行 /
 * 时长闭合 / 区分度自检 / 分镜整集机检。
 */
import { describe, expect, it } from 'vitest';

import {
  applyEmotionGuardrails,
  BARE_EMOTION_RE,
  sanitizeCameraMove,
  STATE_CARRY_LINE,
} from '../prompts/prompts-video-guardrails';
import {
  cnLightLine,
  materialLine,
  subjectScaleLine,
  validateCharacterDistinctness,
  validateEpisodeDuration,
} from '../prompts/prompts-dimensions';
import { checkEpisodeStoryboard } from '../storyboard-check';
import type { DuanjuShot } from '@shared/duanju';

const mk = (o: Partial<DuanjuShot>): DuanjuShot =>
  ({
    id: 's', episodeId: 'e', index: 1, shotSize: '中景', cameraMove: '固定',
    actionStart: '甲站在窗边', actionEnd: '甲转身', staging: '画面中央', dialog: '',
    gridParts: [
      '甲站在窗边，目光落在桌上的信封，右手按住信封一角',
      '甲右手拿起信封，左手托住信封底部，目光仍落在封口上',
      '甲用拇指挑开封口，目光落在信纸第一行，肩膀微微下沉',
      '甲抬眼看向门口，信纸捏在右手，左手垂在身侧，下颌微收',
    ],
    gridPrompt: '', frames: [], characterIds: [], propIds: [], sceneId: null, updatedAt: 1,
    endState: '甲在窗边，手持信封', durationSec: 6, hookType: 'reveal',
    ...o,
  }) as DuanjuShot;

describe('情绪护栏', () => {
  it('裸情绪词转成微表情短语，未命中原文透传', () => {
    expect(applyEmotionGuardrails('甲愤怒地回头')).toContain('jaw setting');
    expect(applyEmotionGuardrails('甲拿起杯子')).toBe('甲拿起杯子');
  });

  it('输出里没有会画到最大档的 widening / parting', () => {
    const out = applyEmotionGuardrails('瞪眼 惊恐 震惊 愤怒 崩溃 狂喜 狰狞 紧张 伤心 害怕');
    expect(out).not.toMatch(/widen|part(ing|ed)/);
    expect(BARE_EMOTION_RE.test(out)).toBe(false);
  });
});

describe('必崩运镜收敛', () => {
  it.each([
    ['360度环绕', '缓慢小幅度横移'],
    ['剧烈震动', '轻微手持晃动感'],
    ['急速变焦', '缓慢推近'],
  ])('%s → %s', (raw, safe) => {
    expect(sanitizeCameraMove(raw)).toContain(safe);
  });

  it('安全运镜原样返回', () => {
    expect(sanitizeCameraMove('缓慢推近')).toBe('缓慢推近');
  });
});

describe('状态承接句', () => {
  it('带上一镜状态原文', () => {
    expect(STATE_CARRY_LINE('右手仍捂着肩伤')).toContain('右手仍捂着肩伤');
  });
});

describe('10 维度行', () => {
  it('主体占比：五档景别都有可执行比例，未知景别有兜底', () => {
    for (const s of ['远景', '全景', '中景', '近景', '特写']) expect(subjectScaleLine(s)).toMatch(/画面/);
    expect(subjectScaleLine('怪景别')).toContain('人物主体清晰');
  });

  it('特写行写两眼入画、鼻梁中线，不写「充满画面」', () => {
    const t = subjectScaleLine('特写');
    expect(t).toContain('两眼完整入画');
    expect(t).not.toContain('充满画面');
  });

  it('材质：写实写皮肤纹理，二维写线条色块，均不含否定半句', () => {
    expect(materialLine('写实')).toContain('自然纹理');
    expect(materialLine('国漫')).toContain('线条与色块');
    for (const s of ['写实', '国漫', '3D 卡通']) expect(materialLine(s)).not.toMatch(/绝非|不脏不糊/);
  });

  it('光源：按场景/站位关键词推断，推断不出不注入', () => {
    expect(cnLightLine('烛台', '')).toContain('烛火');
    expect(cnLightLine('空旷荒原', '')).toBeNull();
    expect(cnLightLine('烛台', '')).not.toContain('禁');
  });
});

describe('时长闭合', () => {
  it('缺时长与总量偏差都提示；闭合时通过', () => {
    expect(validateEpisodeDuration([{ index: 1, durationSec: undefined }])[0]).toContain('未标时长');
    const shots = [{ index: 1, durationSec: 30 }, { index: 2, durationSec: 30 }];
    expect(validateEpisodeDuration(shots, 120)[0]).toContain('相差');
    expect(validateEpisodeDuration(shots, 60)).toEqual([]);
  });
});

describe('角色区分度自检', () => {
  it('档案无外貌特征 / 两人档案完全相同都提示', () => {
    expect(validateCharacterDistinctness([{ name: '甲', profile: '一个普通人物角色设定' }])[0]).toContain('无外貌特征');
    const same = '清瘦书生，眉目疏朗，旧青布冠';
    expect(validateCharacterDistinctness([{ name: '甲', profile: same }, { name: '乙', profile: same }])[0]).toContain('完全相同');
  });
});

describe('分镜整集机检 checkEpisodeStoryboard', () => {
  it('干净分镜只剩钩子类提示或零提示', () => {
    const issues = checkEpisodeStoryboard([mk({ index: 1 }), mk({ index: 2, shotSize: '近景', hookType: 'callback' })]);
    expect(issues).toEqual([]);
  });

  it('相邻镜同景别同运镜提示', () => {
    const issues = checkEpisodeStoryboard([mk({ index: 1 }), mk({ index: 2 })]);
    expect(issues.some((m) => m.includes('同景别'))).toBe(true);
  });

  it('有台词镜头超过 7 秒提示拆镜', () => {
    const issues = checkEpisodeStoryboard([mk({ index: 1, dialog: '你来了。', speaker: '甲', durationSec: 8 })]);
    expect(issues.some((m) => m.includes('对口型'))).toBe(true);
  });

  it('字幕卡/黑屏提示改走剪辑', () => {
    const issues = checkEpisodeStoryboard([mk({ gridParts: ['黑屏，字幕卡：三天后', '甲站在窗边，目光落在桌上', '甲拿起信封看着', '甲抬眼看向门口走过去'] })]);
    expect(issues.some((m) => m.includes('字幕卡'))).toBe(true);
  });

  it('一格内 2 处以上切镜才提示；单个切点放行（快切单元口径）', () => {
    const one = checkEpisodeStoryboard([mk({ gridParts: ['甲站在窗边，目光落在桌上，镜头切到近景特写信封', '甲拿起信封', '甲拆开封口看着', '甲抬眼看向门口走过去'] })]);
    expect(one.some((m) => m.includes('切镜'))).toBe(false);
    const two = checkEpisodeStoryboard([mk({ gridParts: ['甲站在窗边，镜头切到信封，再切到门口，目光落在门上', '甲拿起信封', '甲拆开封口看着', '甲抬眼看向门口走过去'] })]);
    expect(two.some((m) => m.includes('切镜'))).toBe(true);
  });

  it('角度写法放行，厘米/毫米微计量仍提示', () => {
    const ok = checkEpisodeStoryboard([mk({ gridParts: ['甲躯干前倾 45 度，右手按住信封一角，目光落在桌上', '甲拿起信封', '甲拆开封口看着', '甲抬眼看向门口走过去'] })]);
    expect(ok.some((m) => m.includes('微计量'))).toBe(false);
    const bad = checkEpisodeStoryboard([mk({ gridParts: ['甲向前挪动 30 厘米，右手按住信封一角，目光落在桌上', '甲拿起信封', '甲拆开封口看着', '甲抬眼看向门口走过去'] })]);
    expect(bad.some((m) => m.includes('微计量'))).toBe(true);
  });
});

it('按镜号提示失效角色和场景引用，空镜允许无角色', () => {
  const issues = checkEpisodeStoryboard([
    mk({index: 1, characterIds:['已删除'], sceneId:'旧场景'}),
    mk({index: 2, characterIds:[], sceneId:null}),
  ], undefined, [], [{id:'新场景'}]);
  expect(issues.join('\n')).toContain('S1 角色引用失效');
  expect(issues.join('\n')).toContain('S1 场景引用失效');
  expect(issues.join('\n')).toContain('S2 未绑定场景');
  expect(issues.join('\n')).not.toContain('S2 角色引用失效');
});
