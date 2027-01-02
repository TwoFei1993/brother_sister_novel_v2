import {correctFacts,blankPolicy,policySchema,instructions} from '../policy';
import {mindAudit} from '../graph/mind';
import {trimAnchors,trimRevision,applyRevision,numbered} from './revision';

it('局部修订不提前重复同一人物稍后才执行的离场动作',()=>{
 const after='许清笑了笑，转身走下另一侧台阶。';
 const fix='许清按了按腰间的水壶，这才转身走下另一侧台阶。';
 const edit=(line:string,tail:string)=>applyRevision('许清捡起水壶。\n“再会。”\n'+tail,JSON.stringify({edits:[{line:1,text:line}]}));
 expect(edit(fix,after)).toBe('许清按了按腰间的水壶。\n“再会。”\n'+after);
 for(const tail of [after.replace('许清','周航'),'许清又回来了。\n'+after,'许清说：“转身走下另一侧台阶。”'])
  expect(edit(fix,tail).startsWith(fix)).toBe(true);
});

it('同等分散线索优先保留连续关键短语与明确答复',()=>{
 const plot='方舟辨认录音中的短促哨声。';
 const body=['方舟在辨认昨日的录音。','“录音有短促哨声？”','“录音确有短促哨声。”'].join('\n');
 expect(trimAnchors(plot,body)).toEqual(['“录音确有短促哨声。”']);
});

it('同段里分散的三个独立线索可保护整段，两个名字或重叠字串不足以定位',()=>{
 const plot='方舟把相机交给姐姐。';
 const event='方舟拿出那台旧相机，塞进姐姐手里。';
 const body=['日落。',event,'无关的风声响了很久。','天亮。'].join('\n');
 expect(trimRevision(body,'{"remove":[2,3]}',6,25,0,false,[],plot)).toContain(event);
 expect(trimAnchors(plot,'方舟和姐姐走了。')).toEqual([]);
 expect(trimAnchors('方舟和小陈说起钟楼。','方舟。小陈钟。')).toEqual([]);
 expect(trimAnchors('当晚听到了警报声响起。','警报声响。')).toEqual([]);
});

it('章纲分句与连续六字片段可保护，重复片段和孤立名字不作为唯一落点',()=>{
 const body='小陈点灯。门外的雨打湿了窗纸。旧门上的铜锁。旧门上的铜锁。';
 expect(trimAnchors('他进屋，小陈点灯。暴雨打湿了窗纸。修理旧门上的铜锁。小陈说话。',body))
   .toEqual(['小陈点灯','雨打湿了窗纸']);
});

it('压缩保留章纲和作者订正中最后一处逐字落点，多处重复可删到剩一处',()=>{
 const text='入夜。\n他把钥匙交给姐姐。\n\n红灯熄灭。\n红灯熄灭。\n天亮。';
 const kept=trimRevision(text,'{"remove":[2,3,4]}',6,12,0,false,['他把钥匙交给姐姐','红灯熄灭']);
 expect(kept).toBe('入夜。\n他把钥匙交给姐姐。\n\n红灯熄灭。\n天亮。');
});
it('同时改句和删段不能先用替换抹掉受保护事实，也不要求补造原文未写的事实',()=>{
 const text='进门。\n签收人是小杨。\n多余的描述。\n天亮。';
 const run=(replacement:string)=>trimRevision(text,JSON.stringify({
   remove:[3],edits:[{line:2,text:replacement}]
 }),6,17,0,true,['签收人是小杨','另外的事']);
 expect(()=>run('不知道谁签收。')).toThrow('修订丢失受保护原句');
 expect(run('签收人是小杨！')).toContain('签收人是小杨！');
});
it('模型只删问答一半时保住另一半，双方都建议删除才整体删',()=>{
 const text='入夜。\n“钱呢？”\n\n“花完了。”\n天亮。';
 const trim=(remove:number[])=>trimRevision(text,JSON.stringify({remove}),6,12);
 expect(trim([2])).toBe(text);
 expect(trim([3])).toBe(text);
 expect(trim([2,3])).toBe('入夜。\n\n天亮。');
 expect(trim([3,2])).toBe(trim([2,3]));
 expect(trimRevision(text,'{"remove":[2,3]}',9,12)).toBe(text);
});

