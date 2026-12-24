import {it,expect} from 'vitest';
import {blankPolicy} from '@shared/manuscript/policy';
import {decisionSchema} from '@shared/manuscript/extraction/schema';
import {calls,chapterMsg,mkWork,mockUpstream,PREFS,readMessages,runOrchestrate,seedMessages,seedWork,WID} from './novel-fixture';
import {readWork} from '../routes/works/works';
import {rebuild} from '../routes/works/rebuild';
import {extractAndStoreMemoryServer} from '../services/novel-gen/finalize';
import {decide} from '../routes/works/graphDecision';

const policy={...blankPolicy,graphExtract:true};
const quote='林川化名青衣客。';
const alias={kind:'alias',chapter:1,name:'林川',role:'化名',alias:'青衣客',quote};
const body='夜深了。\n'+quote+'\n'+Array.from({length:1830},(_,i)=>i%17===0?'，':String.fromCharCode(0x4e00+i)).join('')+'。';
const response=(graph:unknown)=>({json:JSON.stringify({characterState:'进城',event:'改名',foreshadows:[{desc:'不要自动写入'}],graph})});
const setup=async()=>{
  await seedWork(mkWork({writingPolicy:policy,memoryEveryChapter:true}));
  mockUpstream([{sse:{text:body,finish:'stop'}},response([alias,{...alias,quote:'伪造引文'},null])]);
  expect((await runOrchestrate({chapters:1})).done).toBe(1);
  const work=await readWork(WID);
  return {revision:work.revision,fingerprint:work.memoryHistory![0]!.fingerprint,index:0,accept:true};
};

it('复用一次记忆调用，未确认不写入，确认时校验快照和版本',async()=>{
  const input=await setup();
  expect(calls).toHaveLength(2);
  expect(calls[1]?.messages).toContainEqual(expect.objectContaining({role:'system',content:expect.stringContaining('"graph"')}));
  const work=await readWork(WID);
  expect(work.memoryHistory?.[0]?.candidates).toEqual([{item:alias,line:2}]);
  expect(work.settings.writingPolicy?.aliases).toBeUndefined();
  expect(work.settings.foreshadows).toEqual([]);
  expect(decisionSchema.safeParse({...input,item:alias}).success).toBe(false);
  const saved=await decide(WID,input);
  expect(saved.settings.writingPolicy?.aliases?.[0]).toMatchObject({name:'林川',alias:'青衣客'});
  expect(saved.memoryHistory?.[0]?.candidates).toHaveLength(0);
  await expect(decide(WID,input)).rejects.toThrow();
  expect(calls).toHaveLength(2);
});
it('改稿后拒绝采纳，原候选不覆盖手改',async()=>{
  const input=await setup();
  await seedMessages((await readMessages()).map(m=>({...m,content:'另一稿'})));
  await expect(decide(WID,input)).rejects.toThrow();
  expect((await readWork(WID)).settings.writingPolicy?.aliases).toBeUndefined();
});
it('旧书未开启时保持伏笔登记，忽略额外的候选字段',async()=>{
  await seedWork(mkWork());
  await seedMessages([chapterMsg('m1',1,quote)]);
  mockUpstream([response([alias])]);
  await extractAndStoreMemoryServer(WID,quote,1,PREFS);
  const work=await readWork(WID);
  expect(work.memoryHistory?.[0]?.candidates).toBeUndefined();
  expect(work.settings.foreshadows?.[0]?.plantedAt).toBe(1);
  expect(JSON.stringify(calls[0]?.messages)).not.toContain('effectQuote');
});
it('三章一起抽取，保留实际章行，坏候选不污染状态',async()=>{
  await seedWork(mkWork({writingPolicy:policy}));
  const fact='林川知道密钥已毁。';
  const end='青衣客离开了。';
  await seedMessages([chapterMsg('a',1,quote),chapterMsg('b',2,'风停了。\n'+fact),chapterMsg('c',3,end)]);
  const knowledge={kind:'knowledge',chapter:2,quote:fact,name:'林川',fact:'密钥已毁',source:''};
  mockUpstream([response([alias,knowledge,{...knowledge,chapter:3},{kind:'hint',chapter:4,quote:end,desc:'未发生'}])]);
  await extractAndStoreMemoryServer(WID,end,3,PREFS);
  const work=await readWork(WID);
  const snap=work.memoryHistory![0]!;
  expect(snap.candidates).toEqual([{item:alias,line:1},{item:knowledge,line:2}]);
  expect(work.settings.characterState).toBe('进城');
  const first=await decide(WID,{revision:work.revision,fingerprint:snap.fingerprint,index:0,accept:true});
  const next=await decide(WID,{revision:first.revision,fingerprint:snap.fingerprint,index:0,accept:true});
  expect(next.settings.writingPolicy?.knowledge).toMatchObject([{from:2,fact:'密钥已毁'}]);
  expect(calls).toHaveLength(1);
});
it('逐章重建只用上章末尾查前因，忽略不写图谱',async()=>{
  await seedWork(mkWork({writingPolicy:policy}));
  await seedMessages([chapterMsg('a',1,'捡起铜钥。'),chapterMsg('b',2,'打开暗格。')]);
  const cause={kind:'cause',chapter:1,cause:'捡起铜钥',quote:'捡起铜钥。',due:2,effect:'打开暗格',effectQuote:'打开暗格。'};
  mockUpstream([response([]),response([cause])]);
  let plan=await rebuild(WID,{});
  for(const chapter of [1,2])plan=await rebuild(WID,{...PREFS,revision:plan.revision,stamp:plan.stamp,chapter});
  expect(JSON.stringify(calls[1]?.messages)).toContain('捡起铜钥');
  const snap=(await readWork(WID)).memoryHistory!.at(-1)!;
  expect(snap.candidates).toEqual([{item:cause,line:1,effectLine:1}]);
  const saved=await decide(WID,{revision:plan.revision,fingerprint:snap.fingerprint,index:0,accept:false});
  expect(saved.settings.writingPolicy?.links).toBeUndefined();
  expect(saved.memoryHistory?.at(-1)?.candidates).toHaveLength(0);
  expect(calls).toHaveLength(2);
});
