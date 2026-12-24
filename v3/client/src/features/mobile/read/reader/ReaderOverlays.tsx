/**
 * 阅读器浮动层（自 ../Reader.tsx 拆出）：操作引导 / 右下角菜单按钮 / 听书 toast /
 * 听书进行与暂停提示 / 续读提示。无状态展示件，显隐条件由 Reader 传入的值决定。
 */
interface Props {
  hintOpen: boolean;
  resumeTip: string | null;
  toast: string | null;
  menuOpen: boolean;
  /** 本书在听书引擎里的当前段下标（-1=未在播） */
  ttsIdx: number;
  playing: boolean;
  paused: boolean;
  paraTotal: number;
  onToggleMenu: () => void;
  onStop: () => void;
}

export default function ReaderOverlays({ hintOpen, resumeTip, toast, menuOpen, ttsIdx, playing, paused, paraTotal, onToggleMenu, onStop }: Props) {
  return (
    <>
      {/* 操作引导（首次无记录时） */}
      {hintOpen && !resumeTip && (
        <div
          className="m-fade fixed left-1/2 top-16 z-30 -translate-x-1/2 rounded-full bg-black/70 px-4 py-1.5 text-center text-xs leading-5 text-white"
          data-testid="reader-hint"
        >
          点正文任意位置即从该处开始听书 · 右下角 ☰ 呼出菜单 · 选中文字可划线评论
        </div>
      )}

      {/* 右下角浮动菜单按钮（沉浸阅读时菜单/设置的唯一入口） */}
      <button
        type="button"
        onClick={onToggleMenu}
        data-testid="reader-menu-fab"
        aria-label={menuOpen ? '关闭菜单' : '打开菜单'}
        className="fixed bottom-6 right-4 z-50 flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-lg text-white shadow-lg backdrop-blur-sm active:scale-95"
      >
        {menuOpen ? '✕' : '☰'}
      </button>

      {/* 听书提示 toast（合成失败跳段/停止等非阻塞消息） */}
      {toast && !resumeTip && (
        <div className="m-fade fixed left-1/2 top-16 z-30 -translate-x-1/2 rounded-full bg-black/70 px-4 py-1.5 text-xs text-white" data-testid="reader-tts-toast">
          {toast}
        </div>
      )}

      {/* 听书进行中/暂停提示（暂停态带彻底停止入口） */}
      {ttsIdx >= 0 && playing && (
        <div className="fixed left-1/2 top-16 z-30 -translate-x-1/2 rounded-full bg-black/70 px-4 py-1.5 text-xs text-white" data-testid="tts-playing-tip">
          🔊 正在朗读第 {ttsIdx + 1}/{paraTotal} 段
        </div>
      )}
      {ttsIdx >= 0 && paused && (
        <div className="fixed left-1/2 top-16 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/70 px-4 py-1.5 text-xs text-white" data-testid="tts-paused-tip">
          ⏸ 已暂停 第 {ttsIdx + 1} 段 · 再点该段继续
          <button
            type="button"
            onClick={onStop}
            data-testid="tts-stop-btn"
            className="rounded-full bg-white/15 px-2 py-0.5 text-[11px]"
          >
            ⏹ 停止
          </button>
        </div>
      )}

      {/* 续读提示 */}
      {resumeTip && (
        <div className="fixed left-1/2 top-16 z-30 -translate-x-1/2 rounded-full bg-black/70 px-4 py-1.5 text-xs text-white" data-testid="resume-tip">
          {resumeTip}
        </div>
      )}
    </>
  );
}
