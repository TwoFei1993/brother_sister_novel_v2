import assert from 'node:assert/strict';
import type {Page} from '@playwright/test';

export async function checkKnowledge(page:Page,bookId:string){
  // 使用临时库中的已选版本构造已核验候选，不访问真实模型。
  const {readWork,workFile}=await import('../../server/src/routes/works/works.ts');
  const {messagesFile}=await import('../../server/src/routes/works/messages.ts');
  const {readAll}=await import('../../server/src/storage/jsonl.ts');
  const {writeJsonAtomic}=await import('../../server/src/storage/store.ts');
  const {fingerprints}=await import('../../server/src/services/novel-gen/steps/history.ts');
  const original=await readWork(bookId);
  const rows=await readAll<import('../../shared/src/message').Message>(messagesFile(bookId));
  const fingerprint=fingerprints(rows).get(1);
  assert(fingerprint);
  await writeJsonAtomic(workFile(bookId),{...original,memoryHistory:[{
    chapter:1,fingerprint,characterState:'',event:'',candidates:[
      {item:{chapter:1,kind:'hint',desc:'白水城的来历',quote:'林川去了白水城。'},line:1},
      {item:{chapter:1,kind:'hint',desc:'战死之谜',quote:'林川战死了。'},line:2},
    ]
  }]});
  for(const mobile of [false,true]){
    await page.setViewportSize(mobile?{width:375,height:812}:{width:1366,height:900});
    await page.goto((mobile?'/m/work/':'/work/')+bookId);
    if(mobile)await page.getByTestId('pane-assets').click();
    else await page.getByRole('button',{name:'作品设置',exact:true}).click();
    const box=page.getByTestId('knowledge-inbox');
    await box.locator('summary').click();
    await box.getByText(mobile?/第 1 章第 2 行 · 林川战死了/:/第 1 章第 1 行 · 林川去了白水城/).waitFor();
    const response=page.waitForResponse(r=>r.url().endsWith('/graph-decision'));
    await box.getByRole('button',{name:mobile?'忽略此条':'采纳并保存'}).first().click();
    const result=await response;
    assert(result.ok(),await result.text());
    await box.getByText(mobile?/待确认知识 · 0 条/:/待确认知识 · 1 条/).waitFor();
    const saved=await readWork(bookId);
    assert(saved.settings.foreshadows?.some(f=>f.desc==='白水城的来历'&&f.id.startsWith('manual-')));
    assert(!saved.settings.foreshadows?.some(f=>f.desc==='战死之谜'));
    console.log(mobile?'手机忽略知识候选通过':'桌面采纳知识候选通过');
  }
}
