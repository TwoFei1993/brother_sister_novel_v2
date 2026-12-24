// 续写时模型重开了新章（新增段以章标题开头）：重开前的半章不能丢——留作另一支候选，并在章节上给出提示。
// 修复前只保留新章，已落库的前段正文从所有候选里消失，用户得不到任何提示。
import { expect, it } from 'vitest';
import { mkWork, mockUpstream, readMessages, runOrchestrate, seedWork } from './novel-fixture';

it('分段链第 2 段重开新章：第 1 段留作另一支候选，新章为当前版本并带提示', async () => {
  await seedWork(mkWork({ targetChapterWords: 5000 })); // parts=2
  mockUpstream([
    { sse: { text: '# 第1章 起\n第一段正文。', finish: 'length' } },
    { sse: { text: '# 第2章 另起\n第二章的内容。', finish: 'stop' } },
  ]);

  const result = await runOrchestrate({});

  const rows = await readMessages();
  expect(rows).toHaveLength(1);
  const swipes = rows[0]!.swipes;
  const active = swipes[rows[0]!.swipeId]!;
  expect(active.content).toContain('第二章的内容'); // 新章是当前版本
  expect(active.content).not.toContain('第一段正文');
  expect(swipes.some((v) => v.content.includes('第一段正文'))).toBe(true); // 修复前：被覆盖，从候选里消失
  expect(JSON.stringify(active.review)).toContain('重开');
  // 任务不再把它算作「完成 1 章」：章节留作草稿，结果里带上原因
  expect(result.done).toBe(0);
  expect(result.failed).toContain('已保留草稿并暂停');
  expect(result.failed).toContain('重开了新章');
  expect(result.messageIds).toEqual([rows[0]!.id]);
}, 30000);

it('正常的段间续写：不产生多余的候选', async () => {
  await seedWork(mkWork({ targetChapterWords: 5000 }));
  mockUpstream([
    { sse: { text: '# 第1章 起\n第一段正文。', finish: 'length' } },
    { sse: { text: '接着第一段往下写的内容。', finish: 'stop' } },
  ]);

  await runOrchestrate({});

  const rows = await readMessages();
  expect(rows[0]!.swipes).toHaveLength(1);
  expect(rows[0]!.content).toContain('第一段正文');
  expect(rows[0]!.content).toContain('接着第一段往下写的内容');
}, 30000);
