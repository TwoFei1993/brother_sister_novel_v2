import { aiVersion, type Message } from '../message';
import {MAX_SWIPES,swipeLimitError} from './generation-flow/message-versions';
import { isCollapsedText } from '../engine/prompt/novel/collapse-detect';

export function bodyLength(text:string): number {
  return text.replace(/\s/g, '').length;
}

/** 润色结果只存为候选。客观规则不达标时完整保留现稿，事实核对交给作者。 */
export function polishCandidate(msg:Message, text:string,target?:number):Message {
  if(msg.swipes.length>=MAX_SWIPES)throw new Error(swipeLimitError().message);
  const base=msg.swipes[msg.swipeId];
  if(!base||base.content!==msg.content)throw new Error('当前版本已改变，请刷新后重新润色');
  const draft = text.trim();
  const before = bodyLength(msg.content);
  const after = bodyLength(draft);
  if (!before || !after || Math.abs(after - before) * 10 > before || isCollapsedText(draft) ||
      /<\/?(?:think|thinking|new_assets|status)\b/i.test(draft)) {
    throw new Error('润色未通过长度（±10%）或正文检查，已保留原稿。');
  }
  if (draft === msg.content.trim()) throw new Error('润色没有改动，已保留原稿。');
  const version = aiVersion(draft, '润色候选' + (msg.swipes.length + 1));
  if(msg.swipes.some(v=>v.content.trim()===draft))throw new Error('已有相同版本，未重复追加');
  version.revisedFrom=base.id;
  const active=base.review;
  version.review={status:'pending',issues:['请对照原稿确认润色没有改变事实'],target:active?.target??target??before,outline:active?.outline};
  return { ...msg, swipes:[...msg.swipes, version] };
}

export function polishIndex(msg:Message){
  const id=msg.swipes[msg.swipeId]?.id;
  return msg.swipes.reduce((last,v,i)=>id&&v.revisedFrom===id&&v.origin==='ai'&&
    v.name.startsWith('润色候选')?i:last,-1);
}
