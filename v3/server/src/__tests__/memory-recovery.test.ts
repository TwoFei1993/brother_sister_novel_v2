import { expect,it,vi } from 'vitest';
import {collectWithDefense} from '../services/llm/defense';
import { calls, chapterMsg, mkWork, mockUpstream, PREFS, readMessages, runOrchestrate, seedMessages, seedWork, WID } from './novel-fixture';
import { fingerprints, memoryView, recentText } from '../services/novel-gen/steps/history';
import { extractAndStoreMemoryServer } from '../services/novel-gen/finalize';
import { readWork } from '../routes/works/works';
import { usageSummary } from '../services/usage';

it('额度不足耗尽最后一次重试后立即返回，不再安排空等待',async()=>{
  process.env.LLM_TASK_RETRY_DELAYS_MS='1,2';
  mockUpstream([{status:429},{status:429},{status:429}]);
  const log=vi.spyOn(console,'log');
  try{
    const result=await collectWithDefense({...PREFS,messages:[{role:'user',content:'试写'}],maxTokens:1024});
    expect(result.lastErr).toContain('429');
    expect(calls).toHaveLength(3);
    expect(log.mock.calls.filter(([s])=>String(s).includes('后重试'))).toHaveLength(2);
  }finally{log.mockRestore()}
});

function extract(index:number){
  return {json:JSON.stringify({characterState:'人物状态'+index,event:'事件'+index,foreshadows:[]})};
}

it('记忆响应即使能解析，明确截断也不推进快照',async()=>{
  await seedWork(mkWork({memoryEveryChapter:true}));
  await seedMessages([chapterMsg('first',1,'船靠岸了。')]);
  mockUpstream([{...extract(1),finish:'MAX_TOKENS'}]);
  await extractAndStoreMemoryServer(WID,'船靠岸了。',1,PREFS);
  expect(calls).toHaveLength(1);
  expect((await readWork(WID)).memoryHistory??[]).toHaveLength(0);
});
const marker=(n:number)=>'渡口标记【'+n+'】';
function body(n:number){
  return marker(n)+Array.from({length:1890},(_,i)=>i%17===0?'，':String.fromCharCode(0x4e00+n*7+i)).join('')+'。';
}

it('连续三十章，第六章抽取中断后第九章补读，不增加请求且不遗漏章节',async()=>{
  const script=Array.from({length:30},(_,i)=>{
    const n=i+1;
    const prose={sse:{text:body(n),finish:'stop'}};
    return n%3?[prose]:[prose,n===6?{status:401}:extract(n)];
  }).flat();
  mockUpstream(script);
  const result=await runOrchestrate({chapters:30,prefs:{...PREFS,maxContext:200000}});
  expect(result.failed).toBeUndefined();
  expect(result.done).toBe(30);
  expect(calls).toHaveLength(40);
  const messages=await readMessages();
  expect(messages.map(m=>m.chapter?.index)).toEqual(Array.from({length:30},(_,i)=>i+1));
  expect(new Set(messages.map(m=>m.id)).size).toBe(30);
  expect(messages.every(m=>m.swipes[m.swipeId].review?.status==='checked')).toBe(true);
  const work=await readWork(WID);
  expect(work.memoryHistory?.map(m=>m.chapter)).toEqual([3,9,12,15,18,21,24,27,30]);
  expect(work.settings.characterState).toBe('人物状态30');
  expect((await usageSummary()).find(r=>r.unit==='passed')?.quantity).toBe(30);
  const recovery=JSON.stringify(calls[11].messages);
  for(let i=4;i<=9;i++) expect(recovery).toContain(marker(i));
  expect(recovery).not.toContain(marker(3));
  expect(JSON.stringify(calls[15].messages)).not.toContain(marker(9));
},90000);

it('改写旧章后，补抽保留手工伏笔与期限，删除项和作废剧情不再出现',async()=>{
  const rows=Array.from({length:9},(_,i)=>chapterMsg('m'+i,i+1,marker(i+1)));
  const marks=fingerprints(rows);
  const valid={id:'old',desc:'旧信',plantedAt:2};
  const gone={id:'gone',desc:'删除项',plantedAt:2};
  const obsolete={id:'auto',desc:'作废剧情',plantedAt:6};
  const manual={id:'manual-7',desc:'手工线索',plantedAt:4,dueAt:10};
  const future={id:'manual-8',desc:'未来手工线索',plantedAt:13};
  const work=mkWork({characterState:'失效状态',foreshadows:[{...valid,dueAt:8},manual,obsolete,future]},{
    memoryHistory:[
      {chapter:3,fingerprint:marks.get(3)!,event:'旧信',characterState:'初始',foreshadows:[valid,gone]},
      {chapter:6,fingerprint:marks.get(6)!,event:'旧剧情',characterState:'失效状态',foreshadows:[valid,gone,obsolete]},
    ],
  });
  rows[4].content='改写';
  expect(memoryView(work,rows,4).settings.foreshadows?.some(f=>f.id===manual.id)).toBe(false);
  await seedWork(work);
  await seedMessages(rows);
  mockUpstream([extract(9)]);
  await extractAndStoreMemoryServer(WID,marker(9),9,PREFS);
  const saved=await readWork(WID);
  expect(saved.settings.foreshadows).toEqual([{...valid,dueAt:8},manual,future]);
  expect(saved.memoryHistory?.map(m=>m.chapter)).toEqual([3,9]);
  expect(JSON.stringify(calls[0].messages)).not.toContain('失效状态');
});

it('补读按章号排序，最多取12章，保留长章首尾并排除未来章',()=>{
  const rows=Array.from({length:16},(_,i)=>chapterMsg('m'+i,i+1,marker(i+1)+'中'.repeat(5000)+'尾'+(i+1)));
  const window=recentText(rows.reverse(),15,0);
  expect(window).not.toContain(marker(3));
  expect(window).not.toContain(marker(16));
  expect(window).toContain(marker(4));
  expect(window.indexOf(marker(4))).toBeLessThan(window.indexOf(marker(15)));
  expect(window.endsWith('尾15')).toBe(true);
  expect(window.length).toBeLessThan(12200);
});
it('逐章模式抽取失败后用下一次请求补读前章',async()=>{
  await seedWork(mkWork({memoryEveryChapter:true}));
  mockUpstream([{sse:{text:body(1)}},{json:'无效输出'},{sse:{text:body(2)}},extract(2)]);
  expect((await runOrchestrate({chapters:2})).done).toBe(2);
  expect(calls).toHaveLength(4);
  expect(JSON.stringify(calls[3].messages)).toContain(marker(1));
  expect((await readWork(WID)).memoryHistory?.map(m=>m.chapter)).toEqual([2]);
});
