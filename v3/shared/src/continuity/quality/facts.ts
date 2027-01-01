import {numberOf} from './text';

type Person={name:string;state:string};
const value=/[零〇两一二三四五六七八九十百千万\d]+(?:月[零〇两一二三四五六七八九十\d]+日|点(?:整|[零〇两一二三四五六七八九十\d]+分)|元|分钟|秒)/g;
const key=(s:string)=>s.replace(/点整/g,'点零分').replace(/[零〇两一二三四五六七八九十百千万\d]+/g,x=>String(numberOf(x)));

/** 只有相同上下文内的单值替换才构成风险，删除整段、同值换写不算。 */
export function revisionRisks(before:string,after:string,names:string[],reasons:string[]=[]){
 const issues=new Set<string>();
 const supported=(old:string,next:string)=>reasons.some(reason=>{
   const [proof,prior]=reason.split('。修法：')[0]!.split('。对照：');
   return proof?.split('。证据：')[1]?.includes(old)&&prior?.includes(next);
 });
 const old=[...before.matchAll(value)],now=[...after.matchAll(value)];
 const has=(items:RegExpMatchArray[],s:string)=>items.some(m=>key(m[0])===key(s));
 for(const m of old){
   if(has(now,m[0]))continue;
   const prefix=before.slice(Math.max(0,m.index-6),m.index).split(/[，。！？\n]/).at(-1)!;
   if(prefix.length<2)continue;
   const matches=now.filter(n=>after.slice(0,n.index).endsWith(prefix)&&n[0].at(-1)===m[0].at(-1));
   const n=matches[0];
   if(matches.length===1&&n&&!has(old,n[0])&&!supported(m[0],n[0]))issues.add('修订改变数值「'+prefix+m[0]+'」→「'+prefix+n[0]+'」，无明确依据须恢复');
 }
 for(const name of new Set(names)){
   if(name.length<2||!before.includes(name))continue;
   for(const m of before.matchAll(/[\u4e00-\u9fff]+/g)){
     const at=m[0].indexOf(name);
     if(at<0)continue;
     const suffix=m[0].slice(at+name.length,at+name.length+4);
     if(suffix.length<2)continue;
     const start=name.slice(0,-1);
     const pos=after.indexOf(suffix);
     const changed=after.slice(pos-name.length,pos);
     if(pos>=name.length&&changed.startsWith(start)&&changed!==name&&!before.includes(changed)&&!names.includes(changed)&&!supported(name,changed))
       issues.add('修订疑似误改姓名「'+name+'」→「'+changed+'」，请恢复原名');
   }
 }
 return [...issues].slice(0,6);
}

/** 疑点仅交给模型结合对话和上下文核实，不能单凭词面要求改稿。 */
export function missingIds(text:string,plot:string){
 return (plot.match(/[〇零一二三四五六七八九\d]{3,}(?=号|车牌|面包车|车号|编号)/g)??[])
   .filter(id=>!key(text).includes(key(id)));
}

/** 仅从后续章纲取与本章身份相连的姓名，不能提前写出事件。 */
export function roleNames(plot:string,plans:readonly {plot:string}[]){
 const found=new Map<string,Set<string>>();
 for(const role of plot.match(/(?:老|小|前任|新任)?(?:[\u4e00-\u9fff]主|司机|医生|律师|船长|经理|队长|厂长|店长|教授|主任)(?=答应|表示|决定|将|[，。])/g)??[]){
   const names=new Set<string>();
   for(const p of plans){
     const name=p.plot.split(role)[1]?.match(/^([\u4e00-\u9fff]{2,3}?)(?=将|把|向|[，。])/u)?.[1];
     if(name&&!/^(?:答应|表示|决定|随后|已经|没有|当时|提出)/.test(name))names.add(name);
   }
   if(names.size===1)found.set(role,names);
 }
 return [...found].map(([role,names])=>role+'如需具名，核对章纲姓名：'+[...names][0]);
}

