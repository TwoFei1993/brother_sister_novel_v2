import {expect,it,vi} from 'vitest';
import {writeFile} from 'node:fs/promises';
import {writeJsonAtomic} from '../storage/store';
import {join} from 'node:path';
import {blankPolicy} from '@shared/manuscript/policy';
import {OUTLINE_DIRECTIVE} from '@shared/hooks/generation-flow';
import {WRITING_MODEL} from '@shared/llm/source';
import {PREFS,mkWork,seedWork} from './novel-fixture';
import {inspectIssue} from '@shared/continuity/evidence';
import {verifiedIssues} from '@shared/continuity/verdict';
import {calls,chapterMsg,seedMessages,mockUpstream,runOrchestrate,readMessages} from './novel-fixture';

const sample=(n:number)=>Array.from({length:n-1},(_,i)=>String.fromCharCode(0x4e00+i)).join('')+'。';
const partial=sample(1200).replace(/.{12}/gu,'$&\n\n').trim();
const reply=(text:string,finish='stop')=>({sse:{text,finish}});
const prompt=(i:number)=>JSON.stringify(calls[i]?.messages);

it('修订复审一条伪引文不能抹掉另一条已核实意见，也不允许把意见写到基稿',async()=>{
  await seedWork(mkWork({writingPolicy:{...blankPolicy,strict:true}}));
  const raw='柜台前出现错别字。'+sample(1880);
  const revised='小吴先拿到了钥匙。钥匙一直在老赵身上。'+sample(1880);
  const judge=(issues:object[])=>({json:JSON.stringify({plot:true,characters:true,continuity:false,instructions:true,issues})});
  mockUpstream([reply(raw),judge([{scope:'single',issue:'错别字',evidence:'柜台前出现错别字。',fix:'改正'}]),
    {json:revised},judge([
      {scope:'conflict',issue:'伪引文',evidence:'不存在的引文',prior:'钥匙一直在老赵身上。',fix:'无依据的修法'},
      {scope:'conflict',issue:'钥匙持有人矛盾',evidence:'小吴先拿到了钥匙。',prior:'钥匙一直在老赵身上。',fix:'核对交接'},
    ])]);
  const result=await runOrchestrate({prefs:{...PREFS,semanticReview:true}});
  expect(result.failed).toContain('引文');
  expect(calls).toHaveLength(4);
  const row=(await readMessages())[0]!;
  expect(row.content).toBe(raw);
  expect(row.swipes[0]!.review?.issues.join()).not.toContain('钥匙持有人');
  expect(row.swipes[1]!.review?.issues.join()).toContain('钥匙持有人矛盾');
  expect(row.swipes[1]!.review?.issues.join()).not.toContain('无依据的修法');
});

it.each(['pass','conflict','invented','single'])('纸张提示仅供复核，缺少依据保留原文 %s',async mode=>{
  const chapterOutlines=[{index:1,title:'签收',plot:'她翻过半张申请。'}];
  await seedWork(mkWork({chapterOutlines,writingPolicy:{...blankPolicy,strict:true}}));
  const raw='柜台上只有半张申请。那两张表纸还在原处。'+sample(1890).replace(/.{16}/gu,'$&，');
  const issues=mode==='pass'?[]:[{scope:mode==='conflict'?'conflict':'single',issue:'纸张数量错误，应为一张。',
    prior:'',evidence:mode==='invented'?'这两张申请被烧掉了。':'那两张表纸还在原处。',fix:'改为一张'}];
  mockUpstream([reply('# 第1章 签收\n'+raw),{json:JSON.stringify({plot:true,characters:true,continuity:!issues.length,instructions:true,issues})}]);
  const result=await runOrchestrate({outline:true,prefs:{...PREFS,semanticReview:true}});
  expect(prompt(1)).toContain('纸张数量');
  expect(calls).toHaveLength(2);
  expect((await readMessages())[0]!.content).toBe(raw);
  if(mode==='pass')expect(result.failed).toBeUndefined();
  else expect(result.failed).toBeTruthy();
});

it('姓名字数需要独立对照或完整原句可直接计数',()=>{
  const item={scope:'single' as const,issue:'姓名字数写错',evidence:'她盯着那三个字。',fix:'核实字数'};
  const prior='姓名栏写着两个字：林青。';
  const body=prior+item.evidence;
  expect(inspectIssue(item,body,[],[],true).reason).toContain('第二处');
  expect(inspectIssue({...item,prior},body,[],[],true).anchored).toBeDefined();
  const evidence='姓名栏写着三个字：林青。';
  expect(inspectIssue({...item,evidence},evidence,[],[],true).anchored).toBeDefined();
  expect(inspectIssue({...item,evidence:prior},prior,[],[],true).reason).toContain('第二处');
});

