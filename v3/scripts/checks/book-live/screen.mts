import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {WRITING_MODEL as model} from '@shared/llm/source';
import {bodyLength} from '@shared/hooks/novel-review';
import {newDuanjuProject} from '@shared/duanju';
import {assembleEpisodeSource} from '../../../client/src/features/duanju/lib/pipeline/source';
import {buildAdaptMessages,cleanEpisodeScript,validateEpisodeScript} from '../../../client/src/features/duanju/lib/prompts/prompts-episode';
import {collectWithDefense} from '../../../server/src/services/llm/defense';
import {hitOutputLimit} from '@shared/hooks/generation-flow';
import {episodeReport} from '../serial-live/episode-check.mts';

export async function screen(dir:string,outline:string[],text:string[],offline=false){
 if(text.some(t=>bodyLength(t)<3000||bodyLength(t)>5000))throw Error('正文未齐或篇幅错误');
 const plan=outline.map(l=>l.split('|'));
 const chapters=text.map((t,i)=>'第'+(i+1)+'章 '+plan[i][1]+'\n'+t.trim());
 const project=newDuanjuProject({targetEpisodes:10,style:'真人写实',protagonists:'钟衡、钟岚'},1);
 project.script={source:'pasted',text:chapters.join('\n\n'),confirmed:true,scope:'full',updatedAt:1};
 project.reviewCards={...project.reviewCards,summary:'临江港白鹭号旧案，兄妹为已故父亲洗清迟报责任。',characterRelations:'钟衡是哥哥，钟岚是妹妹，钟远是父亲，陶青为女报务员，沈遥为女调查员。'};
 project.episodes=Array.from({length:10},(_,i)=>({
   id:'ep-'+(i+1),index:i+1,title:plan[3*i+2][1],synopsis:plan.slice(3*i,3*i+3).map(x=>x[2]).join(''),
   sourceStart:chapters[3*i].slice(0,32),sourceEnd:chapters[3*i+2].slice(-35)
 }));
 const queue=project.episodes.slice();
 async function worker(){
   for(;;){
     const ep=queue.shift();if(!ep)return;
     const src=assembleEpisodeSource(project,ep);
     if(src.source?.mode!=='exact'||src.source.text!==chapters.slice(3*ep.index-3,3*ep.index).join('\n\n'))throw Error('第'+ep.index+'集切片不符');
     const path=join(dir,'episode-'+ep.index+'.txt');
     let script=await readFile(path,'utf8').catch(()=>'');
     const redo=!offline && process.env.REVISE_EPISODES?.split(',').includes(String(ep.index));
     const original=script;
     if(redo)script='';
     let note='';
     for(let k=0;!offline&&!script&&k<3;k++){
       const messages=buildAdaptMessages(project,ep,src);
       messages.at(-1)!.content+='\n写9场，场头格式“场1 内·地点·日”。每场动作细节约65个汉字，必须有2句对白，每句12至18字，整集对白共300字，禁止长篇解释！对白用角色名加中文冒号。每场总计约110字。三章各占三场。只写本集，不给编者注。陶青与钟远互寄的信都被退回。事故真实时间：电台两点报时，七分钟后旧钟才敲两下，钟远随即预警，真实两点十分碰撞。不得提前揭底。'+note;
       const r=await collectWithDefense({source:'claude',model,params:{temperature:0.65,thinking:false},messages,maxTokens:4800});
       const draft=cleanEpisodeScript(r.text);
       if(!draft)throw Error(r.lastErr||'空剧本');
       await writeFile(path+'.'+Date.now()+'.raw',draft);
       const spoken=[...draft.matchAll(/^([\p{L}]{1,8})(?:（[^）\n]*）)?[：:][ \t]*(.+)$/gmu)].reduce((count,m)=>count+m[2].replace(/[^\p{L}\d]/gu,'').length,0);
       const issue=validateEpisodeScript(draft,true) || (spoken<175||spoken>390?'对白'+spoken+'字，请调整至300字':null);
       console.log('剧本',ep.index,bodyLength(draft),issue||'格式通过');
       if(!issue&&!hitOutputLimit(r.finish)){
         script=draft;if(!original)await writeFile(path+'.raw',script);await writeFile(path,script);
       }else note='\n上次错误：'+(issue||'截断')+'，请修正';
     }
     if(!script)script=original;
     if(!script||validateEpisodeScript(script,true))throw Error('第'+ep.index+'集未通过');
     ep.script=script;ep.scriptSource='adapted';ep.scriptUpdatedAt=Date.now();
   }
 }
 const runs=await Promise.allSettled([worker(),worker(),worker()]);
 for(const r of runs)if(r.status==='rejected')throw r.reason;
 await writeFile(join(dir,'drama.json'),JSON.stringify(project));
 const lines=await episodeReport(dir,chapters);
 await writeFile(join(dir,'分集检查.md'),lines.join('\n'));
}
