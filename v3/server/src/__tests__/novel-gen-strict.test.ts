import { expect,it } from 'vitest';
import { WID, PREFS, chapterMsg, seedWork, seedMessages, mkWork, readMessages, mockUpstream, makeProgressSink, runOrchestrate, calls } from './novel-fixture';
const outline = [1,2,3].map(index => ({ index, title:'章名', plot:'本章要点'+index }));
const prompt = (n:number) => (calls[n].messages as {content:string}[]).map(m=>m.content).join('\n');
const answer = (text:string) => ({sse:{text,finish:'stop'}});
it.each(['append','expand'] as const)('编辑已保存章节 %s 使用真实章号与生效资产', async mode => {
  await seedWork(mkWork({chapterOutlines:outline}, {bindings:[{assetId:'later',kind:'character',fromChapter:2,status:'active'}]}));
  await seedMessages([chapterMsg('m',1,'桥下。')]);
  mockUpstream([answer('雨中相见。')]);
  const result=await runOrchestrate({mode,targetId:'m'});
  expect(result.messageIds).toEqual(['m']);
  expect(result.failed).toContain('草稿');
  expect(prompt(0)).toContain('本章要点1');
  expect(prompt(0)).not.toContain('本章要点2');
  expect(await readMessages()).toHaveLength(1);
});
it('追加失败不写重复候选',async()=>{
  await seedMessages([chapterMsg('m',1,'原本的内容。')]);
  mockUpstream([{status:401}]);
  expect((await runOrchestrate({mode:'append',targetId:'m'})).done).toBe(0);
  expect((await readMessages())[0].swipes).toHaveLength(1);
});
it.each(['m',undefined])('已保存的残章通过目标 ID 或旧版正文匹配补写（%s），保留原文',async targetId=>{
  await seedMessages([chapterMsg('m',1,'推门。')]);
  mockUpstream([answer('猫来了。')]);
  await runOrchestrate({mode:'continue',targetId,partial:'推门。'});
  const rows=await readMessages();
  expect(rows).toHaveLength(1);
  expect(rows[0].swipes.map(v=>v.content)).toEqual(['推门。','推门。猫来了。']);
});
it('不把大纲缺口当成自由写作',async()=>{
  await seedWork(mkWork({chapterOutlines:[outline[0],outline[2]]}));
  await seedMessages([chapterMsg('m',1,'桥。')]);
  mockUpstream([answer('偷跑。')]);
  expect((await runOrchestrate({outline:true})).failed).toContain('第2章');
  expect(calls).toHaveLength(0);
});
it('主动绑定资料缺失时生成前停止',async()=>{
  await seedWork(mkWork({}, {characterIds:['missing'],worldbookIds:['none']}));
  mockUpstream([answer('偷跑。')]);
  expect((await runOrchestrate({})).failed).toMatch(/角色.*世界书/);
  expect(calls).toHaveLength(0);
});
it('润色突变不能覆盖原稿',async()=>{
  await seedWork(mkWork({targetChapterWords:22}));
  const raw='他从未离开小镇。她走进书店，推开窗，雨停了。';
  mockUpstream([answer(raw),{json:'他已出国。'}]);
  await runOrchestrate({prefs:{...PREFS,polishModel:'edit'}});
  const row=(await readMessages())[0];
  expect(row.content).toBe(raw);
  expect(row.swipes).toHaveLength(1);
});
it('从第三章起连写，第四章立即见到第三章抽取的人物状态',async()=>{
  await seedWork(mkWork({targetChapterWords:2,characterState:'旧指纹'}));
  await seedMessages([chapterMsg('a',1,'桥。'),chapterMsg('b',2,'雨。')]);
  mockUpstream([answer('新。'),{json:'{"characterState":"新指纹","foreshadows":[]}'},answer('完。')]);
  await runOrchestrate({chapters:2});
  expect(prompt(2)).toContain('新指纹');
  expect(prompt(2)).not.toContain('旧指纹');
});
it('3000 字首段正常停笔仍补足差额，未达标必须有待补标记',async()=>{
  await seedWork(mkWork({targetChapterWords:3000}));
  mockUpstream([answer('小猫走过石桥。'),answer('它坐下了。')]);
  const result = await runOrchestrate({chapters:2});
  expect(result.done).toBe(0);
  expect(result.failed).toContain('3000');
  expect(result.messageIds).toHaveLength(1);
  expect(calls).toHaveLength(2);
  expect(prompt(1)).toContain('补写约 2993 字');
  expect((await readMessages())[0].extra.truncatedSwipeId).toBe(0);
});
it('续写没有新增内容时保留原候选',async()=>{
  await seedMessages([chapterMsg('m',1,'原本的内容。')]);
  mockUpstream([answer('原本的内容。')]);
  expect((await runOrchestrate({mode:'append',targetId:'m'})).done).toBe(0);
  expect((await readMessages())[0].swipes).toHaveLength(1);
});
it('原始输出不得超出用户设定的单次最大 token 数',async()=>{
  mockUpstream([answer('按预算。')]);
  await runOrchestrate({prefs:{...PREFS,maxTokens:1000}});
  expect(calls[0].max_tokens).toBe(1000);
});
