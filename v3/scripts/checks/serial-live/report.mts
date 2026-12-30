import {readFile, writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {DuanjuProjectSchema} from '@shared/duanju';
import {WorkSchema} from '@shared/work';
import {readAll} from '../../../server/src/storage/jsonl';
import {validSnapshots} from '../../../server/src/services/novel-gen/steps/history';
import {checkChapter,needsReview} from '@shared/hooks/chapter-check';
import {bodyLength} from '@shared/hooks/novel-review';
import type {Message} from '@shared/message';
import {reusedPassage} from '@shared/continuity/checks';
import {scan} from '@shared/manuscript/inspect';
import {chapterRange} from '@shared/hooks/chapter-length';
const website=process.argv[2]==='website-report';
const flash=website||process.argv[2].startsWith('flash-');
const dir=resolve('../logs/serial-live',website?'website-final':flash?'flash':'.');
const root=join(dir,'state/works/fog-harbor');
const rows=await readAll<Message>(join(root,'messages.jsonl'));
const work=WorkSchema.parse(JSON.parse(await readFile(join(root,'work.json'),'utf8')));
const plans=work.settings.chapterOutlines!;
const target=work.settings.targetChapterWords??1000;
const {min,max}=chapterRange(target);
if(process.argv[2].endsWith('preview')){
 const {adapt}=await import('./adapt.mts');
 await adapt(dir,rows.slice(0,Math.floor(rows.length/3)*3),plans,true);
 process.exit(0);
}
const hits=scan(rows.map((m,i)=>({chapter:i+1,text:m.content,plot:plans[i].plot})),target);
if(website){
 const {audit}=await import('@shared/manuscript/continuity/timeline');
 const policy=work.settings.writingPolicy!;
 const {mindAudit}=await import('@shared/manuscript/graph/mind');
 hits.push(...mindAudit(policy,rows.map(m=>({chapter:m.chapter!.index,text:m.content}))));
 hits.push(...audit(rows.map(m=>({chapter:m.chapter!.index,text:m.content})),policy.people,policy));
}
const style=website?hits.filter(f=>['句式','对白变化','句长变化'].includes(f.kind)):[];
const report=['# 《雾港校时簿》验收记录','','使用临江港世界书与分章细纲，原始模型以各章保存的来源为准，初稿指应用首次入库稿。字数含标点、不含空白。章纲检查按短语匹配，不等同于语义正确。','',
'|章|标题|模型通道|初稿字数|初审|校订后|是否改稿|规则复验|','|---|---|---|---:|---|---:|---|---|'];
let passed=0,total=0,raw=0;
const chapters=rows.map((m,i)=>{
 const plan=plans[i];
 const first=m.swipes[0].content;
 const len=bodyLength(first);
 if(len>=min&&len<=max)raw++;
 total+=bodyLength(m.content);
 const issues=checkChapter(m,{...plan,target,instructions:website?work.settings.authorNote:''});
 const duplicate=reusedPassage(m.content,i+1,rows);
 if(duplicate!==undefined)issues.push('跨章重复 '+duplicate);
 if(flash&&m.swipes[m.swipeId].review?.status!=='model')issues.push('缺少模型审核');
 if(needsReview(m)||m.chapter?.index!==i+1)issues.push('待核或章号异常');
 issues.push(...hits.filter(f=>f.chapter===i+1&&!style.includes(f)).map(f=>f.kind+' '+f.detail));
 if(!issues.length)passed++;
 else console.log(i+1,issues);
 report.push('|'+[i+1,plan.title,m.swipes[0].generator,len,m.swipes[0].review?.status==='pending'?'待核':'未拦截',bodyLength(m.content),first===m.content?'否':'是',issues.join('、')||'通过'].join('|')+'|');
 return '第'+(i+1)+'章 '+plan.title+'\n\n'+m.content.trim().replace(/\n+/g,'\n\n');
});
report.push('','共 '+rows.length+' 章，正文 '+total+' 字。初稿字数合格 '+raw+' 章，校订后规则通过 '+passed+' 章。','',
'有效记忆快照 '+validSnapshots(work,rows).length+' 份，图谱候选 '+validSnapshots(work,rows).reduce((n,m)=>n+(m.candidates?.length??0),0)+' 条。修改前文会使基于旧稿的快照失效。');
console.log(report.slice(-3));
if(website){
 report.push('','## 版本与文风提示','',
 '当前选择初稿 '+rows.filter(m=>m.swipeId===0).length+' 章，选择后续版本 '+rows.filter(m=>m.swipeId!==0).length+' 章。版本包含网站重新提交、重写候选、作者指定事实订正和模型修订，不能据此推算一次连写成功率。','',
 '以下提示单列，仍需结合具体场景判断。','',...style.map(f=>'- 第'+f.chapter+'章 '+f.detail));
}
if(passed!==30||rows.length!==30)process.exitCode=1;
else await writeFile(join(dir,'雾港校时簿-小说.txt'),['雾港校时簿',...chapters].join('\n\n\n'));
if(passed===30){
 const {adapt}=await import('./adapt.mts');
 await adapt(dir,rows,plans,false,true);
 if(website){
   const saved=DuanjuProjectSchema.parse(JSON.parse(await readFile(join(dir,'website-project.json'),'utf8')));
   const output=DuanjuProjectSchema.parse(JSON.parse(await readFile(join(dir,'drama.json'),'utf8')));
   if(saved.script?.text!==output.script?.text||saved.episodes.length!==10||
      output.episodes.some(e=>saved.episodes.find(s=>s.index===e.index)?.script!==e.script))
     throw Error('网站保存内容与导出版本不一致');
 }
 const {episodeReport}=await import('./episode-check.mts');
 report.push(...await episodeReport(dir,rows.map((m,i)=>'第'+(i+1)+'章 '+plans[i].title+'\n'+m.content)));
}
const notes=await readFile(join(dir,'复核说明.md'),'utf8').catch(()=>'');
await writeFile(join(dir,'验收记录.md'),report.join('\n')+'\n\n'+notes);
