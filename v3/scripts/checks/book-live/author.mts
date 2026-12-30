import {readFile,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {WRITING_MODEL as model} from '@shared/llm/source';
import {bodyLength} from '@shared/hooks/novel-review';
import {collectWithDefense} from '../../../server/src/services/llm/defense';
import {hitOutputLimit} from '@shared/hooks/generation-flow';

const facts=`书名《雾港校时簿》。写实港口旧案，现代第三人称限知，克制、白描、短对白、有生活质感。钟衡28岁，修表师，店在临江港老街。妹妹钟岚24岁，港务档案员，擅长程序取证。亲兄妹。父亲钟远是值班员，病故三年，绝无复活，母亲健在。事故发生在十年前八月十七日凌晨，十六日夜陶青动钟。电台两点整报时，真实两点零七分旧钟才敲两下，钟远立即预警，真实两点十分白鹭号碰撞。原调查把实际两点零七的预警误当成慢钟记录的两点零七，再加七分钟，算成两点十四，独立时标到第21章才证明。不编死伤数。旧钟是铜壳机械船钟，钟背铅封编号被磨，铜哨刻汉字七，何冬借给父亲吹后留在父亲手里。陶青女，沈遥女，其他配角方舟、何冬、邵海生、罗峻男。跟拍车尾号三七一。今秋，不写具体年份或当下日历。作者知道全案，人物只能知道已发生的章节。以上未来事实只为防止矛盾，禁止提前揭露。不得添加无关悬疑、匿名警告、暗号或新物证。只写本章，结尾停在章纲指定的最后一个动作或发现。不要出现章节号、标题、写作说明。不要空泛总结，少用比喻和排比。正文约3800个汉字含标点，分四段自然场景各约900字，不标段号，完成即停，无需用满输出上限。`;
export async function author(dir:string,mode:string){
 const outline=(await readFile(join(dir,'outline.txt'),'utf8')).trim().split(/\r?\n/);
 if(outline.length!==30)throw Error('章纲缺失');
 const path=(n:number)=>join(dir,'章'+n+'.txt');
 const read=(n:number)=>readFile(path(n),'utf8').catch(()=>'');
 if(mode==='screen'){
   const {screen}=await import('./screen.mts');
   return screen(dir,outline,await Promise.all(outline.map((_,i)=>read(i+1))));
 }
 if(process.env.REPAIR_CHAPTERS){
   const numbers=process.env.REPAIR_CHAPTERS.split(',').map(Number);
   for(const n of numbers){
     if(!Number.isInteger(n)||n<1||n>30||await read(n))continue;
     const drafts=(await readdir(dir)).filter(f=>f.startsWith('章'+n+'.txt.')&&f.endsWith('.raw'));
     const texts=await Promise.all(drafts.map(f=>readFile(join(dir,f),'utf8')));
     const original=texts.filter(t=>bodyLength(t)<3000&&/[。！？…”]$/.test(t)).sort((a,b)=>bodyLength(b)-bodyLength(a))[0];
     if(!original)continue;
     const lines=original.split(/\n+/);
     const split=Math.floor(lines.length*0.48);
     const before=lines.slice(0,split).join('\n\n'),after=lines.slice(split).join('\n\n');
     const messages=[{role:'system' as const,content:facts},{role:'user' as const,content: outline[n-1]+'\n'+before+'\n【空缺】\n'+after+
       '\n以上是待补稿件。只输出【空缺】处需要插入的正文，约'+Math.min(1800,4050-bodyLength(original))+'字。用现场动作和真实工作细节展开人物的困境与抉择，不增添线索，不推进后文，首尾都要与空缺处直接衔接。禁止抄写前后文、标题或说明。'}];
     const r=await collectWithDefense({source:'claude',model,params:{temperature:0.55,thinking:false},messages,maxTokens:3500});
     const full=[before,r.text.trim(),after].join('\n\n');
     console.log('补稿',n,bodyLength(full));
     await writeFile(path(n)+'.insert',r.text);
     if(!hitOutputLimit(r.finish)&&bodyLength(full)>=3000&&bodyLength(full)<=5000)await writeFile(path(n),full,{flag:'wx'});
   }
   return;
 }
 const queue=Array.from({length:4},(_,i)=>i);
 async function write(n:number){
   if(await read(n))return;
   const previous=await read(n-1);
   const user=outline.join('\n')+'\n上章结尾：'+previous.slice(-750)+'\n本次仅写：'+outline[n-1];
   let note='';
   for(let k=0;k<3;k++){
     const r=await collectWithDefense({source:'claude',model,params:{temperature:0.7,thinking:false},
       messages:[{role:'system',content:facts},{role:'user',content:user+note}],maxTokens:5400,tokenCeiling:8192});
     const text=r.text.trim().replace(/^#*\s*第\S+章[^\n]*\n/,'').trim();
     if(!text)throw Error(r.lastErr||'空正文');
     const len=bodyLength(text);
     console.log('章节',n,'字数',len,r.finish);
     await writeFile(path(n)+'.'+Date.now()+'.raw',text);
     if(len>=3000&&len<=5000&&!hitOutputLimit(r.finish)&&/[！。？…’”」]$/.test(text)){
       await writeFile(path(n),text,{flag:'wx'});return;
     }
     note='\n上次写了'+len+'字，'+(len<3000?'偏短，展开动作与现场取证，增加1000字':'偏长或截断，请压缩到3400字并完整结束')+'。';
   }
 }
 async function worker(){
   for(;;){
     const i=queue.shift();if(i===undefined)return;
     for(let n=1+8*i;n<=Math.min(8*i+8,30);n++)await write(n);
   }
 }
 const results=await Promise.allSettled([worker(),worker(),worker(),worker()]);
 for(const r of results)if(r.status==='rejected')throw r.reason;
}
