import {it,expect} from 'vitest';
import {causeSchema,checkLinks,linkPrompt} from './events';

const rule={from:3,cause:'取出密信',due:18,effect:'认出笔迹'};
const book=Array.from({length:20},(_,i)=>({chapter:i+1,text:i===2?'开门\n取出密信。':i===17?'认出笔迹。':'平常'}));
it('连载20章只在计划章提示，改写后指出失去前因的结果',()=>{
  expect(checkLinks([rule],book)).toEqual([]);
  expect(linkPrompt([rule],3,book)).not.toContain(rule.effect);
  expect(linkPrompt([rule],18,book)).toContain('第3章第2行');
  const edited=book.map(row=>row.chapter===3?{...row,text:'信未送到'}:row);
  expect(linkPrompt([rule],18,edited)).not.toContain('第2行');
  expect(checkLinks([rule],edited).map(i=>i.chapter)).toEqual([3,18]);
});
it('提前出现与到期未出现分别告警，缺章不伪报',()=>{
  const rows=book.slice(0,12);
  expect(checkLinks([rule],rows)).toEqual([]);
  expect(checkLinks([rule],[...rows,{chapter:13,text:rule.effect},{chapter:18,text:'离开'}]).map(i=>i.chapter)).toEqual([13,18]);
  expect(causeSchema.safeParse({...rule,due:3}).success).toBe(false);
});