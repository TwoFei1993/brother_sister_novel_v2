import {expect,it,vi} from 'vitest';
import {writeFile} from 'node:fs/promises';
import {writeJsonAtomic} from '../storage/store';
import {join} from 'node:path';
import {blankPolicy} from '@shared/manuscript/policy';
import {OUTLINE_DIRECTIVE} from '@shared/hooks/generation-flow';
import {WRITING_MODEL} from '@shared/llm/source';
import {mkWork,seedWork} from './novel-fixture';
import {calls,chapterMsg,seedMessages,mockUpstream,runOrchestrate,readMessages} from './novel-fixture';

const sample=(n:number)=>Array.from({length:n-1},(_,i)=>String.fromCharCode(0x4e00+i)).join('')+'。';
const partial=sample(1200).replace(/.{12}/gu,'$&\n\n').trim();
const reply=(text:string,finish='stop')=>({sse:{text,finish}});
const prompt=(i:number)=>JSON.stringify(calls[i]?.messages);

it.each(['continue','append'] as const)('%s 扣除空白后按剩余正文续写',async mode=>{
  if(mode==='append')await seedMessages([chapterMsg('p',1,partial)]);
  mockUpstream([reply('他关上门。'+sample(2000).slice(1200))]);
  await runOrchestrate(mode==='append'?{mode,targetId:'p'}:{mode,partial});
  expect(prompt(0)).toContain('补写约 800 字');
  expect(prompt(0)).not.toContain('写约 2000 字（');
});

it('扩写从有效正文计算目标，截断补写、主提示与验收使用同一目标',async()=>{
  await seedMessages([chapterMsg('p',1,partial)]);
  mockUpstream([reply(sample(1850),'length'),reply('门后传来风声。'+sample(2700).slice(1850))]);
  await runOrchestrate({mode:'expand',targetId:'p'});
  expect(prompt(0)).toContain('扩写后全文约 2700 字');
  expect(prompt(0)).not.toMatch(/每章正文 2000 字|全文目标约 2000 字/);
  expect(prompt(1)).toContain('补写约 850 字');
  const [msg]=await readMessages();
  expect(msg.swipes[0].content).toBe(partial);
  expect(msg.swipes[msg.swipeId].review?.target).toBe(2700);
});

it.each([true,false])('严格单章保留基调与未回收伏笔，附加预设启用=%s',async enabled=>{
  await writeFile(join(process.env.DATA_DIR!,'secrets.json'),JSON.stringify({claude:{apiKey:'mock-only'}}));
  if(enabled)await writeJsonAtomic(join(process.env.DATA_DIR!,'presets','style.json'),{
    id:'style',name:'风格',raw:{
      prompts:[{identifier:'voice',name:'口吻',role:'system',content:'用江南方言写对白。',system_prompt:true}],
      prompt_order:[{character_id:100001,order:[{identifier:'voice',enabled:true}]}]
    }
  });
  await seedWork(mkWork({targetChapterWords:4000,genre:'custom',customGenre:'市井',
    stylePresetIds:enabled?['style']:[],
    writingPolicy:{...blankPolicy,strict:true},customStoryTone:'微带自嘲',
    foreshadows:[{id:'a',desc:'红绳系在灯上',plantedAt:0,dueAt:1},
      {id:'b',desc:'旧线团',plantedAt:0,resolved:true}],
    chapterOutlines:[{index:1,title:'归家',plot:'小陈点亮灯。'},{index:2,title:'赶集',plot:'老马出摊。'}]
  }));
  mockUpstream([{status:401}]);
  await runOrchestrate({outline:true,directive:OUTLINE_DIRECTIVE,
    prefs:{source:'claude',model:WRITING_MODEL,semanticReview:true,thinking:false}});
  const wire=JSON.stringify(calls[0]);
  if(enabled)expect(wire).toContain('用江南方言写对白');
  else expect(wire).toContain('本次仅写第1章');
  expect(wire).toContain('红绳系在灯上');
  expect(wire).toContain('本章计划回收');
  expect(wire).not.toContain('旧线团');
  expect(wire).toContain('微带自嘲');
  if(!enabled)expect(wire).toContain('留给后文');
});

it.each(['end_turn','max_tokens','retry','invalid'])('流式精简保护章纲与作者订正，截断或错行不入库 %s',async scenario=>{
  const finish=scenario==='max_tokens'?scenario:'end_turn';
  const malformed=scenario==='retry'||scenario==='invalid';
  const action='林宁把钥匙交给姐姐';
  const replacement='签收人是小杨';
  await seedWork(mkWork({targetChapterWords:4000,genre:'custom',chapterOutlines:[
    {index:1,title:'签收',plot:action+'。'}],writingPolicy:{...blankPolicy,strict:true,
      factRules:[{from:1,forbid:'签收人是小王',replacement,reason:'核对签收人'}]}}));
  await writeFile(join(process.env.DATA_DIR!,'secrets.json'),JSON.stringify({
    claude:{apiKey:'mock-writer'},zhipu:{apiKey:'mock-review'}
  }));
  const lines=Array.from({length:11},(_,i)=>sample(5060).slice(i*460,i*460+459)+'。');
  lines.splice(1,0,action+'。',replacement+'。');
  const original=lines.join('\n');
  let writes=0;
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    const request=JSON.parse(String(init.body)) as {stream?:boolean};
    if(String(url).includes('bigmodel.cn')){
      const needsEdit=malformed&&writes===1;
      const issues=needsEdit?[{scope:'single',issue:'错别字',evidence:lines[0]!.slice(0,10),fix:'修正首段'}]:[];
      const content=JSON.stringify({plot:true,characters:true,continuity:true,instructions:!needsEdit,issues});
      return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
    }
    expect(request.stream).toBe(true);
    writes++;
    if(writes===3)expect(String(init.body)).toContain('段号无效');
    const bad=JSON.stringify({remove:[4],edits:[{line:999,text:'错位内容。'}]});
    const good=JSON.stringify({remove:[4],edits:[{line:1,text:'改正首段。'+lines[0]!.slice(10)}]});
    const chunks=writes===1?['# 第1章 签收\n'+original]:malformed?[writes===2||scenario==='invalid'?bad:good]:['{"remove":[2,','3,4]}'];
    const events=[
      ...chunks.map(text=>({type:'content_block_delta',delta:{type:'text_delta',text}})),
      {type:'message_delta',delta:{stop_reason:writes===1?'end_turn':finish}},{type:'message_stop'}
    ];
    return new Response(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''),{headers:{'Content-Type':'text/event-stream'}});
  }));
  const result=await runOrchestrate({outline:true,directive:OUTLINE_DIRECTIVE,
    prefs:{source:'claude',model:WRITING_MODEL,semanticReview:true,thinking:false}});
  const [chapter]=await readMessages();
  expect(chapter.swipes[0].content).toContain(lines[3]);
  if(malformed){
    expect(writes).toBe(3);
    expect(chapter.content).not.toContain('错位内容');
    if(scenario==='invalid'){
      expect(result.failed).toContain('修订行号异常');
      expect(chapter.swipes).toHaveLength(1);
      expect(chapter.content).toBe(original);
      return;
    }
    expect(chapter.content).toContain('改正首段');
  }
  if(finish==='max_tokens'){
    expect(result.failed).toContain('输出预算');
    expect(chapter.swipes).toHaveLength(1);
    expect(chapter.content).toBe(original);
    return;
  }
  expect(result.failed).toBeUndefined();
  expect(chapter.content).not.toContain(lines[3]);
  expect(chapter.content).toContain(action);
  expect(chapter.content).toContain(replacement);
});
