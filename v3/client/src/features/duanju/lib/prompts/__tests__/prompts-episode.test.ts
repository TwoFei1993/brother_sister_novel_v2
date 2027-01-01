/**
 * 分集剧本三种模式的提示词组装与产出校验（设计共识 2026-11-26 第 3.3 节）
 */
import { describe, expect, it } from 'vitest';

import type { DuanjuEpisode, DuanjuProject } from '@shared/duanju';
import { newDuanjuProject } from '@shared/duanju';

import { assembleEpisodeSource } from '../../pipeline/source';
import {
  buildAdaptMessages,
  buildContinueMessages,
  buildRewriteMessages,
  cleanEpisodeScript,normalizeSceneTime,splitSceneDialogue,
  validateEpisodeScript,
} from '../prompts-episode';
import { ADAPT_SYSTEM, CONTINUE_SYSTEM, REWRITE_SYSTEM } from '../prompts-episode-rules';

const NOVEL = '第 1 章 出发\n小明出了门。\n第 2 章 到达\n小明到了。\n第 3 章 回家\n小明回了家。';

function episode(index: number, overrides: Partial<DuanjuEpisode> = {}): DuanjuEpisode {
  return {
    id: `ep-${index}`,
    index,
    title: `标题${index}`,
    synopsis: `梗概${index}`,
    sourceStart: `第 ${index} 章`,
    sourceEnd: ['', '小明出了门。', '小明到了。', '小明回了家。'][index],
    ...overrides,
  };
}

function project(overrides: Partial<Pick<DuanjuProject, 'script' | 'episodes'>> = {}): DuanjuProject {
  const p = newDuanjuProject({ targetEpisodes: 12, style: '动漫风', protagonists: '' }, 1);
  return {
    ...p,
    reviewCards: { ...p.reviewCards, summary: '少年剑修夺魁', conflict: '祖剑之争', characterRelations: '师兄妹' },
    characters: [
      { id: 'c1', name: '陆惊尘', profile: `黑发高马尾，${'很长的档案'.repeat(20)}`, sheetImages: [], updatedAt: 1 },
      { id: 'c2', name: '沈青鸾', profile: '白上衣青绿百褶裙', sheetImages: [], updatedAt: 1 },
    ],
    scenes: [{ id: 's1', name: '比剑台', spec: `青灰石砖，${'很长的场景描述'.repeat(15)}`, images: [], updatedAt: 1 }],
    ...overrides,
  };
}

type Messages = Array<{ role: string; content: string }>;
const split = (m: Messages): [string, string] => [m[0]!.content, m[1]!.content];
const userOf = (m: Messages): string => m[1]!.content;

describe('改编：从原文切片', () => {
  const ep = episode(2);
  const p = project({ script: { source: 'pasted', text: NOVEL, confirmed: true, scope: 'full', updatedAt: 1 }, episodes: [episode(1), ep, episode(3)] });

  it('系统词是改编纪律；用户消息带审核卡、人物与场景清单（截断）、本集梗概与原文切片', () => {
    const [system, user] = split(buildAdaptMessages(p, ep, assembleEpisodeSource(p, ep)));
    expect(system).toBe(ADAPT_SYSTEM);
    expect(system).toContain('忠实原文');
    expect(user).toContain('剧情概括：少年剑修夺魁');
    expect(user).toContain('- 陆惊尘：黑发高马尾，');
    expect(user).not.toContain('很长的档案'.repeat(20)); // 档案截断，不整段带入
    expect(user).toContain('- 比剑台：青灰石砖，');
    expect(user).toContain('第 2 集《标题2》');
    expect(user).toContain('本集梗概：梗概2');
    expect(user).toContain('下一集梗概（不要写进去）：梗概3');
    expect(user).toContain(`【本集对应原文】\n第 2 章 到达\n小明到了。`);
    expect(user).not.toContain('小明回了家'); // 别的集的原文不进来
    expect(user).toContain('请输出第 2 集完整剧本');
  });

  it('上一集已有剧本时带它的结尾做开场承接', () => {
    const p2 = project({
      script: { source: 'pasted', text: NOVEL, confirmed: true, scope: 'full', updatedAt: 1 },
      episodes: [episode(1, { script: '第一集正文', scriptSource: 'adapted' }), ep],
    });
    const user = userOf(buildAdaptMessages(p2, ep, assembleEpisodeSource(p2, ep)));
    expect(user).toContain('上一集结尾（开场承接它的状态，不复述）：\n…第一集正文');
    expect(user).not.toContain('下一集梗概'); // 没有下一集就不带
  });

  it('未定位的集：范围说明进提示词，限定只写本集', () => {
    const p3 = project({
      script: { source: 'pasted', text: NOVEL, confirmed: true, scope: 'full', updatedAt: 1 },
      episodes: [episode(1), episode(2, { sourceStart: '找不到', sourceEnd: '找不到' }), episode(3)],
    });
    const user = userOf(buildAdaptMessages(p3, p3.episodes[1]!, assembleEpisodeSource(p3, p3.episodes[1]!)));
    expect(user).toContain('范围说明：未找到本集在原文中的确切位置');
    expect(user).toContain('只写本集梗概对应的情节');
  });
});

