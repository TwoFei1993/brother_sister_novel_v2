/**
 * ChatWorkspace 卸载安全（F3）：自动连播开着、流式中离开页面——
 * - 进行中的流被中止（AbortController.abort）
 * - 流完成后的收尾不再写 store、不再排下一次自动连播（此前每一轮都真实调用模型并写回原书，直到刷新）
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultNovelSettings, type Work } from '@shared/work';

import { useGenerationStore } from '../../../stores/generation';
import { useSettingsStore } from '../../../stores/settings';
import { useWorkStore } from '../../../stores/work';

vi.mock('../../../api/library', () => ({
  listCharacters: vi.fn(async () => [
    { id: 'c1', name: '哥哥' },
    { id: 'c2', name: '妹妹' },
  ]),
}));

import ChatWorkspace from '../ChatWorkspace';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function baseWork(): Work {
  return {
    id: 'w-unmount',
    revision: 1,
    title: '卸载测试',
    mode: 'chat',
    genre: 'hunhe',
    characterIds: ['c1', 'c2'],
    worldbookIds: [],
    presetId: '',
    regexScriptIds: [],
    settings: { ...defaultNovelSettings, chatReplyLength: 'medium' },
    voiceMap: {},
    createdAt: 1,
    updatedAt: 1,
  };
}

function jsonRes(payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status: 200 });
}

/** 可控的 SSE 流：测试手动放行（写入帧 / 关闭），模拟「请求在途、服务端还没回完」 */
interface HeldStream {
  response: Response;
  release: () => void;
}
function holdStream(): HeldStream {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  return {
    response: new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    release: () => {
      controller?.enqueue(encoder.encode('data: {"text":"好的"}\n\ndata: [DONE]\n\n'));
      controller?.close();
    },
  };
}

const roots: Root[] = [];
let generateCalls: Array<{ signal: AbortSignal | null | undefined }> = [];

function stubGeneration(): { hold: HeldStream } {
  const hold = holdStream();
  generateCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/api/llm/generate') {
        generateCalls.push({ signal: init?.signal });
        return hold.response;
      }
      if (path === '/api/works/w-unmount/messages') return jsonRes({ ok: true });
      if (path === '/api/tokenize') return jsonRes({ count: 10, approximate: false });
      throw new Error(`unmocked fetch: ${path}`);
    }),
  );
  return { hold };
}

async function click(container: HTMLElement, selector: string): Promise<void> {
  await act(async () => {
    container.querySelector(selector)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  useGenerationStore.setState({ slots: {} });
  useWorkStore.setState({ work: baseWork(), messages: [] });
  useSettingsStore.getState().setLlmPrefs({ source: 'openai', model: 'gpt-4o' });
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await act(async () => {
    for (const root of roots) root.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
  useGenerationStore.setState({ slots: {} });
  useWorkStore.setState({ work: null, messages: [] });
});

describe('ChatWorkspace 卸载安全（F3）', () => {
  it('自动连播中、流式中卸载：流被中止，放行后不再写 store、不再有新的发送', async () => {
    const { hold } = stubGeneration();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(<ChatWorkspace work={baseWork()} />);
    });
    await act(async () => {}); // flush 成员加载

    // 开启自动连播 → 1.5s 后第 1 轮发起，SSE 挂起
    await click(container, '[data-testid="auto-play-toggle"]');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(generateCalls).toHaveLength(1);

    // 离开页面（流式进行中）
    await act(async () => {
      root.unmount();
    });
    roots.length = 0;
    expect(generateCalls[0]!.signal?.aborted).toBe(true); // 进行中的流被中止

    // 服务端此时才把流回完（被中止的请求在真实环境不会走到收尾；这里模拟最坏情况）
    hold.release();
    await act(async () => {});
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500 * 6); // 足够触发多轮自动连播
    });
    expect(generateCalls).toHaveLength(1); // 没有任何新的发送
    expect(useWorkStore.getState().messages).toEqual([]); // 卸载后不写 store
    // 注：stub 的流无视 abort 仍回完 → finalize 把回复入库到它所属的原书（真实环境 abort 后不会走到
    // 收尾；即便发生也是写原书，不算串台）——入库不在本测试的断言范围内
  });

  it('流式中切到另一本书再放行：旧书回合不进当前 store', async () => {
    const { hold } = stubGeneration();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    const workA = baseWork();
    await act(async () => {
      root.render(<ChatWorkspace work={workA} />);
    });
    await act(async () => {});

    // 手动发送 → 流挂起
    const input = container.querySelector<HTMLInputElement>('[data-testid="chat-input"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, '你好');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(container, '[data-testid="chat-send"]');
    expect(generateCalls).toHaveLength(1);

    // 用户切到另一本书（store 换书；组件尚未卸载）
    const workB = { ...baseWork(), id: 'w-other', title: '另一本' };
    useWorkStore.setState({ work: workB, messages: [] });

    hold.release();
    await act(async () => {});
    expect(useWorkStore.getState().messages).toEqual([]); // A 的回合没写进 B
  });
});
