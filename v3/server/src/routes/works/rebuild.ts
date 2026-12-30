import type {z} from 'zod';
import type {rebuildSchema,RebuildPlan} from '@shared/manuscript/policy';
import type {Work} from '@shared/work';
import type {Message} from '@shared/message';
import {memoryRequest} from '../../services/novel-gen/steps/knowledge';
import {hitOutputLimit} from '@shared/hooks/generation-flow';
import {streamMemory,writingBudget} from '../../services/llm/budget';
import {mergeForeshadows} from '@shared/engine/prompt/novel/memory-extract';
import {HttpError} from '../../middleware/validate';
import {withWorkLock} from '../../middleware/writer';
import {readAll} from '../../storage/jsonl';
import {writeJsonAtomic} from '../../storage/store';
import {LlmError,runGenerate} from '../../services/llm';
import {fingerprints,validSnapshots,nextHistory} from '../../services/novel-gen/steps/history';
import {activeIndex} from '../llm/taskIndex';
import {messagesFile} from './messages';
import {assertSafeId,readWork,workFile} from './works';

function preview(w:Work,rows:Message[],marks:Map<number,string>):RebuildPlan{
  const book=rows.filter(m=>m.chapter&&m.chapter.index>0);
  const chapters=book.map(m=>m.chapter!.index);
  const valid=validSnapshots(w,rows,Infinity,marks);
  const starts=chapters.filter((_,i)=>!i||valid.some(s=>s.chapter===chapters[i-1]));
  const rebuilt=valid.filter(s=>s.rebuilt).at(-1)?.chapter??0;
  const latest=valid.at(-1)?.chapter??0;
  const invalidated=(w.memoryHistory?.length??0)-valid.length;
  const resume=chapters.find(n=>n>(invalidated?latest:rebuilt))??0;
  const stamp=marks.get(chapters.at(-1)??0)??'';
  return {revision:w.revision,chapters,starts,valid:latest,rebuilt,resume,stamp,invalidated,sizes:book.map(m=>m.content.length)};
}

export async function rebuild(id:string,input:z.infer<typeof rebuildSchema>):Promise<RebuildPlan>{
  assertSafeId(id);
  const w=await readWork(id);
  if(w.mode!=='novel')throw new HttpError(400,'仅支持小说');
  const read=()=>readAll<Message>(messagesFile(id));
  const rows=await read();
  const marks=fingerprints(rows);
  const plan=preview(w,rows,marks);
  const {chapters}=plan;
  if(!('chapter' in input))return plan;
  if(input.stamp!==plan.stamp)throw new HttpError(409,'正文已改变，请重新检查重建范围');
  const valid=validSnapshots(w,rows,Infinity,marks);
  const n=input.chapter;
  const i=chapters.indexOf(n);
  const prev=valid.filter(s=>s.chapter<n).at(-1);
  if(input.revision!==w.revision || i<0 || chapters.some((c,j)=>j>0 && c<=chapters[j-1]!) ||
    (i>0 && prev?.chapter!==chapters[i-1]))throw new HttpError(409,'请刷新并从上个有效记录的下一章开始');
  const text=rows.find(m=>m.chapter?.index===n)!.content;
  if(!text.trim())throw new HttpError(400,'本章为空');
  const release=(await activeIndex()).reserveMemory(id);
  if(!release)throw new HttpError(409,'本书正在生成或重建');
  try{
    const last=w.memoryHistory?.at(-1);
    const pinnedState=w.settings.pinnedState??(w.settings.characterState!==last?.characterState?w.settings.characterState:undefined);
    const request=memoryRequest(w,rows,n,prev?.chapter??0,text);
    let raw='';
    try {
      for await(const ev of runGenerate({source:input.source,model:input.model,stream:streamMemory(input),
        params:{temperature:0.2,max_tokens:writingBudget(input,request.limit)},messages:[{role:'system',content:request.system},
          {role:'user',content:'前章状态：'+(prev?.characterState??'')+'\n'+request.body}]})){
        if(ev.kind==='error')throw new HttpError(502,'抽取失败，可从本章重试');
        if(ev.kind==='text'){
          if(hitOutputLimit(ev.finish))throw new HttpError(502,'记忆输出被截断，请从本章重试');
          raw+=ev.text;
        }
      }
    } catch (err) {
      // 上游在开流前就报错（密钥无效 / 额度不足 / 未配密钥）时抛的是 LlmError：不转的话
      // 用户看到的是「服务器内部错误」，以为服务坏了，实际是该检查密钥或额度
      if (err instanceof HttpError) throw err;
      if (err instanceof LlmError) throw new HttpError(502, err.message);
      throw err;
    }
    const result=request.parse(raw);
    if(!result?.characterState)throw new HttpError(502,'未取得有效状态，原记录保留');
    return await withWorkLock(id,async()=>{
      const current=await readWork(id);
      const latest=await read();
      const fingerprint=marks.get(n);
      const currentMarks=fingerprints(latest);
      if(!fingerprint || current.revision!==w.revision || preview(current,latest,currentMarks).stamp!==input.stamp)
        throw new HttpError(409,'作品已改变，请刷新');
      const prior=w.settings.foreshadows?.filter(f=>f.id.startsWith('manual-')||f.plantedAt<n||f.dueAt!=null||f.resolved);
      const foreshadows=mergeForeshadows(prior,n,result.foreshadows);
      const characterState=result.characterState;
      const memoryHistory=nextHistory(w,rows,{chapter:n,fingerprint,characterState,event:result.event??'',foreshadows,candidates:result.candidates,rebuilt:true},marks);
      const settings={...w.settings,characterState,pinnedState,foreshadows};
      delete settings.rollingSummary;
      delete settings.summaryUpTo;
      const revision=w.revision+1;
      const updated={...current,revision,settings,memoryHistory};
      await writeJsonAtomic(workFile(id),updated);
      return preview(updated,latest,currentMarks);
    });
  }finally{release()}
}
