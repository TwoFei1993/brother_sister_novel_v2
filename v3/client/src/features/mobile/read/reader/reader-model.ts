/**
 * 阅读器数据模型与纯函数（自 ../Reader.tsx 拆出）：已上架章节视图类型、评论类型常量、
 * 正文清洗与上架章节整理。不含 React 状态，交互编排在 Reader。
 */
import type { CommentType } from '@shared/comment';
import type { Message } from '@shared/message';

export type ChapterMsg = Message & { chapter: NonNullable<Message['chapter']> };

/** 已上架章节视图：章节元信息 + 上架版本正文 */
export interface PublishedChapter {
  msg: ChapterMsg;
  version: { id: string; name: string; content: string };
  paras: string[];
}

export const COMMENT_TYPES: readonly CommentType[] = ['改错', '添加', '感悟'];

/** 阅读渲染清洗：剥离 markdown 加粗/斜体星号——AI 正文偶带 **裸标记**，
 * 桌面端走 markdown 渲染不裸露，移动端纯文本渲染需在段切分时统一剥离
 * （清洗后的 paras 同时供划线快照与 TTS 朗读，quote 匹配保持一致）。 */
export function stripMarkdownMarks(s: string): string {
  return s.replace(/\*\*/g, '').replace(/\*/g, '');
}

/** 已上架章节整理：只保留指向上架版本的消息（跳章上架语义：未上架的阅读端不可见），按章序号升序 */
export function collectPublishedChapters(messages: readonly Message[]): PublishedChapter[] {
  const published: PublishedChapter[] = [];
  for (const m of messages) {
    const chapter = m.chapter;
    if (chapter === undefined || chapter.publishedVersionId == null) continue;
    const version = m.swipes.find((v) => v.id === chapter.publishedVersionId);
    if (!version) continue;
    published.push({ msg: m as ChapterMsg, version, paras: version.content.split('\n').filter((p) => p.trim() !== '').map(stripMarkdownMarks) });
  }
  return published.sort((a, b) => a.msg.chapter.index - b.msg.chapter.index);
}
