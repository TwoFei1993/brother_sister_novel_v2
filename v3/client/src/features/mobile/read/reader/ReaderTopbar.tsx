/**
 * 阅读器顶栏（自 ../Reader.tsx 拆出）：返回 / 目录 / 总结 / 听书三态按钮 / 定时停止。
 * 无状态展示件（菜单开启或本书听书中才可见），回调与状态由 Reader 提供。
 */
import { FileText, List } from 'lucide-react';

import { cycleSleepTimer, sleepRemainMs } from '../../../../lib/tts/tts-player';

interface Props {
  title: string;
  commentCount: number;
  /** 顶栏显隐：菜单开启或本书听书中才可见（沉浸阅读时隐藏） */
  menuOpen: boolean;
  /** 本书在听书引擎里的当前段下标（-1=未在播） */
  ttsIdx: number;
  playing: boolean;
  paused: boolean;
  onOpenCatalog: () => void;
  onOpenSummary: () => void;
  onToggleTts: () => void;
}

export default function ReaderTopbar({ title, commentCount, menuOpen, ttsIdx, playing, paused, onOpenCatalog, onOpenSummary, onToggleTts }: Props) {
  return (
    <header
      className={`safe-top sticky top-0 z-10 flex items-center gap-2 border-b border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] px-3 py-2 transition-opacity ${
        menuOpen || ttsIdx >= 0 ? 'opacity-100' : 'pointer-events-none opacity-0'
      }`}
      data-testid="reader-topbar"
    >
      <button type="button" onClick={() => history.back()} className="text-sm" aria-label="返回书架">
        ←
      </button>
      <h1 className="m-serif min-w-0 flex-1 truncate text-sm font-semibold">{title}</h1>
      <button
        type="button"
        onClick={onOpenCatalog}
        data-testid="catalog-open-btn"
        className="flex h-8 items-center gap-1.5 rounded-lg border border-[hsl(var(--border-soft))] px-2.5 text-xs"
      >
        <List className="h-4 w-4" aria-hidden />
        目录
      </button>
      <button
        type="button"
        onClick={onOpenSummary}
        data-testid="summary-open-btn"
        className="flex h-8 items-center gap-1.5 rounded-lg border border-[hsl(var(--border-soft))] px-2.5 text-xs"
      >
        <FileText className="h-4 w-4" aria-hidden />
        总结{commentCount > 0 && ` (${commentCount})`}
      </button>
      <button
        type="button"
        onClick={onToggleTts}
        data-testid="tts-toggle-btn"
        className="flex h-8 items-center gap-1.5 rounded-lg border border-[hsl(var(--border-soft))] px-2.5 text-xs"
      >
        {playing ? '⏸ 暂停' : paused ? '▶ 继续' : ttsIdx >= 0 ? '⏹ 停止' : '🔊 听本章'}
      </button>
      <button
        type="button"
        onClick={() => {
          const min = cycleSleepTimer();
          window.alert(min > 0 ? `定时停止：${min} 分钟后自动暂停` : '定时停止已关闭');
        }}
        data-testid="tts-sleep-btn"
        title="定时停止：到点自动暂停（循环挡位 15/30/45/60 分钟，关=不定时）"
        className={`flex h-8 items-center gap-1 rounded-lg border px-2 text-xs ${
          sleepRemainMs() !== null
            ? 'border-[hsl(var(--accent))]/50 text-[hsl(var(--accent))]'
            : 'border-[hsl(var(--border-soft))] text-[hsl(var(--fg-muted))]'
        }`}
      >
        ⏲{sleepRemainMs() !== null ? `${Math.ceil((sleepRemainMs() ?? 0) / 60000)}分` : '定时'}
      </button>
    </header>
  );
}
