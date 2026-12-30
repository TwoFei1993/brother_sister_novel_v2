import type {RebuildPlan} from '@shared/manuscript/policy';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import type {Work,ChapterOutlineItem} from '@shared/work';
import type {Message} from '@shared/message';
import {OUTLINE_DIRECTIVE} from '@shared/hooks/generation-flow';
import {WRITING_MODEL,REVIEW_MODEL} from '@shared/llm/source';
import type {NovelGenPrefs} from '../../../server/src/services/novel-gen/assemble';
import {adapt} from '../serial-live/adapt.mts';

interface Fixture {
 dir:string;temp:string;workId:string;config:Work;prefs:NovelGenPrefs;
 rows:()=>Promise<Message[]>;outlines:ChapterOutlineItem[];
}
interface Task {taskId?:string;status?:string;error?:string;warning?:string}
const local=globalThis.fetch;
export async function site({dir,temp,workId,config,prefs,rows,outlines}:Fixture){
 const review=process.env.SITE_REVIEW;
 if(review!=='glm'&&review!=='minimax')throw Error('请指定 SITE_REVIEW');
 const model=review==='glm'?REVIEW_MODEL:WRITING_MODEL;
 const policy=config.settings.writingPolicy!;
 if(policy.review && policy.review!==model)throw Error('验收库审核模型不一致');
 policy.review=model;
 await writeFile(join(temp,'works',workId,'work.json'),JSON.stringify(config));
 process.env.ACCESS_PASSWORD=randomUUID();
 process.env.NODE_ENV='test';
 const {createApp}=await import('../../../server/src/app');
 const {signToken}=await import('../../../server/src/middleware/auth');
 const server=createApp().listen(0,'127.0.0.1');
 const upstream=globalThis.fetch;
 try{
   await once(server,'listening');
   const addr=server.address();
   if(!addr||typeof addr==='string')throw Error('隔离服务未启动');
   const cookie='token='+signToken();
   globalThis.fetch=async(url,init)=>{
     if(url!=='/api/works/fog-harbor/rebuild'&&!String(url).startsWith('/api/llm/tasks')&&!/^\/api\/works\/fog-drama(?:-[a-f0-9]{12})?\/duanju$/.test(String(url))&&!String(url).startsWith('/api/works/fog-harbor/messages/'))return upstream(url,init);
     const r=await local('http://127.0.0.1:'+addr.port+url,{...init,redirect:'error',headers:{cookie,'content-type':'application/json'}});
     return r;
   };
   async function api(path:string,body?:object):Promise<Task>{
     const r=await fetch('/api/llm/tasks'+path,body?{method:'POST',body:JSON.stringify(body)}:{});
     if(!r.ok)throw Error('网站接口 '+r.status+' '+(await r.text()).slice(0,150));
     return r.json();
   }
   let messages=await rows();
   const pending=(m:Message)=>m.swipes[m.swipeId]?.review?.status!=='model';
   for(let i=0;i<messages.length;i++){
     let first=messages[i];
     if(pending(first)&&process.env.SITE_RESTORE_CHAPTER===String(i+1)){
       const id=Number(process.env.SITE_RESTORE_INDEX);
       if(!first.swipes[id])throw Error('历史版本不存在');
       const {patchMessage}=await import('../../../client/src/api/works');
       await patchMessage(workId,{...first,swipeId:id,content:first.swipes[id]!.content});
       first=(await rows())[i]!;
     }
     const conflicts=policy.factRules?.some(f=>f.from<=i+1&&(!f.until||f.until>=i+1)&&first.content.includes(f.forbid));
     if(!conflicts && (!pending(first)||i===messages.length-1))continue;
     for(let pass=0;pass<4;pass++){
     if((pass>0||process.env.SITE_RESTORE_CHAPTER!==String(i+1))&&pending(first)&&first.swipes.at(-1)?.revisedFrom&&first.swipeId!==first.swipes.length-1){
       const {patchMessage}=await import('../../../client/src/api/works');
       await patchMessage(workId,{...first,swipeId:first.swipes.length-1,content:first.swipes.at(-1)!.content});
       first=(await rows())[i]!;
     }
     const request=await api('',{kind:'novel-chapter',workId,prefs,mode:'review',targetId:first.id,
       versionId:first.swipes[first.swipeId].id,partial:first.content,outline:true});
     console.log('复核前文任务',request.taskId);
     for(;;){
       await wait(2000);
       const task=await api('/'+request.taskId);
       if(task.status==='done'||task.error?.includes('已保留草稿并暂停'))break;
       if(task.status!=='running'&&task.status!=='queued')throw Error(task.error);
     }
     messages=await rows();
     first=messages[i];
     if(!pending(first))break;
     }
     if(pending(messages[i]))throw Error('前文复审未通过'+(i+1));
   }
   const retries=new Map<number,number>();
   while(messages.length<30||messages.some(pending)){
     const retry=messages.some(pending);
     let latest=messages.at(-1);
     const attempts=retries.get(messages.length)??0;
     const errors=latest?.swipes[latest.swipeId]?.review?.issues??[];
     const evidenceFailed=errors.some(v=>v.includes('模型复核未完成')&&/引文|审核字段不符合约定/.test(v));
     const reroll=retry && (attempts===3||attempts===1&&evidenceFailed);
     if(retry&&!reroll&&latest&&latest.swipes.length>latest.swipeId+1){
       const version=latest.swipes.at(-1)!;
       if(version.review?.status==='pending'&&version.revisedFrom&&!version.review.issues.some(i=>i.startsWith('修订改变')||i.startsWith('修订疑似'))){
         const {patchMessage}=await import('../../../client/src/api/works');
         await patchMessage(workId,{...latest,swipeId:latest.swipes.length-1,content:version.content});
         messages=await rows();
         latest=messages.at(-1);
         console.log('选取最新待核修订版继续复审',latest?.swipeId);
       }
     }
     if(retry){
       if(attempts>=4)throw Error('本章复核与重写均未通过，停止重试');
       retries.set(messages.length,attempts+1);
       console.log('待核第',messages.length,'章，网站操作',reroll?'另写候选':'复核修订');
     }
     const chapters=retry?1:30-messages.length;
     const {taskId}=await api('',{kind:'novel-chapter',workId,prefs,outline:true,chapters,
       directive:OUTLINE_DIRECTIVE,...(reroll?{mode:'swipe',targetId:latest?.id}:retry?{mode:'review',targetId:messages.at(-1)?.id,versionId:messages.at(-1)!.swipes[messages.at(-1)!.swipeId]?.id,partial:messages.at(-1)?.content}:{})});
     if(!taskId)throw Error('未取得任务号');
     console.log('网站任务',taskId,model,chapters);
     let last='';
     for(;;){
       await wait(2000);
       const task=await api('/'+taskId);
       if((task.status==='running'||task.status==='queued') && !('progress' in task))continue;
       messages=await rows();
       const latest=messages.at(-1);
       const state=[messages.length,latest?.swipes.length,latest?.swipes[latest.swipeId]?.review?.status].join('/');
       if(last!==state){
         console.log('章数/版本数/结果',state);
         last=state;
         await writeFile(join(dir,'progress.jsonl'),messages.map(m=>JSON.stringify(m)).join('\n'));
       }
       if(task.status==='done'&&!task.warning&&!messages.some(pending))break;
       if(task.status==='failed' && task.error?.includes('已保留草稿并暂停') &&
          !/已中断|额度|超时|密钥|限流/.test(task.error)&&(!task.error.includes('复核未完成')||/引文|审核字段不符合约定/.test(task.error)||(retries.get(messages.length)??0)===0) && messages.some(pending)){
          console.log('停链原因',task.error.slice(0,120));
          break;
       }
       if(task.status!=='running'&&task.status!=='queued')throw Error(task.error||task.warning||'任务未通过');
     }
   }
   if(process.env.SITE_REBUILD==='1'){
     const {apiFetch}=await import('../../../client/src/api/client');
     const send=(body:object)=>apiFetch<RebuildPlan>('/api/works/fog-harbor/rebuild',{method:'POST',body:JSON.stringify(body)});
     let plan=await send({});
     while(plan.resume){
       const chapter=plan.resume;
       plan=await send({chapter,revision:plan.revision,stamp:plan.stamp,source:prefs.source,model:prefs.model});
       if(plan.rebuilt!==chapter)throw Error('快照未生效');
       console.log('网站重建快照',chapter);
     }
     if(plan.valid!==30||plan.invalidated)throw Error('存在无效历史快照');
   }
   await adapt(dir,messages,outlines,false,false,true);
 }finally{
   globalThis.fetch=upstream;
   server.close();
 }
}
