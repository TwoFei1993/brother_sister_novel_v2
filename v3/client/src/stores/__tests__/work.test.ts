/**
 * workStore 测试：
 * - removeMessage（深度测试 D3：删除本章）：乐观移除 + DELETE 持久化成功回拉 stats / 失败按 createdAt 序回插原位 / 无作品守卫
 * - loadWork 请求序号守卫（F6）：快速切书时旧响应后到不得覆盖新书；removeMessage 的回拉/回插同理
 * API 层模块级 mock，不触网。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aiVersion, type Message } from '@shared/message';
import { defaultNovelSettings, type Work } from '@shared/work';

import { deleteMessage, getWork, listMessages,patchMessage,selectChapterVersion } from '../../api/works';
import { useWorkStore } from '../work';

vi.mock('../../api/works', () => ({
  deleteMessage: vi.fn(),
  getWork: vi.fn(),
  listMessages: vi.fn(),
  patchMessage: vi.fn(),
  selectChapterVersion:vi.fn(),
}));

const deleteMessageMock = vi.mocked(deleteMessage);
const getWorkMock = vi.mocked(getWork);
const listMessagesMock = vi.mocked(listMessages);

it('小说按版本 ID 采用服务端返回的完整候选列表',async()=>{
  const original=msg('same',1);
  original.chapter={index:1,title:'渡口'};
  const chosen=aiVersion('新正文','v2');
  original.swipes.push(chosen);
  const saved={...original,content:chosen.content,swipeId:2,swipes:[
    original.swipes[0]!,aiVersion('其他设备的版本','v3'),chosen,
  ]};
  useWorkStore.setState({work:fixtureWork(),messages:[original]});
  vi.mocked(selectChapterVersion).mockResolvedValueOnce(saved);
  await useWorkStore.getState().updateSwipe(original.id,1);
  expect(selectChapterVersion).toHaveBeenCalledWith('w1',original.id,{
    versionId:original.swipes[0]!.id,content:original.content,
    candidate:{versionId:chosen.id,content:chosen.content},
  });
  expect(useWorkStore.getState().messages[0]).toEqual(saved);
});

it.each(['本书新稿','切书同名章节','没有后续操作'])('切换版本失败只回滚本次仍展示的记录：%s',async scenario=>{
  const original=msg('same',1);
  original.swipes.push(aiVersion('润色版本','润色候选2'));
  useWorkStore.setState({work:fixtureWork(),messages:[original]});
  const delay=deferred<{ok:boolean}>();
  vi.mocked(patchMessage).mockReturnValueOnce(delay.promise);
  const task=useWorkStore.getState().updateSwipe('same',1);
  expect(useWorkStore.getState().messages[0]?.content).toBe('润色版本');
  const latest=msg('same',2);
  if(scenario!=='没有后续操作'){
    useWorkStore.setState({work:fixtureWork(scenario==='本书新稿'?'w1':'w2'),messages:[latest]});
  }
  delay.reject(new Error('模拟保存失败'));
  await task;
  expect(useWorkStore.getState().messages[0]).toBe(scenario==='没有后续操作'?original:latest);
});

function msg(id: string, createdAt: number): Message {
  const content = `${id} 正文`;
  return {
    id,
    role: 'assistant',
    name: '小说家',
    content,
    createdAt,
    swipes: [aiVersion(content, 'v1', createdAt)],
    swipeId: 0,
    extra: {},
  };
}

/** 最小合法 Work（defaultNovelSettings 兜底设定，强类型无绕过） */
function fixtureWork(id = 'w1'): Work {
  return {
    id,
    title: '测试作品',
    mode: 'novel',
    genre: 'hunhe',
    revision: 1,
    characterIds: [],
    worldbookIds: [],
    presetId: '',
    regexScriptIds: [],
    settings: { ...defaultNovelSettings },
    voiceMap: {},
    createdAt: 1,
    updatedAt: 1,
    stats: { messageCount: 3, chapterCount: 3, charCount: 100 },
  };
}

