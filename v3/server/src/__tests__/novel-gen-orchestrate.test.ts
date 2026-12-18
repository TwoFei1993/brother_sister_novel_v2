import { describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { readJson } from '../storage/store';
import { readWork, worksDir } from '../routes/works/works';
import { upsertMessageInternal } from '../routes/works/messages';
import { META_ONLY_PLACEHOLDER } from '@shared/engine/prompt/postprocess';
import { META_RETRY_SUFFIX, MAX_TRUNCATE_ROUNDS } from '@shared/hooks/novel-constants';
import { WID, PREFS, chapterMsg, seedWork, seedMessages, mkWork, readMessages, mockUpstream, makeProgressSink, runOrchestrate, calls } from './novel-fixture';

describe('单章链（generateChapter 移植语义）', () => {
  it('分段两段拼接：tw>SEGMENT_WORDS → parts=2，段间续写语义 + 同 id 幂等覆盖', async () => {
    await seedWork(mkWork({ targetChapterWords: 5000 })); // ceil(5000/2500)=2 段
    const part = (n: number) => Array.from({ length: 2400 }, (_, i) => String.fromCharCode(0x4e00 + i + n*2400)).join('') + '。';
    const firstPart = part(1);
    const lastPart = part(2);
    mockUpstream([
      { sse: { text: '# 第1章 夜雨\n'+firstPart, finish: 'length' } },
      { sse: { text: lastPart, finish: 'stop' } },
    ]);
    const { events } = makeProgressSink();
    const result = await runOrchestrate({ onProgress: (p) => events.push(p) });
    expect(result.done).toBe(1);
    expect(result.failed).toBeUndefined();
    expect(result.messageIds).toHaveLength(1);
    const rows = await readMessages();
    expect(rows).toHaveLength(1);
    // client 平价：第 2 段 finalize 的 title 兜底（续写指令首句）落在库行，内存还原不落库
    // （client SSE 通路同款行为——重放/重开分支才回写还原；挂账与 client 一并修复）
    expect(rows[0]?.chapter?.index).toBe(1);
    expect(rows[0]?.content).toBe(firstPart + lastPart); // 段拼接
    const phases = events.map((e) => e.phase);
    expect(phases).toContain('assembling');
    expect(phases).toContain('generating');
    expect(phases).toContain('continuing'); // 第 2 段续写轮
    expect(phases).toContain('saving');
    const saving = events.find((e) => e.phase === 'saving');
    expect(saving?.done).toBe(1);
    // 第 2 段请求携带续写要求块
    const second = calls[1] as { messages: Array<{ content: string }> };
    expect(second.messages.map((m) => m.content).join('\n')).toContain('续写要求');
  });

  it('截断自动续写上限 ≤4 轮：finish=length 连续触发也只补 4 轮', async () => {
    // 每轮新增片段 ≥8 字（<8 会被重放检测按空转轮回滚——isReplayedContinuation 空转阈值）
    mockUpstream([
      { sse: { text: '起点。', finish: 'length' } },
      { sse: { text: '一轮续写推进剧情发展。', finish: 'length' } },
      { sse: { text: '二轮续写继续向前推进。', finish: 'length' } },
      { sse: { text: '三轮续写冲突进一步升级。', finish: 'length' } },
      { sse: { text: '四轮续写走向本章收束。', finish: 'length' } },
      { sse: { text: '五轮不应发生新内容。', finish: 'length' } },
    ]);
    const result = await runOrchestrate({});
    expect(result.done).toBe(0);
    expect(result.failed).toContain('草稿');
    expect(vi.mocked(fetch).mock.calls.length).toBe(1 + MAX_TRUNCATE_ROUNDS); // 初次 + 4 轮
    const rows = await readMessages();
    expect(rows[0]?.content).toContain('四轮续写');
    expect(rows[0]?.content).not.toContain('五轮不应发生');
    expect(rows[0]?.extra?.truncatedSwipeId).toBe(0); // 末轮仍截断 → 版本级未写完标记
  });

  it('截断续写轮 tail 接线 continueRemaining：要求块字数行切「补写约 N 字后收束」（防膨胀激活）', async () => {
    // 首轮 5 字截断 → remaining = max(400, 2000−5) = 1995；续写轮要求块按剩余字数收束，
    // 不再「写约 targetWords−targetWords+1500 字」满额再写（章节逐轮膨胀的根因）
    mockUpstream([
      { sse: { text: '秋夜很长。', finish: 'length' } },
      { sse: { text: '续写补完剩余剧情后自然收尾。', finish: 'stop' } },
    ]);
    const result = await runOrchestrate({});
    expect(result.done).toBe(0);
    expect(result.failed).toContain('草稿');
    const second = calls[1] as { messages: Array<{ content: string }> };
    const joined = second.messages.map((m) => m.content).join('\n');
    expect(joined).toContain('补写约 1995 字'); // continueRemaining 进要求块（tail 接线，新文案「立即收束本章…不得超过」）
    expect(joined).toContain('本章总计约 2000 字'); // 收束口径锚定 targetWords
  });

  it('超出目标 40% 保留原文并暂停，不自动追加收尾', async () => {
    // 随机字符池伪自然文本（4-gram 全随机频次极低——不触发 collapse 检测的模板句式禁用）
    const pool = '山镇雨夜剑光影灯街石桥河林雾霜原野星光火把行囊马蹄泥路苔痕渡口柴门酒旗废塔荒祠井绳断崖';
    const genText = (n: number): string => {
      let out = '';
      while (out.length < n) {
        const len = 6 + Math.floor(Math.random() * 8);
        for (let i = 0; i < len; i++) out += pool[Math.floor(Math.random() * pool.length)];
        out += '。';
      }
      return out;
    };
    const longText = genText(10500);
    mockUpstream([{ sse: { text: longText, finish: 'stop' } }]);
    const result = await runOrchestrate({});
    expect(result.done).toBe(0);
    expect(result.failed).toContain('草稿');
    expect(calls).toHaveLength(1);
    const rows = await readMessages();
    const stored = rows[rows.length - 1]!;
    expect(stored.content).toBe(longText);
    expect(stored.chapter?.title).not.toContain('接着写完这一章');
    expect(stored.extra?.truncatedSwipeId).toBeUndefined();
    expect(result.messageIds.length).toBe(1);
  });

  it('meta 占位重试：首输出 META_ONLY_PLACEHOLDER → 后缀重试成功 + 同 id 幂等覆盖', async () => {
    await seedWork(mkWork({targetChapterWords:7}));
    mockUpstream([
      { sse: { text: META_ONLY_PLACEHOLDER, finish: 'stop' } },
      { sse: { text: '重试后的正文。', finish: 'stop' } },
    ]);
    const result = await runOrchestrate({});
    expect(result.done).toBe(1);
    const rows = await readMessages();
    expect(rows).toHaveLength(1); // 占位行被重试结果覆盖，不产生重复章节行
    expect(rows[0]?.content).toBe('重试后的正文。');
    // 重试请求携带 META_RETRY_SUFFIX 后缀，且预算提到 3 倍（openai 上游请求体为扁平结构）
    const retry = calls[1] as { messages: Array<{ content: string }>; max_tokens: number };
    const joined = retry.messages.map((m) => m.content).join('\n');
    expect(joined).toContain('系统重试指令');
    expect(joined).toContain(META_RETRY_SUFFIX.trim().slice(0, 20));
    // 新公式：tw=2000 → ceil(2500×0.75)=1875 < floor 2048 → floor 顶格 × scale 2（3→2 见 chapterChain meta 注释）
    expect(retry.max_tokens).toBe(2048 * 2);
  });

  it('重放检测回滚：续写轮从头复述前文 → 回滚为已写内容并停止', async () => {
    const full = '春'.repeat(50) + '。';
    mockUpstream([
      { sse: { text: `# 第1章 夜雨\n${full}`, finish: 'length' } },
      { sse: { text: full, finish: 'length' } }, // raw=initialBuffer+text → next=partial+partial 全文重放
    ]);
    const result = await runOrchestrate({});
    expect(result.done).toBe(0);
    expect(result.failed).toContain('草稿');
    const rows = await readMessages();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.content).toBe(full); // 回滚为已写内容（未吞入重放副本）
    expect(rows[0]?.chapter?.title).toBe('夜雨');
    expect(vi.mocked(fetch).mock.calls.length).toBe(2); // 回滚后链即停
  });

  it('书不存在 → failed 区分「作品已删除」', async () => {
    mockUpstream([]);
    const result = await runOrchestrate({ workId: 'w-gone-1' });
    expect(result.done).toBe(0);
    expect(result.failed).toContain('作品已删除');
  });
});

