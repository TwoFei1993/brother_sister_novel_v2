/**
 * 手机端新建作品弹窗测试（用户反馈 2026-11-24：手机端新建小说看不到「写作风格 / 内容形态」下拉——
 * 此前只加在桌面端 NewWorkDialog）。验证两个下拉已渲染、选择结果随 settings 下发。
 * api/works 模块级 mock（listWorks / createWork），MemoryRouter 包裹。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiFetch } from '../../../api/client';
import { listCharacters, listPresets, listWorldbooks } from '../../../api/library';
import { createWork, listWorks, presetPickPreview } from '../../../api/works';
import { attributeAssets } from '../../misc/wizard/importAll';
import { GENRE_OPTIONS } from '../../bookshelf/genres';

import MobileBookshelf from '../create/MobileBookshelf';

vi.mock('../../../api/library', () => ({
  listCharacters: vi.fn(async () => []),
  listWorldbooks: vi.fn(async () => []),
  listPresets: vi.fn(),
}));
vi.mock('../../../api/client', () => ({ apiFetch: vi.fn() }));
vi.mock('../../../api/works', () => ({
  createWork: vi.fn(),
  deleteWork: vi.fn(),
  getWork: vi.fn(),
  listWorks: vi.fn(),
  updateWork: vi.fn(),
  presetPickPreview: vi.fn(),
}));
vi.mock('../../../features/misc/wizard/importAll', () => ({ attributeAssets: vi.fn() }));

const createWorkMock = vi.mocked(createWork);
const attributeAssetsMock = vi.mocked(attributeAssets);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

async function mountShelf(): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <MobileBookshelf />
      </MemoryRouter>,
    );
  });
  return container;
}

async function click(el: Element | null, what = 'element'): Promise<void> {
  if (!el) throw new Error(`missing ${what}`);
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/** 受控 select：原生 value setter 绕过 tracker 后派发 change（React onChange） */
async function selectEl(select: HTMLSelectElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function selectOption(container: HTMLElement, testid: string, value: string): Promise<void> {
  const select = container.querySelector<HTMLSelectElement>(`[data-testid="${testid}"]`);
  if (!select) throw new Error(`missing select ${testid}`);
  await selectEl(select, value);
}

/** 绑定资源区（与桌面端共用 BindingSelector）按下拉左侧的标签定位：角色卡 / 世界书 / 预设 */
function bindingSelect(container: HTMLElement, label: string): HTMLSelectElement {
  const span = [...container.querySelectorAll<HTMLSpanElement>('fieldset label > span')].find((s) =>
    s.textContent?.trim().startsWith(label),
  );
  const select = span?.parentElement?.querySelector<HTMLSelectElement>('select');
  if (!select) throw new Error(`missing binding select ${label}`);
  return select;
}

async function fillTitle(container: HTMLElement, value: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('[data-testid="new-work-title"]');
  if (!input) throw new Error('missing title input');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function openNovelDialog(): Promise<HTMLElement> {
  const container = await mountShelf();
  await click(container.querySelector('[data-testid="new-work-btn"]'), '新建入口');
  return container;
}

async function submit(container: HTMLElement): Promise<void> {
  await click(container.querySelector('[data-testid="new-work-submit"]'), '提交按钮');
}

beforeEach(() => {
  vi.mocked(listWorks).mockReset().mockResolvedValue([]);
  vi.mocked(listPresets).mockReset().mockResolvedValue([]);
  vi.mocked(apiFetch).mockReset().mockRejectedValue(new Error('测试里没有这个请求'));
  vi.mocked(presetPickPreview).mockReset().mockRejectedValue(new Error('测试里没有这个请求'));
  createWorkMock.mockReset().mockResolvedValue({ id: 'new-work-1' } as never);
  attributeAssetsMock.mockReset();
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(async () => {
  await act(async () => {
    for (const root of roots) root.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
});

describe('手机端新建作品：写作风格与内容形态', () => {
  it('小说模式弹窗渲染「写作风格」「内容形态」两个下拉，选项与共享枚举一致', async () => {
    const container = await openNovelDialog();
    const style = container.querySelector<HTMLSelectElement>('[data-testid="new-work-style"]');
    const format = container.querySelector<HTMLSelectElement>('[data-testid="new-work-format"]');
    expect(style).not.toBeNull();
    expect(format).not.toBeNull();
    expect([...style!.options].map((o) => o.value)).toEqual(['default', 'qidian', 'jjwxc', 'fanqie', 'custom']);
    expect([...format!.options].map((o) => o.value)).toContain('script_hongguo');
    expect([...format!.options].map((o) => o.textContent)).toContain('红果短剧剧本');
  });

  it('选风格与形态后提交 → 随 settings 下发，题材与顶层一致', async () => {
    const container = await openNovelDialog();
    await selectOption(container, 'new-work-style', 'fanqie'); // 番茄·快节奏
    await selectOption(container, 'new-work-format', 'script_hongguo');
    await fillTitle(container, '手机端测试书');
    await submit(container);
    expect(createWorkMock).toHaveBeenCalledTimes(1);
    const input = createWorkMock.mock.calls[0]![0];
    expect(input.settings?.writingStyle).toBe('fanqie');
    expect(input.settings?.format).toBe('script_hongguo');
    expect(input.settings?.targetChapterWords).toBe(500);
    expect(input.settings?.genre).toBe(input.genre); // 此前手机端不传 settings，题材恒为默认「穿越」
    expect(input.mode).toBe('novel');
  });

  it('不改默认值直接提交 → 经典网文 + 默认网文长篇', async () => {
    const container = await openNovelDialog();
    await fillTitle(container, '默认值测试书');
    await submit(container);
    const input = createWorkMock.mock.calls[0]![0];
    expect(input.settings?.writingStyle).toBe('default');
    expect(input.settings?.format).toBe('default');
    expect(input.settings?.targetChapterWords).toBe(4000);
  });

  it('选「红果短剧剧本」后显示体量提示', async () => {
    const container = await openNovelDialog();
    await selectOption(container, 'new-work-format', 'script_hongguo');
    const hint = container.querySelector('[data-testid="new-work-format-hint"]');
    expect(hint?.textContent).toContain('每章约 500 字');
    expect(hint?.textContent).toContain('80');
  });

  it('短剧模式不显示这两个下拉（短剧走独立流程）', async () => {
    const container = await openNovelDialog();
    await click(container.querySelector('[data-testid="new-work-mode-duanju"]'), '短剧模式');
    expect(container.querySelector('[data-testid="new-work-style"]')).toBeNull();
    expect(container.querySelector('[data-testid="new-work-format"]')).toBeNull();
  });

  it('主预设下拉（2026-11-26：手机端建书此前不带主预设）：默认不绑定，选了随 createWork 下发', async () => {
    vi.mocked(listPresets).mockResolvedValue([{ id: 'p1', name: 'Sudachi' }]);
    const container = await openNovelDialog();
    await act(async () => {
      await Promise.resolve(); // 等预设列表加载
    });
    const preset = bindingSelect(container, '预设');
    expect([...preset.options].map((o) => o.textContent)).toEqual(['不绑定', 'Sudachi']);
    await fillTitle(container, '不绑定的书');
    await submit(container);
    expect(createWorkMock.mock.calls[0]![0].presetId).toBe('');
    await click(container.querySelector('[data-testid="new-work-btn"]'), '新建入口');
    await selectEl(bindingSelect(container, '预设'), 'p1');
    await fillTitle(container, '绑定预设的书');
    await submit(container);
    expect(createWorkMock.mock.calls[1]![0].presetId).toBe('p1');
  });
});

describe('手机端新建作品：故事基调与预设条目（2026-11-26 用户反馈：创建时就要能选，且真实挂预设）', () => {
  /** 点一枚基调芯片（关闭时点上 / 开着时点关） */
  async function toggleTone(container: HTMLElement, tone: string): Promise<void> {
    await click(container.querySelector(`[data-testid="new-work-tone-${tone}"]`), `基调芯片 ${tone}`);
  }

  it('基调芯片：默认含「热血爽文」；关掉它、点上「温情治愈」、填自定义 → 随 settings 下发', async () => {
    const container = await openNovelDialog();
    expect(container.querySelector('[data-testid="new-work-tones"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="new-work-tone-热血爽文"]')?.getAttribute('aria-pressed')).toBe('true');
    await toggleTone(container, '热血爽文');
    await toggleTone(container, '温情治愈');
    const custom = container.querySelector<HTMLInputElement>('[data-testid="new-work-custom-tone"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(custom!, '轻松欢快');
      custom!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await fillTitle(container, '基调测试书');
    await submit(container);
    const settings = createWorkMock.mock.calls[0]![0].settings!;
    expect(settings.storyTones).toEqual(['温情治愈']);
    expect(settings.customStoryTone).toBe('轻松欢快');
  });

  it('绑定主预设：预设的文风 / 情感基调条目出现，勾选随 settings.presetPromptOverrides 下发', async () => {
    vi.mocked(listPresets).mockResolvedValue([{ id: 'p1', name: 'Sudachi' }]);
    vi.mocked(apiFetch).mockResolvedValue({
      id: 'p1',
      name: 'Sudachi',
      raw: {
        prompts: [
          { identifier: 'g-style', name: '—\\文风设定', content: '' },
          { identifier: 'style-a', name: '轻盈日常', content: 'a' },
          { identifier: 'style-b', name: '厚重史诗', content: 'b' },
          { identifier: 'g-tone', name: '—\\情感基调', content: '' },
          { identifier: 'tone-happy', name: '欢快开心', content: '' },
          { identifier: 'tone-gloomy', name: '压抑', content: '' },
        ],
        prompt_order: [
          {
            order: [
              { identifier: 'g-style', enabled: true },
              { identifier: 'style-a', enabled: true },
              { identifier: 'style-b', enabled: false },
              { identifier: 'g-tone', enabled: true },
              { identifier: 'tone-happy', enabled: false },
              { identifier: 'tone-gloomy', enabled: false },
            ],
          },
        ],
      },
    } as never);
    const container = await openNovelDialog();
    await act(async () => {
      await Promise.resolve();
    });
    await selectEl(bindingSelect(container, '预设'), 'p1');
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="new-work-preset-groups"]')).not.toBeNull();
    // 预设默认：文风 A 开、B 关；基调全关。点开基调「欢快开心」，文风换成「厚重史诗」（单选：B 开则 A 关）
    expect(container.querySelector('[data-testid="new-work-preset-style-style-a"]')?.getAttribute('aria-pressed')).toBe('true');
    await click(container.querySelector('[data-testid="new-work-preset-tone-tone-happy"]'), '基调条目');
    await click(container.querySelector('[data-testid="new-work-preset-style-style-b"]'), '文风条目');
    await fillTitle(container, '预设条目测试书');
    await submit(container);
    const input = createWorkMock.mock.calls[0]![0];
    expect(input.presetId).toBe('p1');
    expect(input.settings!.presetPromptOverrides).toEqual({ 'tone-happy': true, 'style-b': true, 'style-a': false });
  });

  it('短剧模式目标集数默认 1（用户反馈：默认出 1 集就行）', async () => {
    const container = await openNovelDialog();
    await click(container.querySelector('[data-testid="new-work-mode-duanju"]'), '短剧模式');
    const episodes = container.querySelector<HTMLInputElement>('input[type="number"]');
    expect(episodes!.value).toBe('1');
    await fillTitle(container, '短剧默认集数');
    await submit(container);
    expect(createWorkMock.mock.calls[0]![0].duanju!.targetEpisodes).toBe(1);
  });
});

describe('手机端新建作品：题材与桌面端共用 GENRE_OPTIONS（此前手机端硬编码 6 种，少「同人衍生」「自定义」）', () => {
  it('题材按钮的 value / 文案与桌面端 GENRE_OPTIONS 逐项一致，默认仍选中玄幻修仙', async () => {
    const container = await openNovelDialog();
    const group = container.querySelector('[data-testid="new-work-genres"]');
    expect(group).not.toBeNull();
    const buttons = [...group!.querySelectorAll<HTMLButtonElement>('button')];
    expect(buttons.map((b) => b.dataset.testid?.replace('new-work-genre-', ''))).toEqual(GENRE_OPTIONS.map((g) => g.value));
    expect(buttons.map((b) => b.textContent)).toEqual(GENRE_OPTIONS.map((g) => g.label));
    expect(container.querySelector('[data-testid="new-work-genre-xuanhuan"]')?.className).toContain('accent');
  });

  it('选「同人衍生」提交 → 顶层 genre 与 settings.genre 同为 fanfic', async () => {
    const container = await openNovelDialog();
    await click(container.querySelector('[data-testid="new-work-genre-fanfic"]'), '同人衍生');
    await fillTitle(container, '同人测试书');
    await submit(container);
    const input = createWorkMock.mock.calls[0]![0];
    expect(input.genre).toBe('fanfic');
    expect(input.settings?.genre).toBe('fanfic');
  });
});

describe('手机端新建作品：同人衍生的原著信息（与桌面端共用 FandomFields）', () => {
  /** 受控 input / textarea：原生 value setter 绕过 tracker 后派发 input（React onChange） */
  async function typeInto(el: HTMLElement, value: string): Promise<void> {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
    await act(async () => {
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  it('默认不显示；选「同人衍生」后出现原著名称 / 衍生类型 / 同人要点，填写后随 settings 下发', async () => {
    const container = await openNovelDialog();
    expect(container.querySelector('[data-testid="new-work-fanfic"]')).toBeNull(); // 非同人题材不显示
    await click(container.querySelector('[data-testid="new-work-genre-fanfic"]'), '同人衍生');
    const source = container.querySelector<HTMLInputElement>('[data-testid="new-work-fandom-source"]');
    expect(source).not.toBeNull(); // 修复前：手机端建书没有这三个字段
    await typeInto(source!, '某动漫');
    await selectOption(container, 'new-work-fandom-type', 'continue');
    const notes = container.querySelector<HTMLTextAreaElement>('[data-testid="new-work-fandom-notes"]');
    expect(notes).not.toBeNull();
    await typeInto(notes!, '主角不 OOC；时间线承接原作第二季后');
    await fillTitle(container, '同人信息测试书');
    await submit(container);
    const settings = createWorkMock.mock.calls[0]![0].settings!;
    expect(settings.fandomSource).toBe('某动漫');
    expect(settings.fandomType).toBe('continue');
    expect(settings.fandomNotes).toBe('主角不 OOC；时间线承接原作第二季后');
  });

  it('选了同人衍生再换回别的题材：同人区块收起，提交不带同人字段', async () => {
    const container = await openNovelDialog();
    await click(container.querySelector('[data-testid="new-work-genre-fanfic"]'), '同人衍生');
    expect(container.querySelector('[data-testid="new-work-fanfic"]')).not.toBeNull();
    await click(container.querySelector('[data-testid="new-work-genre-xuanhuan"]'), '玄幻修仙');
    expect(container.querySelector('[data-testid="new-work-fanfic"]')).toBeNull();
    await fillTitle(container, '换回玄幻');
    await submit(container);
    const settings = createWorkMock.mock.calls[0]![0].settings!;
    expect(settings.fandomSource).toBeUndefined();
  });
});

describe('手机端新建作品：绑定角色卡 / 世界书（与桌面端共用 BindingSelector）', () => {
  it('资产列表进两个下拉；选中后随 createWork 下发，并像桌面端一样补写素材归属', async () => {
    vi.mocked(listCharacters).mockResolvedValue([{ id: 'c1', name: '沈清晏' }]);
    vi.mocked(listWorldbooks).mockResolvedValue([{ id: 'wb1', name: '九州世界观' }]);
    const container = await openNovelDialog();
    await act(async () => {
      await Promise.resolve(); // 等资产列表加载
    });
    const characters = bindingSelect(container, '角色卡');
    const worldbooks = bindingSelect(container, '世界书');
    expect([...characters.options].map((o) => o.textContent)).toEqual(['添加…', '沈清晏']);
    expect([...worldbooks.options].map((o) => o.textContent)).toEqual(['添加…', '九州世界观']);
    await selectEl(characters, 'c1');
    await selectEl(worldbooks, 'wb1');
    await fillTitle(container, '绑定测试书');
    await submit(container);
    const input = createWorkMock.mock.calls[0]![0];
    expect(input.characterIds).toEqual(['c1']);
    expect(input.worldbookIds).toEqual(['wb1']);
    expect(attributeAssetsMock).toHaveBeenCalledWith('new-work-1', { characterIds: ['c1'], worldbookIds: ['wb1'] });
  });

  it('资产列表拉取失败：降级为空下拉，不阻塞建书', async () => {
    vi.mocked(listCharacters).mockRejectedValue(new Error('网络错误'));
    const container = await openNovelDialog();
    await act(async () => {
      await Promise.resolve();
    });
    expect([...bindingSelect(container, '角色卡').options].map((o) => o.textContent)).toEqual(['添加…']);
    expect(container.textContent).toContain('资源列表加载失败');
    await fillTitle(container, '降级建书');
    await submit(container);
    expect(createWorkMock).toHaveBeenCalledTimes(1);
    expect(attributeAssetsMock).toHaveBeenCalledWith('new-work-1', { characterIds: [], worldbookIds: [] });
  });

  it('短剧模式不显示绑定区，建书后不补写素材归属（短剧不消费绑定，与桌面端一致）', async () => {
    const container = await openNovelDialog();
    await click(container.querySelector('[data-testid="new-work-mode-duanju"]'), '短剧模式');
    expect(container.querySelector('fieldset')).toBeNull();
    await fillTitle(container, '短剧不绑定');
    await submit(container);
    expect(createWorkMock.mock.calls[0]![0].characterIds).toBeUndefined();
    expect(attributeAssetsMock).not.toHaveBeenCalled();
  });
});

it('管理模式勾选小说后可打开共用批量弹窗', async () => {
  vi.mocked(listWorks).mockResolvedValue([{ id: 'w1', title: '测试小说', genre: 'chuanyue', mode: 'novel', updatedAt: 1 }]);
  const c = await mountShelf();
  const find = (text: string) => Array.from(c.querySelectorAll('button')).find(b => b.textContent?.includes(text)) ?? null;
  await click(find('管理'), '管理');
  await click(find('测试小说'), '封面');
  await click(find('批量生成'), '批量生成');
  expect(c.querySelector('[data-testid="batch-probe"]')).toBeTruthy();
});
