import {it,expect} from 'vitest';
import {audit,linked} from './timeline';
import {impacts} from '../editing/impact';

const row=(chapter:number,text:string)=>({chapter,text});
const secret={name:'沈青',from:1,state:'',known:'',unknown:'密道入口；玉佩来历'};
const people=[secret,{...secret,from:12,known:'密道入口',unknown:'玉佩来历'}];

it('乱序二十章，定位四类矛盾并保留前文依据',()=>{
  const book=Array.from({length:20},(_,i)=>row(i+1,'一夜无话。'));
  book[0]=row(1,'林川是捕快。沈青把玉佩交给了林川。');
  book[2]=row(3,'灯灭了。\n林川战死了。');
  book[5]=row(6,'沈青拿出玉佩。');
  book[6]=row(7,'夜深了。\n林川走进大厅。');
  book[7]=row(8,'沈青早已知道密道入口。');
  book[8]=row(9,'林川复活了。林川说道：“我回来了。”');
  book[10]=row(11,'林川是大夫。');
  book[12]=row(13,'沈青知道密道入口。');
  const issues=audit(book.reverse(),people);
  expect(issues.map(i=>[i.kind,i.chapter,i.line])).toEqual([
    ['物品归属',6,1],['生死矛盾',7,2],['秘密泄露',8,1],['身份矛盾',11,1]]);
  expect(issues[1]?.detail).toContain('第3章第2行');
  expect(issues[1]?.detail).toContain('林川战死了');
});
it('转职、复活、回收和再次转交后使用新状态',()=>{
  expect(audit([row(1,'林川是捕快。林川死了。玉佩归沈青所有。'),
    row(2,'林川死而复生。林川成了大夫。沈青将玉佩还给林川。'),
    row(3,'林川是大夫。林川拿出玉佩。林川把玉佩交给沈青。沈青握着玉佩。')])).toEqual([]);
});
it('否定、传闻、对话、假设、回忆不建立事实或触发死亡冲突',()=>{
  expect(audit([row(1,'林川并没有死。据说林川死了。“林川死了。”'),
    row(2,'林川走进院子。林川死了。'),
    row(3,'如果林川复活了，林川会回来吗？回想当年，林川笑着走来。林川的遗物仍在。')])).toEqual([]);
});
it('身份撤销、无死亡依据的复活与错误转交',()=>{
 const list=audit([row(1,'林川不再是捕快。沈青还活着。玉佩属于林川。'),
   row(2,'林川仍是捕快。沈青复活了。赵三把玉佩交给沈青。')]);
 expect(list.map(i=>i.kind)).toEqual(['身份矛盾','生死矛盾','物品归属']);
 expect(audit([row(2,'沈青复活了。')])).toEqual([]);
});
it('秘密限定到人物和时间，避免旁人提及与否定误报',()=>{
 const list=audit([row(2,'林川说出了密道入口。沈青并不知道密道入口。沈青看着玉佩来历的记录。'),
  row(11,'沈青说：“我知道密道入口。”'),row(12,'沈青说出了密道入口。沈青透露了玉佩来历。')],people);
 expect(list.map(i=>i.chapter)).toEqual([11,12]);
});
it('改稿删除复活，发现后文动作，但排除原来就有的矛盾和再次复活后的动作',()=>{
 const rows=[row(1,'林川死了。玉佩归沈青所有。'),row(3,'一夜过去。'),row(4,'赵三拿出玉佩。\n林川推开门。'),
   row(5,'林川复活了。林川说话了。')];
 const hits=linked('林川复活了。','一夜过去。',3,rows);
 expect(hits.map(x=>[x.chapter,x.line])).toEqual([[4,2]]);
 expect(hits[0]?.detail).toContain('林川死了');
});
it('前文禁止知情与物品转交在同一段合并，保留原稿等待判断',()=>{
 const before='窗外下起了大雨。',after='沈青不知道密道入口。沈青把玉佩交给林川。';
 const target='沈青说出密道入口。沈青取出玉佩。';
 const hits=impacts(before,after,1,[row(1,after),row(5,target)]);
 expect(hits).toHaveLength(1);
 expect(hits[0]?.draft).toBe(target);
 expect(hits[0]?.conflicts?.map(x=>x.kind)).toEqual(['秘密泄露','物品归属']);
});
it('向不知情者直接泄密与主动获知可区分，避免公开旁人的秘密',()=>{
  const list=audit([row(4,'林川告诉赵三密道入口。林川告诉沈青密道入口。'),
    row(5,'林川知道玉佩来历。沈青得知玉佩来历。')],people);
  expect(list.map(i=>i.subject)).toEqual(['沈青·密道入口','沈青·玉佩来历']);
});
it('删除转交后应追溯上一持有者，补上交接后恢复',()=>{
  const rows=[row(1,'林川持有青玉令。'),row(20,'沈青取出青玉令。')];
  const original='林川将青玉令交给沈青。';
  const [issue]=linked(original,'雨停了。',10,rows);
  expect(issue).toMatchObject({chapter:20,kind:'物品归属',prior:{chapter:1}});
  expect(linked(original,'林川把青玉令赠给沈青。',10,rows)).toEqual([]);
});
it('约束范围内的回忆对白、疑问与泛称不作为当前身份',()=>{
  expect(audit([row(1,'林川是捕快。林川死了。'),
    row(2,'林川是个好人。林川是为了妹妹。林川复活了吗？林川的信上写着：“林川复活了。”'),
    row(3,'林川走了进来。')]).map(i=>i.kind)).toEqual(['生死矛盾']);
});
it('禁止把合法转交、复活后的段落机械替换成新设定',()=>{
  const before='林川是捕快。',after='林川是大夫。';
  const rows=[row(1,after),row(3,'林川当上了捕快。'),row(4,'林川是捕快。')];
  expect(impacts(before,after,1,rows)).toEqual([]);
});
it('身份候选只修订同一人的明确称谓，不替换别人',()=>{
 const before='林川是捕快。',after='林川是大夫。';
 const rows=[row(1,after),row(4,'林川仍是捕快。赵三是捕快。')];
 const hits=impacts(before,after,1,rows);
 expect(hits[0]?.draft).toBe('林川仍是大夫。赵三是捕快。');
 expect(hits[0]?.conflicts?.[0]?.prior.chapter).toBe(1);
});
it('转交发生变更不能把人物名在后文全局换掉',()=>{
 const before='林川把玉佩交给沈青。',after='林川把玉佩交给赵三。';
 const rows=[row(2,'沈青在河边。'),row(3,'沈青掏出玉佩。')];
 const hits=impacts(before,after,1,rows);
 expect(hits.map(h=>h.chapter)).toEqual([3]);
 expect(hits[0]?.draft).toBe('沈青掏出玉佩。');
});
it('重复叙述不知情不会解除作者锁定，后续时间点如期解除',()=>{
 const issues=audit([row(2,'沈青不知道密道入口。'),row(4,'沈青得知密道入口。'),row(12,'沈青知道密道入口。')],people);
 expect(issues.map(i=>i.chapter)).toEqual([4]);
});
it('手工设定和同章后填项有效，不向前套用未来身份',()=>{
 const list=audit([row(1,'林川说。'),row(3,'林川推门。'),row(4,'林川是大夫。')],
 [{...secret,name:'林川',from:3,state:'活着'},{...secret,name:'林川',from:3,state:'已死亡；身份：捕快'}]);
 expect(list.map(i=>i.kind)).toEqual(['生死矛盾','身份矛盾']);
});
