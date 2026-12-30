import type { Message } from '@shared/message';
import type { Work } from '@shared/work';
import { patchMessage } from '../../../api/works';
import type { UseGenerateResult } from '../../../hooks/useGenerate';
import { getGenSlot } from '../../../stores/generation';
import { useWorkStore } from '../../../stores/work';
import { saveRevision } from './ChapterSelection';

export function useChapterActions(work:Work,gen:UseGenerateResult,lastChapter:Message|null){
  const messages=useWorkStore(s=>s.messages);
  const upsertLocal=(m:Message)=>useWorkStore.getState().upsertLocalFor(work.id,m);
  // ---------- novel 生成动作（CommandBar） ----------

  async function handleGenerate(directive: string): Promise<void> {
    const msg = await gen.generateChapter(work, messages, directive);
    if (msg) upsertLocal(msg);
  }

  async function handleContinue(): Promise<void> {
    const partial = getGenSlot(work.id)?.buffer ?? '';
    const msg = await gen.continueFromPartial(work, messages, partial);
    if (msg) upsertLocal(msg);
  }

  /** 🎲换一支：多候选 ◀▶ 切换（PATCH）；仅一支时同指令重生成（追加候选） */
  async function handleToggleSwipe(delta: 1 | -1): Promise<void> {
    if (lastChapter && lastChapter.swipes.length > 1) {
      const n = lastChapter.swipes.length;
      await useWorkStore.getState().updateSwipe(lastChapter.id, (lastChapter.swipeId + delta + n) % n);
      return;
    }
    if (lastChapter && !gen.streaming) {
      const msg = await gen.swipeRegenerate(work, messages, lastChapter);
      if (msg) upsertLocal(msg);
    }
  }

  /** 🎲 恒为重roll：对最后一章同指令追加新候选（多候选时也可用，与 ◀▶ 切换互补） */
  async function handleRerollLast(): Promise<void> {
    if (gen.streaming || !lastChapter) return;
    const msg = await gen.swipeRegenerate(work, useWorkStore.getState().messages, lastChapter);
    if (msg) upsertLocal(msg);
  }

  /** 本章加长/续写（用户需求）：对最后一章 append（续写新剧情）或 expand（扩写加厚），新内容为其新候选 */
  async function handleExtendChapter(mode: 'append' | 'expand' | 'review', selected=lastChapter): Promise<void> {
    if (gen.streaming || !selected) return;
    const msg = await gen.extendChapter(work, useWorkStore.getState().messages, selected, mode);
    if (msg) upsertLocal(msg);
    else alert(`${mode === 'append' ? '续写' : mode==='review'?'复核':'加长'}未产出有效内容（模型可能过载），请重试`);
  }

  // ---------- A 对话流视图（DialogView）动作 ----------

  /** A 视图：任意章节 ◀▶ 切候选（updateSwipe 本地 + PATCH，失败回滚在 store 内） */
  async function handleBubbleSwipe(messageId: string, delta: 1 | -1): Promise<void> {
    if (gen.streaming) return;
    const m = useWorkStore.getState().messages.find((x) => x.id === messageId);
    if (!m || m.swipes.length < 2) return;
    const n = m.swipes.length;
    await useWorkStore.getState().updateSwipe(messageId, (m.swipeId + delta + n) % n);
  }

  /** A 视图：↻ 重roll——同 directive 重生成该章，候选追加（swipeTarget 路径） */
  async function handleReroll(target: Message): Promise<void> {
    if (gen.streaming) return;
    const msg = await gen.swipeRegenerate(work, messages, target);
    if (msg) upsertLocal(msg);
  }

  async function handleEditContent(target:Message,content:string):Promise<void>{
    await saveRevision(work.id,target,content);
  }

  /** A 视图：指令重放——directive 变更先 PATCH（last-write-wins），再对目标章节 swipeRegenerate 追加候选 */
  async function handleReplay(target: Message, directive: string): Promise<void> {
    if (gen.streaming) return;
    let updated = target;
    if ((target.directive ?? '') !== directive) {
      updated = { ...target, directive };
      upsertLocal(updated);
      try {
        await patchMessage(work.id, updated);
      } catch {
        console.warn('[WorkViewRouter] 指令更新持久化失败，已回滚');
        upsertLocal(target);
        return;
      }
    }
    const msg = await gen.swipeRegenerate(work, useWorkStore.getState().messages, updated);
    if (msg) upsertLocal(msg);
  }

  /** A 视图：🗑 删除本章（D3）——store 乐观移除 + DELETE 持久化 + stats 回拉；失败已在 store 回滚 */
  async function handleDeleteMessage(target: Message): Promise<boolean> {
    if (gen.streaming) return false;
    return useWorkStore.getState().removeMessage(target.id);
  }


  return {handleGenerate, handleContinue, handleToggleSwipe, handleRerollLast, handleExtendChapter, handleBubbleSwipe, handleReroll, handleEditContent, handleReplay, handleDeleteMessage};
}
