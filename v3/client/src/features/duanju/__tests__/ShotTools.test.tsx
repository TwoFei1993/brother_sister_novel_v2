/**
 * ShotTools 外链跳转（F9）：即梦 / 豆包一次点击只开一个标签页。
 * 此前 <a target="_blank"> 与 onClick 里的 window.open 并存且不 preventDefault → 开两个。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { existingShot } from '../lib/pipeline/__tests__/helpers/fixtures';
import ShotTools from '../storyboard/ShotTools';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const openMock = vi.fn();

beforeEach(() => {
  openMock.mockReset();
  vi.stubGlobal('open', openMock);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await act(async () => {
    for (const root of roots) root.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
});

async function renderShotTools(): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      <ShotTools
        workId="w1"
        shot={existingShot('e1')}
        hasImage
        copied={false}
        uploading={false}
        fileRef={createRef<HTMLInputElement>()}
        onCopy={vi.fn()}
        onUploadVideo={vi.fn()}
        onOpenFilePicker={vi.fn()}
        onDownloadImage={vi.fn()}
        localGenError={null}
        localGenAvailable={false}
        localGenState={null}
        onLocalGen={vi.fn()}
        onLocalGenTrial={vi.fn()}
      />,
    );
  });
  return container;
}

/** 派发一次真实 click，返回事件是否被 preventDefault（jsdom 不实现导航，只能看 defaultPrevented） */
async function clickLink(el: HTMLElement): Promise<boolean> {
  let event: MouseEvent | null = null;
  await act(async () => {
    event = new MouseEvent('click', { bubbles: true, cancelable: true });
    el.dispatchEvent(event);
  });
  return event!.defaultPrevented;
}

describe('ShotTools 外链（F9）', () => {
  it('点「即梦」：window.open 一次且阻止 <a> 默认导航——只开一个标签页', async () => {
    const c = await renderShotTools();
    const link = [...c.querySelectorAll('a')].find((a) => a.textContent?.includes('即梦'))!;
    expect(link.getAttribute('href')).toBe('https://jimeng.jianying.com/');
    const prevented = await clickLink(link);
    expect(openMock).toHaveBeenCalledTimes(1);
    expect(openMock).toHaveBeenCalledWith('https://jimeng.jianying.com/', '_blank', 'noreferrer');
    expect(prevented).toBe(true); // 不阻止的话 <a target="_blank"> 再开一个
  });

  it('点「豆包」：同样只开一个标签页', async () => {
    const c = await renderShotTools();
    const prevented = await clickLink(c.querySelector('[data-testid="shot-doubao"]')!);
    expect(openMock).toHaveBeenCalledTimes(1);
    expect(prevented).toBe(true);
  });
});
