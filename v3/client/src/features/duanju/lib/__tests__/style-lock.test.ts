/**
 * 画风锁测试（2026-12-08，兰若寺实测：角色图/场景图画风不一，改图模型跟参考图走，一张图漫画与真人混出）。
 * 验收标准：每一种出图提示词里都有画风锁；非写实画风的提示词里不出现「光影真实」。
 */
import { describe, expect, it } from 'vitest';

import { anchorPortraitPrompt, characterQuadSheetPrompt, propImagePrompt, qualityLine, styleLock } from '../prompts/prompts-image';
import { sceneImagePrompt } from '../prompts/prompts-scene';
import { buildFramePrompt, buildGridPrompt, frameBodyRefImage } from '../prompts/prompts-storyboard';
import type { DuanjuProject, DuanjuShot } from '@shared/duanju';

const shot = {
  id: 's1', episodeId: 'ep1', index: 1, shotSize: '中景', cameraMove: '固定',
  actionStart: '起', actionEnd: '终', staging: '画面中央', dialog: '',
  gridParts: ['甲在桌前抬头', '甲起身', '甲转身', '甲离开'], gridPrompt: '', frames: [],
  characterIds: [], propIds: [], sceneId: null, updatedAt: 1,
} as unknown as DuanjuShot;

const project = (style: string) =>
  ({ style, characters: [], scenes: [], props: [], episodes: [{ id: 'ep1', index: 1 }], shots: [] }) as unknown as DuanjuProject;

describe('画风锁：每种出图提示词都带', () => {
  it('国漫锁句声明二维手绘，且声明参考图只提供长相发型服装', () => {
    const lock = styleLock('国漫');
    expect(lock).toContain('二维手绘国风动漫插画');
    expect(lock).toContain('参考图只提供长相、发型与服装');
  });

  it('自定义画风也有兜底锁句', () => {
    expect(styleLock('赛博朋克')).toContain('赛博朋克');
  });

  it.each(['国漫', '动漫风', '水墨', '3D 卡通'])('%s：帧提示词（普通/参考模式）与四宫格都含画风锁，且不含「光影真实」', (style) => {
    const p = project(style);
    const lock = styleLock(style);
    for (const out of [
      buildFramePrompt(shot, 1, p),
      buildFramePrompt(shot, 1, p, { refMode: true }),
      buildGridPrompt(shot, shot.gridParts, p),
    ]) {
      expect(out).toContain(lock);
      expect(out).not.toContain('光影真实');
    }
  });

  it('写实画风保留「光影真实」', () => {
    expect(qualityLine('写实')).toContain('光影真实');
    expect(buildFramePrompt(shot, 1, project('写实'))).toContain('光影真实');
  });

  it('场景图/道具图/定妆四格/胸像都带画风锁', () => {
    const lock = styleLock('国漫');
    expect(sceneImagePrompt('国漫', '客房', '石墙木梁')).toContain(lock);
    expect(propImagePrompt('国漫', '铜灯', '铜绿锈迹')).toContain(lock);
    expect(characterQuadSheetPrompt('国漫', '宁采臣', '清瘦书生')).toContain(lock);
    expect(anchorPortraitPrompt('国漫', '宁采臣', '清瘦书生')).toContain(lock);
  });

  it('场景模板里不含现代示例物件（沙发/路灯会被模型画进古代场景）', () => {
    const out = sceneImagePrompt('国漫', '僧舍客房', '石墙木梁，窗下旧木榻');
    expect(out).not.toContain('沙发');
    expect(out).not.toContain('路灯');
  });

  it('三参考的身体参考图取最新一张【正面全身】（重出设定图后不再用旧画风那张）', () => {
    const img = (id: string, path: string, prompt: string) => ({ id, path, prompt }) as never;
    const p = {
      ...project('国漫'),
      characters: [{
        id: 'c1', name: '甲', profile: '乙', updatedAt: 1, refImageId: null,
        sheetImages: [
          img('1', 'old-body.png', '【正面全身】旧'),
          img('2', 'new-portrait.png', '新特写'),
          img('3', 'new-body.png', '【正面全身】新'),
        ],
      }],
    } as unknown as DuanjuProject;
    const s = { ...shot, characterIds: ['c1'] } as DuanjuShot;
    expect(frameBodyRefImage(s, p)).toBe('new-body.png');
  });

  it('定妆四格 prompt 覆盖路由所需四格与画风锁', () => {
    const quad = characterQuadSheetPrompt('国漫', '宁采臣', '清瘦书生');
    const lock = styleLock('国漫');
    expect(quad).toContain(lock);
    expect(quad).toContain('正面特写');
    expect(quad).toContain('侧面特写');
    expect(quad).toContain('正面全身');
    expect(quad).toContain('背面全身');
    // 2026-12-12 实图目检两轮：首版边距句被模型打折执行——强化为具体数字约束
    expect(quad).toContain('各留至少 10% 纯白边距');
    expect(quad).toContain('完整露出鞋底');
  });

  it('二维画风的四格不含写实用语；写实画风保留原写法', () => {
    const cn = characterQuadSheetPrompt('国漫', '甲', '乙');
    expect(cn).not.toContain('纤毫毕现');
    expect(cn).not.toContain('影棚级柔光');
    expect(cn).toContain('都用线条和色块概括');
    expect(characterQuadSheetPrompt('写实', '甲', '乙')).toContain('毛发纤毫毕现');
  });

  it('二维画风的场景图要求与人物同一套线稿；写实不加且无空行', () => {
    expect(sceneImagePrompt('国漫', '客房', '石墙')).toContain('线稿一致');
    const real = sceneImagePrompt('写实', '客房', '石墙');
    expect(real).not.toContain('线稿一致');
    expect(real).not.toMatch(/\n\n/);
  });

  it('写实场景图走实拍语境，不走「概念图」任务词（2026-12-14 D 臂盲评 2.5→6.0：概念词把模型带进 3D 渲染模式）', () => {
    const real = sceneImagePrompt('写实', '北城楼城头', '青砖垛口');
    expect(real).toContain('真实拍摄现场用相机拍下的实景照片');
    expect(real).not.toContain('概念图');
    expect(real).not.toContain('边缘光');
    // 「使用痕迹」列举句实测有害（固化版 4.6 vs 无此句实验版 6.0）：细节列举被模型画成贴图化假细节
    expect(real).not.toContain('使用痕迹');
    const anime = sceneImagePrompt('国漫', '客房', '石墙');
    expect(anime).toContain('场景概念图');
  });

  it('国漫画风层不再是泛泛一句，明确二维线稿', () => {
    expect(characterQuadSheetPrompt('国漫', '甲', '乙')).toContain('二维国风动漫插画');
  });
});
