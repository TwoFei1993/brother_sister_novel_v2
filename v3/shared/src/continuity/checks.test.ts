import {timeEvidence,reusedPassage} from './checks';
import { BASE,makeBook } from '../engine/__tests__/worldbook-fixtures';
import { scanWorldInfo } from '../engine/worldbook/scan';
import { mergeForeshadows } from '../engine/prompt/novel/memory-extract';
import { expect, it } from 'vitest';
import { chronology, diagnose, cue, recall, rankWorld } from './checks';
it('昨日转述保留原话及独立钟点，不混入无关或后章事件',()=>{
  const rows=['今晚发货，押金也行。\n今天六点以前送到仓库。','今晚送药。','今晚发货，押金也行。'].map((content,i)=>({chapter:{index:i+1},content}));
  expect(timeEvidence('你昨晚说押金也行。\n今天六点以前送到仓库。',3,rows)).toEqual([
    '第1章第1行：今晚发货，押金也行。','第1章第2行：今天六点以前送到仓库。']);
  expect(timeEvidence('昨晚有雨。',3,rows)).toEqual([]);
});
const body = '少年沿着废旧的铁路向北走了很久，直到傍晚才见到那座传说中的车站。站台上还留着一个挂满冰霜的木箱。';
it('忽略标题和空白，识别前章重复并排除未来章节',()=>{
  const past=[{chapter:{index:1},content:'# 标题\n'+body}];
  expect(diagnose(body,2,past).duplicate).toBe(1);
  expect(diagnose(body,1,past).duplicate).toBeUndefined();
  expect(diagnose(body+'\n'+body.replace('傍晚','夜里'),1,[]).lines).toEqual([1]);
});
it('按目标章提醒回收，不提前泄露',()=>{
  expect(cue(5,2)).toContain('提前');
  expect(cue(5,5)).toContain('本章');
  expect(cue(5,7)).toContain('逾期');
});
it('历史记忆只取之前章节并按线索召回',()=>{
  const rows=Array.from({length:9},(_,i)=>({chapter:{index:i+1},content:i===0?'藏着青铜钥匙。':'无关事件'+i}));
  const s=recall(rows,9,'青铜钥匙');
  expect(s).toContain('青铜钥匙');
  expect(s).not.toContain('无关事件8');
});
it('常驻条目保留，相关条目优先并去重',()=>{
  const rows=[{content:'常驻',constant:true},{content:'别处'},{content:'钥匙'},{content:'钥匙'}];
  expect(rankWorld(rows,'钥匙',4).map(r=>r.content)).toEqual(['常驻','钥匙']);
});

it('明确日期倒退时提示，回忆和无效日期不误报',()=>{
  const past=[{chapter:{index:1},content:'2025年10月2日。'}];
  expect(chronology('2025年8月12日',2,past)).toContain('倒退');
  expect(chronology('回忆起2025年8月12日',2,past)).toBe('');
  expect(chronology('2025年2月30日',2,past)).toBe('');
});

it('自动伏笔保留回收期限，已回收后重埋不复用编号',()=>{
  const fresh=[{desc:'桥下的旧信'}];
  const first=mergeForeshadows([],1,fresh)[0]!;
  const pending=mergeForeshadows([{...first,dueAt:4}],2,fresh);
  expect(pending).toEqual([{...first,dueAt:4}]);
  const next=mergeForeshadows([{...first,resolved:true}],6,fresh);
  expect(next).toHaveLength(2);
  expect(next[1]!.id).not.toBe(first.id);
});

it('同一线索命中多章时优先最近状态，入选后仍按章号排列',()=>{
  const rows=Array.from({length:10},(_,i)=>({chapter:{index:i+1},content:'青铜钥匙交接'+(i+1)}));
  expect(recall(rows,11,'青铜钥匙').split('\n')).toEqual(
    [6,7,8,9,10].map(n=>'第'+n+'章末：青铜钥匙交接'+n));
});

