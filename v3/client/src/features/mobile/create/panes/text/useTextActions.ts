import { useEffect, useState } from 'react';
import { saveRevision } from '../../../../workbench/review/ChapterSelection';
import { patchMessage, upsertMessage } from '../../../../../api/works';
import { useWorkStore } from '../../../../../stores/work';
import { buildChapterMessage } from '../../../../../hooks/generation-flow';
import type { DetectedAsset, Message } from '@shared/message';
import type { Work } from '@shared/work';
import { confirmPendingAsset } from '../PendingAssetsCard';
import { polishChapterText } from './polish';
import type { ChapterMsg, Gen } from '../types';

export interface TextProps {
  work: Work;
  chapters: readonly ChapterMsg[];
  current: ChapterMsg | null;
  gen: Gen;
  onPick: (id: string) => void;
  onDone: (msg: Message | null) => void;
  /** 零章节空态引导：「先聊出大纲」跳大纲分区找策划助手 */
  onGoOutline?: () => void;
}

export function useTextActions({work,current,gen,onPick,onDone}:TextProps){
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [editingId,setEditingId]=useState('');
  useEffect(()=>{
    if(editing && current?.id!==editingId) setEditing(false);
  },[editing,current?.id,editingId]);
  /** 待绑定确认队列：本章生成检出的新素材（D8 side-channel） */
  const [pendingList, setPendingList] = useState<DetectedAsset[]>([]);
  /** 共享入库：勾选后本次检出的素材不归属本书（跨书可见的共享卡） */
  const [sharedImport, setSharedImport] = useState(false);
  /** ✨ AI 润色进行中（生成新版本） */
  const [polishing, setPolishing] = useState(false);
  /** 生成状态（多槽化）：gen.streaming=本书槽位在写；otherStreaming=别书在写（本书锁生成并提示） */
  const myStreaming = gen.streaming;
  const otherStreaming = gen.otherStreaming;
  /** 🎲 重roll当前章（同指令追加新版本，旧版本保留；上下文=该章之前的历史） */
  const [rerollTarget, setRerollTarget] = useState<ChapterMsg | null>(null);

  /** 章切换时同步检出清单（取当前章的 extra.newAssets） */
  useEffect(() => {
    setPendingList(current?.extra.newAssets ?? []);
  }, [current?.id, current?.extra.newAssets]);

  async function confirmAsset(d: DetectedAsset): Promise<void> {
    try {
      await confirmPendingAsset(work, d, current?.chapter.index ?? 1, sharedImport);
      setPendingList((l) => l.filter((x) => x !== d));
    } catch {
      alert('素材入库失败，请重试');
    }
  }

  async function rerollCurrent(): Promise<void> {
    if (!current || myStreaming || otherStreaming) return;
    setRerollTarget(current);
    const msg = await gen.swipeRegenerate(work, useWorkStore.getState().messages, current);
    setRerollTarget(null);
    onDone(msg);
  }

  function startEdit(): void {
    if (!current) return;
    setEditingId(current.id);
    setDraft(current.content);
    setEditing(true);
  }

  /** 保存写回当前激活版本（与桌面 handleEditContent 同语义：本地乐观 + PATCH 失败回滚） */
  async function saveEdit(): Promise<void> {
    if (!current) return;
    if(await saveRevision(work.id,current,draft)) setEditing(false);
  }


  /** 本章加长/续写（mode=append|expand 任务）：对当前章 append（续写新剧情）/ expand（扩写加厚）；
   *  失败原因经槽 error 提示条展示（任务层统一失败面） */
  async function extend(mode: 'append' | 'expand' | 'review'): Promise<void> {
    if (!current || myStreaming || otherStreaming) return;
    const msg = await gen.extendChapter(work, useWorkStore.getState().messages, current, mode);
    if (msg && useWorkStore.getState().upsertLocalFor(work.id,msg)) onDone(msg);
  }

  /** 章节改名（用户需求）：PATCH 消息整行（chapter.title），失败回滚并抛错给行内编辑提示 */
  async function renameChapter(msgId: string, title: string): Promise<void> {
    const m = useWorkStore.getState().messages.find((x) => x.id === msgId && x.chapter);
    if (!m || !m.chapter) throw new Error('章节不存在');
    const updated = { ...m, chapter: { index: m.chapter.index, title, publishedVersionId: m.chapter.publishedVersionId } };
    useWorkStore.getState().upsertLocal(updated);
    try {
      await patchMessage(work.id, updated);
    } catch {
      // 切书后不把旧书消息回插进新书（同桌面 WorkPage 的改名回滚）
      useWorkStore.getState().upsertLocalFor(work.id, m);
      throw new Error('rename failed');
    }
  }

  /** ✍️ 手写第一章（自己写/粘贴正文，写完可 AI 润色）：建空章节并直接进入编辑态 */
  async function createHandwriteChapter(): Promise<void> {
    if (myStreaming || otherStreaming) return;
    const msg = buildChapterMessage({ content: '', title: '', chapterIndex: 1, promptTokens: 0, generationMs: 0 });
    try {
      await upsertMessage(work.id, msg);
      useWorkStore.getState().upsertLocal(msg);
      onPick(msg.id);
      setEditingId(msg.id);
      setDraft('');
      setEditing(true);
    } catch {
      alert('创建章节失败，请重试');
    }
  }

  /** ✨ AI 润色当前章：保持情节/人物/事实不变提升文笔，生成新版本（旧版本保留） */
  async function polishCurrent(): Promise<void> {
    if (!current || polishing || myStreaming || otherStreaming) return;
    if (!current.content.trim()) return;
    if (!confirm('AI 润色：保持情节与人物不变，提升文笔与节奏，生成新版本（当前版本保留）。继续？')) return;
    setPolishing(true);
    try {
      const updated = await polishChapterText(work, current);
      // 润色在途时切了书：结果已入库到原书，但不再交给宿主（宿主的 onDone 会按 id 找不到 → 追加进新书）
      if (useWorkStore.getState().work?.id !== work.id) return;
      onDone(updated);
    } catch (err) {
      alert(`润色失败：${err instanceof Error ? err.message : '未知错误'}`);
    } finally {
      setPolishing(false);
    }
  }

  return { editing,setEditing,draft,setDraft,pendingList,setPendingList,sharedImport,setSharedImport,
    polishing,myStreaming,otherStreaming,rerollTarget,confirmAsset,rerollCurrent,startEdit,saveEdit,
    extend,renameChapter,createHandwriteChapter,polishCurrent };
}
