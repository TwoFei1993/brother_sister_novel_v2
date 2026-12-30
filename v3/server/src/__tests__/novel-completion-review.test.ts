import {expect,it} from 'vitest';
import {blankPolicy} from '@shared/manuscript/policy';
import {chapterMsg,seedMessages,PREFS,seedWork,mkWork,readMessages,mockUpstream,runOrchestrate,calls} from './novel-fixture';

const ans=(text:string)=>({sse:{text,finish:'stop'}});
const text=(n:number)=>Array.from({length:n-1},(_,i)=>i%17===0?'，':String.fromCharCode(0x4e00+i)).join('')+'。';
const chapterOutlines=[{index:1,title:'渡口送别',plot:'兄妹在渡口烧掉旧信，哥哥乘船离开。'}];
const pass={plot:true,characters:true,continuity:true,instructions:true,issues:[]};

it('正常停止也检查残缺收尾，修订候选重复残句不能通过',async()=>{
 await seedWork(mkWork({writingPolicy:{...blankPolicy,strict:true}}));
 const original=text(1900)+'\n玻璃杯坠向。';
 mockUpstream([ans(original),{json:text(1900)+'\n「她。'},{json:text(1900)+'\n水杯摔在地上。'},{json:JSON.stringify(pass)}]);
 const r=await runOrchestrate({prefs:{...PREFS,semanticReview:true}});
 expect(r.done).toBe(1);
 const [m]=await readMessages();
 expect(m!.swipes[0]!.content).toBe(original);
 expect(m!.content.endsWith('水杯摔在地上。')).toBe(true);
 expect(m!.swipes[1]!.review?.status).toBe('pending');
});
it('严格复核引用不存在时保留原稿，不按伪引文改写',async()=>{
 await seedWork(mkWork({writingPolicy:{...blankPolicy,strict:true}}));
 const verdict={...pass,characters:false,issues:[{issue:'物件易主',evidence:'沈青手持金钥匙',fix:'去掉钥匙'}]};
 mockUpstream([ans(text(1900)),{json:JSON.stringify(verdict)}]);
 const r=await runOrchestrate({prefs:{...PREFS,semanticReview:true}});
 expect(r.failed).toContain('引文');
 expect(calls).toHaveLength(2);
 expect((await readMessages())[0]!.swipes).toHaveLength(1);
});
it('跨章复用长对白即使插入空格也可定位，短对白允许重复',async()=>{
 const quote='“明天早晨我们沿着运河向东走，到老桥下的石阶边见面，请记得带上火柴和干燥的纸袋。”';
 await seedMessages([chapterMsg('first',1,'“好的。”\n'+quote)]);
 mockUpstream([ans('“好的。”\n'+quote.replace('老桥','老 桥')+'\n'+text(1900))]);
 expect((await runOrchestrate({})).failed).toContain('第1章段落重复');
});
it('开启模型复核时允许同义改写，不仅因章纲原词未命中就自动重写',async()=>{
 await seedWork(mkWork({chapterOutlines,writingPolicy:{...blankPolicy,strict:true}}));
 const original='二人在码头焚尽书函，兄长登舟远去。'+text(1900);
 mockUpstream([ans('# 第1章 渡口送别\n'+original),{json:JSON.stringify(pass)}]);
 const r=await runOrchestrate({outline:true,prefs:{...PREFS,semanticReview:true}});
 expect(r.done).toBe(1);
 expect(calls).toHaveLength(2);
 expect((await readMessages())[0]!.content).toBe(original);
});
it('严格复核允许独立的重复证据和单处残句共存，修订只接收已定位原句',async()=>{
 await seedWork(mkWork({writingPolicy:{...blankPolicy,strict:true}}));
 const passage='钟声响起，旅客散去。';
 await seedMessages([chapterMsg('first',1,passage)]);
 const original=passage+text(1880)+'旧门忽然。';
 const verdict={...pass,continuity:false,issues:[
   {scope:'repeat',issue:'与前章重复',evidence:passage,prior:passage,fix:'调整起笔'},
   {scope:'single',issue:'句尾截断',evidence:'旧门忽然。',fix:'补齐动作'},
 ]};
 mockUpstream([ans(original),{json:JSON.stringify(verdict)},{json:text(1900)},{json:JSON.stringify(pass)}]);
 const r=await runOrchestrate({prefs:{...PREFS,semanticReview:true}});
 expect(r.done).toBe(1);
 expect((await readMessages())[1]!.swipes[0]!.content).toBe(original);
 expect(JSON.stringify(calls[2]!.messages)).toContain('补齐动作');
});
it('引用漏掉原文引号时回填原句，数值失真则保留原候选并暂停',async()=>{
 await seedWork(mkWork({writingPolicy:{...blankPolicy,strict:true}}));
 const source='墙上的“闭馆通知”写着还有二十二天才会开放。';
 const original=source+text(1900);
 const verdict=(evidence:string)=>JSON.stringify({...pass,instructions:false,issues:[
   {scope:'single',issue:'标记异常',evidence,fix:'核对原句'},
 ]});
 mockUpstream([ans(original),{json:verdict(source.replace(/[“”]/g,''))},{json:source+text(1901)},
   {json:verdict(source.replace('二十二','二十六'))}]);
 const result=await runOrchestrate({prefs:{...PREFS,semanticReview:true}});
 expect(result.failed).toContain('本章引文');
 expect(calls).toHaveLength(4);
 expect(JSON.stringify(calls[2]!.messages)).toContain('证据：'+source);
 expect((await readMessages())[0]!.content).toBe(original);
});
