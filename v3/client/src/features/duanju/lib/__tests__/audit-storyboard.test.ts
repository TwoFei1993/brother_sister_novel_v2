import { expect, it } from 'vitest';
import { DuanjuShotSchema, newDuanjuProject, type DuanjuShot } from '@shared/duanju';
import { parseStoryboard } from '../prompts/prompts-storyboard';

const project = newDuanjuProject({style:'写实',targetEpisodes:1,protagonists:'甲'},1);
project.characters = [{id:'a',name:'甲',profile:'短发',sheetImages:[],updatedAt:1}];
project.scenes = [{id:'s',name:'河岸',spec:'长堤',images:[],updatedAt:1}];
const raw = {scriptScene:1, actionStart:'站立',actionEnd:'下船',endState:'上岸',
  scene:' 河岸 ',characters:['甲 '],dialog:'快走！',speaker:'甲',sound:'两短一长汽笛',
  durationSec:6,gridParts:['一','二','三','四'],onScreenText:'渡口'};
const parse = (patch:Partial<typeof raw>={}) => parseStoryboard(JSON.stringify([{...raw,...patch}]), 'ep', project)[0]!;

it('旧镜字段往返并保留剧本声音，清理首尾空格',()=>{
  expect(DuanjuShotSchema.parse({...parse(), createdAt:12})).toMatchObject({
    createdAt:12,sound:'两短一长汽笛',scriptScene:1,characterIds:['a'],sceneId:'s',
  });
  expect(parseStoryboard('[{}]', 'ep', project)).toEqual([]);
});
it('未知名称保留在草稿，便于复核',()=>{
  expect(parse({scene:'深山',characters:['甲','乙']})).toMatchObject({unresolvedCharacters:['乙'],unresolvedScene:'深山'});
});

const script = '## 场1 外·河岸·日\n甲：快走！\n[SFX]两短一长汽笛[/SFX]\n[画面文字]渡口';
async function check(shots:DuanjuShot[], text=script) {
  const { auditStoryboard } = await import('@shared/duanju/storyboard-audit');
  return auditStoryboard({...project,episodes:[{id:'ep',index:1,title:'第一集',synopsis:'',script:text}],shots},'ep')
    .filter(i=>i.severity==='error').map(i=>i.code);
}
it('逐场检查，不允许一句重复抵两次、错片场、失效引用或缺失声音文字',async()=>{
  expect(await check([parse()])).toEqual([]);
  expect(await check([parse({sound:'',onScreenText:''})],script+'\n甲：快走！\n场2 内·门厅·日\n甲：进门。')).toEqual(
    expect.arrayContaining(['SCENE_MISSING','DIALOG_MISSING','SOUND_MISSING','TEXT_MISSING']));
  expect(await check([{...parse(),characterIds:['错'],sceneId:'错',gridParts:['{SU}'],durationSec:3}])).toEqual(
    expect.arrayContaining(['CAST','LOCATION','GRID','PLACEHOLDER','DURATION']));
  expect(await check([parse({dialog:'我才没有说过这个。'})])).toContain('DIALOG_EXTRA');
});
it('跨镜拆分台词后保持次序和原说话人，局部改动会重新验收',async()=>{
  const a=parse({dialog:'快'}), b={...parse({dialog:'走！',sound:'',onScreenText:''}),id:'b',index:2};
  expect(await check([a,b])).toEqual([]);
  expect(await check([a,{...b,speaker:'乙'}])).toContain('DIALOG_MISSING');
});

it('局部补镜按同集镜号插入，不清空原镜头、成品和其他集',async()=>{
  const { insertDraft } = await import('../../storyboard/audit/insert');
  const original = {...parse(),finalVideo:{path:'duanju/videos/example.mp4',uploadedAt:1}};
  const other = {...parse(),episodeId:'other'};
  const after = {...parse(),index:2};
  const result = insertDraft([original,other,after], 'ep', 1);
  expect(result.find(s=>s.id===original.id)).toEqual(original);
  expect(result.find(s=>s.id===other.id)).toEqual(other);
  expect(result.find(s=>s.id===after.id)?.index).toBe(3);
  expect(result.find(s=>s.index===2)?.finalVideo).toBeUndefined();
});

it('动作解释冒号不当对白，括号、混合冒号、已知角色带动作和冒号前空格可识别',async()=>{
  const text='场1 外·山脚·日\n双钩快了一倍：左钩虚点咽喉，右钩实取小腹。\n甲（低声） : 快走！';
  expect(await check([parse({onScreenText:''})],text)).toEqual([]);
  expect(await check([parse({onScreenText:''})],'场1 外·山脚·日\n甲回头：快走！')).toEqual([]);
  expect(await check([parse({onScreenText:''})],'场1 外·山脚·日\n甲乙：快走！')).toContain('DIALOG_MISSING');
  expect(await check([parse({onScreenText:''})],'场1 外·山脚·日\n甲：快走！\n乙:停下！')).toContain('DIALOG_MISSING');
});

it('旧记录缺四格、帧、道具集合时提示待修订且视频提示词预览可用', async()=>{
  const shot = parse();
  Reflect.deleteProperty(shot,'gridParts');
  Reflect.deleteProperty(shot,'frames');
  Reflect.deleteProperty(shot,'propIds');
  expect(await check([shot])).toContain('GRID');
  const { buildLocalVideoPrompt,buildVideoPrompt }=await import('../prompts/prompts-video');
  expect(buildVideoPrompt(shot,project)).toBeTruthy();
  expect(buildLocalVideoPrompt(shot,project.characters)).toBeTruthy();
});