it('超长稿兼有外文或事实错误时，修订和精简使用同一份原始段号',()=>{
 const body='来信。\n\n重复说明。\nstranger来了。\n落款。';
 const edit={line:3,text:'陌生人来了。'};
 const run=(remove:number[],edits=[edit])=>trimRevision(body,JSON.stringify({remove,edits}),10,12,0,true);
 expect(run([2])).toBe('来信。\n\n陌生人来了。\n落款。');
 // 模型把待改行又列入删除清单时，具体修订优先，绝不把修正后的事实删掉。
 expect(run([2,3])).toBe(run([2]));
 expect(run([3])).toContain('陌生人来了。');
 expect(()=>run([2],[edit,edit])).toThrow();
 expect(()=>run([2],[{line:3,text:'[3] 新段。'}])).toThrow();
 expect(()=>run([2],[{line:3,text:'删除。\n另起一段。'}])).toThrow();
 expect(()=>trimRevision(body,JSON.stringify({remove:[2],edits:[edit]}),10,12)).toThrow();
});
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
it('只是描述状态，不把副词拼进人物姓名',()=>{
 expect(audit([row(1,'机芯只是停摆。'),row(3,'机芯只是完整地停在原处。')])).toEqual([]);
});
it('处所和非人物数量陈述不作身份变化',()=>{
 expect(audit([row(1,'里面是一台录音机。'),row(2,'里面是一只机械钟。')])).toEqual([]);
});
it('局部修订按原行号应用，忽略空行，不能重复修改或越界',()=>{
 const raw='他抬起头。\n\n屋里无人。\n她向他招手。';
 expect(numbered(raw)).toContain('[2] 屋里无人。');
 expect(numbered(raw,true)).toContain('[2] （5字）屋里无人。');
 expect(numbered('甲 乙。\n\n  丙。',true)).toBe('[1] （3字）甲 乙。\n[2] （2字）  丙。');
 const patch=(indices:number[])=>applyRevision(raw,JSON.stringify({edits:indices.map(line=>({line,text:'她在屋里。'}))}));
 expect(patch([2])).toBe(raw.replace('屋里无人。','她在屋里。'));
 for(const indices of [[1,1],[4],[5],[]])expect(()=>patch(indices)).toThrow();
});
it('局部修订同样保护唯一章纲原句和作者订正。重复表述可合并，未出现的内容不强补',()=>{
 const original='车停了。\n小陈签收了包裹。\n尾款由阿容结清。\n车停了。';
 const patch=(line:number,text='')=>applyRevision(original,JSON.stringify({edits:[{line,text}]}),
   ['车停了','小陈签收了包裹','尾款由阿容结清','没有出现的句子']);
 expect(()=>patch(2)).toThrow('修订丢失受保护原句');
 expect(()=>patch(3,'这笔账没人认。')).toThrow('修订丢失受保护原句');
 expect(patch(1)).toContain('车停了。');
 expect(patch(2,'小陈签收了包裹，才抬头。')).toContain('才抬头');
});

