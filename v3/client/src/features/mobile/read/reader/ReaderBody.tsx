/**
 * 阅读器正文区（自 ../Reader.tsx 拆出）：章节 chips（仅多章时渲染）+ 文章（段落划线高亮）。
 * 无状态展示件；articleRef 由 Reader 创建（useReaderProgress 的滚动监听锚点）并透传，
 * 点击分区 / 划线提交的处理器由 Reader 提供。
 */
import type { MouseEvent, RefObject } from 'react';

import type { Comment } from '@shared/comment';

import { HighlightedPara } from '../ReaderParts';
import type { ReaderFont } from '../ReaderMenu';
import type { PublishedChapter } from './reader-model';

interface Props {
  chapters: readonly PublishedChapter[];
  chapterIdx: number;
  chapter: PublishedChapter | null;
  /** 本章与当前版本匹配的评论（段落高亮用） */
  activeComments: readonly Comment[];
  font: ReaderFont;
  articleRef: RefObject<HTMLElement | null>;
  onJump: (idx: number) => void;
  onTap: (e: MouseEvent<HTMLDivElement>) => void;
  onSelection: () => void;
}

export default function ReaderBody({ chapters, chapterIdx, chapter, activeComments, font, articleRef, onJump, onTap, onSelection }: Props) {
  // 正文（点击分区 + 划线）；章节 chips 仅多章时渲染（单章孤立悬浮无意义）
  return (
    <div className="m-reader-body" onMouseUp={onSelection} onClick={onTap} data-testid="reader-body">
      {chapters.length > 1 && (
        <div className="scrollbar-none flex gap-1.5 overflow-x-auto px-4 pt-3">
          {chapters.map((c, i) => (
            <button
              key={c.msg.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onJump(i);
              }}
              className={`h-7 shrink-0 rounded-full border px-3 text-xs ${
                i === chapterIdx
                  ? 'border-[hsl(var(--accent))] bg-[hsl(var(--accent))]/10 text-[hsl(var(--accent))]'
                  : 'border-[hsl(var(--border-soft))] text-[hsl(var(--fg-muted))]'
              }`}
            >
              {c.msg.chapter.index}
            </button>
          ))}
        </div>
      )}

      {chapter && (
        <article
          className="bg-[hsl(var(--bg))] px-5 pb-6"
          ref={articleRef}
          style={{ fontSize: font.size, lineHeight: font.lineHeight }}
        >
          <div className="m-reader-ornament pt-6">
            <span className="m-serif">第 {chapter.msg.chapter.index} 章</span>
          </div>
          <h2 className="m-serif py-3 text-center text-xl font-semibold tracking-wide">
            {chapter.msg.chapter.title || '未命名'}
          </h2>
          <div className="m-reader-ornament pb-3">
            <span>❦</span>
          </div>
          {chapter.paras.map((para, i) => (
            <p key={i} data-para-index={i} className="py-2">
              <HighlightedPara para={para} comments={activeComments.filter((c) => c.paraIndex === i)} />
            </p>
          ))}
        </article>
      )}
    </div>
  );
}