it('计划最后一集的改编、续写和重写都收束主线', () => {
  const ep=episode(12);
  const p=project({episodes:[ep]});
  const src=assembleEpisodeSource(p,ep);
  for(const messages of [buildAdaptMessages(p,ep,src),buildContinueMessages(p,ep,src),buildRewriteMessages(p,ep,'剧本','修改')]){
    expect(messages[0]!.content).toContain('收束主线');
    expect(messages[0]!.content).not.toContain('结尾停在悬念钩子上');
  }
});

describe('续写：按梗概', () => {
  const p = project({
    script: { source: 'pasted', text: '第 1 集的剧本正文', confirmed: true, scope: 'episode1', updatedAt: 1 },
    episodes: [
      episode(1),
      episode(2),
      episode(3, { script: '第三集正文开头\n场2 对白\n结尾', scriptSource: 'continued', scriptUpdatedAt: 9 }),
      episode(4),
    ],
  });

  it('系统词是续写纪律；用户消息带前文剧本全文（第 1 集读原文）与格式范例，不带原文切片', () => {
    const ep = p.episodes[1]!;
    const [system, user] = split(buildContinueMessages(p, ep, assembleEpisodeSource(p, ep)));
    expect(system).toBe(CONTINUE_SYSTEM);
    expect(system).toContain('不越界');
    expect(user).toContain(`【最近剧本（全文）】\n第 1 集《标题1》：\n第 1 集的剧本正文`);
    expect(user).toContain('【前文格式范例】');
    expect(user).toContain('第 1 集的剧本正文'); // 第 1 集没有另存剧本：格式范例也取自原文
    expect(user).not.toContain('【本集对应原文】');
  });

  it('乱序保存时仍按集号选最近两集和格式范例，不改动原数组', () => {
    const ep = episode(4);
    const shuffled = project({ ...p, episodes: [
      p.episodes[2]!, episode(2, { script:'第二集正文' }), ep, p.episodes[0]!,
    ] });
    const user = userOf(buildContinueMessages(shuffled, ep, assembleEpisodeSource(shuffled, ep)));
    expect(user).toContain('【最近剧本（全文）】\n第 2 集');
    expect(user).toContain('【前文格式范例】（排版与写法照此）\n第三集正文开头');
    expect(shuffled.episodes.map(e => e.index)).toEqual([3,2,4,1]);
  });

  it('最近两集全文 + 更早各集只带结尾', () => {
    const ep = p.episodes[3]!;
    const user = userOf(buildContinueMessages(p, ep, assembleEpisodeSource(p, ep)));
    expect(user).toContain('第 3 集《标题3》：\n第三集正文开头');
    expect(user).toContain(`【前文格式范例】（排版与写法照此）\n第三集正文开头`);
    expect(user).not.toContain('【更早各集结尾】'); // 只有 2 集前文：全部全文带入
  });
});

describe('重写：按作者意见', () => {
  it('系统词是重写纪律；用户消息带现有剧本与意见，不带原文', () => {
    const p = project({ script: { source: 'pasted', text: NOVEL, confirmed: true, scope: 'full', updatedAt: 1 }, episodes: [episode(1)] });
    const [system, user] = split(
      buildRewriteMessages(p, p.episodes[0]!, '场1 内·比剑台·日\n陆惊尘：拔剑吧。', '场2 的对白太生硬，改得口语一些'),
    );
    expect(system).toBe(REWRITE_SYSTEM);
    expect(system).toContain('只改修改意见涉及的部分');
    expect(user).toContain('【作者修改意见】\n场2 的对白太生硬，改得口语一些');
    expect(user).toContain('【本集现有剧本】\n场1 内·比剑台·日\n陆惊尘：拔剑吧。');
    expect(user).not.toContain('小明出了门');
  });
});

