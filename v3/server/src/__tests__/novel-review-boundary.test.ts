import {expect,it} from 'vitest';
import {blankPolicy} from '@shared/manuscript/policy';
import {evidenceDecision} from '@shared/continuity/evidence';
import {PREFS,seedWork,mkWork,readMessages,mockUpstream,runOrchestrate,calls} from './novel-fixture';

const text=Array.from({length:1890},(_,i)=>i%17===0?'，':String.fromCharCode(0x4e00+i)).join('')+'。';
const pass={plot:true,characters:true,continuity:true,instructions:true,issues:[]};
const evidence='人物仍在院内，符合设定。';
const issue='正文直接写入作者备注，泄露设定说明';
const proof={current:true,inHistory:false,inSettings:false,independent:false};

it.each(['第2章 她到竹林里还伞。','第3章 她到竹林里还伞。','第2章 她'])('复核只认实际注入的后章编号和足长原句 %s',async prior=>{
 const chapterOutlines=[{index:1,title:'借伞',plot:'雨打青瓦。'},{index:2,title:'还伞',plot:'她到竹林里还伞。'}];
 await seedWork(mkWork({chapterOutlines,writingPolicy:{...blankPolicy,strict:true}}));
 const issues=[{scope:'conflict',issue:'提前完成后章任务',evidence:'她已经还了伞。',prior,fix:'删除提前归还情节'}];
 mockUpstream([{sse:{text:issues[0]!.evidence+text,finish:'stop'}},
   {json:JSON.stringify({...pass,plot:false,issues})},{json:text},{json:JSON.stringify(pass)}]);
 const result=await runOrchestrate({prefs:{...PREFS,semanticReview:true}});
 if(prior==='第2章 她到竹林里还伞。'){
   expect(result.failed).toBeUndefined();
   expect((await readMessages())[0]!.content).toBe(text);
 }else{
   expect(result.failed).toContain('对照引文无法核实');
   expect(calls).toHaveLength(2);
 }
});

it('严格章纲略超上限也先核对行动者，避免首轮仅改长度',async()=>{
 const chapterOutlines=[{index:1,title:'送伞',plot:'小王把伞交给阿英。'}];
 await seedWork(mkWork({chapterOutlines,writingPolicy:{...blankPolicy,strict:true}}));
 const wrong='阿英把伞交给小王。';
 const long='# 第1章 送伞\n'+wrong+text+Array.from({length:945},(_,i)=>i%17===0?'，':String.fromCharCode(0x6200+i)).join('')+'。';
 const issues=[{scope:'conflict',issue:'交接方向与章纲不符',evidence:wrong,prior:chapterOutlines[0]!.plot,fix:'恢复行动者'}];
 mockUpstream([{sse:{text:long,finish:'stop'}},{json:JSON.stringify({...pass,plot:false,issues})},
   {json:chapterOutlines[0]!.plot+text},{json:JSON.stringify(pass)}]);
 const result=await runOrchestrate({prefs:{...PREFS,semanticReview:true},outline:true});
 expect(result.failed).toBeUndefined();
 expect(JSON.stringify(calls[2]?.messages)).toContain('恢复行动者');
 expect((await readMessages())[0]!.content).toBe(chapterOutlines[0]!.plot+text);
});

it('单处作者备注可凭原句修正，修订收到未来边界，验收通过后保留原稿',async()=>{
 const chapterOutlines=[{index:1,title:'借伞',plot:'雨打青瓦。'},{index:2,title:'还伞',plot:'她到竹林里还伞。'}];
 await seedWork(mkWork({chapterOutlines,writingPolicy:{...blankPolicy,strict:true}}));
 mockUpstream([{sse:{text:evidence+text,finish:'stop'}},
   {json:JSON.stringify({...pass,instructions:false,issues:[{scope:'single',issue,evidence,fix:'删去编辑批注'}]})},
   {json:text},{json:JSON.stringify(pass)}]);
 const result=await runOrchestrate({prefs:{...PREFS,semanticReview:true}});
 expect(result.failed).toBeUndefined();
 expect(JSON.stringify(calls[2]!.messages)).toContain('她到竹林里还伞');
 expect(JSON.stringify(calls[2]!.messages)).toContain('不得提前');
 const [m]=await readMessages();
 expect(m!.content).toBe(text);
 expect(m!.swipes[0]!.content).toBe(evidence+text);
});

it('明确冲突、无原句或人物泄密不能借备注绕过证据要求',()=>{
 const item={scope:'single' as const,issue,evidence,prior:''};
 expect(evidenceDecision(item,proof,true)).toBe('ok');
 expect(evidenceDecision({...item,issue:'正文插入作者式设定说明，泄露固定设定'},proof,true)).toBe('ok');
 expect(evidenceDecision({...item,issue:'作者备注泄露角色秘密，人物不应知情'},proof,true)).toBe('missing-pair');
 expect(evidenceDecision({...item,scope:'conflict'},proof,true)).toBe('missing-pair');
 expect(evidenceDecision({...item,issue:'作者备注与上章设定矛盾'},proof,true)).toBe('missing-pair');
 expect(evidenceDecision({...item,evidence:'他把秘密讲了。'},proof,true)).toBe('missing-pair');
 expect(evidenceDecision(item,{...proof,current:false},true)).toBe('missing-current');
});
