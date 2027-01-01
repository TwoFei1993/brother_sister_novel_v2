import {it,expect} from 'vitest';
import {novelGuardPlan,type AssembleTail} from '../context-plan';
import {chapterRange} from '../../../hooks/chapter-length';
import {countTokensApprox} from '../../budget';

type Step=Omit<Extract<AssembleTail,{kind:'directive'}>,'kind'|'text'>;
function guard(step:Step={},target=4000){
  const plan=novelGuardPlan(target,step);
  const text=plan.withGuard([])[0]!.content;
  expect(plan.allowance).toBe(countTokensApprox(text));
  return text;
}
it('章末守卫区分目标和范围，标准章与自定目标均不强制写满',()=>{
  for(const words of [4000,1800]){
    const text=guard({},words);
    expect(text).toContain(chapterRange(words).description);
    expect(text).not.toContain('不少于');
    expect(text).toContain('标题行');
  }
});
it('首段只给本段任务，保留标题，不能要求全章',()=>{
  const text=guard({segment:{part:1,parts:2,words:2500}});
  expect(text).toContain('标题行');
  expect(text).toContain('2500');
  expect(text).not.toMatch(/完整章节|4000|收束本章/);
});
it('中间段按段预算，末段按剩余篇幅收束，均不重开章节',()=>{
  for(const part of [2,3]){
    const text=guard({continuation:true,segment:{part,parts:3,words:1700},continueRemaining:part===2?3200:900},6500);
    expect(text).toContain('严禁输出章节标题');
    expect(text).toContain(part===2?'1700':'900');
    expect(text.includes('收束本章')).toBe(part===3);
    expect(text).not.toMatch(/6500|3200/);
  }
});
it('截断续写只补剩余正文',()=>{
  expect(guard({continuation:true,continueRemaining:375})).toContain('375');
});