describe('产出清洗与校验', () => {
  it('剥代码块围栏与首尾解释行', () => {
    expect(cleanEpisodeScript('```\n场1 内·比剑台·日\n正文\n```\n\n希望符合预期')).toBe('场1 内·比剑台·日\n正文');
    expect(cleanEpisodeScript('以下是第 2 集剧本：\n场1 外·山道·日\n正文')).toBe('场1 外·山道·日\n正文');
  });

  it('原文改编拦截沿用上集编号、缺对白、超场次和篇幅异常',()=>{
    const scenes=Array.from({length:8},(_,i)=>'场'+(i+1)+' 内·小屋·日\n'+'雨'.repeat(90)+'\n阿南：走吧，再不出发就要错过最后一班船了，你去把车开过来。');
    const valid=scenes.join('\n');
    expect(validateEpisodeScript(valid,true)).toBeNull();
    expect(validateEpisodeScript(valid+'[SFX][画面文字]车票[/SFX][/画面文字]',true)).toContain('配对');
    expect(validateEpisodeScript(valid.replace('场2','[SFX]\n场2')+'[/SFX]',true)).toContain('配对');
    for(const label of ['画面文字','旁白说明','地点','备注','时间']){
      expect(validateEpisodeScript(valid.replaceAll('阿南：',label+'：'),true)).toContain('对白');
    }
    expect(validateEpisodeScript(valid.replaceAll('阿南：','[画面文字]\n阿南：').replaceAll('过来。','过来。\n[/画面文字]'),true)).toContain('对白');
    expect(validateEpisodeScript(valid.replaceAll(/阿南：.+/g,'阿南：走。'),true)).toContain('秒');
    expect(validateEpisodeScript(valid.replaceAll('阿南：','动作：'),true)).toContain('对白');
    expect(validateEpisodeScript(valid+'[/SFX][SFX]',true)).toContain('配对');
    expect(validateEpisodeScript(valid.replace('场1','场7'),true)).toContain('编号');
    expect(validateEpisodeScript(valid.replace('阿南：走吧，再不出发就要错过最后一班船了，你去把车开过来。',''),true)).toContain('对白');
    expect(validateEpisodeScript(valid+'\n'+valid,true)).toContain('场次');
    expect(validateEpisodeScript(valid.replaceAll('雨'.repeat(90),'雨'.repeat(40)),true)).toContain('800');
  });
  it('空 / 过短 → 人话原因；正常 → null', () => {
    expect(validateEpisodeScript('  \n ')).toBe('模型没有输出剧本');
    expect(validateEpisodeScript('短'.repeat(199))).toContain('剧本过短');
    expect(validateEpisodeScript('场一' + ' \n'.repeat(120) + '结束')).toContain('剧本过短');
    expect(validateEpisodeScript('字'.repeat(200))).toBeNull();
  });
});
it('明确时段归一到场头日夜并保留动作时间，不猜雨后或傍晚，不改台词',()=>{
 const s='场1 外·树下·午后  \n她坐下。\n阿南：雨后见。\n场2 内·屋里·深夜\n灯灭了。';
 expect(normalizeSceneTime(s)).toBe('场1 外·树下·日\n午后，她坐下。\n阿南：雨后见。\n场2 内·屋里·夜\n深夜，灯灭了。');
 for(const when of ['雨后','傍晚','日','夜']){
   const t='场1 外·门口·'+when+'\n雨停了。';
   expect(normalizeSceneTime(t)).toBe(t);
 }
 expect(normalizeSceneTime('场1 外·门口·上午\n小林：慢点。')).toContain('日\n上午。\n小林：慢点。');
});
it('动作与角色对白连在同一行时只分离原文已知姓名，保留引语和标签',()=>{
 const source='林青点头，章宁说话。';
 const raw='场1 内·门厅·日\n有人敲门。林青：是我。章宁：进来！';
 const clean=splitSceneDialogue(raw,source);
 expect(clean).toBe('场1 内·门厅·日\n有人敲门。\n林青：是我。\n章宁：进来！');
 expect(splitSceneDialogue(clean,source)).toBe(clean);
 for(const s of ['灯亮。章宁说：别走。','她看留言：“你好。林青：来信。”','他问。陌生人：你好。','[画面文字]留言。林青：回去。[/画面文字]','灯亮。字幕：明日。']){
   expect(splitSceneDialogue(s,source)).toBe(s);
 }
});
