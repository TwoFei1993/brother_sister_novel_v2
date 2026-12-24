import {it,expect} from 'vitest';
import {blankPolicy} from '@shared/manuscript/policy';
import {calls,mkWork,mockUpstream,runOrchestrate,seedWork,readMessages} from './novel-fixture';
const text=Array.from({length:1890},(_,i)=>i%17===0?'，':String.fromCharCode(0x4e00+i)).join('')+'。';
it('限定批次，按章注入人物，记忆使用独立模型，保留正文来源',async()=>{
  await seedWork(mkWork({memoryEveryChapter:true,writingPolicy:{...blankPolicy,memory:'memo',limit:1,voices:[
    {name:'阿青',from:1,tone:'冷静',habit:'依我看',expression:'惯用短句'},
    {name:'阿青',from:2,tone:'冷漠',habit:'休得无礼',expression:''}],people:[
    {name:'阿青',state:'渡口守夜',from:1,known:'书信',unknown:'江上密令'},
    {name:'阿青',state:'入京待命',from:2,known:'密令',unknown:''}]}}));
  mockUpstream([{sse:{text,finish:'stop'}},{json:JSON.stringify({characterState:'守夜',foreshadows:[]})}]);
  const r=await runOrchestrate({chapters:2});
  expect(r.done).toBe(1);
  expect(r.failed).toContain('上限');
  expect(JSON.stringify(calls[0].messages)).toContain('江上密令');
  expect(JSON.stringify(calls[0].messages)).not.toContain('入京待命');
  expect((await readMessages())[0]!.swipes[0]!.inputChars).toBeGreaterThan(0);
  expect(JSON.stringify(calls[0].messages)).toContain('依我看');
  expect(JSON.stringify(calls[0].messages)).not.toContain('休得无礼');
  expect(calls[1]).toMatchObject({model:'memo'});
  expect((await readMessages())[0]!.swipes[0]!.generator).toBe('openai/m3');
});
it('生成按方向与时间点注入关系，因果未按计划铺垫时保稿',async()=>{
  await seedWork(mkWork({writingPolicy:{...blankPolicy,strict:true,relations:[
    {from:1,actor:'沈青',target:'林川',state:'尚有戒心'},
    {from:1,actor:'林川',target:'沈青',state:'绝对信任'},
    {from:2,actor:'沈青',target:'林川',state:'解除戒备'}
  ],links:[{from:1,cause:'取出密信',due:18,effect:'认出笔迹'}]}}));
  mockUpstream([{sse:{text,finish:'stop'}}]);
  const r=await runOrchestrate({chapters:2});
  expect(r.done).toBe(0);
  expect(r.failed).toContain('取出密信');
  const prompt=JSON.stringify(calls[0].messages);
  expect(prompt).toContain('尚有戒心');
  expect(prompt).toContain('绝对信任');
  expect(prompt).toContain('取出密信');
  expect(prompt).not.toContain('认出笔迹');
  expect(prompt).not.toContain('解除戒备');
  expect((await readMessages())[0]!.swipes[0]!.review?.status).toBe('pending');
});
it('严格连写识别化名提前知情，未来事实不进提示词，保留待核稿',async()=>{
  await seedWork(mkWork({writingPolicy:{...blankPolicy,strict:true,
    aliases:[{name:'林川',alias:'青衣客',kind:'伪装',from:1}],
    knowledge:[{name:'林川',from:3,fact:'铜锁已开',source:''}]}}));
  mockUpstream([{sse:{text:'青衣客知道铜锁已开。\n'+text,finish:'stop'}}]);
  const r=await runOrchestrate({chapters:2});
  expect(r.done).toBe(0);
  const prompt=JSON.stringify(calls[0].messages);
  expect(prompt).toContain('青衣客');
  expect(prompt).not.toContain('铜锁已开');
  expect(r.failed).toContain('铜锁已开');
  expect((await readMessages())[0]!.swipes[0]!.review?.status).toBe('pending');
});
it('章纲匹配化名，仅携带相关历史，预算不触发额外调用',async()=>{
  await seedWork(mkWork({chapterOutlines:[{index:1,title:'进城',plot:'青衣客进城'}],
    writingPolicy:{...blankPolicy,graphBudget:1000,
    aliases:[{name:'林川',alias:'青衣客',kind:'化名',from:1},{name:'沈青',alias:'小师妹',kind:'称谓',from:1}],
    voices:[{name:'林川',tone:'低声',from:1,habit:'',expression:''}],
    knowledge:[{name:'林川',from:1,fact:'密钥尚在',source:''}]}}));
  mockUpstream([{sse:{text,finish:'stop'}}]);
  const result=await runOrchestrate({directive:'继续进城',chapters:1});
  expect(result.done).toBe(1);
  expect(calls).toHaveLength(1);
  const prompt=JSON.stringify(calls[0].messages);
  expect(prompt).toContain('密钥尚在');
  expect(prompt).toContain('写作参考');
  expect(prompt).not.toContain('小师妹');
});
it('严格连写连续两次抽取失败后保稿停止',async()=>{
  await seedWork(mkWork({memoryEveryChapter:true,writingPolicy:{...blankPolicy,strict:true}}));
  mockUpstream([{sse:{text,finish:'stop'}},{status:401},{sse:{text:'第二次。'+text,finish:'stop'}},{status:401}]);
  const result=await runOrchestrate({chapters:3});
  expect(result.done).toBe(2);
  expect(result.failed).toContain('连续两次');
  expect(calls).toHaveLength(4);
});
it('严格章纲核对不将分散在不同行的两个词拼成同一事件',async()=>{
  await seedWork(mkWork({chapterOutlines:[{index:1,title:'',plot:'渡口交付密信；船夫打开木箱'}],writingPolicy:{...blankPolicy,strict:true}}));
  mockUpstream([{sse:{text:'渡口交付密信。\n船夫已经离开。\n空荡荡的木箱。\n'+text,finish:'stop'}}]);
  const result=await runOrchestrate({outline:true});
  expect(result.failed).toContain('船夫打开木箱');
  expect(result.done).toBe(0);
  expect((await readMessages())[0]?.swipes[0]?.review?.status).toBe('pending');
});
it('单独设置复核模型不改变正文通道',async()=>{
  await seedWork(mkWork({writingPolicy:{...blankPolicy,review:'judge'}}));
  mockUpstream([{sse:{text,finish:'stop'}},{json:JSON.stringify({plot:true,continuity:true,characters:true,instructions:true,issues:[]})}]);
  const result=await runOrchestrate({prefs:{source:'openai',model:'writer',semanticReview:true}});
  expect(result.done).toBe(1);
  expect(calls.map(c=>c.model)).toEqual(['writer','judge']);
});