/** 称谓和姓名可能同指一人，单次来电只提出核对线索。 */
export function callerHint(text:string,plot:string){
 const planned=[...plot.matchAll(/(?:^|[。；，\n])(?:一个|一名)?([\p{Script=Han}]{2,6}?)(?:用视频打来|打来(?:了)?(?:电话|视频))/gu)];
 if(planned.length!==1)return;
 const calls=[...text.matchAll(/来电人是([\p{Script=Han}]{2,6})(?=[。，！\n])/gu)];
 if(calls.length!==1)return;
 const actor=planned[0]![1]!;
 const actual=calls[0]![1]!;
 if(actor.includes(actual)||actual.includes(actor)||plot.includes(actual))return;
 return '章纲来电方为「'+actor+'」，正文「'+calls[0]![0]+'」。请核对发起方和接听方，先排除同一人的不同称谓。';
}

const outcomes=[
 {goal:/决定(?:正式)?(?:聘用|录用|留用)|正式(?:聘用|录用|留用)/,
  pending:/继续试工|试用后再决定|合适[，,]?就留下/,done:/正式(?:来)?(?:上工|聘用|录用|留用)|不再试工|录用了|聘用了/},
 {goal:/正式签约|签下合同|签订合同/,pending:/再签|暂不签|推迟签约/,
  done:/签下了?合同|签订了?合同|签了字|签约完成/},
];

/** 仅供作者和语义复核定位，不能根据关键词自动改写决定。 */
export function outcomeHint(text:string,plot:string){
 for(const {goal,pending,done} of outcomes){
   const clause=plot.split(/[。！？；，\n]/).find(s=>goal.test(s)&&!/是否|尚未|还未|没有|不曾|暂不|拒绝|考虑|准备|计划|如果|拟定/.test(s));
   if(!clause)continue;
   const tentative=pending.exec(text);
   if(tentative&&!done.test(text.slice(tentative.index)))
     return '章纲「'+clause.slice(0,60)+'」要求结果落定，正文有「'+tentative[0]+'」，请核对后文是否已有明确决定或行动。';
 }
}

/** 仅给复核者提供定位线索，指代、物件和特殊人物设定仍须结合语境确认。 */
const nameLabels=(text:string)=>text.matchAll(/(?:姓名栏|姓名处|名字栏)[^。！？\n]{0,12}([一二两三四五六七八九十\d])个字[：:]\s*“?([\p{Script=Han}]{2,6})(?=[。”\n])/gu);

export function hasNameCountError(text:string){
 for(const match of nameLabels(text)){
   if(numberOf(match[1]!)!==[...match[2]!].length)return true;
 }
 return false;
}

