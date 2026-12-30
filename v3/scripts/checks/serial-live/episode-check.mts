import {spokenLength} from '../../../client/src/features/duanju/lib/prompts/prompts-episode';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {DuanjuProjectSchema} from '@shared/duanju';
import {assembleEpisodeSource} from '../../../client/src/features/duanju/lib/pipeline/source';
export async function episodeReport(dir:string,chapters:string[]){
 const raw=await readFile(join(dir,'drama.json'),'utf8').catch(()=>'');
 if(!raw)return ['未读到完整短剧。'];
 const project=DuanjuProjectSchema.parse(JSON.parse(raw));
 if(project.episodes.length!==10)throw Error('分集不全');
 const results=['','## 改编复验','','每集逐字比对三章来源。时长按每秒四个台词字、每场另加两秒动作粗估，未实拍计时。','',
 '模型稿为每集最后一次留存的版本，网站流程记录的是通过校验的剧本，含重试稿。时间估算基于定稿。','',
 '|集|原文章节|模型稿字数/场数|定稿字数|场数|台词字数|估计秒数|检查|','|---|---|---:|---:|---:|---:|---:|---|'];
 const parts=['雾港校时簿'];
 for(const [i,ep] of project.episodes.entries()){
  const script=ep.script?.trim()??'';
  const source=assembleEpisodeSource(project,ep).source;
  const issues:string[]=[];
  if(source?.mode!=='exact'||source.degraded||source.text!==chapters.slice(i*3,i*3+3).join('\n\n'))issues.push('原文切片有变');
  const size=script.replace(/\s/g,'').length;
  const scenes=script.split(/^(?=场\s*\d+)/m);
  if(size<800||size>1500)issues.push('篇幅');
  if(scenes.length<8||scenes.length>12)issues.push('场数');
  let chars=0;
  for(const [j,scene] of scenes.entries()){
   const header=scene.match(/^场\s*(\d+)\s+[内外]·[^·\n]+·[日夜]\s*$/m);
   if(!header||+header[1]!==j+1)issues.push('场头'+(j+1));
   const spoken=spokenLength(scene);
   if(!spoken)issues.push('无对白'+(j+1));
   chars+=spoken;
  }
  for(const tag of ['SFX','画面文字']){
    if(script.split('['+tag+']').length!==script.split('[/'+tag+']').length)issues.push(tag+'未配对');
  }
  const duration=Math.round(chars/4+scenes.length*2);
  if(duration<60||duration>120)issues.push('核时');
  if(issues.length)process.exitCode=1;
  const draft=await readFile(join(dir,'episode-'+ep.index+'.txt.raw'),'utf8');
  const modelStats=draft.replace(/\s/g,'').length+'/'+(draft.match(/^场\s*\d+/gm)?.length??0);
  const row='|'+[ep.index,(i*3+1)+'–'+(i*3+3),modelStats,size,scenes.length,chars,duration,issues.join('、')||'通过'].join('|')+'|';
  console.log(row);
  results.push(row);
  parts.push('第'+ep.index+'集 '+ep.title+'\n\n'+script);
 }
 await writeFile(join(dir,'雾港校时簿-短剧.txt'),parts.join('\n\n\n'));
 return results;
}
