import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import ExportPane from './ExportPane';

vi.mock('@shared/duanju/delivery', () => ({deliveryStamp: () => 'approved'}));
vi.mock('./review/DeliveryReview', () => ({DeliveryReview: () => null}));
vi.mock('../store', () => ({
  useDuanjuStore: () => ({ project: {
    deliveryReviews:{e:'approved'},
    episodes: [{ id: 'e', index: 1 }, { id: 'e2', index: 2, mergedVideo:{path:'duanju/videos/old.mp4'} }],
    shots: [{id:'s2',episodeId:'e2',index:2}, {id:'s1',episodeId:'e2',index:1,finalVideo:{path:'a.mp4'}}, { id: 's', episodeId: 'e', finalVideo: { path: 'duanju/videos/a.mp4' } }],
  } }),
}));
vi.mock('./SpendCard', () => ({ default: () => null }));
vi.mock('./AssetGallery', () => ({ default: () => null }));
vi.mock('../lib/pipeline/source', () => ({ effectiveEpisodeScript: () => undefined }));
vi.mock('../lib/prompts/prompts-video', () => ({ buildVideoPrompt: () => '' }));

it('合成失败展示服务端空间不足提示，切换集时不显示上一集结果', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: '服务器磁盘空间不足' }, { status: 507 })));
  const div = document.createElement('div');
  const root = createRoot(div);
  try {
    await act(async () => root.render(<ExportPane workId="w" />));
    await act(async () => div.querySelector<HTMLButtonElement>('[data-testid="export-merge"]')!.click());
    expect(div.querySelector('[role="alert"]')?.textContent).toContain('磁盘空间不足');
    const select = div.querySelector('select')!;
    await act(async () => {
      select.value = '2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(div.querySelector('[role="alert"]')).toBeNull();
    expect(div.querySelector<HTMLButtonElement>('[data-testid="export-merge"]')!.disabled).toBe(true);
    expect(div.textContent).toContain('S2');
    expect(div.querySelector('video')?.src).toContain('old.mp4');
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
