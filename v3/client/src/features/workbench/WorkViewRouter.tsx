import {DEFAULT_TARGET_CHAPTER_WORDS} from '@shared/hooks/chapter-length';
import {scan} from '@shared/manuscript/inspect';
import { needsReview } from '@shared/hooks/chapter-check';
/**
 * 写作台视图路由（设计 §7.1）：按 mode/viewPreference 渲染主区 + 底部指挥条
 *
 * - chat：ChatWorkspace（固定对话视图）
 * - novel：C 工作台（WorkbenchView + useWorkbenchData 接线）/ A 对话流 / B 沉浸阅读；
 *   无章节且未生成时 EmptyGuide 引导（含备选开场上计）
 * - 指令复填闭环：C 侧栏点击指令 → directiveSeed → CommandBar 输入框（onSeedConsumed 复位）
 * - A 视图动作：swipe 切换 / 重roll / 正文编辑 / 指令重放（PATCH + 乐观回滚）
 */
import { useEffect, useMemo, useState } from 'react';
import { TriangleAlert, X } from 'lucide-react';
import type { Message } from '@shared/message';
import type { TavernRegexScript } from '@shared/tavern';
import type { Work, ViewPreference } from '@shared/work';

import { useChapterActions } from './review/useChapterActions';
import { exportTxt } from '../../lib/export';
import { batchProgressText } from '../../hooks/generation-flow';
import { loadRegexScripts } from '../../hooks/generation-pipeline';
import type { UseGenerateResult } from '../../hooks/useGenerate';
import { useWorkbenchData } from '../../hooks/useWorkbenchData';
import { useGenSlot } from '../../stores/generation';
import { useWorkStore } from '../../stores/work';

import ChatWorkspace from '../chat/ChatWorkspace';
import EmptyGuide from './bench/EmptyGuide';
import WorkbenchView from './bench/WorkbenchView';
import CommandBar from './CommandBar';
import ChapterSelection from './review/ChapterSelection';
import DialogView from './dialog/DialogView';
import ReadingView from './ReadingView';
import ChapterReview from './review/ChapterReview';
import WorkTtsBar from '../tts/WorkTtsBar';

export interface WorkViewRouterProps {
  work: Work;
  /** 当前视图（WorkPage 顶栏切换器派生：乐观覆盖 > 持久化 > 缺省 B） */
  currentView: ViewPreference;
  gen: UseGenerateResult;
  hasMore: boolean;
  loadingOlder: boolean;
  loadOlder: () => void;
}