function countHints(text:string,plot:string,people:Person[],pinned:string){
 const hints:string[]=[];
 const names=new Set(people.map(p=>p.name));
 const signature=/(?:落款|签名|签了名|签字|署名)[^。！？\n]{0,20}。\s*[^。！？\n]{0,16}(?:看着|盯着|望着|念出)(?:那|这)([一二两三四五六七八九十\d])个字。\s*“([\p{Script=Han}]{2,6})[。]?”/gu;
 for(const m of text.matchAll(signature)){
   if(names.has(m[2]!)&&numberOf(m[1]!)!==[...m[2]!].length){
     hints.push('核实签名后的姓名字数，排除另有人说话或称呼：「'+m[0]+'」');
     break;
   }
 }
 for(const m of nameLabels(text)){
   if(!names.has(m[2]!))continue;
   const after=text.slice(m.index+m[0].length,m.index+m[0].length+240);
   const ref=/(?:盯着|望着|看着|指着)[^，。！？\n]{0,10}(?:那|这)([一二两三四五六七八九十\d])个字/.exec(after);
   if(!ref||numberOf(ref[1]!)===numberOf(m[1]!)||/另[一外]|换成|第二[张份本]|翻页|改名|改写|新表|新签名|[个两]字[：:]/.test(after.slice(0,ref.index)))continue;
   hints.push('核对「'+m[0]+'」与「'+ref[0]+'」的姓名字数，先确认是否指向同一处。');
   break;
 }
 const limb=/(?:^|[。！？\n])([\p{Script=Han}]{2,4}?)(?:把|将)(?:自己的)?[两二2]只[左右](?:手|脚)(?:都|一起|同时)?(?:抬|举|伸|放|收|挥|挪)[^，。！？\n]{0,8}/gu;
 for(const m of text.matchAll(limb)){
   if(!names.has(m[1]!))continue;
   const state=people.find(p=>p.name===m[1])?.state;
   if(/多臂|多手|[三四六八]只[手脚]|[三四六八]臂|义肢|机械臂|假手|假脚|分身/.test([state,pinned,plot].join(' ')))continue;
   hints.push('请核对单人同侧手脚数量，排除特殊设定、道具或多人动作：「'+m[0].trim()+'」');
   break;
 }
 if(/半张(?:纸|申请|表|单)|一张(?:纸片|申请表|单据)/.test(plot)){
   const sheets=/(?:半张(?:申请|纸|表|单)|纸片)[^]{0,100}?(?:那|这)(?:两|二|2)张(?:表纸|申请|单据|纸片)/.exec(text);
   if(sheets&&!/另[一外]|两联|拆开|分成|第二张|取出|拿出|递来|又一张|新表/.test(sheets[0]))
     hints.push('核对纸张数量是否有交代，排除不同表单、另取一份或拆联：「'+sheets[0]+'」');
 }
 return hints;
}

function dialogueChecks(text:string,plot:string,pinned:string,names:readonly string[]){
 const hints:string[]=[];
 for(const m of text.matchAll(/“([^“”\n]{2,100})”([\p{Script=Han}]{2,6}?)(?:说|问|答|喊|道)(?=[。，：！？\n]|$)/gu)){
   const speaker=m[2]!;
   if(names.includes(speaker)&&['我和','我跟','我与','我、'].some(prefix=>m[1]!.includes(prefix+speaker))){
     hints.push('核对说话人是否把自己又列为另一个人，排除同名、转述和玩笑：'+m[0]);
     break;
   }
 }
 const doubled=/[看听走读写]了?一半半[^。\n]{0,8}/.exec(text);
 if(doubled)hints.push('核对是否误叠字，排除有意口吃：'+doubled[0]);
 const duration=/([看听]了?一半半?就(?:出来|离开|走|回去))[^]{0,1600}?([看听]完了|站了整场)/.exec(text);
 if(duration)hints.push('核对「'+duration[1]+'」与「'+duration[2]+'」的时长是否冲突，须确认是同一场、同一人且未中途返回。');
 const years=new Set([...plot.matchAll(/(?<![零一二三四五六七八九十百千万两\d])([零一二三四五六七八九十两\d]{1,3})年前/g)].map(m=>numberOf(m[1]!)));
 if(years.size===1&&/[一二三四五六七八九十两\d]岁/.test(text)){
   const [ago]=years;
   const ages:string[]=[];
   for(const name of new Set(names)){
     if(!name||name.length>12)continue;
     const suffix=pinned.split(name);
     if(suffix.length<2)continue;
     const age=suffix[1]!.match(/^(?:今年|现年|，今年|，现年)?([零一二三四五六七八九十两\d]{1,3})岁/);
     if(!age||!ago)continue;
     const at=numberOf(age[1]!)-ago;
     if(at>=0&&at<120)ages.push(name+'约'+at+'岁');
   }
   if(ages.length)hints.push('若设定为现龄，'+ago+'年前'+ages.slice(0,6).join('、')+'。按对话轮次辨认我和你，区分当年与现在，生日差、玩笑和反问不直接判错。须引用正文与原始依据，禁止引用本提示。');
 }
 const phone=/((?:电话|通话)(?:已经|已)?(?:断了|结束了|挂断了))([^]{0,700}?)(通话(?:时间|计时|时长)(?:还在|仍在|仍然在)(?:跳|走|增加|继续))/.exec(text);
 if(phone&&!/重拨|打回|回拨|又打|再拨|重新|来电|接起|接通|拨通|另一通|第二通/.test(phone[2]!))
   hints.push('核实「'+phone[1]+'」和「'+phone[3]+'」是否同一通电话，排除误以为挂断、重拨或其他设备。');
 const conditional=/(?:要是|如果|万一)[^。！？\n]{0,20}(?:不|没|拒绝)[^。！？\n]{1,12}？[”」]?\s*[“「]?(?:那|就|你就|我就)[^。！？\n]{1,26}/.exec(text);
 if(conditional)hints.push('核对否定条件与回答是否接反，排除故意反对、玩笑与反讽：'+conditional[0]);
 return hints;
}