it('局部修订允许多段删除，保留替换条数、重复与越界保护',()=>{
 const body=Array.from({length:201},(_,i)=>'第'+i+'句话。').join('\n');
 const edits=Array.from({length:84},(_,i)=>({line:i+2,text:i===0?'改正。':''}));
 const patch=()=>applyRevision(body,JSON.stringify({edits}));
 expect(patch().split('\n').filter(Boolean)).toHaveLength(118);
 expect(patch()).toContain('改正。');
 edits.push({line:84,text:''});
 expect(patch).toThrow('行号异常');
 edits.pop();
 for(const e of edits.slice(0,61))e.text='替换。';
 expect(patch).toThrow();
});
it('两人各自使用普通手机不算转手，明确给出的物品仍检查',()=>{
 expect(audit([row(1,'林川握着手机。'),row(2,'沈青拿出手机。')])).toEqual([]);
 expect(audit([row(1,'林川把手机交给沈青。'),row(2,'林川拿出手机。')])[0]?.kind).toBe('物品归属');
});
it('事实规则只在章节区间命中，按长词优先替换一次，不猜人名且不递归',()=>{
 const rule={from:3,until:5,forbid:'甲.乙',replacement:'丙',reason:'原文登记为丙'};
 const p=policySchema.parse({...blankPolicy,factRules:[rule,{...rule,forbid:'甲',replacement:'丙'},{...rule,forbid:'丙',replacement:'丁'}]});
 expect(correctFacts(p,2,'甲.乙')).toBe('甲.乙');
 expect(correctFacts(p,3,'甲.乙和甲乙')).toBe('丙和丙乙');
 expect(correctFacts(p,6,'甲.乙')).toBe('甲.乙');
 expect(instructions(p,2)).not.toContain('原文登记为丙');
 expect(instructions(p,4)).toContain('原文登记为丙');
 expect(mindAudit(p,[row(4,'开头。\n甲.乙')])[0]).toMatchObject({chapter:4,line:2,kind:'事实约束'});
 expect(policySchema.safeParse({...p,factRules:[{...rule,until:1}]}).success).toBe(false);
});
it('并列描述的“一个是”不是身份变化',()=>{
 expect(audit([row(1,'一个是铅封旧伤，一个是封头崩角。')])).toEqual([]);
});
it('精简只删模型选中的中间段，保留开头和结尾，不低于下限',()=>{
 const text='开头。\n次要细节。\n重要情节。\n结尾。';
 expect(trimRevision(text,'{"remove":[1,4,2,3]}',10,12)).toBe('开头。\n\n重要情节。\n结尾。');
 expect(trimRevision(text,'{"remove":[1,4,2,3]}',13,14)).toBe(text);
});
it('替换结果保留原禁用串时不自动反复追加',()=>{
 const p={...blankPolicy,factRules:[{from:1,forbid:'值班室。',replacement:'值班室。事后归还。',reason:'借用'}]};
 const original='收到寄存的铜哨。'.repeat(5)+'值班室。';
 expect(correctFacts(p,1,original)).toBe(original);
 expect(mindAudit(p,[row(1,original)])[0]?.kind).toBe('事实约束');
});

it('不把并列方位、天气、状态与动作当成人物身份',()=>{
 for(const [a,b] of [['一边是斜纹','一边是横纹'],['石板仍是湿的','石板仍是凉的'],['照片上是三个人','照片上是男孩'],['皮肤是灰色的','皮肤是青黑色的'],['他却还是走进院子','他却还是抬头'],['哥哥是要守门','哥哥是没走']]){
   expect(audit([row(1,a+'。'),row(2,b+'。')])).toEqual([]);
 }
 expect(audit([row(1,'陆林是医生。'),row(2,'陆林是船长。')])[0]?.kind).toBe('身份矛盾');
});
it('不把代词和状语当人名，不将个人配备视为唯一，显式转交仍生效',()=>{
 expect(audit([row(1,'沈青握紧令牌。林川举起魔杖。'),row(2,'她立刻拿出令牌。右手已经握紧令牌。沈青举起魔杖。')])).toEqual([]);
 expect(audit([row(1,'林川把魔杖递给沈青。'),row(2,'林川举起魔杖。')])[0]?.kind).toBe('物品归属');
});
it('压缩留出复审余量，仅使用建议段落，不为余量再删大型段落',()=>{
 const body='开头。\n多余。\n啊。\n保留这段。\n结尾。';
 const raw='{"remove":[2,3,4]}';
 expect(trimRevision(body,raw,7,13)).toBe('开头。\n\n啊。\n保留这段。\n结尾。');
 expect(trimRevision(body,raw,7,13,2)).toBe('开头。\n\n保留这段。\n结尾。');
 expect(trimRevision(body,'{"remove":[2,4]}',7,13,2)).toContain('保留这段。');
});

it('持物的另一手不是第三人，仍保留有姓名的归属冲突',()=>{
 for(const hand of ['另一手','另一只手','一只手','一手','双手']){
  expect(audit([row(1,hand+'拿着对讲机。林川握着对讲机。')])).toEqual([]);
 }
 expect(audit([row(1,'沈青拿着对讲机。林川握着对讲机。')]).some(i=>i.kind==='物品归属')).toBe(true);
});
