import {expect,it,vi} from 'vitest';
import request from 'supertest';
import {createApp} from '../app';
import {signToken} from '../middleware/auth';
import {chapterMsg,readMessages,seedMessages,WID} from './novel-fixture';
import {polishCandidate,polishIndex} from '@shared/hooks/novel-review';
import {reviseChapter} from '@shared/hooks/chapter-check';
import {MAX_SWIPES} from '@shared/hooks/generation-flow';

const original='风吹开院门，灯下那张纸落在地上。';
const draft='风推开院门，灯下那张纸飘落在地。';
const input={versionId:'one-v1',content:original,draft};
it('历史空稿可切回已有正文，但不能确认采纳空稿',async()=>{
  vi.stubEnv('ACCESS_PASSWORD','mock-review');
  const app=createApp();
  const old=chapterMsg('one',1,'');
  old.swipes.push(chapterMsg('other',1,original).swipes[0]!);
  await seedMessages([old]);
  const version={versionId:input.versionId,content:''};
  const url='/api/works/'+WID+'/messages/one/';
  await request(app).post(url+'accept').set('Cookie','token='+signToken()).send(version).expect(400);
  await request(app).post(url+'select').set('Cookie','token='+signToken())
    .send({...version,candidate:{versionId:'other-v1',content:original}}).expect(200);
  expect((await readMessages())[0]!.content).toBe(original);
});
it('旧稿生成润色候选后手改需另存，不能冒充之前的基稿',()=>{
  const before=polishCandidate(chapterMsg('one',1,original),draft);
  const edited=reviseChapter(before,'另存的新版本。');
  expect(edited.swipes[0]!.content).toBe(original);
  expect(polishIndex(edited)).toBe(-1);
  expect(polishIndex(before)).toBe(1);
});
const post=()=>{
  vi.stubEnv('ACCESS_PASSWORD','mock-review');
  return request(createApp()).post('/api/works/'+WID+'/messages/one/polish')
    .set('Cookie','token='+signToken());
};

it('不同版本或同版本正文改变时不覆盖新稿',async()=>{
  const m=chapterMsg('one',1,'已编辑。');
  await seedMessages([m]);
  await post().send(input).expect(409);
  await post().send({...input,versionId:'other',content:m.content}).expect(409);
  expect(await readMessages()).toEqual([m]);
});

it('追加候选保留后来新增的版本、审核状态和已上架指针',async()=>{
  const m=chapterMsg('one',1,original);
  m.swipes[0]!.review={target:5200,status:'accepted',issues:[],outline:true};
  m.chapter!.publishedVersionId=input.versionId;
  m.swipes.push(chapterMsg('later',1,'另一份候选。').swipes[0]!);
  await seedMessages([m]);
  await post().send({...input,swipeId:2}).expect(400);
  await post().send(input).expect(200);
  const [saved]=await readMessages();
  expect({...saved,swipes:saved!.swipes.slice(0,2)}).toEqual(m);
  expect(saved!.swipes[2]).toMatchObject({content:draft,revisedFrom:input.versionId,
    review:{status:'pending',target:5200,outline:true}});
});

it('重复回包或超过候选上限不能继续追加',()=>{
  const m=chapterMsg('one',1,original);
  expect(()=>polishCandidate(polishCandidate(m,draft),draft)).toThrow(/已有/);
  m.swipes=Array.from({length:MAX_SWIPES},(_,i)=>({...m.swipes[0]!,id:String(i)}));
  expect(()=>polishCandidate(m,draft)).toThrow(/上限/);
});

it('按版本 ID 切换时核实基稿和候选正文，保留服务端后来新增的版本及已发布指针',async()=>{
  vi.stubEnv('ACCESS_PASSWORD','mock-review');
  const app=createApp();
  const select=()=>request(app).post('/api/works/'+WID+'/messages/one/select')
    .set('Cookie','token='+signToken());
  const m=polishCandidate(chapterMsg('one',1,original),draft);
  m.chapter!.publishedVersionId=input.versionId;
  const candidate={versionId:m.swipes[1]!.id,content:draft};
  m.swipes.splice(1,0,chapterMsg('other',1,'新版本').swipes[0]!);
  await seedMessages([m]);
  const data={versionId:input.versionId,content:original,candidate};
  await select().send({...data,candidate:{...candidate,content:'过期'}}).expect(409);
  await select().send({...data,candidate:{...candidate,versionId:'missing'}}).expect(409);
  await select().send({...data,content:'已变化'}).expect(409);
  expect(await readMessages()).toEqual([m]);
  await select().send(data).expect(200);
  await select().send(data).expect(409);
  expect(await readMessages()).toEqual([{...m,content:draft,swipeId:2}]);
});
