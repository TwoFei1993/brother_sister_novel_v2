import assert from 'node:assert/strict';
import type {Page} from '@playwright/test';
import {MessageSchema} from '../../shared/src/message';

/** 模拟模型响应，保存、采用和重新加载全部经过隔离服务器。 */
export async function checkPolish(page:Page){
  const response=await page.request.post('/api/works',{data:{
    title:'校样册',mode:'novel',genre:'chuanyue',
  }});
  assert(response.ok(),await response.text());
  const {id}:{id:string}=await response.json();
  const url='/api/works/'+id+'/messages';
  const content='风吹开院门，灯下那张纸落在地上。';
  const draft='风推开院门，灯下那张纸飘落在地。';
  const seed=await page.request.post(url,{data:{
    id:'proof',chapter:{index:1,title:'归去'},role:'assistant',name:'小说家',content,
    swipeId:0,createdAt:1,extra:{},swipes:[{id:'first',origin:'ai',name:'v1',content,createdAt:1,
      review:{status:'accepted',target:4000,issues:[]}}],
  }});
  assert(seed.ok(),await seed.text());
  await page.route('**/api/llm/generate',route=>route.fulfill({json:{text:draft}}));
  await page.setViewportSize({width:375,height:812});
  await page.goto('/m/work/'+id);
  page.once('dialog',dialog=>dialog.accept());
  const save=page.waitForResponse(r=>r.url().endsWith(url+'/proof/polish'));
  await page.getByTestId('mobile-polish-btn').click();
  const saved=await save;
  assert(saved.ok(),await saved.text());
  const initial=MessageSchema.parse(await saved.json());
  assert.equal(initial.swipeId,0);
  assert.equal(initial.swipes[1]?.revisedFrom,'first');
  const comparison=page.getByText('润色候选 · 请核对事实后再采用',{exact:true});
  await comparison.waitFor();
  await page.reload();
  await comparison.click();
  await page.getByText(draft,{exact:true}).first().waitFor();
  await page.setViewportSize({width:1366,height:900});
  await page.goto('/work/'+id);
  await comparison.click();
  // 模拟另一台设备在当前页面未刷新时新增候选。
  const another=await page.request.post(url+'/proof/polish',{data:{
    versionId:'first',content,draft:'风推开院门，灯下的信纸落到地上。',
  }});
  assert(another.ok(),await another.text());
  const latest=MessageSchema.parse(await another.json());
  assert.equal(latest.swipes.length,3);
  const adopt=page.waitForResponse(r=>r.url().endsWith(url+'/proof/select')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'采用润色稿，保留旧版本'}).click();
  assert((await adopt).ok());
  for(const mobile of [false,true]){
    if(mobile){
      await page.setViewportSize({width:375,height:812});
      await page.goto('/m/work/'+id);
    }else await page.reload();
    await page.getByTestId('chapter-pending').filter({hasText:'请对照原稿'}).waitFor();
    assert.equal(await comparison.count(),0);
  }
  const list=await page.request.get(url+'?tail=1');
  assert(list.ok(),await list.text());
  const {messages}:{messages:unknown[]}=await list.json();
  const final=MessageSchema.parse(messages[0]);
  assert.equal(final.swipeId,1);
  assert.equal(final.content,draft);
  assert.equal(final.swipes.length,3,'并发新增候选丢失');
  assert.deepEqual(final.swipes,latest.swipes);
  console.log('手机润色、桌面采用和双端刷新通过，保留并发候选及独立审核状态');
}
