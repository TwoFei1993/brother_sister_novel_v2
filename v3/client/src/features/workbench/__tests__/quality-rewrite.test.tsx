/**
 * 质量面板（QualityPanel「模型重写此段」）的重写提示词：rewritePrompt 只服务质量面板
 * （对白规则 + 段落约束 / 后文衔接）。选段浮层 SelectionTools 的「重写」走裸 selectionPrompt，
 * 是已入库的既有行为，不在此函数的服务范围内。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aiVersion, type Message } from '@shared/message';
import type { Policy } from '@shared/manuscript/policy';
import { defaultNovelSettings, type Work } from '@shared/work';

import { generateTextOnce } from '../../../api/llm';
import { selectionPrompt } from '../../../lib/selection-actions';
import { useSettingsStore } from '../../../stores/settings';
import { useWorkStore } from '../../../stores/work';

import { rewritePrompt } from '../review/quality-rewrite';
import QualityPanel from '../review/QualityPanel';

vi.mock('../../../api/llm', () => ({ generateTextOnce: vi.fn(async () => '重写后的段落。') }));

const genMock = vi.mocked(generateTextOnce);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LONG = '雨夜的城市里霓虹灯在湿漉漉的街面上碎成一片片光斑，林晚提着伞走过巷口脚步在积水边缘停了停。';
const NEXT = '她推开那扇门，屋里没有开灯。';

const policy: Policy = {
  review: '',
  memory: '',
  strict: false,
  limit: 0,
  style: '',
  people: [],
  voices: [{ name: '林晚', from: 1, tone: '冷静克制', habit: '', expression: '' }],
};

function work(): Work {
  return {
    id: 'w1',
    revision: 1,
    title: '一致测试',
    mode: 'novel',
    genre: 'hunhe',
    characterIds: [],
    worldbookIds: [],
    presetId: '',
    regexScriptIds: [],
    settings: { ...defaultNovelSettings, writingPolicy: policy },
    voiceMap: {},
    createdAt: 1,
    updatedAt: 1,
  };
}

function chapterMsg(content: string): Message {
  return {
    id: 'm1',
    role: 'assistant',
    name: '小说家',
    content,
    createdAt: 1,
    swipes: [aiVersion(content, 'v1', 1)],
    swipeId: 0,
    extra: {},
    chapter: { index: 1, title: '第一章' },
  };
}

const roots: Root[] = [];

async function render(ui: React.ReactElement): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(ui);
  });
  return container;
}

beforeEach(() => {
  genMock.mockClear();
  useSettingsStore.getState().setLlmPrefs({ source: 'openai', model: 'gpt-4o' });
  useWorkStore.setState({ work: work(), messages: [chapterMsg(`${LONG}\n${LONG}\n${NEXT}`)], hasMore: false });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => {
    for (const root of roots) root.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
  useWorkStore.setState({ work: null, messages: [] });
});

describe('质量面板 rewritePrompt', () => {
  it('有作品策略 → 附人物对白规则；有后文 → 附衔接约束；始终带段落约束', () => {
    const out = rewritePrompt({ selection: LONG, contextBefore: '前文', policy, chapterIndex: 1, contextAfter: NEXT });
    expect(out).toContain(selectionPrompt('rewrite', LONG, '前文'));
    expect(out).toContain('【人物对白】');
    expect(out).toContain('林晚');
    expect(out).toContain('避免重复前文。只返回本段，不输出下一段。后文仅供衔接：');
    expect(out).toContain(NEXT);
  });

  it('无策略无后文 → 裸 rewrite 提示 + 段落约束（不附对白规则）', () => {
    const out = rewritePrompt({ selection: LONG, contextBefore: '' });
    expect(out).toBe(`${selectionPrompt('rewrite', LONG, '')}\n避免重复前文。只返回本段，不输出下一段。`);
  });
});

describe('QualityPanel「模型重写此段」接线', () => {
  it('发出的提示词 = rewritePrompt(同输入)：对白规则与后文衔接生效', async () => {
    const c = await render(<QualityPanel chapter={chapterMsg(`${LONG}\n${LONG}\n${NEXT}`)} />);
    // 展开 details → Report 挂载 → 第 2 行（与第 1 行重复）出现「模型重写此段」
    const details = c.querySelector<HTMLDetailsElement>('details')!;
    await act(async () => {
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    const rewriteBtn = [...c.querySelectorAll('button')].find((b) => b.textContent?.includes('模型重写此段'))!;
    await act(async () => {
      rewriteBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(genMock).toHaveBeenCalledTimes(1);
    const sent = (genMock.mock.calls[0]![0] as { messages: { content: string }[] }).messages[0]!.content;
    const expected = rewritePrompt({ selection: LONG, contextBefore: LONG, policy, chapterIndex: 1, contextAfter: NEXT });
    expect(sent).toBe(expected);
    expect(sent).toContain('【人物对白】');
    expect(sent).toContain('后文仅供衔接：');
  });
});
