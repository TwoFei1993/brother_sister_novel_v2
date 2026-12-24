import type {Message} from '@shared/message';
import {blankPolicy} from '@shared/manuscript/policy';
import type {Decision} from '@shared/manuscript/extraction/schema';
import {applySuggestion} from '@shared/manuscript/extraction/apply';
import {verifySuggestions} from '@shared/manuscript/extraction/evidence';
import {HttpError} from '../../middleware/validate';
import {withWorkLock} from '../../middleware/writer';
import {readAll} from '../../storage/jsonl';
import {writeJsonAtomic} from '../../storage/store';
import {validSnapshots} from '../../services/novel-gen/steps/history';
import {activeIndex} from '../llm/taskIndex';
import {messagesFile} from './messages';
import {assertSafeId,readWork,workFile} from './works';

export async function decide(id:string,input:Decision){
  assertSafeId(id);
  const release=(await activeIndex()).reserveMemory(id);
  if(!release)throw new HttpError(409,'本书正在生成或重建，请稍后操作');
  try{
    return await withWorkLock(id,async()=>{
      const work=await readWork(id);
      if(work.mode!=='novel')throw new HttpError(400,'仅支持小说');
      if(work.revision!==input.revision)throw new HttpError(409,'作品有更新，请刷新后核对');
      const snap=work.memoryHistory?.find(s=>s.fingerprint===input.fingerprint);
      const candidate=snap?.candidates?.[input.index];
      if(!snap||!candidate)throw new HttpError(409,'候选不存在或已处理');
      let settings=work.settings;
      if(input.accept){
        const rows=await readAll<Message>(messagesFile(id));
        if(!validSnapshots(work,rows).includes(snap))throw new HttpError(409,'章节版本已变，候选已失效，请忽略或重建');
        const evidence=rows.flatMap(m=>m.chapter&&m.chapter.index<=snap.chapter?
          [{chapter:m.chapter.index,text:m.content,excerpt:m.content}]:[]);
        const [valid]=verifySuggestions([candidate.item],evidence,0);
        if(!valid||valid.line!==candidate.line||valid.effectLine!==candidate.effectLine)
          throw new HttpError(409,'原文证据无法复核，请忽略或重建');
        try{
          const {policy,hints}=applySuggestion(settings.writingPolicy??blankPolicy,settings.foreshadows??[],valid);
          settings={...settings,writingPolicy:policy,foreshadows:hints};
        }catch(err){throw new HttpError(409,err instanceof Error?err.message:'无法采纳此项')}
      }
      const memoryHistory=work.memoryHistory?.map(s=>s===snap?
        {...s,candidates:s.candidates?.filter((_,i)=>i!==input.index)}:s);
      const next={...work,revision:work.revision+1,updatedAt:Date.now(),settings,memoryHistory};
      await writeJsonAtomic(workFile(id),next);
      return next;
    });
  }finally{release()}
}
