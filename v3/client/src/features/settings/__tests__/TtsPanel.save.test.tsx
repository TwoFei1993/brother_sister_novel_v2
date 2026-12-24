/**
 * TTS 面板：
 * - 清空地址后保存要提交空串（服务端按顶层键合并，缺省的键会被当成「保留原值」——
 *   提交 undefined 会让「清空」显示成功而地址没变）
 * - 健康检查的 fail（服务器配置文件损坏）有对应的人话提示
 * API 层模块级 mock，不触网；写法同 SettingsPage.test（jsdom + createRoot + act）。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSettingsStore } from '../../../stores/settings';
import { getConfig, getHealth, putConfig } from '../api';
import TtsPanel from '../TtsPanel';

vi.mock('../api', () => ({
  getConfig: vi.fn(),
  putConfig: vi.fn(),
  getHealth: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

async function renderPanel(): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(<TtsPanel />);
  });
  return container;
}

/** 受控输入赋值：走原生 setter 再派发 input 事件，React 才会更新 state */
async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function click(container: HTMLElement, label: string): Promise<void> {
  const btn = [...container.querySelectorAll('button')].find((b) => b.textContent === label);
  expect(btn, `找不到按钮：${label}`).toBeDefined();
  await act(async () => {
    btn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

const urlInput = (container: HTMLElement): HTMLInputElement =>
  container.querySelector<HTMLInputElement>('input[type="url"]')!;

beforeEach(() => {
  useSettingsStore.setState({ config: useSettingsStore.getInitialState().config });
  vi.mocked(getConfig).mockReset();
  vi.mocked(putConfig).mockReset();
  vi.mocked(getHealth).mockReset();
  document.body.innerHTML = '';
});

afterEach(async () => {
  await act(async () => {
    for (const root of roots) root.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
});

describe('TtsPanel 保存', () => {
  it('清空地址后保存：提交空串，globalVariables 原样带回，store 同步为空地址', async () => {
    vi.mocked(getConfig).mockResolvedValue({ ttsBaseUrl: 'https://tts.example.com', globalVariables: { a: '1' } });
    vi.mocked(putConfig).mockResolvedValue({ ok: true });
    const container = await renderPanel();
    expect(urlInput(container).value).toBe('https://tts.example.com');

    await typeInto(urlInput(container), '');
    await click(container, '保存');

    expect(putConfig).toHaveBeenCalledTimes(1);
    expect(vi.mocked(putConfig).mock.calls[0]?.[0]).toEqual({ ttsBaseUrl: '', globalVariables: { a: '1' } });
    expect(useSettingsStore.getState().config?.ttsBaseUrl).toBe('');
    expect(container.textContent).toContain('已保存');
  });

  it('改成新地址后保存：提交新地址', async () => {
    vi.mocked(getConfig).mockResolvedValue({ ttsBaseUrl: 'https://old.example.com' });
    vi.mocked(putConfig).mockResolvedValue({ ok: true });
    const container = await renderPanel();

    await typeInto(urlInput(container), 'https://new.example.com/');
    await click(container, '保存');

    expect(vi.mocked(putConfig).mock.calls[0]?.[0]).toEqual({ ttsBaseUrl: 'https://new.example.com/' });
  });
});

describe('TtsPanel 测试连通', () => {
  it('健康检查返回 fail（配置文件损坏）→ 显示对应提示，不崩', async () => {
    vi.mocked(getConfig).mockResolvedValue({});
    vi.mocked(getHealth).mockResolvedValue({ storage: 'ok', tts: 'fail', llm: 'fail' });
    const container = await renderPanel();

    await click(container, '测试连通');

    expect(container.textContent).toContain('配置文件已损坏');
  });

  it('连通与未设置两种状态的提示照常', async () => {
    const mask = { openai: false, gemini: false, claude: false, zhipu: false };
    vi.mocked(getConfig).mockResolvedValue({});
    vi.mocked(getHealth).mockResolvedValue({ storage: 'ok', tts: 'ok', llm: mask });
    const container = await renderPanel();
    await click(container, '测试连通');
    expect(container.textContent).toContain('TTS 服务连通正常');

    vi.mocked(getHealth).mockResolvedValue({ storage: 'ok', tts: 'unset', llm: mask });
    await click(container, '测试连通');
    expect(container.textContent).toContain('未设置 TTS 地址');
  });
});
