import { readdir,readFile } from 'node:fs/promises';
import { worksDir } from '../routes/works/works';
import { join } from 'node:path';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { signToken } from '../middleware/auth';
import { chapterMsg, mkWork, seedMessages, seedWork, WID, readMessages } from './novel-fixture';
import { recordUsage } from '../services/usage';
import { writeJsonAtomic } from '../storage/store';
import { libraryDir } from '../routes/library/crud';
import { splitVolumes, scriptText } from '@shared/hooks/adaptation';
import { cost } from '@shared/hooks/usage';
import { dialogWindows } from '@shared/duanju/dialog';

beforeEach(()=>{vi.stubEnv('ACCESS_PASSWORD','studio-test');});
afterEach(()=>{vi.unstubAllEnvs();});
const cookie = ()=>'token='+signToken();

it('长篇按章分卷，复制名片和配音，不改动原书',async()=>{
  const app = createApp();
  await seedWork(mkWork({}, {characterIds:['a','lost'],itemIds:['box'],worldbookIds:['wb'],voiceMap:{小林:'v1'}}));
  await writeJsonAtomic(join(libraryDir('characters'),'a.json'), {id:'a',name:'小林',bio:'船长'});
  await writeJsonAtomic(join(libraryDir('items'),'box.json'),{id:'box',name:'礼盒',summary:'红纸'});
  await writeJsonAtomic(join(libraryDir('worldbooks'),'wb.json'),{id:'wb',name:'故事',raw:{
    entries:{'1':{uid:1,key:['乙'],content:'海上王国'},'2':{uid:2,disable:true,constant:true,content:'废弃地名'}},
  }});
  const chapters = [chapterMsg('m1',1,'甲'.repeat(60000)+'窗边'),chapterMsg('m2',2,'乙'.repeat(60000))];
  await seedMessages(chapters);
  const url = '/api/works/'+WID+'/convert-to-duanju';
  await request(app).post(url).set('Cookie',cookie()).send({}).expect(400);
  await request(app).post(url).set('Cookie',cookie()).send({first:2,last:1,inherit:true}).expect(400);
  const r=await request(app).post(url).set('Cookie',cookie()).send({first:2,last:2,inherit:true}).expect(201);
  expect(r.body.missing).toEqual(['lost']);
  const project=await request(app).get('/api/works/'+r.body.work.id+'/duanju').set('Cookie',cookie()).expect(200);
  expect(project.body.characters[0]).toMatchObject({name:'小林',profile:'船长',voiceId:'v1'});
  expect(project.body.props[0].spec).toContain('红纸');
  expect(project.body.protagonists).toContain('海上王国');
  expect(project.body.protagonists).not.toContain('废弃地名');
  expect(project.body.script.text).not.toContain('窗边');
  expect(project.body.protagonists).toContain('窗边');
  expect(await readMessages()).toEqual(chapters);
});
it('整章切分保序且精确计算标题及分隔符',()=>{
  const chapters=[1,2,3].map(index=>({index,title:'一',content:'正文'}));
  const limit=scriptText(chapters.slice(0,2)).length;
  expect(splitVolumes(chapters,limit).map(v=>v.length)).toEqual([2,1]);
  expect(splitVolumes(chapters,limit-1).flat()).toEqual(chapters);
});
it('后台概览聚合用量，不返回正文，未登录不可读',async()=>{
  const app=createApp();
  const row={unit:'voice' as const,model:'测试',quantity:500};
  await Promise.all([recordUsage(row),recordUsage(row)]);
  const url='/api/llm/tasks/overview';
  await request(app).get(url).expect(401);
  const r=await request(app).get(url).set('Cookie',cookie()).expect(200);
  expect(r.body.usage).toEqual([{...row,quantity:1000}]);
  expect(cost(row,1.2)).toBeCloseTo(0.6);
  expect(r.body.recent).toEqual([]);
});
it('多人共用秒级窗口，保留前两秒动作，结束时刻不漂移',()=>{
  expect(dialogWindows('走；等一下','甲、乙',6)).toEqual([
    {name:'甲',line:'走',start:2,end:3},{name:'乙',line:'等一下',start:3,end:6},
  ]);
});

it('阻止误删被章节引用的角色卡，解绑后恢复正常删除',async()=>{
  const app=createApp();
  await seedWork(mkWork({}, {bindings:[{kind:'character',assetId:'bound',status:'active',fromChapter:3}]}));
  await writeJsonAtomic(join(libraryDir('characters'),'bound.json'), {id:'bound',name:'甲'});
  const remove = ()=>request(app).delete('/api/characters/bound').set('Cookie',cookie());
  await remove().expect(409);
  await seedWork(mkWork());
  await remove().expect(204);
});

it('删除作品后保留隔离副本，含正文',async()=>{
  await seedWork(mkWork({}));
  await seedMessages([chapterMsg('m1',1,'待找回的原文')]);
  await request(createApp()).delete('/api/works/'+WID).set('Cookie',cookie()).expect(200);
  const dir=join(worksDir(),'..','trash',WID);
  const [name]=await readdir(dir);
  const app=createApp();
  await request(app).get('/api/trash').expect(401);
  const reader='token='+signToken({uid:'guest',role:'reader'});
  await request(app).get('/api/trash').set('Cookie',reader).expect(403);
  await request(app).post('/api/trash/'+WID+'/'+name).set('Cookie',reader).expect(403);
  const list=await request(app).get('/api/trash').set('Cookie',cookie()).expect(200);
  expect(list.body[0].snapshot).toBe(name);
  expect(await readFile(join(dir,name!,'messages.jsonl'),'utf8')).toContain('待找回的原文');
  const path='/api/trash/'+WID+'/'+name;
  await request(app).post(path).set('Cookie',cookie()).expect(200);
  await request(app).post(path).set('Cookie',cookie()).expect(409);
  expect((await readMessages())[0]?.content).toBe('待找回的原文');
});
