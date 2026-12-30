import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {DuanjuProject,PipelineCheckpoint} from '@shared/duanju';
import {DuanjuProjectSchema} from '@shared/duanju';
import {assembleEpisodeSource} from '../../../client/src/features/duanju/lib/pipeline/source';
import {validateEpisodeScript} from '../../../client/src/features/duanju/lib/prompts/prompts-episode';
import {WorkSchema} from '@shared/work';
import {source,model} from '../serial-live/channel.mts';

export async function pipeline(dir:string,project:DuanjuProject){
 const workId='fog-drama-'+createHash('sha256').update(project.script?.text??'').digest('hex').slice(0,12);
 const root=join(process.env.DATA_DIR!,'works');
 const path=join(root,workId,'duanju');
 const book=WorkSchema.parse(JSON.parse(await readFile(join(root,'fog-harbor/work.json'),'utf8')));
 await mkdir(path,{recursive:true});
 await writeFile(join(root,workId,'work.json'),JSON.stringify({...book,mode:'duanju',id:workId}));
 const file=join(path,'project.json');
 const reuse=process.env.SITE_REUSE;
 if(reuse){
   if(!/^fog-drama-[a-f0-9]{12}$/.test(reuse))throw Error('隔离库项目名不符');
   const prev=DuanjuProjectSchema.parse(JSON.parse(await readFile(join(root,reuse,'duanju/project.json'),'utf8')));
   for(const ep of project.episodes){
     const old=prev.episodes.find(e=>e.index===ep.index);
     if(!old?.script||old.synopsis!==ep.synopsis||validateEpisodeScript(old.script,true))continue;
     const a=assembleEpisodeSource(prev,old).source,b=assembleEpisodeSource(project,ep).source;
     if(a?.mode!=='exact'||a.degraded||b?.mode!=='exact'||b.degraded||a.text!==b.text)continue;
     ep.script=old.script;ep.scriptSource=old.scriptSource;ep.scriptUpdatedAt=old.scriptUpdatedAt;
     console.log('沿用三章原文完全相同的已验剧本',ep.index);
   }
 }
 await writeFile(file,JSON.stringify(project),{flag:'wx'}).catch((e:NodeJS.ErrnoException)=>{
   if(e.code!=='EEXIST')throw e;
 });
 const {scriptStep,readProject}=await import('../../../client/src/features/duanju/lib/pipeline/steps');
 const cp:PipelineCheckpoint={workId,step:'script',cursor:1,failed:[],onlyScript:true,updatedAt:Date.now()};
 const current=await readProject(workId);
 if(current.script?.text!==project.script?.text)throw Error('短剧原文版本不一致');
 const ctx={workId,project:current,cp,prefs:{source,model},stop:false};
 const status=await scriptStep(ctx);
 if(status!=='next'||ctx.cp.failed.length)throw Error(JSON.stringify(ctx.cp.failed));
 let saved=await readProject(workId);
 if(process.argv[2]==='website-edit'){
   const {apiFetch}=await import('../../../client/src/api/client');
   const edits=(await readFile(join(dir,'校订.tsv'),'utf8')).trim().split(/\r?\n/);
   const episodes=structuredClone(saved.episodes);
   for(const line of edits){
     const [n,original,replacement,...extra]=line.split('\t');
     const ep=episodes.find(e=>e.index===Number(n));
     if(!ep?.script||!original||!replacement||extra.length)throw Error('无效校订 '+n);
     const fixed=replacement.replaceAll('\\n','\n');
     if(ep.script.includes(fixed))continue;
     if(ep.script.split(original).length!==2)throw Error('原句不唯一或已变化 '+n+' '+original);
     ep.script=ep.script.replace(original,()=>fixed);
     ep.scriptUpdatedAt=Date.now();
     ep.scriptSource='manual';
   }
   for(const ep of episodes){
     const problem=validateEpisodeScript(ep.script??'',true);
     if(problem)throw Error('校订后第'+ep.index+'集 '+problem);
   }
   saved=await apiFetch<DuanjuProject>('/api/works/'+workId+'/duanju',{
     method:'PATCH',body:JSON.stringify({revision:saved.revision,episodes})
   });
 }
 await writeFile(join(dir,'website-project.json'),JSON.stringify(saved));
 for(const ep of saved.episodes){
   if(!ep.script)throw Error('未保存第'+ep.index+'集');
   if(ep.scriptSource!=='manual')await writeFile(join(dir,'episode-'+ep.index+'.txt.raw'),ep.script);
 }
 return saved.episodes;
}
