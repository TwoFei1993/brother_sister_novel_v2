import {SyncPanel} from '../serial/SyncPanel';
import QualityPanel from './QualityPanel';
import { chapterRange } from '@shared/hooks/chapter-length';
import { useState } from 'react';
import { apiFetch } from '../../../api/client';
import { needsReview } from '@shared/hooks/chapter-check';
import type { Message } from '@shared/message';
import { bodyLength } from '@shared/hooks/novel-review';
import { useWorkStore } from '../../../stores/work';
import { isTruncatedText } from '../../../lib/truncation';

type Props = {
  chapter: Message;
  target?: number;
  onReview?:()=>void;
  onAppend: () => void;
};

/** 已入库的章只能按 ID 补写；未入库的缓存另走 continue。 */
export default function ChapterReview({ chapter, target, onReview, onAppend }: Props) {
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const version=chapter.swipes[chapter.swipeId];
  const review=version?.review;
  const pending=needsReview(chapter);
  async function accept(){
    const {work}=useWorkStore.getState();
    if(!work || !version || saving) return;
    setSaving(true);
    setError('');
    try{
      const saved=await apiFetch<Message>('/api/works/'+work.id+'/messages/'+chapter.id+'/accept',{
        method:'POST',body:JSON.stringify({versionId:version.id,content:chapter.content}),
      });
      const state=useWorkStore.getState();
      state.upsertLocalFor(work.id,saved);
    }catch(e){setError(e instanceof Error?e.message:'确认失败');}
    finally{setSaving(false);}
  }
  target=review?.target??target;
  const count = bodyLength(chapter.content);
  const short = target && count > 0 && count < chapterRange(target).min;
  const incomplete = chapter.extra.truncatedSwipeId === chapter.swipeId || isTruncatedText(chapter.content);
  const long = target && count > chapterRange(target).max;
  const index = chapter.swipes.reduce((last, v, i) => v.name.startsWith('润色候选') ? i : last, -1);
  const candidate = chapter.swipes[index];
  return <>
    {version?.revisedFrom&&<SyncPanel source={chapter}/>}
    <QualityPanel chapter={chapter} target={target}/>
    {!pending && version?.generator && review?.status!=='accepted' && <button type="button" className="rounded border px-2 py-1 text-xs" disabled={saving} onClick={()=>void accept()}>确认采纳此稿</button>}
    {!pending && error && <p role="alert">{error}</p>}
    {onReview && version && <button type="button" disabled={saving} className="min-h-11 rounded border px-3 text-sm" onClick={onReview}>
      模型复核并自动修订（可能计费）
    </button>}
    {pending && <details open className="my-2 rounded border border-amber-500/50 p-3 text-sm" data-testid="chapter-pending">
      <summary>第{chapter.chapter?.index}章待核对，已暂停新章</summary>
      <ul className="list-disc pl-5">{review?.issues.map((reason,i)=><li key={i}>{reason}</li>)}</ul>
      <p className="my-1 text-xs">可修订或重写。确认当前稿将允许继续生成，原稿保持不变。</p>
      <button type="button" disabled={saving} className="min-h-11 rounded border px-3"
        onClick={()=>void accept()}>已核对，接受当前稿</button>
      {error && <p role="alert">{error}</p>}
    </details>}
    {review && !pending && <p className="text-xs opacity-75">第{chapter.chapter?.index}章 · {count} 字 · {
      review.status==='accepted'?'作者已确认':review.status==='model'?'模型复核通过':'基础检查通过，剧情与人物未由模型复核'
    }</p>}
    {review?.status!=='accepted' && (incomplete || short || long) && (
      <div role="status" data-testid={incomplete || short ? 'truncated-tip' : 'overlong-tip'}
        className="my-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
        <span>第{chapter.chapter?.index}章 · {count} 字{target ? ` / 目标 ${target} 字` : ''}
          {incomplete ? ' · 疑似未写完' : short ? ' · 篇幅偏短，请核对结尾' : ' · 超过上限 '+(target?chapterRange(target).max:'')+' 字，已保留全文'}
        </span>
        {(incomplete || short) && (
          <button type="button" onClick={onAppend} className="shrink-0 rounded border px-3 py-2">接着写</button>
        )}
      </div>
    )}
    {candidate && index !== chapter.swipeId && (
      <details className="my-2 rounded border p-2 text-sm">
        <summary className="cursor-pointer">润色候选 · 请核对事实后再采用</summary>
        <div className="grid max-h-72 gap-3 overflow-y-auto whitespace-pre-wrap py-3 md:grid-cols-2">
          <div><strong>当前稿</strong><p>{chapter.content}</p></div>
          <div><strong>润色稿</strong><p>{candidate.content}</p></div>
        </div>
        <button type="button" className="rounded border px-3 py-2" onClick={() => void useWorkStore.getState().updateSwipe(chapter.id,index)}>
          采用润色稿，保留旧版本
        </button>
      </details>
    )}
  </>;
}
