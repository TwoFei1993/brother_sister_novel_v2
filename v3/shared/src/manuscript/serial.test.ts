import {it,expect} from 'vitest';
import {instructions,blankPolicy} from './policy';
import {scan} from './inspect';
it('章纲分项、长篇复用和日期在全书检查中可见',()=>{
  const text='旧船已靠岸，客人都已走远，岸上只剩一摞没人领取的包裹。街灯暗了，车站最后一趟班车也走了。';
  const rows=Array.from({length:20},(_,i)=>({chapter:i+1,text:i===0||i===19?text:'平静的夜晚'+i,plot:''}));
  rows[1]={chapter:2,text:'2026年5月8日，渡口。',plot:''};
  rows[2]={chapter:3,text:'2026年5月7日，雨停。',plot:'潜入皇宫密室盗取黄金地图'};
  const hits=scan(rows,50);
  expect(hits.some(h=>h.chapter===20&&/重复|复用/.test(h.kind+h.detail))).toBe(true);
  expect(hits.some(h=>h.chapter===3&&h.kind==='章纲')).toBe(true);
  expect(hits.some(h=>h.chapter===3&&/日期|时间/.test(h.kind+h.detail))).toBe(true);
});
it('对白比例漂移需要完整引号及足量样本',()=>{
  const normal='叙'.repeat(300);
  const rows=[normal,normal,normal,'“'+normal+'”'].map((text,i)=>({text,chapter:i+1}));
  expect(scan(rows,300).some(a=>a.kind==='对白变化')).toBe(true);
  rows[3]!.text='“'+normal;
  expect(scan(rows,300).some(a=>a.kind==='对白变化')).toBe(false);
});
it('人物状态按生效章切换，未到生效章不注入',()=>{
  const person={name:'甲',from:2,state:'门口',known:'',unknown:'钥匙'};
  const p={...blankPolicy,people:[{...person,from:6,state:'室内',unknown:''},person]};
  expect(instructions(p,1)).toBe('');
  expect(instructions(p,2)).toContain('钥匙');
  expect(instructions(p,6)).not.toContain('钥匙');
});