import {source,model} from './channel.mts';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {ChapterOutlineItem} from '@shared/work';
import type {Message} from '@shared/message';
import {newDuanjuProject,DuanjuProjectSchema} from '@shared/duanju';
import {assembleEpisodeSource} from '../../../client/src/features/duanju/lib/pipeline/source';
import {buildAdaptMessages,cleanEpisodeScript,validateEpisodeScript} from '../../../client/src/features/duanju/lib/prompts/prompts-episode';
import {collectWithDefense} from '../../../server/src/services/llm/defense';
import {hitOutputLimit} from '@shared/hooks/generation-flow';
export async function adapt(dir:string,rows:Message[],plans:ChapterOutlineItem[],preview=false,offline=false,website=false){
 if((!preview&&rows.length!==30)||rows.length%3||rows.some((m,i)=>m.chapter?.index!==i+1||m.swipes[m.swipeId].review?.status==='pending'))throw Error('章节未齐或待核');
 const chunks=rows.map((m,i)=>'第'+(i+1)+'章 '+plans[i].title+'\n'+m.content);
 const p=newDuanjuProject({targetEpisodes:10,style:'真人写实',protagonists:'钟衡、钟岚'},1);
 p.script={source:'pasted',text:chunks.join('\n\n'),confirmed:true,scope:'full',updatedAt:1};
 p.reviewCards={...p.reviewCards,summary:'《雾港校时簿》临江港十年前的白鹭号事故。兄妹为父翻案。第10集是大结局，收束所有悬念。',characterRelations:'钟衡是哥哥，钟岚是妹妹，钟远是已故父亲，沈遥是调查员。'};
 p.episodes=Array.from({length:rows.length/3},(_,i)=>({
  id:'episode-'+(i+1),index:i+1,title:plans[i*3+2].title,synopsis:plans.slice(i*3,i*3+3).map(s=>s.plot).join(''),
  sourceStart:chunks[i*3].slice(0,32),sourceEnd:chunks[i*3+2].slice(-35)
 }));
 if(website){
   const {pipeline}=await import('../website/pipeline.mts');
   p.episodes=await pipeline(dir,p);
 }
 for(const ep of p.episodes){
   const src=assembleEpisodeSource(p,ep);
   if(src.source?.mode!=='exact'||src.source.degraded||src.source.text!==chunks.slice(ep.index*3-3,ep.index*3).join('\n\n'))throw Error('切片不符'+ep.index);
   if(preview){console.log('切片',ep.index,src.source.text.length,buildAdaptMessages(p,ep,src).length);continue;}
   const path=join(dir,'episode-'+ep.index+'.txt');
   let script=website?ep.script:await readFile(path,'utf8').catch(()=>'');
   if(website&&script)await writeFile(path,script);
   if(!script){
    if(offline||website)throw Error('缺少第'+ep.index+'集剧本');
    const result=await collectWithDefense({source,model,messages:buildAdaptMessages(p,ep,src),params:{thinking:false,temperature:0.8,...(source==='zhipu'?{frequency_penalty:0.6,presence_penalty:0.25}:{})},maxTokens:source==='zhipu'?2400:10000});
    script=cleanEpisodeScript(result.text);
    if(script)await writeFile(path+'.raw',script,{flag:'wx'});
    if(hitOutputLimit(result.finish))throw Error('剧本截断，原稿已留待修订');
    const problem=validateEpisodeScript(script);
    if(problem)throw Error(problem);
    await writeFile(path,script);
   }
   const problem=validateEpisodeScript(script,offline||website);
   if(problem)throw Error(problem);
   console.log('第',ep.index,'集',script.replace(/\s/g,'').length,script.match(/^场\s*\d+/gm)?.length);
   ep.script=script;ep.scriptSource='adapted';ep.scriptUpdatedAt=Date.now();
 }
 const parsed=DuanjuProjectSchema.parse(p);
 if(!preview)await writeFile(join(dir,'drama.json'),JSON.stringify(parsed));
}
