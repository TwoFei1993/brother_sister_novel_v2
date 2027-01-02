import {expect,it} from 'vitest';
import {blankPolicy} from '@shared/manuscript/policy';
import {PREFS,seedWork,mkWork,readMessages,mockUpstream,runOrchestrate,calls} from './novel-fixture';

const text='日期是八月十九日。'+Array.from({length:1890},(_,i)=>i%17===0?'，':String.fromCharCode(0x4e00+i)).join('')+'。';
const ans={sse:{text,finish:'stop'}};
const pass={plot:true,characters:true,continuity:true,instructions:true,issues:[]};
const run=()=>runOrchestrate({prefs:{...PREFS,semanticReview:true}});
const seed=()=>seedWork(mkWork({writingPolicy:{...blankPolicy,strict:true}}));

const unpaired={json:JSON.stringify({...pass,continuity:false,issues:[{
 scope:'single',issue:'场景方位矛盾，前文未放置此物',evidence:'日期是八月十九日。',prior:'',fix:'把日期改为明天',
}]})};
it('单条冲突缺少第二处证据时自动核对一次，不把旧修法交给写手',async()=>{
 await seed();
 mockUpstream([ans,unpaired,{json:JSON.stringify(pass)}]);
 expect((await run()).done).toBe(1);
 expect(calls).toHaveLength(3);
 const wire=JSON.stringify(calls[2]!.messages);
 expect(wire).toContain('场景方位矛盾');
 expect(wire).toContain('缺少第二处');
 expect(wire).not.toContain('把日期改为明天');
 const [m]=await readMessages();
 expect(m!.swipes).toHaveLength(1);
 expect(m!.content).toBe(text);
});
it('缺少对照且第二次仍无证据时保稿停链，不重复收费',async()=>{
 await seed();
 mockUpstream([ans,unpaired,unpaired,{json:JSON.stringify(pass)}]);
 expect((await run()).done).toBe(0);
 expect(calls).toHaveLength(3);
 expect((await readMessages())[0]!.swipes).toHaveLength(1);
});

it('严格审核耗尽预算但尚无正文时，只重试审核',async()=>{
 await seed();
 mockUpstream([ans,{json:'',finish:'length'},{json:JSON.stringify(pass)}]);
 expect((await run()).done).toBe(1);
 expect(calls).toHaveLength(3);
 expect((await readMessages())[0]!.swipes).toHaveLength(1);
});
it('空白截断后遇到过载不再叠加重试',async()=>{
 await seed();
 mockUpstream([ans,{json:'',finish:'length'},{status:529}]);
 expect((await run()).done).toBe(0);
 expect(calls).toHaveLength(3);
});

it('复核遇到一次 529 可恢复，不重复生成正文',async()=>{
 await seed();
 mockUpstream([ans,{status:529},{json:JSON.stringify(pass)}]);
 expect((await run()).done).toBe(1);
 expect(calls[1]).toEqual(calls[2]);
 expect((await readMessages())[0]!.swipes).toHaveLength(1);
});
it('连续过载停止，保留待核稿',async()=>{
 await seed();
 mockUpstream([ans,{status:529}]);
 expect((await run()).done).toBe(0);
 expect(calls).toHaveLength(3);
 expect((await readMessages())[0]!.swipes[0]!.review?.issues.join()).toContain('529');
});
it('修订夹带日期变更，即使修订理由缺修法也不放行',async()=>{
 await seed();
 const original='夹杂错字。'+text;
 mockUpstream([{sse:{text:original,finish:'stop'}},
   {json:JSON.stringify({...pass,instructions:false,issues:[{scope:'single',issue:'异常字符',evidence:'夹杂错字。'}]})},
   {json:text.replace('十九日','十八日')},{json:text.replace('十九日','十七日')},{json:JSON.stringify(pass)}]);
 expect((await run()).done).toBe(0);
 const [m]=await readMessages();
 expect(m!.content).toBe(original);
 expect(m!.swipes).toHaveLength(3);
 expect(m!.swipes[1]!.review?.issues.join()).toContain('修订改变数值');
});
it('审核可逐字引用生成时实际注入的带章号人物状态',async()=>{
 const people=[{name:'林宁',from:1,state:'女，经营茶铺',known:'',unknown:''}];
 await seedWork(mkWork({writingPolicy:{...blankPolicy,strict:true,people}}));
 const prior='林宁（第1章起）状态：女，经营茶铺';
 const evidence='林宁忙着开门，他是店主。';
 const issues=[{scope:'conflict',issue:'代词与设定冲突',evidence,prior,fix:'调整代词'}];
 mockUpstream([{sse:{text:evidence+text,finish:'stop'}},{json:JSON.stringify({...pass,characters:false,issues})},
   {json:'林宁忙着开门，她是店主。'+text},{json:JSON.stringify(pass)}]);
 const result=await run();
 expect(JSON.stringify(calls[1]!.messages)).toContain(prior);
 expect(result.failed).toBeUndefined();
 expect((await readMessages())[0]!.content.startsWith('林宁忙着开门，她是店主。')).toBe(true);
});
it('超长稿引文失真只处理已确定的篇幅，另存候选必须重新审核',async()=>{
 await seed();
 const fabricated='上一章明明是七个人';
 const invalid={...pass,continuity:false,issues:[{scope:'conflict',issue:'人数冲突',evidence:fabricated,prior:'只有两个人',fix:'改成人多'}]};
 const long=text+Array.from({length:999},(_,i)=>String.fromCharCode(0x6200+i)).join('')+'。';
 mockUpstream([{sse:{text:long,finish:'length'}},{json:JSON.stringify(invalid)},{json:text},{json:JSON.stringify(pass)}]);
 const result=await run();
 expect(result.failed).toBeUndefined();
 const [m]=await readMessages();
 expect(m!.swipes[0]!.content).toBe(long);
 expect(m!.swipes[0]!.review?.issues.join()).toContain('引文');
 expect(JSON.stringify(calls[2]!.messages)).not.toContain('改成人多');
 expect(m!.swipes[m!.swipeId]!.review?.status).toBe('model');
 expect(calls).toHaveLength(4);
});
