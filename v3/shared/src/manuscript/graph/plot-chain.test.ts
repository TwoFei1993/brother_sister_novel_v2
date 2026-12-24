import {it,expect} from 'vitest';
import {trace,broken} from './chain';
import {impacts} from '../editing/impact';
import {blankPolicy,policySchema} from '../policy';

const links=[
  {from:2,cause:'拿到密钥',due:4,effect:'开启地宫',hintId:'key'},
  {from:1,cause:'救下林川',due:2,effect:'拿到密钥'},
  {from:1,cause:'救下林川',due:3,effect:'结为兄弟'},
];
const rows=[{chapter:1,text:'林川离开'},{chapter:2,text:'拿到密钥'},{chapter:3,text:'开启地宫'},{chapter:4,text:'雨停了\n开启地宫'}];
it('按章号和短语接续，缺失中间正文也能传递，忽略重复边',()=>{
  expect(trace([...links,...links],1,'救下林川').map(t=>t.due)).toEqual([2,3,4]);
  expect(trace(links,3,'拿到密钥')).toEqual([]);
  expect(broken(links,[rows[0]!],[{id:'key',desc:'铜锁'}])).toEqual(expect.arrayContaining([
    expect.objectContaining({chapter:4,detail:expect.stringMatching(/救下林川.*拿到密钥.*开启地宫.*铜锁/)})]));
});
it('改稿仅标注对应章节的因果，不替换后文',()=>{
  const hits=impacts('救下林川','林川离开',1,rows,links);
  expect(hits.map(h=>h.chapter)).toEqual([2,4]);
  expect(hits[1]).toMatchObject({line:2,draft:'开启地宫',changes:[{cause:true,depth:2}]});
});
it('旧策略兼容，拒绝倒置区间',()=>{
  expect(policySchema.parse(blankPolicy)).toEqual(blankPolicy);
  expect(policySchema.safeParse({...blankPolicy,aliases:[{name:'甲',alias:'乙',from:3,until:2,kind:'化名'}]}).success).toBe(false);
});
