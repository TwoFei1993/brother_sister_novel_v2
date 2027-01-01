import {expect,it} from 'vitest';
import {adaptationHints,adaptationProblems} from './adaptation';

const source='“试工一天，不给钱？”师傅说：“工钱一天八十。”';
const decision='她说：“我不辞职。”';
const plan='她拒绝辞职。';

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