function countdownHint(text:string){
 const n='([零〇两一二三四五六七八九十0-9]{1,3})';
 const time=n+'点(?:整|'+n+'分)?';
 const plan=new RegExp(time+'(?:还有一场|开场|开演)','g');
 const clock=new RegExp(time,'g');
 for(const m of text.matchAll(new RegExp(n+'分钟后开[场演]','g'))){
   const near=text.slice(Math.max(0,m.index-1000),m.index);
   const start=[...near.matchAll(plan)].at(-1);
   const now=[...near.matchAll(clock)].at(-1);
   if(!start||!now||start.index>=now.index||near.length-now.index>600)continue;
   if(/改期|提前|推迟|延迟|另(?:一场|有安排)|散场|次日|第二天|小时后|分钟后|过了|转眼/.test(near.slice(start.index)))continue;
   const minutes=(v:RegExpMatchArray)=>numberOf(v[1]!)*60+numberOf(v[2]??'零');
   const gap=(minutes(start)-minutes(now)-numberOf(m[1]!)+1440)%720;
   if(gap>=15&&gap<=705)return '核对开演倒计时是否留足过渡：'+start[0]+'、'+now[0]+'、'+m[0]+'。排除不同场次或省略的时间。';
 }
}
export function reviewHints(text:string,plot:string,people:Person[],pinned='',knownNames=people.map(p=>p.name)){
 const hints:string[]=[];
 const countdown=countdownHint(text);
 if(countdown)hints.push(countdown);
 for(const m of text.matchAll(/先(解下|拆下|取下|摘下|卸下|脱下)([\u4e00-\u9fff]{2,8})[，。；]/g)){
   const after=text.slice(m.index+m[0].length,m.index+220);
   const repeat=new RegExp('(?:^|[。！？；\\n])\\s*'+m[2]+'(?:最后|这才|随后)(?:从[^，。！？\\n]{1,8})?'+m[1]).exec(after);
   if(!repeat||/(?:又|重新|再).{0,10}(?:系好|系上|装上|扣好|穿上|戴上|挂上|绑好|固定好)|装回|放回|另一|第二件/.test(after.slice(0,repeat.index)))continue;
   hints.push('核对是否重复拆卸同一部件，排除重装、不同物件和回述：'+m[0]+'…'+repeat[0].trim());
   break;
 }
 const clockSwitch=/(慢钟|快钟)[^。！？\n]{0,36}[。！？]\s*[^。！？\n]{0,15}把(快钟|慢钟)拨/.exec(text);
 if(clockSwitch&&clockSwitch[1]!==clockSwitch[2])
   hints.push('确认是否同一座钟被说成既快又慢，排除两个时钟：'+clockSwitch[0]);
 for(const m of text.matchAll(/连同(申请|文件|登记表|合同|单据|借条|收据|信封|证件|票根)(?:表|书|单)?(?:一起|一并)?递/g)){
   const context=text.slice(Math.max(0,m.index-600),m.index);
   const at=context.lastIndexOf('接过');
   if(at<0)continue;
   const handoff=context.slice(at);
   if(!handoff.slice(0,85).includes(m[1]!)||/还给|交还|归还|拿回|取回|递回|退回|递还|另一|第二份|副本/.test(handoff))continue;
   hints.push('核对「'+handoff.slice(0,45)+'」到「'+m[0]+'」之间是否漏写归还。先区分递交人、接收人、转交第三人和不同物件。');
   break;
 }
 const outcome=outcomeHint(text,plot);
 if(outcome)hints.push(outcome);
 const caller=callerHint(text,plot);
 if(caller)hints.push(caller);
 const held=/(?:掌心|手心|手掌)里?(?:还)?(?:躺着|握着|托着|攥着|放着)[^。！？\n]{1,32}[^]{0,150}?(?:空空的手掌|空手掌|掌心空空|掌心里?什么也没有)/.exec(text);
 if(held&&!/收起|拿走|递给|放下|塞回|交给|落下|掉落|另一只|想起|当年/.test(held[0]))
   hints.push('核实手中物件前后是否一致，排除换手、交接或不同人物后再判断：'+held[0]);
 for(const pattern of [
   /(?:船|轮渡)(?:已经|已)?靠(?:岸|稳)了?[^]{0,500}?(?:船|轮渡)[^。！？\n]{0,12}(?:驶过江心|仍在航行|还在江心)/,
   /(?:车|列车)(?:已经|已)?到站了?[^]{0,300}?(?:列车|火车)仍在[^。！？\n]{0,10}行驶/
 ]){
   const trip=pattern.exec(text)?.[0];
   if(trip&&!/再次|重新|离岸|启程|发车|开船|当年|那天|回忆|假如/.test(trip))
     hints.push('核实行程是否先写抵达又写在途，排除不同班次、预告和回忆：'+trip.slice(0,15)+'…'+trip.slice(-18));
 }
 for(const id of missingIds(text,plot)){
   hints.push('核对章纲指定编号是否遗漏：'+id);
 }
 if(/命令|指示/.test(plot)){
   const relay=text.match(/[^。，“”\n]{1,10}(?:照着通知|代为传达|转达命令)[^。，”\n]{0,12}/);
   if(relay)hints.push('核对新增传令人的知情来源、责任及后续交代：'+relay[0]);
 }
 const lines=text.split(/\n+/);
 for(const {name,state} of people){
   const gender=state.match(/(?:^|[，、；])([男女])性?(?:[，、；。]|$)/)?.[1];
   if(name.length===2&&plot.includes(name)){
     const variants=lines.filter(s=>/^(?:..)(?:的|没有|说|把|在|将|走|站|抬|转|从|向|对)/.test(s)).map(s=>s.slice(0,2)).filter(n=>n[0]===name[0]&&n!==name&&/^[\u4e00-\u9fff]{2}$/.test(n)&&!knownNames.includes(n)&&!plot.includes(n));
     const other=variants.find(n=>variants.filter(v=>v===n).length>=2);
     if(other)hints.push('核对姓名是否误写：'+name+'与'+other+'，先排除不同人物');
   }
   if(!gender)continue;
   const wrong=gender==='女'?'他':'她';
   const relative=wrong==='他'?/哥哥|弟弟|父亲|爸爸|丈夫|儿子|爷爷|外公/:/姐姐|妹妹|母亲|妈妈|妻子|女儿|奶奶|外婆/;
   const line=lines.find((s,i)=>{
     if(s.includes(name+'为什么')&&lines[i+1]?.includes(wrong+'的动机'))return true;
     if(!s.startsWith(name))return false;
     const narration=s.slice(name.length,80).split(/[：“”]/)[0]!;
     for(let at=narration.indexOf('，'+wrong);at>=0;at=narration.indexOf('，'+wrong,at+2)){
       const before=narration.slice(0,at);
       const last=before.lastIndexOf(name);
       const context=last<0?before:before.slice(last+name.length);
       const boundary=Math.max(context.lastIndexOf('。'),context.lastIndexOf('！'),context.lastIndexOf('？'));
       if(boundary>=0&&context.slice(0,boundary).replaceAll('其他','').includes(wrong))continue;
       if(relative.test(context))continue;
       const previous=(context.split(/[，。！？；]/).at(-1)??'').replaceAll('其他','');
       const title=previous.match(/^(经理|主任|老师|医生|师傅|队长|老板|店长|局长|护士)的/)?.[1];
       if(title&&!name.endsWith(title)&&context.slice(0,context.lastIndexOf(previous)).includes(title))continue;
       const next=narration.slice(at+2).split(/[，。！？；]/)[0]!.replaceAll('其他','');
       const expected=wrong==='他'?'她':'他';
       // “听完甲和乙的汇报后”里两人是宾语。仅提示核对延续的主语，不自动改代词。
       if(/^听完[\u4e00-\u9fff]{2,4}(?:和|与|、)[\u4e00-\u9fff]{2,4}的(?:说明|汇报|陈述)后$/.test(previous)
         &&/^(?:先|随即|立即|便|马上)/.test(next)&&!next.includes(expected)
         &&!knownNames.some(n=>n&&n!==name&&context.slice(0,-previous.length).includes(n)))return true;
       if(previous.includes(wrong)||previous.includes(expected)||next.includes(expected))continue;
       if(!knownNames.some(n=>n&&n!==name&&context.includes(n)))return true;
     }
     return false;
   });
   if(line)hints.push('核实'+name+'（'+gender+'）的指代，先排除其他主语：'+line.slice(0,90));
 }
 const event=pinned.match(/([一二三四五六七八九十\d]+月[一二三四五六七八九十\d]+日)[^。]{0,24}事故/);
 const note=text.match(/日期(?:是|为)([一二三四五六七八九十\d]+月[一二三四五六七八九十\d]+日)/);
 if(event&&note&&/事故后的?第二天/.test(text)){
   const [month,day]=key(event[1]!).split(/[月日]/);
   if(Number(day)<=26&&key(note[1]!)!==month+'月'+(Number(day)+2)+'日')
     hints.push('事故日'+event[1]+'，事故后第二天按加两日核算；确认「'+note[0]+'」是否同一事件，勿混算首日');
 }
 if(/结论撤销.{0,16}责任撤销/.test(text))hints.push('区分被撤销的原结论与新复核结论，检查归档措辞');
 return [...new Set([...hints,...dialogueChecks(text,plot,pinned,knownNames),...countHints(text,plot,people,pinned)])].slice(0,8);
}

/** 区分约定日期和实际进入该日的叙述。跨章同日叙事合理，只提示复核。 */
export function deadlineHints(text:string,index:number,plans:readonly {index:number;plot:string}[]){
 const hints:string[]=[];
 for(const m of text.matchAll(/^(?:到了|转眼到了|已是)?(月底|月末|年底|年末|除夕|元旦|春节)(?:当天|那天|这天)(?:早上|清晨|下午|上午|晚上|傍晚|中午|一早)?[^，。\n]{0,9}，[^。！？\n]{2,55}/gm)){
   if(/将要|准备在|计划|约定|打算|假如|届时|如果|会在|应该|应当/.test(m[0]))continue;
   const next=plans.find(p=>p.index>index+1&&p.plot.includes(m[1]!));
   if(next)hints.push('正文疑似已进入约定日期「'+m[0]+'」。核对第'+next.index+'章「'+next.plot.slice(0,90)+'」之前是否仍有跨日行动；允许同日分章、回忆和不同年份。');
   if(hints.length===2)break;
 }
 return hints;
}
