import {expect,it} from 'vitest';
import type {MessageVersion} from '../../message';
import {groupCheck,revisionChecks} from './recheck';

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