export default function WorkViewRouter({ work, currentView, gen, hasMore, loadingOlder, loadOlder }: WorkViewRouterProps) {
  const messages = useWorkStore((s) => s.messages);
  const upsertLocal = useWorkStore((s) => s.upsertLocal);
  /** 思考流缓冲（B 阅读视图正文上方滚动显示；A/C 视图不显示）——本书槽位（多槽化） */
  const thinkingBuffer = useGenSlot(work.id)?.thinkingBuffer ?? '';
  const wb = useWorkbenchData(work);
  /** C 侧栏指令复填：非 null 时 CommandBar 注入输入框（消费后复位） */
  const [directiveSeed, setDirectiveSeed] = useState<string | null>(null);
  /** 显示轨正则脚本（markdownOnly，§5.1②）：work 绑定资产，A/B 视图渲染前应用 */
  const [regexScripts, setRegexScripts] = useState<TavernRegexScript[]>([]);

  useEffect(() => {
    let alive = true;
    loadRegexScripts(work)
      .then((list) => {
        if (alive) setRegexScripts(list);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [work]);

  const chapters = messages.filter(
    (m): m is Message & { chapter: NonNullable<Message['chapter']> } => m.chapter !== undefined,
  );
  const drift=useMemo(()=>{
    const rows=messages.filter(m=>m.chapter).slice(-6).map(m=>({chapter:m.chapter!.index,text:m.content}));
    if(rows.length<6)return;
    const alerts=scan(rows,work.settings.targetChapterWords ?? DEFAULT_TARGET_CHAPTER_WORDS);
    return alerts.find(a=>a.kind!=='篇幅')??alerts.at(-1);
  },[messages,work.settings.targetChapterWords]);
  const pendingChapter = chapters.find(needsReview);
  const lastChapter = chapters.length > 0 ? chapters[chapters.length - 1] : null;
  /** 长上下文质量警示：按「作品+章节数」记 sessionStorage——同数量不再打扰，章节数变化才重新提醒 */
  const driftSeenKey = `drift-warn-seen:${work.id}:${chapters.length}`;
  const [driftWarnDismissed, setDriftWarnDismissed] = useState(
    () => sessionStorage.getItem(driftSeenKey) !== null,
  );

  function dismissDriftWarn(): void {
    setDriftWarnDismissed(true);
    try {
      sessionStorage.setItem(driftSeenKey, '1');
    } catch {
      /* 隐私模式等场景静默 */
    }
  }

  /** 章节数增长（key 变化）时按新 key 重算：未关闭过的新数量提醒重新出现 */
  useEffect(() => {
    setDriftWarnDismissed(sessionStorage.getItem(driftSeenKey) !== null);
  }, [driftSeenKey]);
  const showReading = chapters.length > 0 || gen.streaming;
  /** TTS 连播队列：按章号升序（与 ReadingView 渲染序同源，队列下标=渲染下标，供高亮对齐） */
  const ttsChapters = useMemo(
    () =>
      [...chapters]
        .sort((a, b) => a.chapter.index - b.chapter.index)
        .map((m) => ({ text: m.content, directive: m.directive, voiceMap: work.voiceMap })),
    [chapters, work.voiceMap],
  );

  const {handleGenerate, handleContinue, handleToggleSwipe, handleRerollLast, handleExtendChapter, handleBubbleSwipe, handleReroll, handleEditContent, handleReplay, handleDeleteMessage} = useChapterActions(work,gen,lastChapter);

  // ---------- 渲染 ----------

  if (work.mode === 'chat') return <ChatWorkspace work={work} />;

  return (
    <>
      {lastChapter && !gen.streaming && (
        <ChapterReview onReview={()=>void handleExtendChapter('review',pendingChapter??lastChapter)} chapter={pendingChapter??lastChapter} target={work.settings?.targetChapterWords} onAppend={() => void handleExtendChapter('append',pendingChapter??lastChapter)} />
      )}
      {/* 上下文截断提示（生成完成入库后由 useGenerate 记录；⚠ 手动可关） */}
      {gen.lastTruncated && (
        <div
          role="status"
          data-testid="context-truncated-tip"
          className="flex items-center gap-2 border-b border-[hsl(var(--border-soft))] bg-[hsl(var(--danger))]/10 px-3 py-2 text-xs text-[hsl(var(--danger))]"
        >
          <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            上下文预算不足，最旧章节已被截断——可在 设置→生成参数 调大「上下文预算」
          </span>
          <button
            type="button"
            aria-label="关闭提示"
            data-testid="truncated-tip-close"
            onClick={gen.clearTruncated}
            className="flex h-7 min-w-7 shrink-0 items-center justify-center rounded hover:bg-[hsl(var(--danger))]/20"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      )}
      {currentView === 'c' ? (
        <WorkbenchView
          messages={messages}
          streaming={gen.streaming}
          buffer={gen.buffer}
          hasMore={hasMore}
          loadingOlder={loadingOlder}
          onNeedOlder={loadOlder}
          entryIndex={wb.entryIndex}
          quickDirectives={wb.quickDirectives}
          onPickDirective={setDirectiveSeed}
          onAddQuickDirective={(t) => void wb.addQuickDirective(t)}
          onRemoveQuickDirective={(i) => void wb.removeQuickDirective(i)}
        />
      ) : showReading ? (
        currentView === 'a' ? (
          <DialogView
            messages={messages}
            streaming={gen.streaming}
            buffer={gen.buffer}
            targetMessageId={gen.targetMessageId}
            regexScripts={regexScripts}
            hasMore={hasMore}
            loadingOlder={loadingOlder}
            onNeedOlder={loadOlder}
            onSwipe={(messageId, delta) => void handleBubbleSwipe(messageId, delta)}
            onReroll={(m) => void handleReroll(m)}
            onEditContent={(m, content) => handleEditContent(m, content)}
            onReplay={(m, directive) => void handleReplay(m, directive)}
            onDeleteMessage={(m) => handleDeleteMessage(m)}
          />
        ) : (
          <ReadingView
            messages={messages}
            streaming={gen.streaming}
            buffer={gen.buffer}
            thinking={thinkingBuffer}
            regexScripts={regexScripts}
            hasMore={hasMore}
            loadingOlder={loadingOlder}
            onNeedOlder={loadOlder}
            onExportTxt={() =>
              exportTxt(
                work.title,
                [...chapters]
                  .sort((a, b) => a.chapter.index - b.chapter.index)
                  .map((m) => ({ title: m.chapter.title, content: m.content })),
              )
            }
          />
        )
      ) : (
        <EmptyGuide work={work} onCreated={upsertLocal} />
      )}

      {/* novel TTS 听书条（引擎常驻；A/B/C 三视图均显示，写作时也能随时听书；高亮由 ReadingView 读 tts store） */}
      {work.mode === 'novel' && <WorkTtsBar work={work} chapters={ttsChapters} />}

      <ChapterSelection workId={work.id} />

      {/* 长上下文质量警示（深度测试实测：累积 6 章起出现句式重复/节奏退化，可手动关闭） */}
      {work.mode === 'novel' && drift && !driftWarnDismissed && (
        <div
          role="status"
          data-testid="drift-warning"
          className="flex items-center gap-2 border-t border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-700 dark:text-amber-400"
        >
          <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            已累积 {chapters.length} 章 · 第 {drift.chapter} 章{drift.kind}提示 · {drift.detail}。可在作品设置查看全书体检。
          </span>
          <button
            type="button"
            aria-label="关闭警示"
            data-testid="drift-warning-close"
            onClick={dismissDriftWarn}
            className="flex shrink-0 items-center rounded px-1 hover:bg-amber-500/20"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      )}

      <CommandBar
        streaming={gen.streaming}
        partialKept={gen.partialKept}
        canToggleSwipe={(lastChapter?.swipes.length ?? 0) > 1}
        swipePosition={lastChapter ? `${lastChapter.swipeId + 1}/${lastChapter.swipes.length}` : null}
        disabled={false}
        busy={gen.streaming}
        batchProgress={gen.batch ? batchProgressText(gen.batch) : null}
        canOutline={(work.settings.chapterOutlines?.length ?? 0) > 0}
        canExtend={lastChapter !== null}
        onGenerate={(d) => void handleGenerate(d)}
        onBatch={(d) => void gen.runBatch(work, d)}
        onByOutline={(limit?: number) => void gen.runByOutline(work, messages, limit)}
        onToggleSwipe={(d) => void handleToggleSwipe(d)}
        onRerollLast={() => void handleRerollLast()}
        onExtendChapter={(mode) => void handleExtendChapter(mode)}
        onContinue={() => void handleContinue()}
        onStop={gen.stop}
        seedText={directiveSeed}
        onSeedConsumed={() => setDirectiveSeed(null)}
      />
    </>
  );
}
