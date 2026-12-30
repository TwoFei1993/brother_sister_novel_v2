import {readFile,writeFile,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
import {WorkSchema} from '@shared/work';
import {MessageSchema,ReviewEvidenceSchema} from '@shared/message';
import {DuanjuProjectSchema} from '@shared/duanju';
import {checkChapter} from '@shared/hooks/chapter-check';
import {measureDraft} from '@shared/continuity/draft';
import {reviewHints,revisionRisks,roleNames} from '@shared/continuity/quality/facts';
import {adaptationProblems,adaptationHints} from '@shared/continuity/quality/adaptation';
import {assembleEpisodeSource} from '../../../client/src/features/duanju/lib/pipeline/source';
import {validateEpisodeScript} from '../../../client/src/features/duanju/lib/prompts/prompts-episode';

globalThis.fetch=async()=>{throw Error('禁止联网')};
const dir=resolve('../logs/serial-live/site-89e2bec');
const read=(file:string)=>readFile(join(dir,file),'utf8');
const root='state/works/fog-harbor/';
const {settings}=WorkSchema.parse(JSON.parse(await read(root+'work.json')));
const rows=(await read(root+'messages.jsonl')).trim().split(/\r?\n/).map(line=>MessageSchema.parse(JSON.parse(line)));
assert.equal(rows.length,30);
const target=settings.targetChapterWords!;
const report=['# 30 章与 10 集只读回归','','沿用历史选中版本。规则命中与语义待核分列，未重新生成、修订或调用模型。','',
'|章|初稿字数|定稿字数|规则提示|语义待核|','|---|---|---|---|---|'];
const evidence:string[]=[];
const chapterIssues=new Map<number,string>();
const episodeIssues=new Map<number,string>();
let reviews=0,missingFix=0;
for(const file of await readdir(dir)){
 if(!/^response-.*\.txt$/.test(file))continue;
 const raw=(await read(file)).trim();
 if(!raw.startsWith('{'))continue;
 try{
   const result=ReviewEvidenceSchema.safeParse(JSON.parse(raw));
   if(!result.success)continue;
   reviews++;
   if(result.data.issues.some(i=>typeof i!=='string'&&i.fix.startsWith('仅依据已核实的引文')))missingFix++;
 }catch(e){if(!(e instanceof SyntaxError))throw e;}
}
let raw=0,total=0,selected=0,changes=0;
const chapters=rows.map((m,i)=>{
 const index=i+1;
 assert.equal(m.chapter?.index,index);
 assert.equal(m.swipes[m.swipeId]?.content,m.content);
 const plan=settings.chapterOutlines!.find(p=>p.index===index)!;
 const people=settings.writingPolicy!.people.filter(p=>p.from<=index);
 const names=roleNames(plan.plot,settings.chapterOutlines!);
 const first=measureDraft(m.swipes[0]!.content,target);
 const last=measureDraft(m.content,target);
 if(!first.outside)raw++;
 if(!last.outside)selected++;
 total+=m.swipes.length;
 for(const v of m.swipes){
   const base=m.swipes.find(s=>s.id===v.revisedFrom);
   if(!base){
     const hints=reviewHints(v.content,plan.plot,people,settings.pinnedState,settings.writingPolicy!.people.map(p=>p.name)).filter(h=>h.includes('姓名'));
     if(hints.length)evidence.push('第'+index+'章第'+(m.swipes.indexOf(v)+1)+'稿 '+hints.join('；'));
     continue;
   }
   const risks=revisionRisks(base.content,v.content,people.map(p=>p.name));
   if(risks.length){
     changes++;
     evidence.push('第'+index+'章第'+(m.swipes.indexOf(v)+1)+'稿 '+risks.join('；'));
   }
 }
 if(names.length)evidence.push('第'+index+'章生成约束 '+names.join('；'));
 const local=checkChapter(m,{target,title:plan.title,instructions:[m.directive,settings.authorNote,plan.plot].filter(Boolean).join('\n')});
 const hints=reviewHints(m.content,plan.plot,people,settings.pinnedState,settings.writingPolicy!.people.map(p=>p.name));
 chapterIssues.set(index,[...local,...hints].join('；'));
 report.push('|'+[index,first.count,last.count,local.join('；')||'—',hints.join('；')||'—'].join('|')+'|');
 return '第'+index+'章 '+plan.title+'\n'+m.content;
});
report.push('',total+' 个候选，初稿篇幅合格 '+raw+' 章，定稿篇幅合格 '+selected+' 章。修订差异命中 '+changes+' 稿，需结合订正依据判断。','',
'|集|原文切片|场次|格式|事实核对|','|---|---|---|---|---|');
const project=DuanjuProjectSchema.parse(JSON.parse(await read('website-project.json')));
const output=DuanjuProjectSchema.parse(JSON.parse(await read('drama.json')));
assert.equal(project.episodes.length,10);
assert.equal(output.episodes.length,10);
let scenes=0;
for(const [i,ep] of project.episodes.entries()){
 assert.equal(ep.index,i+1);
 const script=ep.script!.trim();
 assert.equal(output.episodes.find(e=>e.index===ep.index)?.script,ep.script);
 assert.equal((await read('episode-'+ep.index+'.txt')).trim(),script);
 const src=assembleEpisodeSource(project,ep).source!;
 assert.equal(src.mode,'exact');
 assert.ok(!src.degraded);
 assert.equal(src.text,chapters.slice(i*3,i*3+3).join('\n\n'));
 assert.ok(!validateEpisodeScript(script,true));
 const count=script.match(/^场\s*\d+/gm)!.length;
 scenes+=count;
 const problems=adaptationProblems(script,src.text,ep.synopsis);
 problems.push(...adaptationHints(src.text,ep.synopsis).filter(h=>h.startsWith('梗概编号')));
 episodeIssues.set(ep.index,problems.join('；'));
 if([3,5].includes(ep.index)){
   const malformed=script.replace(/^场1 /,'场2 ');
   assert.ok(validateEpisodeScript(malformed,true));
 }
 report.push('|'+[ep.index,(i*3+1)+'–'+(i*3+3),count,'通过',problems.join('；')||'—'].join('|')+'|');
}
report.push('',scenes+' 场。切片与对应三章逐字一致，保存稿与导出稿一致。','',
 '## 修订差异','',...evidence);
for(const [index,expected] of [[3,/时差/],[8,/外文/],[12,/日期/],[14,/传令/],[16,/外文.*引号/],[22,/编号.*指代/],[24,/外文.*指代/],[27,/指代/],[29,/撤销/]] as const){
 assert.match(chapterIssues.get(index)!,expected);
}
for(const index of [1,2,5,6,7,8,9])assert.ok(episodeIssues.get(index));
for(const index of [3,4,10])assert.equal(episodeIssues.get(index),'');
assert.equal(chapterIssues.get(19),'');
assert.ok(evidence.some(s=>s.includes('第12章')&&s.includes('改变数值')));
assert.ok(evidence.some(s=>s.includes('第23章')&&s.includes('姓名')));
assert.ok(evidence.some(s=>s.includes('第15章')&&s.includes('生成约束')));
const sample=rows[2]!;
const corrected=sample.content.replace(/校正到两点零七分/,'校正到两点整');
assert.notEqual(corrected,sample.content);
assert.deepEqual(checkChapter({...sample,content:corrected},{target,instructions:''}),[]);
for(const index of [2,6]){
 const ep=project.episodes[index-1]!;
 const text=ep.script!.replace(/我替他转报了异常/,'转抄单送来，我补了摘要').replaceAll(' investigative ','');
 assert.notEqual(text,ep.script);
 assert.ok(!validateEpisodeScript(text,true));
 assert.deepEqual(adaptationProblems(text,assembleEpisodeSource(project,ep).source!.text,ep.synopsis),[]);
}
assert.equal(missingFix,3);
assert.deepEqual([raw,selected,total,scenes],[19,30,114,90]);
report.push('','## 对照验证','',
 '历史响应中 '+reviews+' 份符合当前审核结构，其中 '+missingFix+' 份补入了缺省修法。这里只验证格式，不代表引文有效或审核通过。',
 '仅在内存中修正第 3 章时差、第 2 集转报动作和第 6 集外文场头，三组对应提示均消失。另在第 3、5 集模拟场号错误，均被拦截。');
await writeFile(resolve('../logs/生成修订离线回归.md'),report.join('\n')+'\n');
console.log({raw,selected,total,changes,scenes,reviews,missingFix});
