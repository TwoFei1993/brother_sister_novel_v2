/**
 * 审片页测试（2026-12-11）：面板列出成片入口、播放器开合、记意见带时间戳帧号、标修/删除走 API。
 * 键盘/视频播放不在此测（jsdom 无媒体实现）——步进纯函数单测覆盖。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { useDuanjuStore } from '../../../store';
import ReviewPane from '../ReviewPane';
import { frameAt, formatTime } from '../useFrameStepper';
import type { DuanjuProject } from '@shared/duanju';

const addReviewNote = vi.hoisted(() => vi.fn());
const updateReviewNote = vi.hoisted(() => vi.fn());
const deleteReviewNote = vi.hoisted(() => vi.fn());

vi.mock('../../../../../api/duanjuReview', () => ({
  addReviewNote: (...args: unknown[]) => addReviewNote(...args),
  updateReviewNote: (...args: unknown[]) => updateReviewNote(...args),
  deleteReviewNote: (...args: unknown[]) => deleteReviewNote(...args),
}));

const fakeProject = {
  revision: 3,
  style: '国漫',
  script: { source: 'manual', text: '', confirmed: true, updatedAt: 1 },
  reviewCards: {},
  targetEpisodes: 1,
  protagonists: '',
  characters: [],
  scenes: [],
  props: [],
  episodes: [{ id: 'ep1', index: 1, title: '第一集', synopsis: 's', mergedVideo: { path: 'duanju/videos/merged-E1.mp4', mergedAt: 1 } }],
  shots: [{
    id: 'sh1', episodeId: 'ep1', index: 2, shotSize: '中景', cameraMove: '固定',
    actionStart: '', actionEnd: '', staging: '', dialog: '多谢师姐', gridPrompt: '',
    characterIds: [], updatedAt: 1, finalVideo: { path: 'duanju/videos/a.mp4', uploadedAt: 1 },
  }],
  reviewNotes: [{
    id: 'n1', targetType: 'shot', targetId: 'sh1', timeSec: 2.5, frameNo: 60,
    text: '夜叉没有还手', status: 'open', createdAt: 1, updatedAt: 1,
  }],
  createdAt: 1,
  updatedAt: 1,
} as unknown as DuanjuProject;

describe('审片页', () => {
  let root: Root;
  let host: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = '';
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    useDuanjuStore.setState({ project: fakeProject, loading: false, loadError: false, conflict: false, saving: false });
    addReviewNote.mockReset();
    updateReviewNote.mockReset();
    deleteReviewNote.mockReset();
  });

  function render(): void {
    act(() => {
      root.render(<ReviewPane workId="w1" />);
    });
  }

  it('列出整集成片与单镜成品入口，待修数可见', () => {
    render();
    expect(document.querySelector('[data-testid="review-episode-ep1"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="review-shot-sh1"]')?.textContent).toContain('镜 2');
    expect(document.querySelector('[data-testid="review-shot-sh1"]')?.textContent).toContain('1');
  });

  it('打开播放器 → 记意见：API 收到 targetType/targetId/timeSec/frameNo/text', async () => {
    addReviewNote.mockResolvedValue({ note: {}, project: fakeProject });
    render();
    act(() => {
      (document.querySelector('[data-testid="review-shot-sh1"]') as HTMLButtonElement).click();
    });
    expect(document.querySelector('[data-testid="review-player"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="review-pin-n1"]')).toBeTruthy();

    const input = document.querySelector('[data-testid="review-input"]') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(input, '站位跳轴了');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      (document.querySelector('[data-testid="review-add"]') as HTMLButtonElement).click();
    });
    expect(addReviewNote).toHaveBeenCalledTimes(1);
    const [workId, draft] = addReviewNote.mock.calls[0] as [string, Record<string, unknown>];
    expect(workId).toBe('w1');
    expect(draft.targetType).toBe('shot');
    expect(draft.targetId).toBe('sh1');
    expect(draft.text).toBe('站位跳轴了');
    expect(typeof draft.timeSec).toBe('number');
    expect(draft.frameNo).toBe(Math.round((draft.timeSec as number) * 24));
  });

  it('意见列表标修/删除走 API', async () => {
    updateReviewNote.mockResolvedValue({ project: fakeProject });
    deleteReviewNote.mockResolvedValue({ project: fakeProject });
    render();
    act(() => {
      (document.querySelector('[data-testid="review-shot-sh1"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (document.querySelector('[data-testid="review-note-toggle-n1"]') as HTMLButtonElement).click();
    });
    expect(updateReviewNote).toHaveBeenCalledWith('w1', 'n1', { status: 'fixed' });
    await act(async () => {
      (document.querySelector('[data-testid="review-note-del-n1"]') as HTMLButtonElement).click();
    });
    expect(deleteReviewNote).toHaveBeenCalledWith('w1', 'n1');
  });
});

describe('帧号展示约定', () => {
  it('frameAt / formatTime', () => {
    expect(frameAt(0)).toBe(0);
    expect(frameAt(1.5)).toBe(36);
    expect(frameAt(-1)).toBe(0);
    expect(formatTime(63.421)).toBe('1:03.42');
    expect(formatTime(2.5)).toBe('0:02.50');
  });
});