describe('swipe / continue / append / expand 模式', () => {
  it('swipe 模式：候选 append 进目标消息（旧候选保留）', async () => {
    await seedWork(mkWork({targetChapterWords:9}));
    const target = chapterMsg('m-t', 1, '旧版本正文。');
    target.directive = '写第一章';
    await seedMessages([target]);
    mockUpstream([{ sse: { text: '重写的新版本正文。', finish: 'stop' } }]);
    const result = await runOrchestrate({ mode: 'swipe', targetId: 'm-t' });
    expect(result).toEqual({ done: 1, messageIds: ['m-t'] });
    const rows = await readMessages();
    expect(rows[0]?.swipes).toHaveLength(2);
    expect(rows[0]?.swipeId).toBe(1);
    expect(rows[0]?.swipes[0]?.content).toBe('旧版本正文。');
    expect(rows[0]?.content).toBe('重写的新版本正文。');
  });

  it('swipe 候选满额 → 拒绝且不调用上游', async () => {
    const target = chapterMsg('m-t', 1, '旧正文。');
    target.swipes = Array.from({ length: 50 }, (_, i) => ({
      id: `sv-${i}`, name: `v${i}`, content: `v${i}`, origin: 'ai' as const, createdAt: 1,
    }));
    await seedMessages([target]);
    mockUpstream([]);
    const result = await runOrchestrate({ mode: 'swipe', targetId: 'm-t' });
    expect(result.done).toBe(0);
    expect(result.failed).toContain('候选已达上限');
    expect(vi.mocked(fetch).mock.calls.length).toBe(0);
  });

  it('continue 模式：partial 为基底 + 续写指令入库（上下文含半成品伪消息）', async () => {
    await seedWork(mkWork({targetChapterWords:20}));
    mockUpstream([{ sse: { text: '窗外的雨还没有停。', finish: 'stop' } }]);
    const result = await runOrchestrate({ mode: 'continue', partial: '夜里他翻来覆去睡不着，' });
    expect(result.done).toBe(1);
    const rows = await readMessages();
    expect(rows[0]?.content).toBe('夜里他翻来覆去睡不着，窗外的雨还没有停。');
    expect(rows[0]?.directive).toContain('接着写完这一章');
    const body = calls[0] as { messages: Array<{ content: string }> };
    expect(body.messages.map((m) => m.content).join('\n')).toContain('夜里他翻来覆去睡不着');
  });

  it('append 模式：旧文+新文拼接为候选版本（上下文含本章本体）', async () => {
    await seedWork(mkWork({targetChapterWords:13}));
    await seedMessages([chapterMsg('m-t', 1, '原章正文。')]);
    mockUpstream([{ sse: { text: '后续新剧情展开。', finish: 'stop' } }]);
    const result = await runOrchestrate({ mode: 'append', targetId: 'm-t' });
    expect(result.done).toBe(1);
    expect(result.messageIds).toEqual(['m-t']);
    const rows = await readMessages();
    expect(rows[0]?.content).toBe('原章正文。后续新剧情展开。'); // buffer 种子语义：旧文+新文
    expect(rows[0]?.swipes).toHaveLength(2);
    const body = calls[0] as { messages: Array<{ content: string }> };
    const joined = body.messages.map((m) => m.content).join('\n');
    expect(joined).toContain('续写要求'); // continuation 要求块
    expect(joined).toContain('原章正文。'); // 本章本体在上下文
  });

  it('expand 模式：扩写要求块 + 新候选为完整扩写稿', async () => {
    await seedMessages([chapterMsg('m-t', 1, '原章正文。')]);
    mockUpstream([{ sse: { text: '# 第1章 重题\n扩写后的完整正文。', finish: 'stop' } }]);
    const result = await runOrchestrate({ mode: 'expand', targetId: 'm-t' });
    expect(result.done).toBe(0);
    expect(result.failed).toContain('草稿');
    const rows = await readMessages();
    expect(rows[0]?.content).toBe('扩写后的完整正文。'); // expand 无 buffer 种子：候选=模型全文
    expect(rows[0]?.swipes).toHaveLength(2);
    const body = calls[0] as { messages: Array<{ content: string }> };
    const joined = body.messages.map((m) => m.content).join('\n');
    expect(joined).toContain('扩写要求');
    expect(joined).toContain('把本章加长扩写');
  });
});
