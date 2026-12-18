/** 以已构建的页面在随机回环端口验证两端，独立临时库，禁止访问外部服务。 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from '@playwright/test';

const dir = await mkdtemp(join(tmpdir(), 'novel-ui-'));
process.env.DATA_DIR = dir;
process.env.ACCESS_PASSWORD = randomUUID();
delete process.env.PUBLIC_DIR;
const { createApp } = await import('../../server/src/app.ts');
const server = createApp().listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert(address && typeof address !== 'string');
const baseURL = 'http://127.0.0.1:' + address.port;
const browser = await chromium.launch({ headless: true, channel: process.env.UI_BROWSER ?? 'chrome' }).catch(err => { server.close(); throw err; });
try {
  const page = await browser.newPage({ baseURL, serviceWorkers: 'block' });
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  await page.goto('/login');
  await page.locator('input[type=password]').fill(process.env.ACCESS_PASSWORD);
  await page.getByTestId('login-submit').click();
  await page.waitForURL('**/m/create');
  const created = await page.request.post('/api/works', {data:{title:'回归样书', mode:'novel', genre:'chuanyue'}});
  assert(created.ok(), await created.text());
  const {id:bookId}:{id:string}=await created.json();
  const drama = await page.request.post('/api/works',{data:{title:'审核样剧',mode:'duanju',genre:'chuanyue'}});
  assert(drama.ok(),await drama.text());
  const {id}: {id:string} = await drama.json();
  const seed = await page.request.patch('/api/works/'+id+'/duanju',{data:{
    revision:1, script:{source:'manual',text:'天亮。',confirmed:true,updatedAt:1},
    episodes:[{id:'e',index:1,title:'序',synopsis:'天亮。',script:'场1 外 · 日\n天亮。'}],
    shots:[{id:'s',episodeId:'e',index:1,shotSize:'全景',cameraMove:'固定',staging:'门外',dialog:'',
      actionStart:'夜色',actionEnd:'日出',endState:'天亮',sound:'鸟鸣',characterIds:[],propIds:[],durationSec:6,
      scriptScene:1,gridParts:['景一','景二','景三','景四'],frames:[],gridPrompt:'',updatedAt:1}],
  }});
  assert(seed.ok(),await seed.text());
  for (const mobile of [false, true]) {
    await page.setViewportSize(mobile ? {width:375,height:812} : {width:1366,height:900});
    await page.goto(mobile ? '/m/me' : '/settings');
    await page.locator('input[name=llm-source][value=zhipu]').check();
    const semantic=page.getByTestId('semantic-review');
    await semantic.check();
    assert(await semantic.isChecked());
    await semantic.uncheck();
    if (mobile) await page.getByText('配置密钥与测试连接').click();
    await page.getByText(/与 GLM-Image 共用密钥/).first().waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '通道设置横向溢出');
    await page.goto(mobile ? '/m/create' : '/');
    if (mobile) await page.getByText('管理', {exact:true}).click();
    else await page.getByTestId('batch-mode-toggle').click();
    await page.getByText('回归样书', {exact:true}).first().click();
    if (mobile) await page.getByRole('button', {name:/批量生成/}).click();
    else await page.getByTestId('batch-bar-generate').click();
    assert(!(await page.getByTestId('batch-probe').isChecked()));
    await page.getByTestId('batch-submit').click();
    await page.getByRole('alert').filter({hasText:'zhipu'}).waitFor();
    const content='雨停了。';
    const draft=await page.request.post('/api/works/'+bookId+'/messages',{data:{
      id:'chapter',role:'assistant',name:'小说家',content,createdAt:1,swipeId:0,chapter:{index:1,title:'雨夜'},
      swipes:[{id:randomUUID(),name:'v1',origin:'ai',content,createdAt:1,
        review:{status:'pending',target:2000,issues:['篇幅不足，已保留原稿']}}],extra:{truncatedSwipeId:0},
    }});
    assert(draft.ok(),await draft.text());
    await page.goto((mobile ? '/m/work/' : '/work/') + bookId);
    await page.getByTestId('chapter-pending').filter({hasText:'篇幅不足'}).waitFor();
    await page.getByRole('button',{name:'已核对，接受当前稿'}).click();
    await page.getByText(/作者已确认/).waitFor();
    await page.reload();
    await page.getByText(/作者已确认/).waitFor();
    if(mobile){
      await page.getByTestId('mobile-outline-run-btn').click();
      await page.getByTestId('mobile-outline-run-btn').click();
      await page.getByTestId('mobile-edit-btn').click();
      await page.getByTestId('mobile-edit-area').fill('雨停了，窗外的檐角还在滴水。');
      const saved=page.waitForResponse(r=>r.request().method()==='PATCH' && r.url().endsWith('/messages/chapter'));
      await page.getByTestId('mobile-save-btn').click();
      assert((await saved).ok());
      await page.reload();
      await page.getByTestId('chapter-pending').filter({hasText:'正文已有改动'}).waitFor();
      await page.getByText('雨停了，窗外的檐角还在滴水。',{exact:true}).first().waitFor();
    }
    await page.goto((mobile ? '/m/work/' : '/work/') + id);
    await page.getByTestId('script-review-status').filter({hasText:'0/6'}).waitFor();
    await page.getByTestId('duanju-tab-export').click();
    const review = page.getByTestId('delivery-review');
    await review.locator(':scope > summary').click();
    await review.getByText('对照剧本原文').click();
    await review.getByText(/场1 外/).waitFor();
    assert(await page.getByTestId('export-merge').isDisabled());
    await review.getByText(/尚未上传成品/).waitFor();
    await review.getByText(/鸟鸣/).waitFor();
    assert(await review.getByRole('button',{name:'确认本集当前版本'}).isDisabled());
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '审片界面横向溢出');
    console.log(mobile ? '手机尺寸通过' : '桌面尺寸通过');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
  await rm(dir, { recursive: true, force: true });
}
