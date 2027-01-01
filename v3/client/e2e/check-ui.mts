import {checkKnowledge} from './knowledge.mts';
import {checkPolish} from './polish.mts';
/** 以已构建的页面在随机回环端口验证两端，独立临时库，禁止访问外部服务。 */
import {defaultNovelSettings} from '../../shared/src/work';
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
  const created = await page.request.post('/api/works', {data:{title:'回归样书',mode:'novel',genre:'chuanyue',
    settings:{...defaultNovelSettings,chapterOutlines:[{index:1,title:'雨夜',plot:'屋檐雨水渐停；乘船寻找失踪的商人；钟声响起，渔船返航；轮船进港，姐妹来到旧厂，工人把纸箱搬上阁楼；一位工人不愿露脸'}]}}});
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
    if (mobile) {
      await page.getByRole('button',{name:'新建对话'}).click();
      await page.getByPlaceholder('给作品起个名字').fill('移动对话验证');
      await page.getByRole('button',{name:'创建作品',exact:true}).click();
      await page.getByTestId('chat-no-members').waitFor();
      await page.getByRole('button',{name:'角色绑定'}).click();
      await page.getByRole('button',{name:'返回对话'}).click();
      await page.goto('/m/create');
    }
    await page.getByRole('button',{name:'任务与费用'}).click();
    await page.getByText(/全站用量/).waitFor();
    await page.getByText('作品回收站').click();
    await page.getByText('暂无已删除作品').waitFor();
    await page.getByRole('button',{name:'关闭',exact:true}).click();
    await page.getByRole('button',{name:'快速开书'}).click();
    await page.getByLabel('快速开书书名').fill('新手开书验证');
    await page.getByRole('button',{name:'创建小说',exact:true}).click();
    await page.waitForURL(/\/work\/[^/]+$/);
    await page.goto(mobile ? '/m/create' : '/');
    if (mobile) await page.getByText('管理', {exact:true}).click();
    else await page.getByTestId('batch-mode-toggle').click();
    await page.getByText('回归样书', {exact:true}).first().click();
    if (mobile) await page.getByRole('button', {name:/批量生成/}).click();
    else await page.getByTestId('batch-bar-generate').click();
    assert(!(await page.getByTestId('batch-probe').isChecked()));
    await page.getByTestId('batch-submit').click();
    await page.getByRole('alert').filter({hasText:'zhipu'}).waitFor();
    const content='雨停了。\n屋檐雨水渐停。\n钟声响起。\n渔船返航。\n船进港时天色已晚。\n姐妹俩撑开伞。\n旧厂里漆黑一片。\n纸箱已经泡透。\n“别拍我的脸。”门边的人说。';
    const draft=await page.request.post('/api/works/'+bookId+'/messages',{data:{
      id:'chapter',role:'assistant',name:'小说家',content,createdAt:1,swipeId:0,chapter:{index:1,title:'雨夜'},
      swipes:[{id:randomUUID(),name:'v1',origin:'ai',content,createdAt:1,
        review:{status:'pending',target:2000,issues:['篇幅不足，已保留原稿']}}],extra:{truncatedSwipeId:0},
    }});
    assert(draft.ok(),await draft.text());
    await page.goto((mobile ? '/m/work/' : '/work/') + bookId);
    await page.getByTestId('chapter-pending').filter({hasText:'篇幅不足'}).waitFor();
    await page.getByText('查重、评分与局部重写').first().click();
    await page.getByText(/规则分/).first().waitFor();
    await page.getByRole('button',{name:'已核对，接受当前稿'}).click();
    await page.getByText(/作者已确认/).waitFor();
    await page.reload();
    await page.getByText(/作者已确认/).waitFor();
    await page.getByRole('button',{name:/转短剧/}).first().click();
    await page.getByText(/选择改编范围/).waitFor();
    assert(!(await page.getByLabel(/进入后自动拆解/).isChecked()));
    await page.getByRole('dialog').getByText('取消',{exact:true}).click();
    await (mobile ? page.getByTestId('publish-open-btn') : page.getByRole('button',{name:'上架',exact:true})).click();
    await page.getByRole('button',{name:'退出上架管理'}).click();
    if(mobile)await page.getByTestId('pane-assets').click();
    else await page.getByRole('button',{name:'作品设置',exact:true}).click();
    const section=page.getByTestId('memory-section');
    await section.getByText(/全书体检 · 章纲进度/).click();
    await section.getByText(/条规则提示/).waitFor();
    await section.getByText(/逐章核对 ·/).click();
    await section.getByText('第 2 行 · 屋檐雨水渐停。',{exact:true}).waitFor();
    await section.getByText('未找到可定位的文字证据',{exact:true}).waitFor();
    await section.getByText('分句按顺序出现',{exact:true}).waitFor();
    await section.getByText('第 4 行 · 渔船返航。',{exact:true}).waitFor();
    await section.getByLabel('仅看有待核对节点的章节').check();
    assert.equal(await section.getByText('部分线索，待核对情节',{exact:true}).count(),2);
    await section.getByText('第 9 行 · “别拍我的脸。”门边的人说。',{exact:true}).waitFor();
    await section.getByText('第 8 行 · 纸箱已经泡透。',{exact:true}).waitFor();
    await section.getByText(/检查有效记忆与重建范围/).click();
    await section.getByText(/有效快照 暂无/).waitFor();
    await section.getByLabel(/本批调用上限/).fill('1');
    await section.getByText(/本批 1 次调用/).waitFor();
    const extract=section.getByLabel(/自动抽取剧情知识/);
    assert.equal(await extract.isChecked(),mobile);
    if(!mobile)await extract.check();
    await section.getByText(/连载策略 ·/).click();
    await section.getByText(/全书剧情知识图谱/).click();
    if(!mobile){
      await section.getByText('添加身份',{exact:true}).click();
      await section.getByLabel('真名',{exact:true}).fill('林川');
      await section.getByLabel('别名或伪装身份').fill('青衣客');
      await section.getByText('添加获知记录').click();
      await section.getByLabel('获知人物').fill('青衣客');
      await section.getByLabel('事实短语').fill('铜锁已开');
    }else{
      assert.equal(await section.getByLabel('别名或伪装身份').inputValue(),'青衣客');
      await section.getByLabel('人物或当章别名').fill('林川');
      await section.getByText(/亲历 → 林川 · 铜锁已开/).waitFor();
      await section.getByLabel('事实短语').fill('铜锁重铸');
    }
    const budget=section.getByLabel(/图谱预算/);
    assert.equal(await budget.inputValue(),mobile?'1501':'1500');
    await budget.press(mobile?'ArrowLeft':'ArrowRight');
    await section.getByText(/第 1 章提示词预览/).click();
    await section.getByText(/预算省略/).waitFor();
    await section.locator('pre').filter({hasText:mobile?'铜锁重铸':'铜锁已开'}).waitFor();
    if(mobile)assert.equal(await section.getByLabel('尚不知情').inputValue(),'回归暗号');
    else await section.getByText(/添加人物时间点/).click();
    await section.getByText(/人物独立对白风格/).click();
    if(!mobile){
      await section.getByText('添加对白设定').click();
      await section.getByLabel('角色姓名').fill('林川');
      await section.getByLabel('口头习惯').fill('先别急');
      await section.getByLabel('表达特点或示例').fill('反问收尾');
    }else assert.equal(await section.getByLabel('口头习惯').inputValue(),'先别急');
    await section.getByLabel('说话语气').fill(mobile?'温和':'克制');
    await section.getByText(/人物关系 ·/).click();
    await section.getByText(/剧情因果 ·/).click();
    if(!mobile){
      await section.getByText('添加关系变化').click();
      await section.getByLabel('人物',{exact:true}).fill('甲');
      await section.getByLabel('对方',{exact:true}).fill('乙');
      await section.getByLabel('对对方的态度').fill('互相试探');
      await section.getByText('添加剧情因果').click();
      await section.getByLabel('前因短语').fill('屋檐雨水渐停');
      await section.getByLabel('结果短语').fill('走出房门');
    }else{
      await section.getByText('甲 → 乙 · 互相试探',{exact:true}).waitFor();
      assert.equal(await section.getByLabel('结果短语').inputValue(),'走出房门');
      await section.getByLabel('对对方的态度').fill('信任');
    }
    const secret=mobile?'手机端更新':'回归暗号';
    await section.getByLabel('姓名',{exact:true}).fill('测试角色');
    await section.getByLabel('尚不知情').fill(secret);
    const policySave=page.waitForResponse(r=>r.request().method()==='PATCH' && r.url().endsWith('/works/'+bookId));
    await section.getByTestId('memory-save').click();
    assert((await policySave).ok());
    const fresh=await page.request.get('/api/works/'+bookId);
    const stored=(await fresh.json()).settings.writingPolicy;
    assert.equal(stored.graphExtract,true);
    assert.equal(stored.graphBudget,mobile?1500:1501);
    assert.equal(stored.aliases[0].name,'林川');
    assert.equal(stored.knowledge[0].fact,mobile?'铜锁重铸':'铜锁已开');
    assert.equal(stored.voices[0].tone,mobile?'温和':'克制');
    assert.equal(stored.people[0].unknown,secret);
    assert.equal(stored.relations[0].state,mobile?'信任':'互相试探');
    assert.equal(stored.links[0].effect,'走出房门');
    if(mobile){
      await page.getByTestId('memory-section').waitFor();
      await page.getByRole("checkbox",{name:/每章抽取记忆/}).waitFor();
      await page.getByTestId('memory-checkpoint').filter({hasText:'暂无自动抽取记录'}).waitFor();
      await page.getByText('检查角色卡和世界书引用').click();
      await page.getByText('未发现缺失引用').waitFor();
      await page.getByTestId('pane-text').click();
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
    await page.getByTestId('duanju-tab-storyboard').click();
    await page.getByText(/全剧资料检查/).click();
    await page.getByText(/选择后只保存该镜/).waitFor();
    // 空镜选「保持为空镜」后清单收起（不再提醒；此前没有出口，只能随便绑一个场景才能消掉）
    await page.locator('details label select').selectOption('__empty__');
    await page.getByText(/全剧资料检查/).waitFor({state:'detached'});
    // 两个尺寸循环共用同一本书和同一个浏览器：清掉「不再提醒」，下一个循环还能检查到这个面板
    await page.evaluate((workId) => localStorage.removeItem('duanju-empty-ok:' + workId), id);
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
  for(const mobile of [false,true]){
    await page.setViewportSize(mobile?{width:375,height:812}:{width:1366,height:900});
    const conflict='林川和赵三为了那张地契再次爆发了激烈的争吵。';
    for(const index of [1,2]){
      const content=(index===1?'林川去了白水城。\n林川战死了。':'夜里。\n青石镇的路断了。\n林川推开院门。')+'\n'+conflict;
      const v={id:'new',name:'新版',content,origin:'手改',createdAt:2};
      const saved=await page.request.post('/api/works/'+bookId+'/messages',{data:{
        id:index===1?'chapter':'later',role:'assistant',name:'小说家',content,createdAt:index,
        chapter:{index,title:'回归'},extra:{},swipeId:index===1?1:0,
        swipes:index===1?[{...v,id:'old',name:'初稿',content:content.replace('白水城','青石镇').replace('林川战死了。','')},{...v,revisedFrom:'old'}]:[v]
      }});
      assert(saved.ok(),await saved.text());
    }
    await page.goto((mobile?'/m/work/':'/work/')+bookId);
    if(mobile)await page.getByTestId('pane-assets').click();
    else await page.getByRole('button',{name:'作品设置',exact:true}).click();
    const section=page.getByTestId('memory-section');
    await section.getByText(/全书体检 · 章纲进度/).click();
    await section.getByRole('button',{name:'冲突重复 1'}).click();
    await section.getByRole('button',{name:'生死矛盾 1'}).click();
    await section.getByText(/第 2 章 · 生死矛盾 · 第1章第2行/).click();
    await section.getByText(/改稿联动 · 第 1 章修改后，2 段/).click();
    const candidates=section.getByLabel('修订候选');
    assert.equal(await candidates.first().inputValue(),'白水城的路断了。');
    assert.equal(await candidates.last().inputValue(),'林川推开院门。');
    const apply=section.getByText('另存为待核对稿');
    assert(await apply.last().isDisabled());
    const sync=page.waitForResponse(r=>r.url().endsWith('/messages/later/sync'));
    await apply.first().click();
    const result=await sync;
    assert(result.ok(),await result.text());
    const next=await result.json();
    assert(next.swipes[0].content.includes('青石镇'));
    assert.equal(next.swipes[1].review.status,'pending');
    assert.equal(next.content,'夜里。\n白水城的路断了。\n林川推开院门。\n'+conflict);
    await section.getByText(/改稿联动 · 第 1 章修改后，1 段/).waitFor();
    await candidates.first().fill('风吹开院门。');
    const fix=page.waitForResponse(r=>r.url().endsWith('/messages/later/sync'));
    await apply.first().click();
    const fixed=await fix;
    assert(fixed.ok(),await fixed.text());
    assert.equal((await fixed.json()).content,'夜里。\n白水城的路断了。\n风吹开院门。\n'+conflict);
    await section.getByRole('button',{name:'生死矛盾 0'}).waitFor();
    console.log(mobile?'手机改稿联动通过':'桌面改稿联动通过');
  }
  await checkKnowledge(page,bookId);
  await checkPolish(page);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
  await rm(dir, { recursive: true, force: true });
}
