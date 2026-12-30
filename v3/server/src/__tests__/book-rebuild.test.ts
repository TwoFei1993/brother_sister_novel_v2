import {it,expect} from 'vitest';
import {calls,chapterMsg,mkWork,mockUpstream,PREFS,readMessages,seedMessages,seedWork,WID} from './novel-fixture';
import {rebuild} from '../routes/works/rebuild';
import {readWork} from '../routes/works/works';

it('重建不能写入格式正确但被上游标为截断的记忆',async()=>{
  await seedMessages([chapterMsg('m',1,'船靠岸。')]);
  const plan=await rebuild(WID,{});
  mockUpstream([{json:JSON.stringify({characterState:'船靠岸',foreshadows:[]}),finish:'length'}]);
  await expect(rebuild(WID,{stamp:plan.stamp,chapter:1,revision:plan.revision,...PREFS})).rejects.toThrow('截断');
  expect((await readWork(WID)).memoryHistory??[]).toHaveLength(0);
});

it('重建逐章覆盖中段，保留人工设定，拒绝过期请求和跳章',async()=>{
  const w=mkWork();
  w.settings.characterState='手动';
  await seedWork(w);
  await seedMessages(Array.from({length:20},(_,i)=>chapterMsg('m'+i,i+1,'头'.repeat(2200)+'线索'+(i+1)+'尾'.repeat(2200))));
  const plan=await rebuild(WID,{});
  expect(plan.chapters).toHaveLength(20);
  expect(plan.starts).toEqual([1]);
  await expect(rebuild(WID,{stamp:plan.stamp,chapter:5,revision:plan.revision,...PREFS})).rejects.toThrow('有效记录');
  mockUpstream(Array.from({length:20},(_,i)=>({json:JSON.stringify({characterState:'状态'+i,event:'事件',foreshadows:[]})})));
  let revision=plan.revision;
  for(const chapter of plan.chapters){
    const r=await rebuild(WID,{stamp:plan.stamp,chapter,revision,...PREFS});
    expect(r.valid).toBe(chapter);
    if(chapter<20)expect(r.starts).toContain(chapter+1);
    revision=r.revision;
  }
  expect(JSON.stringify(calls[0].messages)).toContain('线索1');
  expect((await readWork(WID)).settings.pinnedState).toBe('手动');
  await expect(rebuild(WID,{stamp:plan.stamp,chapter:1,revision:plan.revision,...PREFS})).rejects.toThrow();
  expect(calls).toHaveLength(20);
  const completed=await rebuild(WID,{});
  expect(completed.resume).toBe(0);
  const rows=await readMessages();
  rows[4]=chapterMsg('m4',5,'第五章已改写');
  await seedMessages(rows);
  const revised=await rebuild(WID,{});
  expect(revised.resume).toBe(5);
  expect(revised.invalidated).toBe(16);
  expect(revised.sizes[4]).toBe(rows[4].content.length);
  await expect(rebuild(WID,{stamp:completed.stamp,chapter:5,revision,...PREFS})).rejects.toThrow('正文已改变');
  expect(calls).toHaveLength(20);
  mockUpstream([{status:401}]);
  await expect(rebuild(WID,{stamp:revised.stamp,chapter:5,revision,...PREFS})).rejects.toThrow();
  expect((await rebuild(WID,{})).resume).toBe(5);
  mockUpstream([{json:JSON.stringify({characterState:'新状态',event:'新情节',foreshadows:[]})}]);
  const recovered=await rebuild(WID,{stamp:revised.stamp,chapter:5,revision,...PREFS});
  expect(recovered.resume).toBe(6);
  expect(recovered.invalidated).toBe(0);
  expect(JSON.stringify(calls[0]?.messages)).toContain('第五章已改写');
},60000);

it('上游在开流前报错（密钥无效 / 额度不足）→ 502 并带原因，且不留「正在重建」的占用',async()=>{
  await seedWork(mkWork());
  await seedMessages(Array.from({length:3},(_,i)=>chapterMsg('m'+i,i+1,'正文'.repeat(1500))));
  const plan=await rebuild(WID,{});
  const request=()=>rebuild(WID,{stamp:plan.stamp,chapter:1,revision:plan.revision,...PREFS});
  for(const [status,hint] of [[401,/密钥|权限/],[429,/额度|限流/]] as const){
    mockUpstream([{status}]);
    // 修复前：抛的是 LlmError，被统一错误处理转成「服务器内部错误」
    await expect(request()).rejects.toMatchObject({status:502,message:expect.stringMatching(hint)});
    // 失败后没有留下「本书正在生成或重建」的占用：下一次请求照常到达上游
    expect(calls).toHaveLength(1);
  }
},30000);
