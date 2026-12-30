import {mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const temp=await mkdtemp(join(tmpdir(),'web-offline-'));
process.env.DATA_DIR=temp;
process.env.SITE_REVIEW='minimax';
try{
 const dir=join(temp,'offline');
 await mkdir(dir);
 const plots=Array.from({length:30},(_,i)=>'第'+(i+1)+'天钟衡在档案室核对编号'+(i+1)+'的齿轮。');
 await writeFile(join(dir,'outline.txt'),plots.map((p,i)=>[i+1,'齿轮'+(i+1),p].join('|')).join('\n'));
 await writeFile(join(temp,'secrets.json'),JSON.stringify({claude:{apiKey:crypto.randomUUID()}}));
 await import('./site.mts');
 let part=0,episodes=0,memories=0,reviews=0,summaries=0;
 globalThis.fetch=async(_,init)=>{
   const body=JSON.parse(String(init?.body)) as {stream:boolean;system:unknown;max_tokens:number};
   let text='';
   if(JSON.stringify(body.system).includes('单集规格')){
     episodes++;
     text=Array.from({length:9},(_,i)=>'场'+(i+1)+' 内·仓库·日\n'+('雨落在窗台。'.repeat(10))+'\n钟衡：'+('核对齿轮。'.repeat(8))).join('\n');
   }else if(JSON.stringify(body.system).includes('characterState')&&body.max_tokens===8192&&body.stream){
     memories++;
     text=JSON.stringify({characterState:'钟衡留在档案室',event:'完成核对',foreshadows:[],graph:[]});
   }else if(!body.stream&&JSON.stringify(body.system).includes('剧情记录员')){
     summaries++;
     text='已完成早期齿轮核对。';
   }else if(!body.stream){
     reviews++;
     text=JSON.stringify({plot:true,characters:true,continuity:true,instructions:true,issues:[]});
   }else{
     const i=part;
     const base=++part;
     text='# 第'+(i+1)+'章 齿轮'+(i+1)+'\n'+plots[i]+
       Array.from({length:3950},(_,n)=>n%17===0?'，':String.fromCharCode(0x4e00+(base*493+n*base)%19000)).join('')+'。';
   }
   if(!body.stream)return Response.json({content:[{type:'text',text}],stop_reason:'end_turn'});
   const events=[{type:'content_block_delta',delta:{type:'text_delta',text}},
    {type:'message_delta',delta:{stop_reason:'end_turn'}},{type:'message_stop'}];
   return new Response(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''),{headers:{'Content-Type':'text/event-stream'}});
 };
 const {run}=await import('../serial-live/suite.mts');
 await run(dir,temp,'website');
 console.log('离线模拟', {part,episodes,memories,reviews,summaries});
 if(summaries>30||part!==30||episodes!==10||memories!==10||reviews!==30)throw Error('调用数异常');
}finally{await rm(temp,{recursive:true,force:true,maxRetries:4})}