it('中文章标题不能掩盖跨章同文，乱序加载时仍比较最近两章',()=>{
  const old={chapter:{index:5},content:'第5章 归来\n'+body};
  expect(diagnose('第六章 重逢\n'+body,6,[old]).duplicate).toBe(5);
  const older=[1,2].map(index=>({chapter:{index},content:'短句'}));
  expect(diagnose(body+'\n天亮了。',6,[old,...older]).lines).toEqual([0]);
});
it('无关的时间词不遮蔽当下的明确日期倒退',()=>{
  const past=[{chapter:{index:3},content:'2026年6月5日。'}];
  expect(chronology('2026年5月4日。她曾经路过这里。',4,past)).toContain('倒退');
});
it('预算按最终注入的原始长度计，不因空格绕过预算',()=>{
  expect(rankWorld([{content:'  门  '}],'门',1)).toEqual([]);
});
it('乱序载入仍召回最近两章',()=>{
  const rows=[3,2,1].map(index=>({chapter:{index},content:'线索'+index}));
  expect(recall(rows,4,'')).toBe('第2章末：线索2\n第3章末：线索3');
});

it('世界书超预算项目从正文和命中清单同步移除，禁用条目不能召回',()=>{
  const books=[makeBook('world',[
    {uid:1,constant:true,content:'常驻'},
    {uid:2,key:['钥匙'],content:'铜锁'},
    {uid:3,key:['钥匙'],content:'这条太长了'},
    {uid:4,constant:true,disable:true,content:'禁用'},
  ])];
  const scan=scanWorldInfo({books,chatTexts:['钥匙'],settings:BASE,retrieval:{query:'钥匙',budget:4}});
  expect(scan.before).toEqual(['常驻','铜锁']);
  expect(scan.activatedIds).toEqual(['world:1','world:2']);
});
it('任意起点连续照搬160字也能定位，159字和未来章节不误报',()=>{
 const copy=Array.from({length:160},(_,i)=>i%20===0?'。':String.fromCharCode(0x4e00+i)).join('');
 const rows=[{chapter:{index:2},content:'曾经'+copy+'旧事'}];
 for(const n of [1,42,79,80,81]){
   expect(reusedPassage('雨'.repeat(n)+copy+'风',3,rows)).toBe(2);
 }
 expect(reusedPassage('风'+copy.slice(1)+'雪',3,rows)).toBeUndefined();
 expect(reusedPassage(copy,1,rows)).toBeUndefined();
});
it('分行问答报时带回事件背景，不能仅靠相同的几分钟挤掉预定时刻',()=>{
  const rows=[{chapter:{index:1},content:'“晚饭几点？”\n“九点。”\n\n她回头问：“下一场几点？”\n\n“七点。”\n挂钟慢了五分钟。'}];
  const text='五点四十分，喇叭响了。\n“五分钟后开演。”';
  const answers=timeEvidence(text,2,rows);
  expect(answers.some(x=>x.includes('下一场几点？')&&x.includes('七点。'))).toBe(true);
  expect(answers.join('')).not.toContain('九点');
  expect(timeEvidence('五分钟后发车。',2,rows).join('')).not.toContain('七点');
  expect(timeEvidence(text,1,rows)).toEqual([]);
});
it('跨章取回正文中部的时刻证据，只读当前版本，不误取未来和无关时刻',()=>{
  const rows=[
    {chapter:{index:2},content:'餐厅九点半开门。\n船钟两点零七分敲响，钟远随即预警。\n'+body.repeat(10)},
    {chapter:{index:4},content:'船钟三点敲响。'},
    {chapter:{index:5},content:'船钟四点敲响。'},
  ];
  const text='钟远听见船钟在两点零六分敲响。';
  expect(timeEvidence(text,4,rows)).toEqual(['第2章第2行：船钟两点零七分敲响，钟远随即预警。']);
  rows[0]!.content='毫不相干。';
  expect(timeEvidence(text,4,rows)).toEqual([]);
});
