import {blankPolicy} from '@shared/manuscript/policy';
import { usageSummary } from '../services/usage';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import { chapterMsg, seedMessages } from './novel-fixture';
import { reviseChapter, needsReview } from '@shared/hooks/chapter-check';
import request from 'supertest';
import {createApp} from '../app';
import {signToken} from '../middleware/auth';
import { expect,it,vi,afterEach } from 'vitest';
import { PREFS,seedWork,mkWork,readMessages,mockUpstream,runOrchestrate,calls } from './novel-fixture';

const ans=(text:string)=>({sse:{text,finish:'stop'}});
const text=(n:number)=>Array.from({length:n-1},(_,i)=>i%17===0?'，':String.fromCharCode(0x4e00+i)).join('')+'。';
const chapterOutlines=[{index:1,title:'渡口送别',plot:'兄妹在渡口烧掉旧信，哥哥乘船离开。'}];

it('首段已够80%但末段请求失败仍保留待补状态，不开启下一章',async()=>{
  await seedWork(mkWork({targetChapterWords:3000}));
  mockUpstream([ans(text(2500)),{status:401}]);
  const r=await runOrchestrate({});
  expect(r.done).toBe(0);
  expect(r.failed).toContain('401');
  expect((await readMessages())[0].extra.truncatedSwipeId).toBe(0);
  mockUpstream([ans('下一章。')]);
  expect((await runOrchestrate({})).failed).toContain('第1章');
  expect(calls).toHaveLength(0);
});
it('短章不算完成，修订原章通过后再开放新章',async()=>{
  mockUpstream([ans('雨停了。')]);
  const r=await runOrchestrate({});
  expect(r.done).toBe(0);
  expect(r.failed).toMatch(/4.*2000/);
  mockUpstream([ans(text(1980))]);
  expect((await runOrchestrate({mode:'append',targetId:r.messageIds[0]})).done).toBe(1);
  mockUpstream([ans(text(2000))]);
  expect((await runOrchestrate({})).done).toBe(1);
  expect((await readMessages()).map(m=>m.chapter?.index)).toEqual([1,2]);
});
it('按纲生成同时检查禁令、无对白和标题偏离',async()=>{
  await seedWork(mkWork({chapterOutlines}));
  mockUpstream([ans('# 第1章 机场重逢\n飞机落地，他喊道：“我不走了！”'+text(1900))]);
  const r=await runOrchestrate({outline:true,directive:'全章不许出现台词，绝不能出现飞机。'});
  expect(r.done).toBe(0);
  expect(r.failed).toContain('飞机');
  expect(r.failed).toContain('对白');
  expect(r.failed).toContain('渡口送别');
});
it('跨数章复制连续短对白，即使换行变化也要暂停',async()=>{
  const reused=Array.from({length:24},(_,i)=>'“我查过第'+i+'页。”\n“那再往后翻。”').join('\n');
  await seedMessages([chapterMsg('first',1,'开头。'+reused+'结尾。'),chapterMsg('other',8,'天亮了。')]);
  mockUpstream([ans('风声。'+reused.replace(/\n/g,'\n\n')+text(1650))]);
  expect((await runOrchestrate({})).failed).toContain('第1章');
});
it('字数自指错误和重复段落应指出具体问题',async()=>{
  const para='黑色轿车停在城门口，夜风拂过车窗，守卫从车夫的手里接过那封火漆还没有完全凝固的密信。';
  mockUpstream([ans('标签只有四个字：春季图书目录。\n'+para+'\n'+text(1850)+'\n'+para)]);
  const r=await runOrchestrate({});
  expect(r.failed).toContain('春季图书目录');
  expect(r.failed).toContain('重复');
});
it('严格复核遇到审核失败必须保稿暂停',async()=>{
  mockUpstream([ans(text(1900)),{status:401}]);
  const r=await runOrchestrate({prefs:{...PREFS,semanticReview:true}});
  expect(r.done).toBe(0);
  expect(r.failed).toContain('复核');
  expect(await readMessages()).toHaveLength(1);
});
const pass={plot:true,characters:true,continuity:true,instructions:true,issues:[]};
const fail={...pass,continuity:false,issues:['前章已交出信，本章仍持有']};
it('标准章两段 MiniMax 正文、智谱审核、MiniMax 改稿、智谱复审，改稿来源正确',async()=>{
  await seedWork(mkWork({targetChapterWords:4000}));
  await writeFile(join(process.env.DATA_DIR!,'secrets.json'),JSON.stringify({
    claude:{apiKey:'mock-writer'},zhipu:{apiKey:'mock-review'}
  }));
  const writer='MiniMax-M3.1-Flash';
  const models:string[]=[];
  const revised='已送出信件。'+text(3994);
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body)) as {model:string;stream?:boolean};
    models.push(body.model);
    if(String(url).includes('bigmodel.cn')){
      const content=JSON.stringify(models.length===3?fail:pass);
      return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
    }
    if(!body.stream)return Response.json({content:[{type:'text',text:revised}],stop_reason:'end_turn'});
    const part=models.length===1?text(2400):'渡口归来。'+text(4000).slice(2400);
    const events=[
      {type:'content_block_delta',delta:{type:'text_delta',text:part}},
      {type:'message_delta',delta:{stop_reason:'end_turn'}},{type:'message_stop'}
    ];
    return new Response(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''),{headers:{'Content-Type':'text/event-stream'}});
  }));
  const result=await runOrchestrate({prefs:{source:'claude',model:writer,semanticReview:true}});
  expect(result.failed).toBeUndefined();
  expect(models).toEqual([writer,writer,'glm-5.3-flash',writer,'glm-5.3-flash']);
  const [chapter]=await readMessages();
  expect(chapter.content).toBe(revised);
  expect(chapter.swipes[chapter.swipeId].generator).toBe('claude/'+writer);
});
it('润色达到输出上限时不新增残缺候选，正常原稿仍记为通过',async()=>{
  mockUpstream([ans(text(1900)),{json:text(1901),finish:'max_tokens'}]);
  const result=await runOrchestrate({prefs:{...PREFS,polishModel:'polish'}});
  expect(result.done).toBe(1);
  expect(calls).toHaveLength(2);
  expect((await readMessages())[0].swipes).toHaveLength(1);
});
it('修订稿字数达标但上游明确截断，原章待核且不提交二次复审',async()=>{
  const original=text(1900);
  mockUpstream([ans(original),{json:JSON.stringify(fail)},{json:text(1901),finish:'length'},{json:JSON.stringify(pass)}]);
  const result=await runOrchestrate({prefs:{...PREFS,semanticReview:true}});
  expect(result.done).toBe(0);
  expect((await readMessages())[0].content).toBe(original);
  expect(calls).toHaveLength(3);
});
it('剧情复核发现矛盾，修订后经第二次审核通过才计数，原稿保留',async()=>{
  const original=text(1900);
  const revised='旧信已经交出。'+text(1900);
  mockUpstream([ans(original),{json:JSON.stringify(fail)},{json:revised},{json:JSON.stringify(pass)}]);
  const r=await runOrchestrate({prefs:{...PREFS,semanticReview:true}});
  expect(r.done).toBe(1);
  const [m]=await readMessages();
  expect(m.content).toBe(revised);
  expect((await usageSummary()).filter(r=>r.unit==='passed'||r.unit==='pending')).toEqual([
    {unit:'passed',quantity:1,model:PREFS.source+'/'+PREFS.model},
  ]);
  expect(m.swipes.map(v=>v.content)).toEqual([original,revised]);
  expect(m.swipes.map(v=>v.review?.status)).toEqual(['pending','model']);
  expect(calls.map(c=>c.model)).toEqual(['m3','glm-5.3-flash','m3','glm-5.3-flash']);
  expect(vi.mocked(fetch).mock.calls.map(([url])=>String(url).includes('bigmodel.cn'))).toEqual([false,true,false,true]);
  expect(calls).toHaveLength(4);
});
it('复审不通过时停在原稿，不连写也不反复调用',async()=>{
  mockUpstream([ans(text(1900)),{json:JSON.stringify(fail)},{json:text(1901)},{json:JSON.stringify(fail)}]);
  const r=await runOrchestrate({chapters:2,prefs:{...PREFS,semanticReview:true}});
  expect(r.failed).toContain('未通过复审');
  expect((await readMessages())[0].content).toBe(text(1900));
  expect(calls).toHaveLength(4);
});
it('作者只可确认当前版本，确认后才能新开一章',async()=>{
  vi.stubEnv('ACCESS_PASSWORD','review-test');
  const app=createApp();
  mockUpstream([ans('雨停了。')]);
  await runOrchestrate({});
  const [m]=await readMessages();
  const accept=(versionId:string)=>request(app).post('/api/works/w-orch-1/messages/'+m.id+'/accept')
    .set('Cookie','token='+signToken()).send({versionId,content:m.content});
  await accept('stale').expect(409);
  await accept(m.swipes[0].id).expect(200);
  expect((await readMessages())[0].swipes[0].review?.status).toBe('accepted');
  mockUpstream([ans(text(2000))]);
  expect((await runOrchestrate({})).done).toBe(1);
});
it('联动修订校验前后两稿，只另存指定段，重复请求和过期来源被拒绝',async()=>{
  vi.stubEnv('ACCESS_PASSWORD','review-test');
  const app=createApp();
  const source=chapterMsg('a',1,'去白水城。'),target=chapterMsg('b',7,'天亮。\n去青石镇。');
  await seedWork(mkWork());
  await seedMessages([source,target]);
  const save=(content:string)=>request(app).post('/api/works/w-orch-1/messages/b/sync')
    .set('Cookie','token='+signToken()).send({sourceId:'a',source:{versionId:'a-v1',content},
      target:{versionId:'b-v1',content:target.content},line:2,draft:'去白水城。'});
  await save('过期').expect(409);
  await save(source.content).expect(200);
  await save(source.content).expect(409);
  const saved=(await readMessages())[1]!;
  expect(saved.content).toBe('天亮。\n去白水城。');
  expect(saved.swipes[0]).toEqual(target.swipes[0]);
  expect(saved.swipes[1]).toMatchObject({revisedFrom:'b-v1',review:{status:'pending'}});
});
afterEach(()=>{vi.unstubAllEnvs();});
it('修改已复核的正文必须保留旧稿，不能沿用原确认',async()=>{
  mockUpstream([ans(text(1900))]);
  await runOrchestrate({});
  const [before]=await readMessages();
  const next=reviseChapter(before,'另一种结局。');
  expect(needsReview(next)).toBe(true);
  expect(next.swipes[0].content).toBe(before.content);
  expect(next.swipes[next.swipeId].content).toBe(next.content);
  expect(next.swipeId).not.toBe(before.swipeId);
});
it('非末段即使达到九成也不能跳过末段收束',async()=>{
  await seedWork(mkWork({targetChapterWords:3000}));
  mockUpstream([ans(text(2750)),{status:401}]);
  const r=await runOrchestrate({});
  expect(r.done).toBe(0);
  expect(calls).toHaveLength(2);
});
it('上次未达标的章节按纲补写后仍应核对原章章名',async()=>{
  await seedWork(mkWork({chapterOutlines}));
  mockUpstream([ans('# 第1章 错误地点\n渡口。')]);
  const first=await runOrchestrate({outline:true,directive:'写第一章'});
  mockUpstream([ans(text(1850))]);
  const r=await runOrchestrate({mode:'append',targetId:first.messageIds[0]});
  expect(r.failed).toContain('渡口送别');
});
it.each([[2400,1],[2399,0],[4200,1],[4201,0]] as const)('目标3000字，实际%d字时按80%%到140%%验收',async(count,done)=>{
  await seedWork(mkWork({targetChapterWords:3000}));
  mockUpstream(count<3000 ? [ans(text(2000)),ans(text(count-2000).replaceAll('，','、'))] : [ans(text(count))]);
  const r=await runOrchestrate({});
  expect(r.done).toBe(done);
  expect(calls.length).toBe(count<3000?2:1);
  expect((await readMessages())[0].content.length).toBe(count);
  if(!done) expect(r.failed).toContain('4200');
  const messages=calls[0].messages as {content:string}[];
  expect(messages.map(m=>m.content).join('')).toContain('4200');
});
it('单段比目标多35%仍可正常完章，无额外续写',async()=>{
  mockUpstream([ans(text(2700))]);
  const r=await runOrchestrate({});
  expect(r.done).toBe(1);
  expect(calls).toHaveLength(1);
});

