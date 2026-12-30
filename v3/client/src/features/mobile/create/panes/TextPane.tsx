/** 手机正文阅读、审核、流式展示与章节导航。 */
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Dices, List, SquarePen } from 'lucide-react';
import { useWorkStore } from '../../../../stores/work';
import { chapterTitle } from '../../../../lib/chapter-title';
import ChapterReview from '../../../workbench/review/ChapterReview';
import { ChapterChips, ChapterDrawer } from './ChapterNav';
import { PendingAssetsCard } from './PendingAssetsCard';
import { ThinkingInline } from './ThinkingInline';
import MobileTtsBar from '../voice/MobileTtsBar';
import type { Gen } from './types';
import { useTextActions, type TextProps } from './text/useTextActions';
import { TextToolbar } from './text/TextToolbar';

/** 流式状态行的完成进度：发起页用 batch（全书口径）；切出回来的恢复路径 batch 已丢，用槽进度（任务内口径） */
function progressLabel(gen: Gen): string {
  if (gen.batch && gen.batch.total > 1) return ` · 已完成 ${gen.batch.done}/${gen.batch.total} 章`;
  if (gen.progress && gen.progress.chapterTotal > 1) {
    return ` · 已完成 ${gen.progress.done}/${gen.progress.chapterTotal} 章（本批）`;
  }
  return '';
}

