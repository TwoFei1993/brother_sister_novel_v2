import {expect,it} from 'vitest';
import type {MessageVersion} from '../../message';
import {groupCheck,revisionChecks,sceneChecks,reachedQuotedEnding,segmentEcho,quotedPlan,holdEnding} from './recheck';

it('复查倒计时是否已耗尽，不把不同倒计时或正常剩余误判成错误',()=>{
 const check=(text:string)=>sceneChecks(text,'','下一章继续赶路。').join();
 expect(check('“只剩十分钟。”她说。“十分钟前你就说十分钟。”')).toContain('耗尽');
 expect(check('还剩十分钟。三分钟前你说十分钟。')).toBe('');
 expect(check('还剩十分钟。十分钟前你说两分钟。')).toBe('');
 expect(check('只剩十分钟。次日，十分钟前你说十分钟。')).toBe('');
});
it('保留作者指定的触觉辨认人，不把过去的视力当作现状',()=>{
 const people=[{name:'林宁',state:'低视力'}];
 expect(sceneChecks('林宁在灯下看清了细小刻痕。','','',people).join()).toContain('过去');
 expect(sceneChecks('陈江看清了刻痕。','','',people)).toEqual([]);
});

it('独立章末引语可分配给尾段，保留作者节奏和否定',()=>{
 const plot='她收到回信。她拆开信。章末信上写着：“桥下的船还在吗？”';
 expect(quotedPlan(plot)).toEqual({lead:'她收到回信。她拆开信。',ending:'章末信上写着：“桥下的船还在吗？”'});
 for(const other of ['开场就读信。'+plot,'她说“来吧”。'+plot,plot.replace('章末','章末不要'),plot+'后来她走了。'])
   expect(quotedPlan(other)).toBeUndefined();
 const line='“桥下的船还在吗？”';
 const held=holdEnding('她拆开信。\n\n'+line,plot);
 expect(held?.prefix).toBe('她拆开信。');
 expect(held?.join('她展开信纸。')).toBe('她拆开信。\n\n她展开信纸。\n\n'+line);
 expect(held?.join('她展开信纸。\n'+line)).toBe('她拆开信。\n\n她展开信纸。\n'+line);
 expect(holdEnding('她念道：'+line,plot)).toBeUndefined();
 expect(holdEnding('她拆开信。\n“桥下的船还在！”',plot)).toBeUndefined();
});

it('只去掉分段接缝逐字重复的完整长叙述，保留对白和有变化的句子',()=>{
 const line='一束阳光从树叶间漏下来，照在长椅的扶手上。';
 expect(segmentEcho(line,'\n'+line+'她醒了。')).toBe('她醒了。');
 for(const s of [line,'“'+line+'”','别走。','他站起来。']){
   expect(segmentEcho(s,s)).toBe(s);
 }
 expect(segmentEcho(line,'她醒了。'+line)).toBe('她醒了。'+line);
 expect(segmentEcho('“'+line+'”','“'+line+'”她说。')).toBe('“'+line+'”她说。');
});
it('相对日期和答应前提只给核对提示，排除跨日和假设',()=>{
 expect(sceneChecks('今晚开演。明晚灯一亮就热。','','').join()).toContain('明晚');
 for(const text of ['今晚开演。次日清晨，明晚再见。','今晚演，如果明晚也演就好了。'])
  expect(sceneChecks(text,'','')).toEqual([]);
 expect(sceneChecks('“行，我帮你。”他走进后台。','他本想离开，看见朋友摔倒。他主动答应帮忙。','').join()).toContain('答应');
});

it('明确指定的末句已经出现时才允许提前送审',()=>{
 const line='“钥匙就在阁楼上。”';
 const plot='章末她打开信，信上写着“钥匙就在阁楼上”。';
 expect(reachedQuotedEnding(line,plot)).toBe(true);
 expect(reachedQuotedEnding(line+'她转身。',plot)).toBe(false);
 expect(reachedQuotedEnding(line,'中段她说'+line)).toBe(false);
 expect(reachedQuotedEnding(line,'章末不要写出'+line)).toBe(false);
});

it('从当前人物状态定位身份疑点，连带检查修订后的重复落座',()=>{
 const s='郑明没有起身。他说：“主持人那边还等着。”郑明回身又坐下。';
 const hints=sceneChecks(s,'','',[{name:'郑明',state:'主持人'}]).join();
 expect(hints).toContain('郑明本人担任主持人');
 expect(hints).toContain('重新落座');
 expect(sceneChecks(s,'','').join()).not.toContain('主持人');
});

it('同批提醒时间边界和下章进食前提，不跨事件或跨多章推定',()=>{
 const text='比赛已经开赛。她把空碗放回桌边。';
 const hints=sceneChecks(text,'开赛前来找队友','第2章 她一边吃饭一边翻报纸。');
 expect(hints.join()).toContain('时间边界');
 expect(hints.join()).toContain('进食');
 expect(sceneChecks(text,'开庭前来找队友','第2章 她出门。\n第3章 她一边吃饭一边翻报纸。')).toEqual([]);
});