it('章纲未指定道具数量时不允许据此修稿，独立的动作矛盾仍可修订',()=>{
  const evidence='她拎着两袋面粉走进店里';
  const body=evidence+'。她把货箱搬出车厢。';
  const action={scope:'conflict',issue:'搬运方向与章纲相反',evidence:'她把货箱搬出车厢',prior:'她把货箱搬进车厢',fix:'改成搬进'};
  function verify(prior:string,mixed=false){
    const count={scope:'conflict',issue:'章纲要求她只拎一袋面粉，正文却写成两袋',evidence,prior,fix:'删掉一袋'};
    const raw=JSON.stringify({plot:false,continuity:true,characters:true,instructions:true,issues:mixed?[count,action]:[count]});
    return verifiedIssues(raw,body,[],true,false,[prior,action.prior],prior);
  }
  expect(()=>verify('她拎着面粉进店')).toThrow('数量');
  expect(verify('她拎着面粉进店',true)).toEqual([expect.stringContaining('搬运方向')]);
  for(const prior of ['她拎着一袋面粉进店','她拎着1袋面粉进店','她拎着唯一一袋面粉进店']){
    expect(verify(prior)).toEqual([expect.stringContaining('一袋面粉')]);
  }
});

const checkpoints=[
  ...[1100,2200,3150,3940,4000,4400,4800,4990,5000].map(written=>({written,thinking:false,maxTokens:8192})),
  {written:1100,thinking:true,maxTokens:8192},
  {written:3940,thinking:true,maxTokens:4096},
  {written:2200,thinking:undefined,maxTokens:8192},
  {written:2200,thinking:false,maxTokens:3072},
];
it.each(checkpoints)('严格标准章首段 $written 字、思考 $thinking、上限 $maxTokens，核减末段预算',async({written,thinking,maxTokens})=>{
  await writeFile(join(process.env.DATA_DIR!,'secrets.json'),JSON.stringify({
    claude:{apiKey:'mock-writer'},zhipu:{apiKey:'mock-review'}
  }));
  await seedWork(mkWork({targetChapterWords:4000,genre:'custom',desiredChapterCount:1,
    chapterOutlines:[{index:1,title:'签收',plot:'林宁打开窗。林宁将货单交给小杨。'}],
    authorNote:'只从林宁视角叙述',writingPolicy:{...blankPolicy,strict:true}}));
  const exchange=written===3150?['你来吗？','来。','几点？','六点。','在哪儿？','桥头。','带什么？','雨伞。','还要呢？','没有了。'].map(s=>'“'+s+'”').join('\n')+'\n':'';
  const first=exchange+sample(written-exchange.replace(/\s/g,'').length).replace(/.{80}/gu,'$&\n\n').trim();
  const action='林宁将货单交给小杨。';
  const last=written===5000?'':sample(4000).slice(written+action.length)+action;
  const wires:string[]=[];
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    if(String(url).includes('bigmodel.cn')){
      const content=JSON.stringify({plot:true,characters:true,continuity:true,instructions:true,issues:[]});
      return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
    }
    wires.push(String(init.body));
    const text=wires.length===1?'# 第1章 签收\n'+first:last;
    const events=[{type:'content_block_delta',delta:{type:'text_delta',text}},
      {type:'message_delta',delta:{stop_reason:'end_turn'}},{type:'message_stop'}];
    return new Response(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''),{headers:{'Content-Type':'text/event-stream'}});
  }));
  const result=await runOrchestrate({outline:true,directive:OUTLINE_DIRECTIVE,
    prefs:{source:'claude',model:WRITING_MODEL,semanticReview:true,thinking,maxTokens}});
  expect(wires[0]).toContain('本段写约 2000 字');
  expect(wires[0]).toContain('本段停在：林宁打开窗。');
  expect(wires[0]).toContain('达到 2200 字前');
  expect(wires[0]).toContain('本段暂不写出：林宁将货单交给小杨。');
  expect(wires[0]).toContain('回忆中的年龄');
  expect(wires[0]).not.toMatch(/慢钟加|独立时标不重复校正|台阶编号|事件后第二天按/);
  expect(wires[0]).not.toContain('完整收束');
  expect(wires).toHaveLength(last?2:1);
  if(last){
    const budget=(wire:string)=> (JSON.parse(wire) as {max_tokens:number}).max_tokens;
    for(const wire of wires)expect(budget(wire)).toBeLessThanOrEqual(maxTokens);
    if(thinking){
      for(const wire of wires)expect(budget(wire)).toBe(maxTokens);
    }else{
      expect(budget(wires[0]!)).toBeLessThan(8192);
      expect(budget(wires[1]!)).toBeLessThanOrEqual(4400);
    }
    const reserve=new Map([[3940,600],[4000,600],[4400,450],[4800,150],[4990,10]]);
    expect(wires[1]).toContain('补写约 '+(reserve.get(written)??4000-written)+' 字');
    expect(wires[1]).toContain(first.slice(-20));
    expect(wires[1]).not.toContain('本段暂不写出');
    expect(wires[1]).toContain('留出篇幅演完最后一幕');
    expect(wires[1]!.includes('前段已有密集短问答')).toBe(written===3150);
    expect(wires[1]!.includes('优先写未完成的关键动作')).toBe(written>=3940);
    expect(wires[1]).toContain('各自的立场');
    expect(wires[1]).not.toContain('慢钟加');
    expect(wires[1]).toContain('只从林宁视角叙述');
    expect(wires[1]).toContain('完整收束');
    expect(wires[1]).not.toContain('第一行写');
  }
  expect(result.failed).toBeUndefined();
  const rows=await readMessages();
  expect(rows).toHaveLength(1);
  expect(rows[0]!.content.replace(/\s/g,'')).toBe(first.replace(/\s/g,'')+last);
  if(last)expect(rows[0]!.content).toContain(first.slice(-8)+'\n\n'+last.slice(0,6));
});

