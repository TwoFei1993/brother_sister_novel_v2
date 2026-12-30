import {expect,it} from 'vitest';
import {blankPolicy} from '@shared/manuscript/policy';
import {PREFS,seedWork,mkWork,readMessages,mockUpstream,runOrchestrate,calls} from './novel-fixture';

const text='日期是八月十九日。'+Array.from({length:1890},(_,i)=>i%17===0?'，':String.fromCharCode(0x4e00+i)).join('')+'。';
const ans={sse:{text,finish:'stop'}};
const pass={plot:true,characters:true,continuity:true,instructions:true,issues:[]};
const run=()=>runOrchestrate({prefs:{...PREFS,semanticReview:true}});
const seed=()=>seedWork(mkWork({writingPolicy:{...blankPolicy,strict:true}}));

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
