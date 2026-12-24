import { createHash } from 'node:crypto';
import type { MemorySnapshot, Work } from '@shared/work';
import type { Message } from '@shared/message';

/** 前缀包含所有有效版本，改写较早章节时连带淘汰其后的旧状态。 */
export function fingerprints(messages:Message[]) {
  const marks = new Map<number,string>();
  let mark = '';
  for (const m of messages) {
    if (!m.chapter) continue;
    mark = createHash('sha256').update(JSON.stringify([mark,m.chapter.index,m.id,
      m.swipes?.[m.swipeId]?.id,m.content])).digest('hex');
    marks.set(m.chapter.index,mark);
  }
  return marks;
}

export function validSnapshots(work: Work, messages:Message[], before=Infinity, marks=fingerprints(messages)) {
  return (work.memoryHistory ?? []).filter(s=>s.chapter < before && marks.get(s.chapter)===s.fingerprint);
}

export function memoryView(work:Work, messages:Message[], before=Infinity): Work {
  const history = work.memoryHistory ?? [];
  if (!history.length && before===Infinity) return work;
  const valid = validSnapshots(work,messages,before);
  if (before===Infinity && history.length===valid.length) return work;
  const snapshot = valid.at(-1);
  const settings = {...work.settings};
  delete settings.rollingSummary;
  delete settings.summaryUpTo;
  const current = work.settings;
  const live = before===Infinity;
  const last = history.at(-1);
  // 改写使自动快照失效时保留作者修正。回写历史章仍只用该章之前的状态。
  settings.characterState = live && last && current.characterState!==last.characterState
    ? current.characterState : snapshot?.characterState;
  const saved = new Map(snapshot?.foreshadows?.map(f=>[f.id,f]));
  const latest = current.foreshadows ?? snapshot?.foreshadows ?? [];
  settings.foreshadows = latest.flatMap(f=>{
    if(f.plantedAt>=before) return [];
    if(!history.length || f.id.startsWith('manual-')) return [f];
    const old=saved.get(f.id);
    if(!old || old.plantedAt!==f.plantedAt) return [];
    return [live ? f : {...old,dueAt:f.dueAt}];
  });
  return {...work, settings, memoryHistory:valid};
}

export function nextHistory(work: Work, messages:Message[], snapshot:MemorySnapshot, marks=fingerprints(messages)) {
  return [...validSnapshots(work,messages,snapshot.chapter,marks),snapshot].slice(-32);
}

/** 从最后一次有效抽取后补读。失败后仍共用下一次请求，正文总预算约 1.2 万字。 */
export function recentRows(messages:Message[], chapter:number, after=chapter-3) {
  const rows = messages.filter(m=>m.chapter && m.chapter.index>after && m.chapter.index<=chapter)
    .sort((a,b)=>a.chapter!.index-b.chapter!.index).slice(-12);
  const limit=Math.min(4000,Math.floor(12000/Math.max(1,rows.length)));
  const head=Math.floor(limit*0.3);
  return rows.map(m=>{
    const text = m.content.length>limit ? m.content.slice(0,head)+'…'+m.content.slice(head-limit+1) : m.content;
    return {chapter:m.chapter!.index,text:m.content,excerpt:text};
  });
}

export function recentText(messages:Message[],chapter:number,after=chapter-3){
  return recentRows(messages,chapter,after).map(r=>'第'+r.chapter+'章\n'+r.excerpt).join('\n');
}
