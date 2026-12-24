/**
 * 阅读页批注列表的删除按钮按归属显示（与服务端同一规则：作者可删任何评论，读者只能删自己发的）。
 * 以前对所有评论都显示「删除」，读者点了只会得到 403。
 * 写法同 chapter-nav.test（jsdom + createRoot + act）。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Comment } from '@shared/comment';

import { canRemoveComment, CommentsSection } from '../read/CommentViews';

vi.mock('../read/ReaderParts', () => ({ CommentNoteInput: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

const mine: Comment = {
  id: 'c-mine',
  author: { uid: 'u-1', name: '读者甲' },
  chapterMsgId: 'm-1',
  chapterIndex: 1,
  versionId: 'v1',
  versionName: 'v1',
  paraIndex: 0,
  quote: '原文片段',
  type: '感悟',
  text: '我发的',
  createdAt: 1,
};
const theirs: Comment = { ...mine, id: 'c-theirs', author: { uid: 'u-2', name: '读者乙' }, text: '别人发的' };
const legacy: Comment = { ...mine, id: 'c-legacy', author: undefined, text: '旧数据无署名' };

async function render(comments: readonly Comment[], viewer: Parameters<typeof canRemoveComment>[1]): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      <CommentsSection
        comments={comments}
        versionId="v1"
        onRemove={vi.fn()}
        canRemove={(c) => canRemoveComment(c, viewer)}
      />,
    );
  });
  return container;
}

const removeButtons = (container: HTMLElement): (string | null)[] =>
  [...container.querySelectorAll('[data-testid="reader-comment"]')].map(
    (li) => [...li.querySelectorAll('button')].find((b) => b.textContent === '删除')?.textContent ?? null,
  );

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(async () => {
  await act(async () => {
    for (const root of roots) root.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
});

describe('canRemoveComment', () => {
  it('作者可删任何评论（含无署名的旧数据）', () => {
    const author = { id: 'author', role: 'author' as const };
    expect(canRemoveComment(mine, author)).toBe(true);
    expect(canRemoveComment(theirs, author)).toBe(true);
    expect(canRemoveComment(legacy, author)).toBe(true);
  });

  it('读者只能删自己发的；别人的与无署名旧数据都不行', () => {
    const me = { id: 'u-1', role: 'reader' as const };
    expect(canRemoveComment(mine, me)).toBe(true);
    expect(canRemoveComment(theirs, me)).toBe(false);
    expect(canRemoveComment(legacy, me)).toBe(false);
  });

  it('未登录一律不能删', () => {
    expect(canRemoveComment(mine, null)).toBe(false);
  });
});

describe('CommentsSection 删除按钮', () => {
  it('读者视角：只有自己那条显示「删除」', async () => {
    const container = await render([mine, theirs], { id: 'u-1', role: 'reader' });
    expect(removeButtons(container)).toEqual(['删除', null]);
  });

  it('作者视角：每条都有「删除」', async () => {
    const container = await render([mine, theirs], { id: 'author', role: 'author' });
    expect(removeButtons(container)).toEqual(['删除', '删除']);
  });

  it('不传 canRemove 时一条都没有（缺省不显示）', async () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(<CommentsSection comments={[mine]} versionId="v1" onRemove={vi.fn()} />);
    });
    expect(removeButtons(container)).toEqual([null]);
  });
});
