/**
 * 设置页渲染冒烟测试（jsdom + createRoot，无 testing-library 依赖，模式同 Bookshelf.test）
 * 覆盖：三分区导航 / 密钥通道卡片与"已配置"徽标 / TTS 地址展示 / 界面偏好占位
 * API 层（features/settings/api）模块级 mock，不触网。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

import MePage from '../../mobile/misc/MePage';
import { useSettingsStore } from '../../../stores/settings';
import { getConfig, getSecretsMask, testLlm } from '../api';
import type { SecretsMask } from '../types';
import SettingsPage from '../../../pages/SettingsPage';

vi.mock('../api', () => ({
  getSecretsMask: vi.fn(),
  putSecrets: vi.fn(),
  getConfig: vi.fn(),
  putConfig: vi.fn(),
  testLlm: vi.fn(),
  getHealth: vi.fn(),
}));

const maskMock = vi.mocked(getSecretsMask);
const configMock = vi.mocked(getConfig);

// React 19 act 环境声明（同 Bookshelf.test，暂就地声明）
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const containers: HTMLElement[] = [];

async function renderSettings(mobile = false): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  containers.push(container);
  await act(async () => {
    root.render(
      <MemoryRouter>
        {mobile ? <MePage /> : <SettingsPage />}
      </MemoryRouter>,
    );
  });
  return container;
}

/** 点击分区导航按钮（按可见文本查找） */
async function clickSection(container: HTMLElement, label: string): Promise<void> {
  const btn = [...container.querySelectorAll('button')].find((b) => b.textContent === label);
  expect(btn, `找不到分区按钮：${label}`).toBeDefined();
  await act(async () => {
    btn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

beforeEach(() => {
  useSettingsStore.setState({ modelsBySource: {}, llmPrefs: useSettingsStore.getInitialState().llmPrefs });
  maskMock.mockReset();
  configMock.mockReset();
  document.body.innerHTML = '';
});

afterEach(async () => {
  await act(async () => {
    for (const root of roots) root.unmount();
  });
  roots.length = 0;
  containers.length = 0;
  document.body.innerHTML = '';
});

describe('SettingsPage', () => {
  it('默认展示 LLM 接入：四通道卡片 + 已配置徽标', async () => {
    const mask: SecretsMask = { openai: true, gemini: false, claude: false, zhipu: false };
    maskMock.mockResolvedValue(mask);
    const container = await renderSettings();
    const text = container.textContent ?? '';
    expect(text).toContain('LLM 接入');
    expect(text).toContain('OpenAI 兼容');
    expect(text).toContain('Google Gemini');
    expect(text).toContain('Anthropic Claude');
    expect(text).toContain('已配置'); // 仅 openai 徽标
    expect(maskMock).toHaveBeenCalledTimes(2); // SecretsPanel + ImageProviderPanel（生图通道）各自拉掩码
    // 密码框与地址框数量 = 智谱固定官方地址（生图面板智谱 key 框仅在切到 zhipu 时渲染）
    expect(container.querySelectorAll('input[type="password"]').length).toBe(4);
    expect(container.querySelector('#apikey-zhipu')).toBeTruthy();
    const radio = container.querySelector<HTMLInputElement>('input[name="llm-source"][value="zhipu"]');
    expect(radio).toBeTruthy();
    await act(async () => radio!.click());
    expect(container.querySelector<HTMLInputElement>('#llm-model')?.value).toBe('glm-4-flash');
    expect(container.querySelectorAll('input[type="url"]').length).toBe(3);
    expect(text).toContain('生图通道'); // ImageProviderPanel 已挂载
  });

  it('手机端选智谱、探活当前模型、切回旧通道时保留原模型', async () => {
    maskMock.mockResolvedValue({ openai: false, gemini: false, claude: true, zhipu: true });
    vi.mocked(testLlm).mockResolvedValue({ ok: true });
    useSettingsStore.getState().setLlmPrefs({ source: 'claude', model: 'my-custom-model' });
    const container = await renderSettings(true);
    await act(async () => container.querySelector<HTMLInputElement>('input[value="zhipu"]')!.click());
    expect(container.querySelector<HTMLInputElement>('[data-testid="speed-model-input"]')?.value).toBe('glm-4-flash');
    await clickSection(container, '配置密钥与测试连接');
    const card = container.querySelector('#apikey-zhipu')!.parentElement!;
    await clickSection(card, '测试连接');
    expect(testLlm).toHaveBeenCalledWith('zhipu', 'glm-4-flash');
    await act(async () => container.querySelector<HTMLInputElement>('input[value="claude"]')!.click());
    expect(useSettingsStore.getState().llmPrefs.model).toBe('my-custom-model');
  });

  it('切到 TTS 分区：展示服务地址', async () => {
    maskMock.mockResolvedValue({ openai: false, gemini: false, claude: false, zhipu: false });
    configMock.mockResolvedValue({ ttsBaseUrl: 'https://tts.example.com' });
    const container = await renderSettings();
    await clickSection(container, 'TTS');
    const text = container.textContent ?? '';
    expect(text).toContain('TTS 听书服务');
    const input = container.querySelector<HTMLInputElement>('input[type="url"]');
    expect(input?.value).toBe('https://tts.example.com');
  });

  it('切到界面偏好分区：主题选择器（跟随作品 + 7 固定主题）', async () => {
    maskMock.mockResolvedValue({ openai: false, gemini: false, claude: false, zhipu: false });
    const container = await renderSettings();
    await clickSection(container, '界面偏好');
    const text = container.textContent ?? '';
    expect(text).toContain('界面主题');
    expect(text).toContain('跟随作品题材（默认）');
    expect(text).toContain('穿越重生');
    expect(text).toContain('星际科幻');
    expect(text).toContain('末世求生');
    expect(text).toContain('无限流');
    expect(text).toContain('玄幻修仙');
    expect(text).toContain('混合暗色');
    expect(text).toContain('商务白');
    expect(container.querySelector('[data-testid="theme-follow"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="theme-business"]')).not.toBeNull();
    expect(container.querySelectorAll('button[data-testid^="theme-"]').length).toBe(8);
  });

  it('切到旧站迁移分区：展示导出引导与上传入口（Task 31）', async () => {
    maskMock.mockResolvedValue({ openai: false, gemini: false, claude: false, zhipu: false });
    const container = await renderSettings();
    await clickSection(container, '旧站迁移');
    const text = container.textContent ?? '';
    expect(text).toContain('旧站数据迁移');
    expect(text).toContain('localStorage.getItem'); // 控制台导出命令
    expect(container.querySelector('input[type="file"]')).not.toBeNull();
  });
});
