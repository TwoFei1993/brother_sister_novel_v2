/**
 * 移动阅读器（/m/read/:id）——番茄式阅读交互（上线前阅读体验重做）
 *
 * - 点正文任意位置（含段落间空白）：从最近段落开始听书（播放中点别处=跳段）；选区优先划线
 * - 菜单：右下角 ☰ 浮动按钮呼出——上一/下一章 | 进度滑块（听书=段落进度可拖跳段）| 字号行距 | 目录
 * - 进度：章内百分比随滚动实时更新；位置（章节+滚动比例）写 localStorage，进入自动续读并提示
 * - 听书：按作品配音表分声 + 失败自动重试/跳段（toast 提示，不中断）；顶栏随菜单/听书显隐
 * - 保留：划线评论（文本快照锚）、批注列表、按类型总结、跳章上架语义（只渲染上架版本）
 * - 视图件在 ./reader/（顶栏 / 正文区 / 浮动层），本文件只留状态、听书与评论的编排
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';

import { deleteComment, listComments, upsertComment } from '../../../api/comments';
import { getWork, listMessages } from '../../../api/works';
import { useAuthStore } from '../../../stores/auth';
import { uuid } from '../../../lib/uuid';
import type { Comment, CommentType } from '@shared/comment';
import type { Work } from '@shared/work';

import { playerSetSpeed, setPlayerErrorSink, useBookPlayer, type PlayerBook } from '../../../lib/tts/tts-player';
import CatalogPanel from './CatalogPanel';
import CommentSummary from './CommentSummary';
import { CommentsSection, CommentSheet, canRemoveComment } from './CommentViews';
import ReaderMenu, { loadFont, saveFont, type ReaderFont } from './ReaderMenu';
import { snapshotQuote } from './reading-pos';
import { useReaderProgress } from './useReaderProgress';
import ReaderBody from './reader/ReaderBody';
import ReaderOverlays from './reader/ReaderOverlays';
import ReaderTopbar from './reader/ReaderTopbar';
import { anchorParaElement, hitText, nearestParaIndex, tapEdgeZone } from './reader/reader-dom';
import { COMMENT_TYPES, collectPublishedChapters, type PublishedChapter } from './reader/reader-model';

export default function Reader() {
  const { id } = useParams<{ id: string }>();
  const [work, setWork] = useState<Work | null>(null);
  const [chapters, setChapters] = useState<PublishedChapter[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [pending, setPending] = useState<{ paraIndex: number; quote: string; raw: string } | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  // —— 听书（TTS）：按作品配音表分声，点段落即从该段播起 ——
  // —— 番茄式交互状态 ——
  const [menuOpen, setMenuOpen] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [font, setFont] = useState<ReaderFont>(() => loadFont());
  // —— 听书 toast（非阻塞提示；失败自动跳段逻辑在 useMobileTts 内）——
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const articleRef = useRef<HTMLElement | null>(null);

  function notifyTts(message: string): void {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3000);
  }
  // 全局听书引擎的失败提示接入本页 toast（引擎常驻，页面切换不中断播放）
  useEffect(() => {
    setPlayerErrorSink(notifyTts);
    return () => setPlayerErrorSink(null);
  }, []);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  function patchFont(patch: Partial<ReaderFont>): void {
    setFont((f) => {
      const next = { ...f, ...patch };
      saveFont(next);
      return next;
    });
  }

  useEffect(() => {
    if (!id) return;
    Promise.all([getWork(id), listMessages(id, { tail: 1000 }), listComments(id)])
      .then(([w, page, cs]) => {
        setWork(w);
        setComments(cs);
        setChapters(collectPublishedChapters(page.messages));
      })
      .catch(() => setLoadError(true));
  }, [id]);

  const { chapterIdx, jumpTo, scrollPct, resumeTip, hintOpen } = useReaderProgress(id, chapters, articleRef);
  const chapter = chapters[chapterIdx] ?? null;
  // 听书引擎（全局）：音色取作品配音表（旁白/角色分声）；失败跳段 toast 提示；退出书页后台续播。
  // bookId 含章节 msgId——换章=新 bookId，playFrom 走 start 替换 paras（修复「换章仍读旧章」）
  const book: PlayerBook | null = useMemo(
    () =>
      chapter && id
        ? {
            workId: id,
            bookId: `${id}:${chapter.msg.id}`,
            title: work?.title ?? '未命名',
            paras: chapter.paras,
            voiceMap: work?.voiceMap ?? {},
          }
        : null,
    [chapter, id, work?.title, work?.voiceMap],
  );
  const tts = useBookPlayer(book);
  const ttsIdx = tts.playingIdx;
  /** 当前章评论（版本不匹配的折叠为历史批注） */
  const chapterComments = useMemo(
    () => (chapter ? comments.filter((c) => c.chapterMsgId === chapter.msg.id) : []),
    [comments, chapter],
  );
  const activeComments = chapterComments.filter((c) => c.versionId === chapter?.version.id);

  /** 点击行为（反馈⑥防误点）：点文字=从该段开始听书；点段落间空白=呼出/收起菜单；区域外保留左右 1/3 翻章 */
  function handleReaderTap(e: React.MouseEvent<HTMLDivElement>): void {
    if (pending) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return; // 划线选区优先
    const article = articleRef.current;
    if (article && article.contains(e.target as Node)) {
      if (hitText(e.clientX, e.clientY)) {
        const best = nearestParaIndex(article, e.clientY);
        if (best >= 0) {
          void tts.playFrom(best);
          return;
        }
      }
      // 空白处：呼出/收起菜单（替代旧「中央呼出」习惯）
      setMenuOpen((v) => !v);
      return;
    }
    // 非正文区域：左右 1/3 翻章
    const dir = tapEdgeZone(e.currentTarget.getBoundingClientRect(), e.clientX);
    if (dir !== 0) jumpTo(chapterIdx + dir);
  }

  /** 划线提交：在选区所在段落上取快照锚 */
  function handleSelection(): void {
    if (!chapter) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const text = sel.toString().trim();
    if (text.length < 2) return;
    const el = anchorParaElement(sel.anchorNode);
    if (el) {
      const paraIndex = Number(el.dataset.paraIndex);
      const paraText = chapter.paras[paraIndex] ?? '';
      const start = paraText.indexOf(text);
      setPending({
        paraIndex,
        quote: start >= 0 ? snapshotQuote(paraText, start, start + text.length) : text.slice(0, 60),
        raw: text,
      });
      sel.removeAllRanges();
      return;
    }
    sel.removeAllRanges();
  }

  async function submitComment(type: CommentType, note: string): Promise<void> {
    if (!chapter || !pending || !id) return;
    const me = useAuthStore.getState().user;
    const comment: Comment = {
      id: uuid(),
      ...(me ? { author: { uid: me.id, name: me.displayName || me.username } } : {}),
      chapterMsgId: chapter.msg.id,
      chapterIndex: chapter.msg.chapter.index,
      versionId: chapter.version.id,
      versionName: chapter.version.name,
      paraIndex: pending.paraIndex,
      quote: pending.quote,
      type,
      text: note,
      createdAt: Date.now(),
    };
    setComments((cs) => [...cs, comment]);
    setPending(null);
    try {
      await upsertComment(id, comment);
    } catch {
      setComments((cs) => cs.filter((c) => c.id !== comment.id));
      alert('评论保存失败，请重试');
    }
  }

  async function removeComment(cid: string): Promise<void> {
    if (!id) return;
    const prev = comments;
    setComments((cs) => cs.filter((c) => c.id !== cid));
    try {
      await deleteComment(id, cid);
    } catch {
      setComments(prev);
    }
  }

  /** 顶栏三态：播放中=暂停；暂停中=继续；空闲=从本章开头播（彻底停止入口在暂停提示条） */
  function toggleTts(): void {
    if (tts.playing) tts.pause();
    else if (tts.paused) tts.resume();
    else void tts.playFrom(0);
  }

  if (loadError) return <p className="py-24 text-center text-sm text-[hsl(var(--fg-muted))]">作品加载失败</p>;
  if (!work) return <p className="py-24 text-center text-sm text-[hsl(var(--fg-muted))]">加载中…</p>;
  if (chapters.length === 0)
    return (
      <div className="py-24 text-center text-sm text-[hsl(var(--fg-muted))]">
        <p>《{work.title}》暂无上架章节</p>
        <p className="mt-2 text-xs">去「创作」里上架章节后即可在此阅读</p>
      </div>
    );

  return (
    <div className="mx-auto max-w-2xl pb-6" data-testid="reader">
      {/* 顶栏（菜单开启时显示；沉浸阅读时隐藏） */}
      <ReaderTopbar
        title={work.title}
        commentCount={comments.length}
        menuOpen={menuOpen}
        ttsIdx={ttsIdx}
        playing={tts.playing}
        paused={tts.paused}
        onOpenCatalog={() => setCatalogOpen(true)}
        onOpenSummary={() => setSummaryOpen(true)}
        onToggleTts={() => void toggleTts()}
      />

      {/* 正文（点击分区 + 划线）；章节 chips 仅多章时渲染（单章孤立悬浮无意义） */}
      <ReaderBody
        chapters={chapters}
        chapterIdx={chapterIdx}
        chapter={chapter}
        activeComments={activeComments}
        font={font}
        articleRef={articleRef}
        onJump={jumpTo}
        onTap={handleReaderTap}
        onSelection={handleSelection}
      />

      {/* 操作引导 / 右下角菜单按钮 / 听书 toast 与播放提示 / 续读提示 */}
      <ReaderOverlays
        hintOpen={hintOpen}
        resumeTip={resumeTip}
        toast={toast}
        menuOpen={menuOpen}
        ttsIdx={ttsIdx}
        playing={tts.playing}
        paused={tts.paused}
        paraTotal={chapter?.paras.length ?? 0}
        onToggleMenu={() => setMenuOpen((v) => !v)}
        onStop={tts.stop}
      />

      {/* 本章批注 + 划线评论浮层 */}
      {chapter && (
        <CommentsSection
          comments={chapterComments}
          versionId={chapter.version.id}
          onRemove={(cid) => void removeComment(cid)}
          canRemove={(c) => canRemoveComment(c, useAuthStore.getState().user)}
        />
      )}
      {pending && (
        <CommentSheet
          pending={pending}
          types={COMMENT_TYPES}
          onSubmit={(t, note) => void submitComment(t, note)}
          onDismiss={() => setPending(null)}
        />
      )}

      {/* 底部阅读菜单（右下角 ☰ 呼出）：滑块随听书状态切换段落/章节模式 + 字体设置 */}
      {menuOpen && chapter && (
        <ReaderMenu
          chapterNo={chapter.msg.chapter.index}
          lastChapterNo={chapters.at(-1)!.msg.chapter.index}
          chapterIdx={chapterIdx}
          total={chapters.length}
          scrollPct={scrollPct}
          onJump={jumpTo}
          onCatalog={() => setCatalogOpen(true)}
          onSummary={() => setSummaryOpen(true)}
          tts={ttsIdx >= 0 ? { paraIdx: ttsIdx, paraTotal: chapter.paras.length, onSeek: (i) => void tts.playFrom(i) } : undefined}
          font={font}
          onFontChange={patchFont}
          speed={tts.speed}
          onSpeedChange={(s) => playerSetSpeed(s)}
        />
      )}

      {catalogOpen && (
        <CatalogPanel
          chapters={chapters.map((c) => ({ msgId: c.msg.id, index: c.msg.chapter.index, title: c.msg.chapter.title }))}
          currentIndex={chapterIdx}
          onPick={jumpTo}
          onClose={() => setCatalogOpen(false)}
        />
      )}
      {summaryOpen && <CommentSummary comments={comments} chapters={chapters} onClose={() => setSummaryOpen(false)} />}
    </div>
  );
}
