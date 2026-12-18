import { useState } from 'react';
import { BookOpen, Zap } from 'lucide-react';
import { useWorkStore } from '../../../../../stores/work';
import { useSettingsStore } from '../../../../../stores/settings';
import OutlineRunPanel from '../../../../workbench/OutlineRunPanel';
import type { TextProps,useTextActions } from './useTextActions';

type ToolbarProps = {
  context: TextProps;
  actions: Pick<ReturnType<typeof useTextActions>, 'myStreaming'|'otherStreaming'|'editing'|'extend'|'createHandwriteChapter'>;
};

export function TextToolbar({context,actions}:ToolbarProps){
  const {work,gen,current,chapters,onDone,onGoOutline}=context;
  const {myStreaming,otherStreaming,editing,extend,createHandwriteChapter}=actions;
  const [directive, setDirective] = useState('');
  // 📖按大纲弹层：此前手机端没有弹层，点按钮直接写满全部大纲（用户反馈 2026-11-27：不要一次写 12 章）
  const [outlineOpen, setOutlineOpen] = useState(false);
  /** 💭 思考模式快捷开关（生成速度/质量权衡——高频操作直达，与「我的」页同一状态源） */
  const thinkingOn = useSettingsStore((s) => s.llmPrefs.thinking !== false);
  const setThinking = useSettingsStore((s) => s.setLlmPrefs);
  async function generate(): Promise<void> {
    if (myStreaming || otherStreaming) return;
    const d = directive.trim();
    setDirective('');
    // 空指令=自动续写（同 ⚡连写语义：仅写作要求；绑定了章节大纲时本章要点仍自动注入）
    const msg = await gen.generateChapter(work, useWorkStore.getState().messages, d);
    if (msg) onDone(msg);
  }
  return <>
      {/* ✍️ 手写第一章（自己写/粘贴，写完可 AI 润色） */}
      {chapters.length === 0 && !myStreaming && (
        <>
          <button
            type="button"
            onClick={() => void createHandwriteChapter()}
            data-testid="handwrite-chapter-btn"
            className="mx-4 mb-2 flex h-11 w-[calc(100%-2rem)] items-center justify-center gap-1.5 rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] text-xs"
          >
            ✍️ 手写第一章（自己写 / 粘贴正文，写完可 AI 润色）
          </button>
          {/* 毫无头绪动线（入口可发现性修复）：策划对话在大纲分区，空态直接给入口 */}
          {onGoOutline && (
            <button
              type="button"
              onClick={onGoOutline}
              data-testid="go-outline-btn"
              className="mx-4 mb-2 flex h-11 w-[calc(100%-2rem)] items-center justify-center gap-1.5 rounded-xl border border-[hsl(var(--accent))]/40 bg-[hsl(var(--accent))]/5 text-xs text-[hsl(var(--accent))]"
            >
              🪄 毫无头绪？先去「大纲」和 AI 助手聊出全书策划案
            </button>
          )}
        </>
      )}

      {/* 批量生成：⚡连写（写到目标章数）/ 📖按大纲（有大纲时）+ 💭思考快捷开关（提速高频操作直达） */}
      <div className="mx-4 mb-2 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setThinking({ thinking: !thinkingOn })}
          data-testid="thinking-quick-toggle"
          title="深度思考：质量高但慢约一半；关闭提速"
          className={`flex h-9 shrink-0 items-center gap-1 rounded-xl border px-2.5 text-[11px] ${
            thinkingOn
              ? 'border-[hsl(var(--accent))]/50 bg-[hsl(var(--accent))]/10 text-[hsl(var(--accent))]'
              : 'border-[hsl(var(--border-soft))] text-[hsl(var(--fg-muted))]'
          }`}
        >
          💭{thinkingOn ? '思考:开' : '思考:关'}
        </button>
        <button
          type="button"
          onClick={() => void gen.runBatch(work, directive.trim() || '自由发挥第一章').then(() => setDirective(''))}
          disabled={myStreaming || otherStreaming || Boolean(gen.batch)}
          data-testid="mobile-batch-btn"
          className="h-9 flex-1 rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] text-xs disabled:opacity-40"
        >
          <Zap className="h-4 w-4" aria-hidden />
          一键连写
        </button>
        <button
          type="button"
          onClick={() => setOutlineOpen((v) => !v)}
          disabled={myStreaming || otherStreaming || Boolean(gen.batch)}
          data-testid="mobile-outline-run-btn"
          className={`h-9 flex-1 rounded-xl border text-xs disabled:opacity-40 ${
            outlineOpen
              ? 'border-[hsl(var(--accent))]/50 bg-[hsl(var(--accent))]/10 text-[hsl(var(--accent))]'
              : 'border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))]'
          }`}
        >
          <BookOpen className="h-4 w-4" aria-hidden />
          按大纲写
        </button>
      </div>
      {outlineOpen && (
        <div className="mx-4 mb-2">
          <OutlineRunPanel
            onStart={(limit) => {
              setOutlineOpen(false);
              void gen.runByOutline(work, useWorkStore.getState().messages, limit).then(() => setDirective(''));
            }}
          />
        </div>
      )}

      {/* 写下一章 */}
      <div className="mx-4 mt-3 flex gap-2">
        <input
          value={directive}
          onChange={(e) => setDirective(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void generate()}
          placeholder={chapters.length === 0 ? '第一章剧情指令（留空=自由发挥）' : `第${chapters.length + 1}章指令（留空=自动续写）`}
          disabled={myStreaming || otherStreaming}
          data-testid="mobile-directive-input"
          className="h-11 min-w-0 flex-1 rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] px-3 text-sm outline-none focus:border-[hsl(var(--accent))] disabled:opacity-50"
        />
        <button
          type="button"
          onClick={() => void generate()}
          disabled={myStreaming || otherStreaming}
          data-testid="mobile-generate-btn"
          className="h-11 shrink-0 rounded-xl bg-[hsl(var(--accent))] px-4 text-sm font-medium text-[hsl(var(--accent-fg))] disabled:opacity-40"
        >
          {directive.trim() ? '生成' : '续写'}
        </button>
      </div>

      {/* 本章加长/续写（mode=append|expand 任务）：有当前章且非编辑/生成态时显示 */}
      {current && !editing && !myStreaming && (
        <div className="mx-4 mt-2 flex gap-2" data-testid="mobile-extend-row">
          <button
            type="button"
            onClick={() => void extend('append')}
            data-testid="mobile-extend-append"
            title="从本章结尾续写新剧情，追加为该章新候选（版本切换可回退）"
            className="h-9 flex-1 rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] text-xs disabled:opacity-40"
          >
            ⏩ 本章续写
          </button>
          <button
            type="button"
            onClick={() => void extend('expand')}
            data-testid="mobile-extend-expand"
            title="保持情节不变扩写本章（原地加厚写细），结果追加为新候选"
            className="h-9 flex-1 rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] text-xs disabled:opacity-40"
          >
            📖 本章加长
          </button>
        </div>
      )}

  </>;
}