it('把字句缺动作或量词错配只提示语病，不影响正常口语和设备名',()=>{
 const check=(s:string)=>sceneChecks(s,'','').join('');
 expect(check('“你把收音机呢？”')).toContain('把字句');
 expect(check('“这台门太沉了。”')).toContain('量词');
 for(const s of ['你把收音机放哪儿了呢？','“那把椅子呢？”','这台门禁机坏了。','我把钱交给谁呢？','这扇门小。'])expect(check(s)).toBe('');
});
it('只提示消失后未经交代又被使用的物件，排除找回、同类物和否定',()=>{
 const check=(s:string)=>sceneChecks('木箱不见了，工作台也不见了。'+s,'','').join('');
 expect(check('她把茶杯放到工作台上。')).toContain('工作台');
 expect(check('她走到另一侧，找到杯子。她把茶杯放到工作台上。')).toContain('工作台');
 for(const s of ['她找回工作台，把茶杯放到工作台上。','他把包放到另一张工作台上。','他没有把包放到工作台上。','他把包放到茶几上。'])expect(check(s)).toBe('');
});
it('后章才从同地返回的人物，检查本章是否提前回来，排除预计和再次往返',()=>{
 const check=(s:string)=>sceneChecks(s,'阿梅还在邻居家。','第2章 阿梅从邻居家回来，带回菜篮。').join('');
 expect(check('阿梅从邻居家过来，手里捧着碗。')).toContain('阿梅从邻居家回来');
 for(const s of ['等阿梅从邻居家过来。','阿梅从邻居家过来，随后又去了邻居家。','阿香从邻居家过来。'])expect(check(s)).toBe('');
});

it('分开核对现场、分组、另外几位及同行人数，不能照抄错误修法',()=>{
 const text='门前站着四个人，两名旅客正查车票，旁边一个司机在抽烟。\n“另外三位呢？”\n三个人一起上车。';
 const hint=groupCheck(text);
 for(const part of ['四个人','两名旅客','一个司机','另外三位','三个人一起'])expect(hint).toContain(part);
 expect(groupCheck(text.replace('两名','三名').replace('另外三位','另外两位'))).toBeUndefined();
 expect(groupCheck(text.replace('两名','三名'))).toContain('另外三位');
 expect(groupCheck(text.replace('四个人','三个人').replace('另外三位','另外两位'))).toContain('两名旅客');
 expect(groupCheck(text.replace('三个人一起','另一天，三个人一起'))).toBeUndefined();
 expect(groupCheck('门前站着四个人。两名旅客上了车。')).toBeUndefined();
});

const plot='直到下一章才揭晓真相';
const body='列车已离站。列车还没来。他当众宣布了真相。';
const pair='时序冲突。证据：列车已离站。对照：列车还没来。修法：废弃的修改建议';
const reveal='提前揭晓。证据：他当众宣布了真相。对照：'+plot+'。修法：删去';
function version(id:string,revisedFrom?:string,...issues:string[]):MessageVersion{
  return {id,revisedFrom,origin:'ai',name:revisedFrom?'复核修订'+id:'初稿',content:body,createdAt:0,
    review:{target:4000,status:'pending',issues}};
}
const root=version('1');
const sibling=version('2','1',pair,reveal);
const next=version('3','1');
it('只删段落也核对新接缝，不能引用被删的旧稿内容',()=>{
  const first={...root,content:'他在岸上。\n他跳上船。\n船开了。'};
  const content='他在岸上。\n船开了。';
  const hints=revisionChecks({swipes:[first,{...next,content}],content,swipeId:1},'').join('');
  expect(hints).toContain('他在岸上。');
  expect(hints).toContain('船开了。');
  expect(hints).not.toContain('跳上船');
});
it('复审定位修改过的对白和相邻动作，不把原稿错误当成新稿证据',()=>{
  const original={...root,content:'老赵停住。\n“我三十岁。”\n小吴摇头。'};
  const content=original.content.replace('三十','二十');
  const revised={...next,content};
  const changes=revisionChecks({swipes:[original,revised],swipeId:1,content},'').join('');
  expect(changes).toContain('我二十岁');
  expect(changes).toContain('小吴摇头');
  expect(changes).not.toContain('三十');
  expect(revisionChecks({swipes:[original,{...revised,origin:'手改'}],swipeId:1,content},'')).toEqual([]);
});
const check=(content=body,plan=plot,source=sibling)=>revisionChecks(
  {content,swipes:[root,source,{...next,content}],swipeId:2},plan);

it('同源分支重查两处原句和当前章纲，不传旧修法',()=>{
  const checks=check();
  expect(checks).toHaveLength(2);
  expect(checks.join()).toContain('列车还没来');
  expect(checks.join()).not.toContain('废弃');
  expect(check(body,'新章纲')).toHaveLength(1);
});
it('改过、重复或旧稿本无此句时排除对应疑点',()=>{
  expect(check(body.slice(6))).toHaveLength(1);
  expect(check(body+body)).toEqual([]);
  expect(check(body,plot,{...sibling,content:''})).toEqual([]);
});
it('不跨重写、手改、断链、重复编号或循环',()=>{
  for(const source of [version('2',undefined,pair),{...sibling,origin:'手改' as const},
    version('2','9',pair),version('1','1',pair),version('2','2',pair)]){
    expect(check(body,plot,source)).toEqual([]);
  }
});
it('忽略错误包装及未核实建议，重复证据只查一次',()=>{
  expect(check(body,plot,version('2','1',pair,pair,'模型复核未完成，'+reveal,
    '修订稿未通过复审，当前保留原文。'+reveal,'缺少引文，仅供人工核对：'+reveal))).toHaveLength(1);
});

it('看钟时间和此前抵达时间分开核对',()=>{
 expect(sceneChecks('墙上的钟已过九点。他说：“我九点前就进来了。”','','').join()).toContain('稍后看钟');
});
it('物件收纳后的方位与人物退开后的触碰只提示复查，有过渡则不提示',()=>{
  const check=(text:string)=>sceneChecks(text,'','').join();
  expect(check('他取回票据，塞进衣袋。信封落在票据旁边。')).toContain('票据');
  expect(check('他取回票据，塞进衣袋。又取出票据。信封落在票据旁边。')).toBe('');
  expect(check('他将铜盆放在地上，退开三步，双手握住盆边。')).toContain('触及');
  expect(check('他将铜盆放在地上，退开三步，又走回去握住盆边。')).toBe('');
});