/** 手动放行的 deferred（模拟「请求在途、响应稍后才到」） */
function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  useWorkStore.setState({ work: fixtureWork(), messages: [msg('m1', 1), msg('m2', 2), msg('m3', 3)], hasMore: false });
});

describe('workStore.removeMessage（D3 删除本章）', () => {
  it('成功：乐观移除 + DELETE 持久化 + 回拉全量 Work 同步 stats，返回 true', async () => {
    const fresh = { ...fixtureWork(), revision: 2, stats: { messageCount: 2, chapterCount: 2, charCount: 80 } };
    getWorkMock.mockResolvedValue(fresh);
    deleteMessageMock.mockResolvedValue(undefined);

    const ok = await useWorkStore.getState().removeMessage('m2');

    expect(ok).toBe(true);
    expect(deleteMessageMock).toHaveBeenCalledWith('w1', 'm2');
    expect(useWorkStore.getState().messages.map((m) => m.id)).toEqual(['m1', 'm3']);
    expect(useWorkStore.getState().work?.stats?.chapterCount).toBe(2); // stats 快照已刷新
  });

  it('失败：DELETE 抛错 → 按 createdAt 序回插原位（不打乱消息流顺序），返回 false', async () => {
    deleteMessageMock.mockRejectedValue(new Error('网络中断'));

    const ok = await useWorkStore.getState().removeMessage('m2');

    expect(ok).toBe(false);
    expect(useWorkStore.getState().messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
  });

  it('无作品（work 未加载）直接 false，不发请求', async () => {
    useWorkStore.setState({ work: null });
    const ok = await useWorkStore.getState().removeMessage('m1');
    expect(ok).toBe(false);
    expect(deleteMessageMock).not.toHaveBeenCalled();
  });

  it('删除期间切书：回拉的旧书 Work 不覆盖新书', async () => {
    const d = deferred<Work>();
    deleteMessageMock.mockResolvedValue(undefined);
    getWorkMock.mockReturnValue(d.promise);
    const p = useWorkStore.getState().removeMessage('m2');
    // 期间用户打开另一本书
    useWorkStore.setState({ work: fixtureWork('w2'), messages: [msg('x1', 1)] });
    d.resolve({ ...fixtureWork('w1'), revision: 2 });
    await p;
    expect(useWorkStore.getState().work?.id).toBe('w2');
    expect(useWorkStore.getState().messages.map((m) => m.id)).toEqual(['x1']);
  });

  it('删除失败期间切书：不把旧书消息回插进新书', async () => {
    const d = deferred<void>();
    deleteMessageMock.mockReturnValue(d.promise);
    const p = useWorkStore.getState().removeMessage('m2');
    useWorkStore.setState({ work: fixtureWork('w2'), messages: [msg('x1', 1)] });
    d.reject(new Error('boom'));
    await p;
    expect(useWorkStore.getState().messages.map((m) => m.id)).toEqual(['x1']); // 没有 m2
  });
});

describe('workStore.loadWork 请求序号守卫（F6 快速切书）', () => {
  function pageOf(id: string): { messages: Message[]; hasMore: boolean } {
    return { messages: [msg(`${id}-m1`, 1)], hasMore: false };
  }

  it('先发 A 后发 B、A 的响应后到：store 仍是 B（作品与消息都是 B 的）', async () => {
    const a = deferred<Work>();
    const b = deferred<Work>();
    getWorkMock.mockImplementation((id) => (id === 'A' ? a.promise : b.promise));
    listMessagesMock.mockImplementation((id) => Promise.resolve(pageOf(id)));
    const pa = useWorkStore.getState().loadWork('A');
    const pb = useWorkStore.getState().loadWork('B');
    b.resolve(fixtureWork('B'));
    await pb;
    a.resolve(fixtureWork('A')); // 旧响应后到
    await pa;
    expect(useWorkStore.getState().work?.id).toBe('B');
    expect(useWorkStore.getState().messages.map((m) => m.id)).toEqual(['B-m1']);
    expect(useWorkStore.getState().loading).toBe(false);
  });

  it('A 的失败后到：不把 B 的成功覆盖成 loadError', async () => {
    const a = deferred<Work>();
    getWorkMock.mockImplementation((id) => (id === 'A' ? a.promise : Promise.resolve(fixtureWork('B'))));
    listMessagesMock.mockImplementation((id) => Promise.resolve(pageOf(id)));
    const pa = useWorkStore.getState().loadWork('A');
    void useWorkStore.getState().loadWork('B');
    a.reject(new Error('boom'));
    await pa;
    expect(useWorkStore.getState().work?.id).toBe('B');
    expect(useWorkStore.getState().loadError).toBe(false);
  });

  it('A 的 loadOlder 在途、切到 B 后 A 的翻页失败后到：不清掉 B 正在进行的 loadingOlder', async () => {
    const a = deferred<never>();
    const b = deferred<{ messages: Message[]; hasMore: boolean }>();
    listMessagesMock.mockImplementation((id) => (id === 'w1' ? a.promise : b.promise));
    useWorkStore.setState({ hasMore: true });
    const pa = useWorkStore.getState().loadOlder(); // A 书翻页在途
    expect(useWorkStore.getState().loadingOlder).toBe(true);
    // 切到 B，B 也开始向上翻页
    useWorkStore.setState({ work: fixtureWork('w2'), messages: [msg('x1', 1)], hasMore: true, loadingOlder: false });
    const pb = useWorkStore.getState().loadOlder();
    expect(useWorkStore.getState().loadingOlder).toBe(true);
    a.reject(new Error('boom')); // A 的失败后到
    await pa;
    expect(useWorkStore.getState().loadingOlder).toBe(true); // 修复前：被 A 的失败清成 false，B 可被重复触发
    b.resolve({ messages: [msg('x0', 0)], hasMore: false });
    await pb;
    expect(useWorkStore.getState().loadingOlder).toBe(false);
    expect(useWorkStore.getState().messages.map((m) => m.id)).toEqual(['x0', 'x1']);
  });

  it('加载中离开书页（reset）：在途响应回来不把书重新装进 store', async () => {
    const a = deferred<Work>();
    getWorkMock.mockReturnValue(a.promise);
    listMessagesMock.mockReturnValue(Promise.resolve(pageOf('A')));
    const pa = useWorkStore.getState().loadWork('A');
    useWorkStore.getState().reset();
    a.resolve(fixtureWork('A'));
    await pa;
    expect(useWorkStore.getState().work).toBeNull();
    expect(useWorkStore.getState().messages).toEqual([]);
  });
});

describe('workStore.upsertLocalFor（切书安全的入库：异步流程完成时仍是这本书才写）', () => {
  it('仍是这本书：与 upsertLocal 同语义（同 id 替换，新消息追加尾部），返回 true', () => {
    const renamed = { ...msg('m1', 1), content: '改名后' };
    expect(useWorkStore.getState().upsertLocalFor('w1', renamed)).toBe(true);
    expect(useWorkStore.getState().upsertLocalFor('w1', msg('m9', 9))).toBe(true);
    expect(useWorkStore.getState().messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm9']);
    expect(useWorkStore.getState().messages[0]!.content).toBe('改名后');
  });

  it('期间切了书：不写并返回 false——旧书的消息不被追加进新书（upsertLocal 找不到 id 会追加到末尾）', () => {
    useWorkStore.setState({ work: fixtureWork('w2'), messages: [msg('x1', 1)] });
    // A 书的异步流程（改名回滚 / 润色 / 上架同步…）此时才完成
    const written = useWorkStore.getState().upsertLocalFor('w1', { ...msg('m1', 1), content: 'A 书的迟到写入' });
    expect(written).toBe(false);
    expect(useWorkStore.getState().messages.map((m) => m.id)).toEqual(['x1']); // 修复前：直接调 upsertLocal → ['x1', 'm1']
  });
});