it('序章为零仍阻止整章复用，待审只计一次',async()=>{
  const original=text(1900);
  await seedMessages([chapterMsg('zero',0,original)]);
  mockUpstream([ans(original)]);
  const r=await runOrchestrate({});
  expect(r.failed).toContain('第0章正文重复');
  expect((await usageSummary()).filter(r=>r.unit==='pending')).toEqual([
    {unit:'pending',quantity:1,model:PREFS.source+'/'+PREFS.model},
  ]);
});
it('旧稿局部模型重写另存候选，原文不变，新稿需要复核',()=>{
  const before=chapterMsg('old',1,'原文');
  const next=reviseChapter(before,'新段落',true,2100);
  expect(next.swipes[0].content).toBe('原文');
  expect(next.swipes[next.swipeId].review?.target).toBe(2100);
  expect(needsReview(next)).toBe(true);
});

it('逾期堆积不挤掉本章到期的伏笔，未埋设和已回收内容不注入',async()=>{
  const foreshadows=Array.from({length:8},(_,i)=>({id:'past'+i,desc:'旧线索'+i,plantedAt:1,dueAt:i+2}));
  await seedWork(mkWork({foreshadows:[...foreshadows,
    {id:'due',desc:'当章谜底',plantedAt:2,dueAt:11},
    {id:'future',desc:'尚未埋下',plantedAt:15,dueAt:20},
    {id:'closed',desc:'早已回收',plantedAt:3,resolved:true}]}));
  await seedMessages(Array.from({length:10},(_,i)=>chapterMsg('m'+i,i+1,'往事'+i)));
  mockUpstream([ans(text(1900))]);
  await runOrchestrate({directive:'写下一章'});
  const prompt=JSON.stringify(calls[0].messages);
  expect(prompt).toContain('当章谜底');
  expect(prompt).toContain('本章计划回收');
  expect(prompt).not.toMatch(/尚未埋下|早已回收/);
});
it('严格连写把正常停笔的短章补齐，修订引入的跨章冲突也要再次修复',async()=>{
  await seedWork(mkWork({writingPolicy:{...blankPolicy,strict:true}}));
  await seedMessages([chapterMsg('first',1,'陶青去世。')]);
  mockUpstream([ans(text(1400)),{json:JSON.stringify(pass)},{json:'陶青推门。'+text(1900)},{json:'钟岚推门。'+text(1900)},{json:JSON.stringify(pass)}]);
  const r=await runOrchestrate({prefs:{...PREFS,semanticReview:true}});
  expect(r.failed).toBeUndefined();
  const m=(await readMessages())[1];
  expect(m.swipes.map(v=>v.review?.status)).toEqual(['pending','pending','model']);
  expect(m.swipes[1].review?.issues.join()).toContain('陶青去世');
  expect(m.content).toContain('钟岚推门');
  expect(calls).toHaveLength(5);
});
it('不开模型时严格连写也阻止无依据取回旧物',async()=>{
  await seedWork(mkWork({writingPolicy:{...blankPolicy,strict:true}}));
  await seedMessages([chapterMsg('first',1,'钟衡把铜哨交给钟岚。')]);
  mockUpstream([ans('钟衡拿出铜哨。'+text(1900))]);
  const r=await runOrchestrate({chapters:2});
  expect(r.failed).toContain('物品归属');
  expect(calls).toHaveLength(1);
});
it('严格复核同时检查触顶长稿的剧情，只采纳完整压缩并复审通过的新版本',async()=>{
  await seedWork(mkWork({writingPolicy:{...blankPolicy,strict:true}}));
  mockUpstream([{sse:{text:text(2900),finish:'length'}},{json:JSON.stringify(fail)},
    {json:text(1900)+'\n<new_assets></new_assets>'},{json:JSON.stringify(pass)}]);
  const r=await runOrchestrate({prefs:{...PREFS,semanticReview:true}});
  expect(r.failed).toBeUndefined();
  const [m]=await readMessages();
  expect(m.swipes[0].review?.issues.join()).toContain('前章已交出信');
  expect(JSON.stringify(calls[2].messages)).not.toContain('前章已交出信');
  expect(m.content).toBe(text(1900));
  expect(m.swipes[1].review?.status).toBe('model');
  expect(calls).toHaveLength(4);
});
it('审核材料不携带初稿输出指令，保留作者要求、人物设定与前文原句',async()=>{
  await seedWork(mkWork({authorNote:'细写动作',pinnedState:'旧钟慢七分钟'}));
  await seedMessages([chapterMsg('old',1,'两人来到码头。')]);
  mockUpstream([ans(text(1900)),{json:JSON.stringify(pass)}]);
  const r=await runOrchestrate({prefs:{...PREFS,semanticReview:true}});
  expect(r.done).toBe(1);
  const inputs=JSON.stringify(calls[1].messages);
  for(const term of ['细写动作','旧钟慢七分钟','两人来到码头。'])expect(inputs).toContain(term);
  expect(inputs).not.toContain('new_assets');
});
it('现稿复核拒绝过期请求，并拦截与固定设定和后续章纲冲突的缺件',async()=>{
  await seedWork(mkWork({writingPolicy:{...blankPolicy,strict:true},pinnedState:'机芯始终完整保留',
    chapterOutlines:[{index:17,title:'发条',plot:'钟衡检查旧钟机芯。'}]}));
  const old=chapterMsg('first',1,'钟壳内部没有机芯，只有纸。'+text(1900));
  await seedMessages([old]);
  mockUpstream([{json:'钟背夹层里放着纸。'+text(1900)},{json:JSON.stringify(pass)}]);
  const task={mode:'review' as const,prefs:{...PREFS,semanticReview:true},targetId:old.id,partial:old.content,versionId:old.swipes[0].id};
  expect((await runOrchestrate({...task,versionId:'stale'})).done).toBe(0);
  expect((await runOrchestrate(task)).done).toBe(1);
  expect((await readMessages())[0].swipes[0].review?.issues.join()).toContain('第17章');
  expect(calls).toHaveLength(2);
});
