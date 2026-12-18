import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { createApp } from '../../../app';
import { signToken } from '../../../middleware/auth';
import { readDuanjuProject } from '../../../routes/duanju/project';

const app = createApp();
let dir: string;
const route = '/api/works/w/duanju';
const review = () => request(app).post(route + '/delivery/e').set('Cookie', 'token=' + signToken());
const patch = () => request(app).patch(route).set('Cookie', 'token=' + signToken());
const cards = {
  summary:'日出', eventChain:['破晓'], conflict:'夜尽', characterRelations:'独自',
  emotionPoints:['惊喜'], visualActions:['抬头'], riskReplacements:[],
  confirmed:{summary:true,eventChain:true,conflict:true,characterRelations:true,emotionPoints:true,visualActions:true},
};
const seed = {
  revision:1, style:'写实', script:{confirmed:true,source:'manual',text:'天亮。',updatedAt:1},
  reviewCards:cards, characters:[], scenes:[], props:[], reviewNotes:[],
  episodes:[{id:'e',index:1,title:'序',synopsis:'天亮。',script:'场1 外 · 日\n天亮。'}],
  shots:[{id:'s',episodeId:'e',index:1,shotSize:'全景',cameraMove:'固定',staging:'门外',dialog:'',
    actionStart:'夜色',actionEnd:'出日',endState:'天亮',sound:'鸟鸣',characterIds:[],durationSec:6,
    scriptScene:1,gridParts:['景一','景二','景三','景四'],frames:[],gridPrompt:'',updatedAt:1,
    finalVideo:{path:'duanju/videos/one.mp4',uploadedAt:2}}],
};
beforeEach(async()=>{
  dir=await mkdtemp(join(tmpdir(),'delivery-'));
  vi.stubEnv('DATA_DIR',dir);
  vi.stubEnv('ACCESS_PASSWORD','test');
  const folder=join(dir,'works/w/duanju');
  await mkdir(join(folder,'videos'),{recursive:true});
  await writeFile(join(folder,'project.json'),JSON.stringify(seed));
  await writeFile(join(folder,'videos/one.mp4'),'test');
});
afterEach(async()=>{vi.unstubAllEnvs();await rm(dir,{recursive:true,force:true});});

it('改剧本清除旧确认，不能靠定稿通过审核', async()=>{
  await patch().send({revision:1,script:{...seed.script,text:'黄昏。'}}).expect(200);
  expect((await readDuanjuProject('w')).reviewCards.confirmed).toEqual({});
  await review().send({revision:2,shotIds:['s']}).expect(422);
});
it('只改一张卡须重新确认该项',async()=>{
  await patch().send({revision:1,reviewCards:{...cards,summary:'傍晚'}}).expect(200);
  const votes=(await readDuanjuProject('w')).reviewCards.confirmed;
  expect(votes?.summary).toBeFalsy();
  expect(votes?.conflict).toBe(true);
});
it('逐镜复核按版本保存，未审、漏镜或旧版本不得算作通过', async()=>{
  await review().send({revision:2,shotIds:['s']}).expect(409);
  await review().send({revision:1,shotIds:[]}).expect(422);
  const res=await review().send({revision:1,shotIds:['s']});
  expect(res.status,res.text).toBe(200);
  expect(res.body.deliveryReviews.e).toBeTruthy();
  await patch().send({revision:2,style:'水墨'}).expect(200);
  expect((await readDuanjuProject('w')).deliveryReviews?.e).toBeUndefined();
});

it('旧版整图提示词仅在四格完整有序且没有独立字段时回填，不自动覆盖手改或清空的分镜',async()=>{
  const gridPrompt='【镜头】全景\n第1格：夜\n第2格：云\n第3格：光\n第4格：日出\n要求：一致';
  const old={...seed.shots[0],gridParts:undefined,gridPrompt};
  const shots=[old,{...old,gridParts:[]},{...old,gridPrompt:gridPrompt.replace('第2格','第1格')}];
  await writeFile(join(dir,'works/w/duanju/project.json'),JSON.stringify({...seed,shots}));
  const p=await readDuanjuProject('w');
  expect(p.shots.map(s=>s.gridParts)).toEqual([['夜','云','光','日出'],[],[]]);
});
