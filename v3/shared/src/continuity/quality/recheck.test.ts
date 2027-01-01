import {expect,it} from 'vitest';
import type {MessageVersion} from '../../message';
import {revisionChecks} from './recheck';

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
