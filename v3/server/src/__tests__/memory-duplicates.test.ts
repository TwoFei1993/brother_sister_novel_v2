// 同一章号有两条消息（导入 / 异常）时，记忆抽取按最后一条比对正文。
// 修复前拿第一条比对，永远对不上，抽取被静默跳过（严格模式下连续两次就停链）。
import { expect, it } from 'vitest';
import { calls, chapterMsg, mockUpstream, PREFS, seedMessages, WID } from './novel-fixture';
import { extractAndStoreMemoryServer } from '../services/novel-gen/finalize';
import { readWork } from '../routes/works/works';

const text = '渡口标记【1】' + Array.from({ length: 1890 }, (_, i) => String.fromCharCode(0x4e00 + i)).join('') + '。';

it('同一章号有两条消息：按最后一条比对正文，抽取照常进行', async () => {
  await seedMessages([chapterMsg('old', 1, '被替换掉的旧稿'), chapterMsg('new', 1, text)]);
  mockUpstream([{ json: JSON.stringify({ characterState: '新状态', event: '事件', foreshadows: [] }) }]);

  await extractAndStoreMemoryServer(WID, text, 1, PREFS);

  expect(calls).toHaveLength(1); // 修复前：0（静默跳过）
  const work = await readWork(WID);
  expect(work.memoryHistory?.at(-1)?.chapter).toBe(1);
  expect(work.settings.characterState).toBe('新状态');
}, 30000);

it('正文与最后一条对不上（稿子又被改过）：不抽，不把过期正文写进记忆', async () => {
  await seedMessages([chapterMsg('m1', 1, text)]);
  mockUpstream([]);

  await extractAndStoreMemoryServer(WID, '另一份正文', 1, PREFS);

  expect(calls).toHaveLength(0);
}, 30000);
