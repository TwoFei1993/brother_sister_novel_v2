import {it,expect} from 'vitest';
import {suggest} from './identity';
import {instructions,blankPolicy} from '../policy';
import {audit} from '../continuity/timeline';

it('旧设定已知可作为来源，有效转告后解除未知约束',()=>{
  const p={...blankPolicy,people:[
    {name:'林川',from:1,state:'',known:'铜锁已开',unknown:''},
    {name:'沈青',from:1,state:'',known:'',unknown:'铜锁已开；地宫入口'}],
    knowledge:[{name:'沈青',source:'林川',from:3,fact:'铜锁已开'}]};
  expect(instructions(p,3)).toContain('林川 → 沈青');
  expect(instructions(p,3)).toContain('禁止提前知晓：地宫入口');
  expect(audit([{chapter:3,text:'沈青知道铜锁已开。'}],p.people,p)).toEqual([]);
});
it('明确的化名、真名、称谓、伪装可供确认，否定句不写入',()=>{
  const text='林川化名青衣客。青衣客的真名是林川。\n沈青假扮侍卫。白河人称白爷。林川没有化名小白。';
  expect(suggest([{chapter:3,text}]).map(a=>[a.name,a.alias,a.kind,a.line])).toEqual([
    ['林川','青衣客','化名',1],['沈青','侍卫','伪装',2],['白河','白爷','称谓',2]]);
});
it('别名接续真名的生死与物品，保留原句',()=>{
  const p={...blankPolicy,aliases:[{name:'林川',alias:'青衣客',kind:'化名' as const,from:2}]};
  const book=[{chapter:1,text:'沈青把玉佩交给林川。林川战死了。'},{chapter:2,text:'青衣客拿出玉佩。'}];
  expect(audit(book,[],p)).toMatchObject([{kind:'生死矛盾',subject:'林川',quote:'青衣客拿出玉佩'}]);
});
