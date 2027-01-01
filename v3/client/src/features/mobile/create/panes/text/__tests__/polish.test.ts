/**
 * 手机端整章润色（polishChapterText）回归（F7）：
 * 润色耗时数十秒，期间用户可能返回书架打开另一本书——润色结果只入库到原书，不得混进当前书的列表。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aiVersion, type Message } from '@shared/message';
import { defaultNovelSettings, type Work } from '@shared/work';

import { generateTextOnce } from '../../../../../../api/llm';
import { savePolishCandidate } from '../../../../../../api/works';
import {polishCandidate,polishIndex} from '@shared/hooks/novel-review';
import {MAX_SWIPES} from '@shared/hooks/generation-flow/message-versions';
import { useWorkStore } from '../../../../../../stores/work';

import { polishChapterText } from '../polish';

vi.mock('../../../../../../api/llm', () => ({ generateTextOnce: vi.fn() }));
vi.mock('../../../../../../api/works', () => ({ savePolishCandidate: vi.fn() }));

const genMock = vi.mocked(generateTextOnce);
const saveMock = vi.mocked(savePolishCandidate);

function work(id: string): Work {
  return {
    id,
    revision: 1,
    title: '润色测试',
    mode: 'novel',
    genre: 'hunhe',
    characterIds: [],
    worldbookIds: [],
    presetId: '',
    regexScriptIds: [],
    settings: defaultNovelSettings,
    voiceMap: {},
    createdAt: 1,
    updatedAt: 1,
  };
}

const ORIGINAL = '雨夜的城市里，霓虹灯在湿漉漉的街面上碎成一片片光斑。林晚提着伞走过巷口，脚步在积水边缘停了停，回头看了一眼那扇还亮着灯的窗。';
const POLISHED = '雨夜的城市中，霓虹灯光在湿漉漉的街面上碎成点点光斑。林晚撑着伞走过巷口，脚步在积水边缘停了停，回头望了一眼那扇还亮着灯的窗。';

function chapter(): Message {
  return {
    id: 'm1',
    role: 'assistant',
    name: '小说家',
    content: ORIGINAL,
    createdAt: 1,
    swipes: [aiVersion(ORIGINAL, 'v1', 1)],
    swipeId: 0,
    extra: {},
    chapter: { index: 1, title: '第一章' },
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.clearAllMocks();
  saveMock.mockResolvedValue(polishCandidate(chapter(),POLISHED));
});

describe('polishChapterText（F7 切书守卫）', () => {
  it('仍在本书：润色结果入库并同步进当前 store', async () => {
    genMock.mockResolvedValue(POLISHED);
    const current=chapter();
    useWorkStore.setState({ work: work('w1'), messages: [current] });
    saveMock.mockResolvedValueOnce(polishCandidate(current,POLISHED));
    const updated = await polishChapterText(work('w1'), current);
    expect(saveMock).toHaveBeenCalledWith('w1','m1',{versionId:current.swipes[0]!.id,content:ORIGINAL,draft:POLISHED});
    expect(polishIndex(updated)).toBe(1);
    expect(polishIndex({...updated,swipeId:1})).toBe(-1);
    expect(useWorkStore.getState().messages.map((m) => m.id)).toEqual(['m1']);
    expect(useWorkStore.getState().messages[0]!.swipes.at(-1)?.content).toBe(POLISHED);
  });

  it('润色期间切到另一本书：结果仍入库到原书，但不进当前书的 store', async () => {
    const d = deferred<string>();
    genMock.mockReturnValue(d.promise);
    useWorkStore.setState({ work: work('w1'), messages: [chapter()] });
    const p = polishChapterText(work('w1'), chapter());
    // 期间返回书架打开了 w2
    useWorkStore.setState({ work: work('w2'), messages: [] });
    d.resolve(POLISHED);
    await p;
    expect(saveMock).toHaveBeenCalledTimes(1); // 入库到原书不丢
    expect(useWorkStore.getState().messages).toEqual([]); // w2 的列表里没混入 w1 的润色稿
  });
  it('回包期间同一本书已切换版本，保留最新列表',async()=>{
    const current=chapter();
    const newest=chapter();
    const d=deferred<Message>();
    saveMock.mockReturnValueOnce(d.promise);
    genMock.mockResolvedValue(POLISHED);
    useWorkStore.setState({work:work('w1'),messages:[current]});
    const result=polishChapterText(work('w1'),current);
    await vi.waitFor(()=>expect(saveMock).toHaveBeenCalledOnce());
    useWorkStore.setState({messages:[newest]});
    d.resolve(polishCandidate(current,POLISHED));
    await expect(result).rejects.toThrow('候选已保存');
    expect(useWorkStore.getState().messages[0]).toBe(newest);
  });
  it('候选满额时不发送模型请求',async()=>{
    const current=chapter();
    current.swipes=Array.from({length:MAX_SWIPES},()=>current.swipes[0]!);
    await expect(polishChapterText(work('w1'),current)).rejects.toThrow('上限');
    expect(genMock).not.toHaveBeenCalled();
  });
});
