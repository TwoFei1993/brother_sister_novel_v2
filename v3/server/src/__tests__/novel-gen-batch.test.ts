import { describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { readJson } from '../storage/store';
import { readWork, worksDir } from '../routes/works/works';
import { upsertMessageInternal } from '../routes/works/messages';
import { META_ONLY_PLACEHOLDER } from '@shared/engine/prompt/postprocess';
import { META_RETRY_SUFFIX, MAX_TRUNCATE_ROUNDS } from '@shared/hooks/novel-constants';
import { WID, PREFS, chapterMsg, seedWork, seedMessages, mkWork, readMessages, mockUpstream, makeProgressSink, runOrchestrate, calls } from './novel-fixture';

describe('取消与失败语义（D6）', () => {
  it('cancel 段间生效：停链返回已 done，已入库段保留', async () => {
    await seedWork(mkWork({ targetChapterWords: 5000 })); // parts=2
    let cancelled = false;
    mockUpstream([{ sse: { text: '# 第1章 起\n第一段。', finish: 'length' } }], {
      onCall: (idx) => {
        if (idx === 0) cancelled = true; // 第 1 段完成后置位
      },
    });
    const result = await runOrchestrate({ isCancelled: () => cancelled });
    expect(result.done).toBe(0);
    expect(result.failed).toBeUndefined(); // 取消非失败
    expect(result.stopped).toBe('cancelled-or-timeout');
    const rows = await readMessages();
    expect(rows).toHaveLength(1); // 已入库段保留（D6）
    expect(rows[0]?.content).toContain('第一段。');
    // 已入库的半章 id 要带回：否则客户端同步视图时看不到它，下次提交又被
    // 「第 N 章尚未完成」挡住，不知道草稿从哪来（修复前 messageIds 为空）
    expect(result.messageIds).toEqual([rows[0]?.id]);
  });

  it('cancel 章间生效：第 1 章完成后停链，done=1', async () => {
    await seedWork(mkWork({targetChapterWords:6}));
    let cancelled = false;
    mockUpstream([{ sse: { text: '# 第1章 起\n第一章正文。', finish: 'stop' } }], {
      onCall: (idx) => {
        if (idx === 0) cancelled = true;
      },
    });
    const result = await runOrchestrate({ chapters: 2, isCancelled: () => cancelled });
    expect(result.done).toBe(1);
    expect(result.messageIds).toHaveLength(1);
    expect(await readMessages()).toHaveLength(1);
  });

  it('章失败不入库已入库保留：chapters=2 第 2 章上游持续 500 → 停链 failed', async () => {
    await seedWork(mkWork({targetChapterWords:9}));
    process.env.LLM_TASK_RETRY_DELAYS_MS = '5,5,5,5,5';
    mockUpstream([
      { sse: { text: '# 第1章 开端\n第一章正文写完了。', finish: 'stop' } },
      { status: 500 },
    ]);
    const result = await runOrchestrate({ chapters: 2 });
    expect(result.done).toBe(1);
    expect(result.failed).toContain('上游无有效输出');
    expect(result.messageIds).toHaveLength(1); // 仅第 1 章计入 result
    const rows = await readMessages();
    expect(rows[0]?.chapter?.index).toBe(1);
    expect(rows[0]?.content).toBe('第一章正文写完了。');
    // 无效请求不占下一章，恢复时仍从第二章起写。
    expect(rows).toHaveLength(1);
  });
});

describe('多章链与批次屏障', () => {
  it('chapters=2 + outline：第 2 章 wire 与入库 directive=OUTLINE_DIRECTIVE', async () => {
    mockUpstream([
      { sse: { text: '# 第1章 开端\n第一章正文。', finish: 'stop' } },
      { sse: { text: '# 第2章 发展\n第二章正文。', finish: 'stop' } },
    ]);
    await seedWork(mkWork({ targetChapterWords:6,chapterOutlines: [1,2].map(index => ({ index, title:index===1?'开端':'发展', plot:'剧情' })) }));
    const result = await runOrchestrate({ chapters: 2, outline: true, directive: '写兄妹第一章' });
    expect(result.done).toBe(2);
    expect(result.messageIds).toHaveLength(2);
    const rows = await readMessages();
    expect(rows.map((r) => r.chapter?.index)).toEqual([1, 2]);
    expect(rows[0]?.directive).toBe('写兄妹第一章');
    expect(rows[1]?.directive).toBe('按本章大纲写'); // OUTLINE_DIRECTIVE 入库
    const first = calls[0] as { messages: Array<{ content: string }> };
    const second = calls[1] as { messages: Array<{ content: string }> };
    expect(first.messages.map((m) => m.content).join('\n')).toContain('写兄妹第一章');
    expect(second.messages.map((m) => m.content).join('\n')).toContain('按本章大纲写');
    // 第 2 章上下文包含第 1 章正文（链式承接）
    expect(second.messages.map((m) => m.content).join('\n')).toContain('第一章正文。');
  });

  it('非 outline 多章链：第 2 章空指令自由发挥', async () => {
    await seedWork(mkWork({targetChapterWords:6}));
    mockUpstream([
      { sse: { text: '# 第1章 开端\n第一章正文。', finish: 'stop' } },
      { sse: { text: '# 第2章 发展\n第二章正文。', finish: 'stop' } },
    ]);
    const result = await runOrchestrate({ chapters: 2 });
    expect(result.done).toBe(2);
    expect((await readMessages())[1]?.directive).toBeUndefined(); // 空指令不入库 directive
  });
});

describe('润色 pass（polishModel）', () => {
  it('润色生效：第二模型全文润色 + 同 id 幂等覆盖 + polishing 进度', async () => {
    await seedWork(mkWork({targetChapterWords:12}));
    mockUpstream([
      { sse: { text: '# 第1章 题\n原稿正文，语言较为平淡。', finish: 'stop' } },
      { json: '润色正文，语言更细腻了。' },
    ]);
    const { events } = makeProgressSink();
    const result = await runOrchestrate({ prefs: { ...PREFS, polishModel: 'polisher-m' }, onProgress: (p) => events.push(p) });
    expect(result.done).toBe(1);
    const rows = await readMessages();
    expect(rows[0]?.content).toBe('原稿正文，语言较为平淡。');
    expect(rows[0]?.swipes[1]?.content).toBe('润色正文，语言更细腻了。'); // 候选待确认
    expect(events.some((e) => e.phase === 'polishing')).toBe(true);
    const polish = calls[1] as { stream?: boolean; model: string; messages: Array<{ role: string; content: string }> };
    expect(polish.stream).toBeFalsy(); // 非流式（openai 上游体省略 stream:false）
    expect(polish.model).toBe('polisher-m');
    expect(polish.messages[0]?.role).toBe('system');
    expect(polish.messages[0]?.content).toContain('资深小说编辑');
  });

  it('润色失败静默保留原稿（不阻塞返回）', async () => {
    await seedWork(mkWork({targetChapterWords:5}));
    mockUpstream([
      { sse: { text: '# 第1章 题\n原稿正文。', finish: 'stop' } },
      { status: 500 },
    ]);
    const result = await runOrchestrate({ prefs: { ...PREFS, polishModel: 'polisher-m' } });
    expect(result.done).toBe(1);
    expect((await readMessages())[0]?.content).toBe('原稿正文。');
  });

  it('meta/崩溃稿不润色（invalidReasonOf 拦截，白烧一次调用被避免）', async () => {
    mockUpstream([
      { sse: { text: META_ONLY_PLACEHOLDER, finish: 'stop' } },
      { sse: { text: META_ONLY_PLACEHOLDER, finish: 'stop' } }, // 后缀重试仍占位
    ]);
    const result = await runOrchestrate({ prefs: { ...PREFS, polishModel: 'polisher-m' } });
    expect(result.done).toBe(0);
    expect(result.failed).toBeTruthy();
    expect(vi.mocked(fetch).mock.calls.length).toBe(2); // 初次 + 后缀重试，无第三次润色调用
    expect(await readMessages()).toHaveLength(0); // 失败不写占位章，重试仍从本章开始
  });
});

describe('入库直调（upsertMessageInternal）', () => {
  it('同 id 幂等覆盖整行替换 + 新章追加 + stats 缓存同步', async () => {
    const base = chapterMsg('m-1', 1, '第一版。');
    await seedMessages([base]);
    const rev1 = await upsertMessageInternal(WID, { ...base, content: '修订版。' });
    expect(typeof rev1).toBe('number');
    let rows = await readMessages();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.content).toBe('修订版。');
    const rev2 = await upsertMessageInternal(WID, chapterMsg('m-2', 2, '第二章。'));
    expect(typeof rev2).toBe('number');
    rows = await readMessages();
    expect(rows).toHaveLength(2);
    const work = await readWork(WID);
    expect(work.stats?.chapterCount).toBe(2); // stats 缓存同步
    expect(work.stats?.charCount).toBeGreaterThan(0);
    const disk = await readJson<{ revision: number }>(join(worksDir(), WID, 'work.json'));
    expect(disk?.revision).toBe(work.revision); // stats 通道不动 revision（与 HTTP 通道一致）
  });
});
