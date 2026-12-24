import {expect,it} from 'vitest';
import {selectBatch} from './range';
const plan={chapters:[1,2,3,4,5,6],starts:[1,4],sizes:[100,200,300,400,500,600]};
it('起点前有缺口时计入本批调用上限和实际字符数',()=>{
  expect(selectBatch(plan,5,2)).toEqual({todo:[4,5],remaining:1,chars:900});
  expect(selectBatch(plan,5,0)).toEqual({todo:[4,5,6],remaining:0,chars:1500});
});
it('已完成、负值或失效选择均不重新发起调用',()=>{
  for(const [start,limit] of [[0,0],[7,2],[1,-1],[2,1.2]] as const)
    expect(selectBatch(plan,start,limit).todo).toEqual([]);
});