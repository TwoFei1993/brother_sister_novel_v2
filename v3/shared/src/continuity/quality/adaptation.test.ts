import {expect,it} from 'vitest';
import {adaptationHints,adaptationProblems} from './adaptation';

const source='“试工一天，不给钱？”师傅说：“工钱一天八十。”';
const decision='她说：“我不辞职。”';
const plan='她拒绝辞职。';

const contract='周平在新表的借款人栏签字，孙宁在担保人栏背面签字。';
const end='两人寄出合同。周平领回证件，去学校试上第一堂课，以孩子挥手收束全书。';
const original=contract+'周平寄出合同，认领了证件。上课铃响了。';
it.each([
  '场1 外·邮筒旁·日\n场2 内·认领窗口·日',
  '他指着邮筒。墙上挂着认领须知。',
  '明天再寄出合同。过两天才去领回证件。',
  '她想寄出合同，也想领回证件。',
  '他尚未寄出合同，也未曾领回证件。',
  '他们将会寄出合同并领回证件。',
  '周平：能寄出合同、领回证件吗？',
])('场头、地点和计划不能代替已发生的收尾：%s',script=>{
  const two='寄出合同，领回证件，收束全书。';
  expect(adaptationProblems(script,original,two).join()).toContain('收尾');
  expect(adaptationProblems('结束。',script,end)).toEqual([]);
});
it('避免把否定无关事实的短语当成对后续行动的否定',()=>{
  expect(adaptationProblems('他毫不犹豫地寄出合同。她没费力就领回证件。',original,end)).toEqual([]);
  expect(adaptationProblems('他把信投进邮筒。她签字拿回证件。',original,end)).toEqual([]);
  expect(adaptationProblems('寄出了吗？她寄出了合同。取到了吗？他领回证件。',original,end)).toEqual([]);
});
it('未发生的签字不能作为梗概分工，明确代签含动作修饰仍拦截',()=>{
  const neg='周平不在借款人栏签字，孙宁在担保人栏签字。';
  expect(adaptationHints(neg,neg).join()).not.toContain('分别签字');
  expect(adaptationProblems('孙宁在新表的借款人栏签下了名字。',original,contract).join()).toContain('签字');
});
it('明确分工的两处签字不能合并给一个人，保留正确动作和不确定表述',()=>{
  expect(adaptationHints(original,contract).join()).toContain('借款人栏');
  for(const bad of ['孙宁最终在借款人栏、担保人栏背面签下名字。','孙宁在借款人栏签名。']){
    expect(adaptationProblems(bad,original,contract).join()).toContain('签字');
  }
  for(const ok of [contract,'周平和孙宁分别在借款人栏、担保人栏签字。','孙宁没有在借款人栏签字。','孙宁在借款人栏签字？','假如孙宁在借款人栏签字。']){
    expect(adaptationProblems(ok,original,contract)).toEqual([]);
  }
  expect(adaptationProblems('孙宁在借款人栏签字。','只有姓名周平与孙宁',contract)).toEqual([]);
});
it('明确收束且原文和梗概共同支持的多项结局同时缺失才拦截',()=>{
  expect(adaptationProblems(contract,original,contract+end).join()).toContain('收尾');
  expect(adaptationProblems('他们把合同投进邮筒，取回证件，开始授课。',original,contract+end)).toEqual([]);
  expect(adaptationProblems(contract,original,end.replace('收束全书','作铺垫'))).toEqual([]);
  expect(adaptationProblems(contract,'没有寄出合同。',end)).toEqual([]);
  expect(adaptationProblems(contract,original,'两人并未寄出合同，也没有领回证件。以离别收束全书。')).toEqual([]);
});

it.each(['别辞职！','你不辞职？','我不得不辞职。','我不再继续工作。','我没有理由辞职吗？','这事不容推辞。',
 '我没说过不辞职。','我无法继续工作。','明天不能继续上班。','请你继续工作。','我不辞而别。'])(
 '劝说、疑问、反向表态及无关词不能代替决定：%s',line=>{
   expect(adaptationProblems('甲：'+line,decision,plan).join()).toContain('辞职');
 });
it.each(['我不辞。','我不会离职！','我决定留下来继续上班。','这份工作我不辞了。','我不辞职，你呢？'])(
 '保留明确表态：%s',line=>{
   expect(adaptationProblems('乙：'+line,decision,plan)).toEqual([]);
 });
it.each(['我不辞职？','我不得不辞职。','她拒绝辞职了吗？','我从来没说过不辞职。','她没有拒绝辞职。'])('原文未确定决定时不强求剧本补写：%s',line=>{
  expect(adaptationHints(line,plan).join()).not.toContain('辞职');
  expect(adaptationProblems('她：等一下。',line,plan)).toEqual([]);
});
it('后一句明确修正本人决定时以最后的决定为准',()=>{
  expect(adaptationProblems('她：我不辞职。\n她：我改主意了，我决定辞职。',decision,plan).join()).toContain('辞职');
  expect(adaptationProblems('她：我不辞职。\n小张：我决定辞职。',decision,plan)).toEqual([]);
});
it('原文中早先另一份工作的薪资不能证明后来的试工有报酬',()=>{
 const before='他原来工资每天三百。'+ '换工作后问：“试工一天，不给钱？”';
 expect(adaptationProblems('甲：试工一天，不给钱。',before)).toEqual([]);
});
it.each(['要是试工一天，不给钱。我就不干。','听说试工一天，不给钱。','试工一天，不给钱。说错了，工钱一天八十。'])(
 '条件、转述和明确纠正不按无薪断言拦截：%s',line=>{
  expect(adaptationProblems('甲：'+line,source)).toEqual([]);
 });
it.each(['试工不给钱。','试工一天， 不给钱！','干活，不给钱。'])('仍能识别无薪断言：%s',line=>{
 expect(adaptationProblems('甲：'+line+'\n乙：一天八十。',source).join()).toContain('疑问');
});
