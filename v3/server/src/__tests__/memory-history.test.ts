import { expect, it } from 'vitest';
import { chapterMsg, mkWork, seedMessages, WID, PREFS, mockUpstream } from './novel-fixture';
import { fingerprints, memoryView, recentText } from '../services/novel-gen/steps/history';
import { extractAndStoreMemoryServer } from '../services/novel-gen/finalize';
import { readWork } from '../routes/works/works';

const chapters = Array.from({length:6},(_,i)=>chapterMsg('m'+i,i+1,'渡船'+i));
const marks = fingerprints(chapters);
const work = mkWork({characterState:'到岸',rollingSummary:'未来'}, {memoryHistory:[3,6].map(chapter=>({
  chapter,characterState:chapter===3?'上船':'到岸',fingerprint:marks.get(chapter)!,event:'事件'+chapter,
}))});
it('历史章只选目标之前的记忆，排除未来摘要',()=>{
  expect(memoryView(work,chapters,4).settings.characterState).toBe('上船');
  expect(memoryView(work,chapters,3).settings.characterState).toBeUndefined();
  expect(memoryView(work,chapters,6).settings.rollingSummary).toBeUndefined();
  expect(memoryView(work,chapters).settings.characterState).toBe('到岸');
});
it('改文、切候选、删除均使后续自动记忆失效',()=>{
  const changed=structuredClone(chapters);
  changed[3].content='跳船';
  expect(memoryView(work,changed).settings.characterState).toBe('上船');
  changed[0].swipes[0].id='new';
  expect(memoryView(work,changed).settings.characterState).toBeUndefined();
  expect(memoryView(work,chapters.slice(1)).memoryHistory).toEqual([]);
});
it('抽取读取三章，落盘带版本的状态与转折',async()=>{
  expect(recentText(chapters,3)).toContain('渡船0');
  expect(recentText(chapters,3)).not.toContain('渡船3');
  await seedMessages(chapters.slice(0,3));
  mockUpstream([{json:JSON.stringify({characterState:'甲受伤',event:'船已离港',foreshadows:[]})}]);
  await extractAndStoreMemoryServer(WID,'渡船2',3,PREFS);
  expect((await readWork(WID)).revision).toBeGreaterThan(1);
  expect((await readWork(WID)).memoryHistory?.[0]).toMatchObject({characterState:'甲受伤',event:'船已离港',chapter:3});
});
