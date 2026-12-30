import {DEFAULT_TARGET_CHAPTER_WORDS} from '@shared/hooks/chapter-length';
import {historyBeforeTarget,OUTLINE_DIRECTIVE} from '@shared/hooks/generation-flow';
import type {Message} from '@shared/message';
import type {OrchestrateInput,OrchestrateResult} from '../orchestrate';
import {progressOf,type ChainState} from '../chainState';
import {extractAndStoreMemoryServer,MEMORY_EXTRACT_EVERY} from '../finalize';
import {reviewChapter} from './review';
import {runOnce} from './runOnce';

/** 单目标模式成功收尾：saving 进度（done+1）+ messageIds 登记 */
export async function finishSingle(st: ChainState, messageIds: string[], msg: Message, target=st.work.settings.targetChapterWords ?? DEFAULT_TARGET_CHAPTER_WORDS): Promise<OrchestrateResult> {
  const reviewed=await reviewChapter(st,msg,msg.directive===OUTLINE_DIRECTIVE,target);
  if(reviewed.failed) return {done:0,failed:reviewed.failed,messageIds:[msg.id]};
  msg=reviewed.msg;
  await refreshMemory(st,msg);
  st.done = 1;
  st.onProgress(progressOf(st, 'saving', msg.content));
  messageIds.push(msg.id);
  return { done: 1, messageIds };
}

export async function recheckChapter(st:ChainState,input:OrchestrateInput,messageIds:string[]):Promise<OrchestrateResult>{
  const target=st.messages.find(m=>m.id===input.targetId);
  if(!target?.chapter || !input.versionId || input.versionId!==target.swipes[target.swipeId]?.id ||
     target.content!==input.partial) return {done:0,messageIds,failed:'待核版本已变化，请刷新后重新提交'};
  if(!st.prefs.semanticReview)return {done:0,messageIds,failed:'请先开启模型复核'};
  await runOnce(st,historyBeforeTarget(st.messages,target.id),target.directive??'',{targetId:target.id,swipeTarget:target},true);
  st.finish=target.extra.truncatedSwipeId===target.swipeId?'length':'stop';
  const r=await reviewChapter(st,target,target.directive===OUTLINE_DIRECTIVE,
    target.swipes[target.swipeId]?.review?.target??st.work.settings.targetChapterWords??DEFAULT_TARGET_CHAPTER_WORDS,false,true);
  if(!r.failed)await refreshMemory(st,r.msg);
  return {done:r.failed?0:1,failed:r.failed,messageIds:[target.id]};
}

async function refreshMemory(st:ChainState,msg:Message){
  const index=msg.chapter?.index??0;
  const {writingPolicy:policy,memoryEveryChapter}=st.work.settings;
  if(!policy?.strict || !index || (!memoryEveryChapter && index%MEMORY_EXTRACT_EVERY!==0) ||
     st.isCancelled() || st.messages.some(m=>m.chapter && m.chapter.index>index))return;
  const model=policy.memory || st.prefs.model;
  await extractAndStoreMemoryServer(st.workId,msg.content,index,{...st.prefs,model})
    .catch(()=>console.warn('[novel-gen] 复核完成，记忆未刷新'));
}