export function TextPane(props:TextProps) {
  const {work,chapters,current,gen,onPick,onDone}=props;
  const actions=useTextActions(props);
  const {editing,setEditing,draft,setDraft,pendingList,setPendingList,sharedImport,setSharedImport,
    polishing,myStreaming,otherStreaming,rerollTarget,confirmAsset,rerollCurrent,startEdit,saveEdit,
    extend,renameChapter,polishCurrent}=actions;
  const [drawerOpen,setDrawerOpen]=useState(false);
  return (
    <div className="pb-4">
      <ChapterChips chapters={chapters} currentId={current?.id} onPick={onPick} />

      {gen.error && !otherStreaming && (
        <div className="mx-4 mb-3 flex items-center gap-2 rounded-xl border border-[hsl(var(--danger))]/30 bg-[hsl(var(--danger))]/10 px-3 py-2 text-xs text-[hsl(var(--danger))]">
          <span className="min-w-0 flex-1">{gen.error.message}</span>
          <button type="button" onClick={gen.clearError} className="shrink-0 underline">
            知道了
          </button>
        </div>
      )}

      {/* 别书在写：全局单槽，本书生成入口锁定并提示 */}
      {otherStreaming && (
        <div className="mx-4 mb-3 rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] px-3 py-2 text-xs text-[hsl(var(--fg-muted))]" data-testid="other-streaming-tip">
          ✍️ 另一本书正在生成中——完成后即可回来写这本（同一时刻支持一本书生成）
        </div>
      )}

      {/* 激活版本正文（标题独占一行；操作按钮等宽一行不折行） */}
      {current && (
        <div className="mx-4 rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] p-4">
          <div className="flex items-start gap-2">
            <h2 className="min-w-0 flex-1 text-sm font-semibold leading-snug [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">
              {chapterTitle(current.chapter.index, current.chapter.title)}
            </h2>
            {/* 📑 目录入口（写完章在正文中部也能一键切章） */}
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="章节目录"
              data-testid="chapter-drawer-btn-card"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[hsl(var(--border-soft))] text-[hsl(var(--fg-muted))]"
            >
              <List className="h-4 w-4" aria-hidden />
            </button>
          </div>
          {!editing && !myStreaming && !polishing && (
            <ChapterReview onReview={()=>void extend('review')} chapter={current} target={work.settings?.targetChapterWords} onAppend={() => void extend('append')} />
          )}
          {!editing && !myStreaming && (
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => void polishCurrent()}
                disabled={polishing || !current.content.trim()}
                title="保持情节不变提升文笔，生成新版本（旧版本保留）"
                data-testid="mobile-polish-btn"
                className="flex h-8 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--accent))] disabled:opacity-40"
              >
                ✨ 润色
              </button>
              <button
                type="button"
                onClick={() => void rerollCurrent()}
                title="同指令重写本章，追加为新版本（旧版本保留）"
                data-testid="mobile-reroll-btn"
                className="flex h-8 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--accent))]"
              >
                <Dices className="h-4 w-4" aria-hidden />
                重roll
              </button>
              <button
                type="button"
                onClick={startEdit}
                data-testid="mobile-edit-btn"
                className="flex h-8 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--accent))]"
              >
                <SquarePen className="h-4 w-4" aria-hidden />
                编辑
              </button>
            </div>
          )}
          {editing && (
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => void saveEdit()}
                data-testid="mobile-save-btn"
                className="h-8 flex-1 whitespace-nowrap rounded-lg bg-[hsl(var(--accent))] text-xs font-medium text-[hsl(var(--accent-fg))]"
              >
                保存
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="h-8 flex-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--fg-muted))]"
              >
                取消
              </button>
            </div>
          )}
          <div className="mt-2">
            {editing ? (
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={16}
                data-testid="mobile-edit-area"
                className="w-full resize-y rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] p-3 text-sm leading-7 outline-none focus:border-[hsl(var(--accent))]"
              />
            ) : (
              <p className="whitespace-pre-wrap text-sm leading-7">{current.content}</p>
            )}
          </div>
        </div>
      )}

      {/* 听书条：按作品配音表分声朗读当前章（音色在「资料」分区配置）；本书生成中暂停入口 */}
      {current && !editing && !myStreaming && (
        <MobileTtsBar bookId={work.id} bookTitle={work.title} chapter={current} voiceMap={work.voiceMap} />
      )}

      {/* ✨ AI 润色进行中（单行居中状态） */}
      {polishing && (
        <p className="flex items-center justify-center gap-1.5 py-2 text-xs text-[hsl(var(--accent))]" data-testid="polishing-line">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[hsl(var(--accent))]" />
          AI 润色中（保持情节不变，完成后生成新版本）…
        </p>
      )}

      {/* 流式生成中（仅本书）：💭思考可折叠 + 正文接着文章位置内联续写；状态行固定单行居中 */}
      {myStreaming && (
        <div className="mx-4 mt-3" data-testid="mobile-streaming">
          {gen.thinkingBuffer && (
            <ThinkingInline text={gen.thinkingBuffer} done={Boolean(gen.buffer)} startCollapsed={Boolean(rerollTarget)} />
          )}
          <div className="rounded-xl border border-[hsl(var(--accent))]/40 bg-[hsl(var(--surface))] p-4">
            <p className="mb-1 flex items-center justify-center gap-1.5 text-xs text-[hsl(var(--accent))]">
              <span className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-[hsl(var(--accent))]" />
              {/* 章号取自本地章数：多章任务每写完一章即回填本地视图（useNovelTask 翻章拍），
                  所以这里始终是「正在写的那一章」。完成进度：发起页用 batch（全书口径）；
                  切出回来的恢复路径用槽进度（任务内口径） */}
              <span className="truncate">
                {rerollTarget
                  ? `AI 重写第${rerollTarget.chapter.index}章（生成新版本）…`
                  : `AI 续写中（第${chapters.length + 1}章）${progressLabel(gen)}${gen.retried ? '（上一稿无效，已自动重试）' : ''}…`}
              </span>
            </p>
            <p className="m-reader-body whitespace-pre-wrap text-[15px] leading-8">{gen.buffer || '（思考中，正文即将开始…）'}</p>
          </div>
        </div>
      )}

      {/* 断流/停止后的半成品（本书未在生成）：此前「接着写」写在流式卡片内，而 fail() 恒置 streaming=false——
          永远不显示。与桌面 CommandBar 的「继续」同条件（!streaming && partialKept），以 buffer 展示并可接着写。
          重roll 进行中（rerollTarget 非空）不出现：重写的半成品不能当下一章续写 */}
      {!myStreaming && gen.partialKept && !rerollTarget && (
        <div className="mx-4 mt-3 rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] p-4" data-testid="mobile-partial">
          <p className="mb-1 text-xs text-[hsl(var(--fg-muted))]">生成中断——已写出的内容保留在下面，可接着写</p>
          <p className="m-reader-body whitespace-pre-wrap text-[15px] leading-8">{gen.buffer || '（尚未产出正文）'}</p>
          <button
            type="button"
            onClick={() => void gen.continueFromPartial(work, useWorkStore.getState().messages, gen.buffer).then(onDone)}
            data-testid="mobile-continue-btn"
            className="mt-2 h-8 rounded-lg border border-[hsl(var(--border-soft))] px-3 text-xs"
          >
            ⏵ 接着写
          </button>
        </div>
      )}

      {/* 待绑定确认（D8）：本章检出的新角色/势力/世界观 */}
      <PendingAssetsCard
        list={pendingList}
        sharedImport={sharedImport}
        onSharedImport={setSharedImport}
        onConfirm={(d) => void confirmAsset(d)}
        onDismiss={(d) => setPendingList((l) => l.filter((x) => x !== d))}
      />

      <TextToolbar context={props} actions={actions} />
      {/* 📑 章节目录入口 + 抽屉：portal 挂 body——分区容器带 m-rise 动画（fill both 持有 transform），
          fixed 后代会退化为容器内定位（实测滚动后 fab 被滚走），portal 出去才是真视口固定 */}
      {chapters.length > 0 && (
        <>
          {createPortal(
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="章节目录"
              data-testid="chapter-drawer-btn"
              className="m-press fixed bottom-28 left-4 z-40 flex h-11 items-center gap-1.5 rounded-full border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] px-3.5 text-xs shadow-lg"
            >
              <List className="h-4 w-4" aria-hidden />
              目录
            </button>,
            document.body,
          )}
        </>
      )}

      {createPortal(
        <ChapterDrawer open={drawerOpen} chapters={chapters} currentId={current?.id} onPick={onPick} onClose={() => setDrawerOpen(false)} onRename={renameChapter} />,
        document.body,
      )}
    </div>
  );
}
