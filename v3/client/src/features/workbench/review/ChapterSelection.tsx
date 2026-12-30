import {DEFAULT_TARGET_CHAPTER_WORDS} from '@shared/hooks/chapter-length';
import { reviseChapter } from '@shared/hooks/chapter-check';
import type { Message } from '@shared/message';
import { patchMessage } from '../../../api/works';
import { useWorkStore } from '../../../stores/work';
import SelectionTools from '../SelectionTools';

/** 桌面编辑器、手机正文与选段工具共用。保存失败不覆盖之后的编辑。 */
export async function saveRevision(workId:string,source:Message,text:string,fork=false):Promise<boolean>{
  const current=()=>useWorkStore.getState().messages.find(m=>m.id===source.id);
  const store=useWorkStore.getState();
  if(current()!==source || store.work?.id!==workId){
    alert('原稿已更新，请核对当前版本后重试');
    return false;
  }
  try{
    const base=source.swipes[source.swipeId];
    const later=source.chapter && store.messages.some(m=>(m.chapter?.index??0)>source.chapter!.index);
    const preserve=!!later && !(base?.revisedFrom && base.review?.status==='pending');
    const next=reviseChapter(source,text,fork||preserve,store.work.settings.targetChapterWords ?? DEFAULT_TARGET_CHAPTER_WORDS);
    if(next===source) return true;
    store.upsertLocal(next);
    try{ await patchMessage(workId,next); }
    catch(err){
      if(current()===next) store.upsertLocal(source);
      throw err;
    }
    return true;
  }catch(err){
    alert(err instanceof Error?err.message:'保存失败，请重试');
    return false;
  }
}

export default function ChapterSelection({workId}:{workId:string}){
  return <SelectionTools
    getTarget={selection=>{
      const m=useWorkStore.getState().messages.find(item=>item.content.includes(selection));
      return m ? {messageId:m.id,content:m.content}:null;
    }}
    onApplied={(id,text)=>{
      const m=useWorkStore.getState().messages.find(item=>item.id===id);
      if(m) void saveRevision(workId,m,text);
    }}
  />;
}
