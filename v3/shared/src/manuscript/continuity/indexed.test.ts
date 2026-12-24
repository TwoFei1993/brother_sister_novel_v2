import {expect,it} from 'vitest';
import {linked,audit} from './timeline';
import {blankPolicy} from '../policy';

it('普通段落变化不读取其他章节的事实',()=>{
  const row={chapter:2,get text():string{throw Error('无状态变化') }};
  expect(linked('雨停了。','风停了。',1,[row])).toEqual([]);
});
it('索引复用时更新已改正文，别名和改动前后的冲突结果均可靠',()=>{
  const row={chapter:2,text:'青衣客走进大厅。'};
  const p={...blankPolicy,aliases:[{name:'林川',alias:'青衣客',kind:'化名' as const,from:2}]};
  const compare=()=>linked('夜深。','林川战死了。',1,[row],[],p);
  expect(compare()).toMatchObject([{chapter:2,kind:'生死矛盾'}]);
  row.text='青衣客复活了。青衣客走进大厅。';
  expect(compare()).toEqual([]);
  expect(audit([row],[],p)).toEqual([]);
});