it('严格章续写失败保留首段和标题，不能把半章算成已通过',async()=>{
  await writeFile(join(process.env.DATA_DIR!,'secrets.json'),JSON.stringify({claude:{apiKey:'mock-writer'}}));
  await seedWork(mkWork({targetChapterWords:4000,genre:'custom',writingPolicy:{...blankPolicy,strict:true},
    chapterOutlines:[{index:1,title:'签收',plot:'林宁将货单交给小杨。'}]}));
  const first=sample(2060);
  const events=[{type:'content_block_delta',delta:{type:'text_delta',text:'# 第1章 签收\n'+first}},
    {type:'message_delta',delta:{stop_reason:'end_turn'}},{type:'message_stop'}];
  vi.stubGlobal('fetch',vi.fn()
    .mockResolvedValueOnce(new Response(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''),{headers:{'Content-Type':'text/event-stream'}}))
    .mockImplementation(async()=>Response.json({error:{message:'拒绝'}},{status:401})));
  const result=await runOrchestrate({outline:true,directive:OUTLINE_DIRECTIVE,
    prefs:{source:'claude',model:WRITING_MODEL,semanticReview:true,thinking:false}});
  expect(result.done).toBe(0);
  const [row]=await readMessages();
  expect(row?.content).toBe(first);
  expect(row?.chapter?.title).toBe('签收');
  expect(row?.swipes[row.swipeId]?.review?.status).not.toBe('model');
});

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

it.each(['end_turn','max_tokens','retry','invalid','deletePlot','deleteFact'])('流式修订保护章纲与作者订正，截断或错行不入库 %s',async scenario=>{
  const deletion=scenario==='deletePlot'?2:scenario==='deleteFact'?3:0;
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
  const lines=Array.from({length:deletion?9:11},(_,i)=>sample(5060).slice(i*460,i*460+459)+'。');
  lines.splice(1,0,action+'。',replacement+'。');
  if(deletion)lines.push(sample(6000).slice(4400,4400+4999-lines.join('').length)+'。');
  const original=lines.join('\n');
  let writes=0;
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    const request=JSON.parse(String(init.body)) as {stream?:boolean};
    if(String(url).includes('bigmodel.cn')){
      const needsEdit=(malformed||deletion>0)&&writes===1;
      const issues=needsEdit?[{scope:'single',issue:'错别字',evidence:lines[0]!.slice(0,10),fix:'修正首段'}]:[];
      const content=JSON.stringify({plot:true,characters:true,continuity:true,instructions:!needsEdit,issues});
      return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
    }
    expect(request.stream).toBe(true);
    writes++;
    if(writes===3)expect(String(init.body)).toContain('段号无效');
    const bad=JSON.stringify({remove:[4],edits:[{line:999,text:'错位内容。'}]});
    const good=JSON.stringify({remove:[4],edits:[{line:1,text:'改正首段。'+lines[0]!.slice(10)}]});
    const chunks=writes===1?['# 第1章 签收\n'+original]
      :deletion?[JSON.stringify({edits:[{line:deletion,text:''}]})]
      :malformed?[writes===2||scenario==='invalid'?bad:good]:['{"remove":[2,','3,4]}'];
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
  if(deletion){
    expect(result.failed).toContain('关键原句');
    expect(chapter.content).toBe(original);
    expect(chapter.swipes).toHaveLength(1);
    return;
  }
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
