import type {Message,MessageVersion} from '../../message';
import {numberOf} from './text';

/** 只在自动分段拼接时排除回声，保留对白、短句和未追加新文的异常响应。 */
export function segmentEcho(prev:string,next:string){
  const sentence=next.match(/^\s*([^。！？“”「」『』"：\n]{16,120}。)/u);
  if(!sentence||!prev.trimEnd().endsWith(sentence[1]!))return next;
  const before=prev.trimEnd().slice(0,-sentence[1]!.length);
  if(before&&!/[。！？\n]$/.test(before))return next;
  const rest=next.slice(sentence[0].length).trimStart();
  return rest&&!/^[”」』]/.test(rest)?rest:next;
}

export function decisionGuide(plot:string){
  if(/本想|原想|原本|打算|犹豫/.test(plot)&&/(?:看见|看到|听到|听见|得知|发现)[\s\S]{1,90}答应/.test(plot))
    return '核对答应之前先有犹豫、亲眼看见或得知的触发事件，再改变决定。上章若留下邀请，不可开篇就答应。区分试探与正式承诺。';
  return '';
}

/** 作者指定的收尾原句已是正文最后一句，交给整章审核，不额外续一段。 */
export function reachedQuotedEnding(body:string,plot:string){
  const end=/(?:章末|结尾|最后一句|最后一幕)[^。！？\n]{0,80}?[“「]([^“”「」\n]{6,80})[”」][。！\s]*$/u.exec(plot);
  if(!end||/不(?:要|能|得|可)|禁止|避免|留给下章/.test(end[0].split(/[“「]/)[0]!))return false;
  const core=end[1]!.replace(/[。！？]$/u,'');
  const last=body.trimEnd().match(/[“「]([^“”「」\n]+)[”」][。！]?$/u);
  return last?.[1]?.replace(/[。！？]$/u,'')===core;
}

/** 只拆出独立且肯定的章末指令，不在引号内按句号切分。 */
export function quotedPlan(plot:string){
  const m=/^([^“”「」『』"《》()（）\n]+[。！？])\s*((?:章末|结尾|最后一句|最后一幕)[^。！？“「\n]{0,80}(?:“[^“”\n]{6,80}”|「[^「」\n]{6,80}」)[。！]?)\s*$/u.exec(plot);
  if(!m||/倒叙|插叙|前半|后半|首段|开场就|一开始就/.test(m[1]!))return;
  if(/不(?:要|能|得|可)|禁止|避免|留给下章/.test(m[2]!.split(/[“「]/)[0]!))return;
  return {lead:m[1]!,ending:m[2]!};
}

/** 首段字数不足却已给出单独成段的指定原句时，只补结尾之前的正文。 */
export function holdEnding(body:string,plot:string){
  if(!quotedPlan(plot)||!reachedQuotedEnding(body,plot))return;
  const last=body.trimEnd().split('\n').at(-1)!.trim();
  if(!/^(?:“[^“”]+”|「[^「」]+」)[。！]?$/.test(last))return;
  const prefix=body.slice(0,body.lastIndexOf(last)).trimEnd();
  const core=last.slice(1).split(/[”」]/)[0]!.replace(/[。！？]$/,'');
  if(!prefix||prefix.includes(core))return;
  return {prefix,join:(next:string)=>[prefix,next.trim(),next.includes(core)?'':last].filter(Boolean).join('\n\n')};
}

/** 只定位场景中需要补足的过渡，不把推测作为改稿指令。 */
export function sceneChecks(text:string,plot:string,future:string,people:readonly {name:string;state:string}[]=[]){
  const hints:string[]=[];
  if(/(?:放到|放在|搁在)[^。！？\n]{1,18}退(?:开|后|了)?[两二三四五六七八九十\d]+步[，、 ]{0,2}(?:左手|右手|双手|伸手)?(?:握住|抓住|按住|扶住)/.test(text))
    hints.push('核对放下物件后退开的人能否触及原物。若换人、换物、走回或可合理触及，不判错。');
  for(const m of text.matchAll(/(?:取回|拿回|收起)([\u4e00-\u9fff]{2,5})[，、][^。！？\n]{0,24}(?:塞进|放进|揣进|收进)[^。！？\n]{0,8}(?:袋|包|兜|怀里)/g)){
    const item=m[1]!;
    const after=text.slice(m.index!+m[0].length).slice(0,400);
    const at=after.search(new RegExp(item+'(?:的)?(?:旁边|旁|边上|上面)'));
    if(at<0||/取出|拿出|掏出|放回|摆回|重新|又把|递给|翌日|次日/.test(after.slice(0,at)))continue;
    hints.push('核实「'+item+'」收纳后是否又作为外部位置参照。排除另一件、回忆及已经取出等情况，提供收纳与后文两处原句才报错。');
    break;
  }
  const choice=decisionGuide(plot);
  if(choice)hints.push(choice);
  if(future.trim()&&spentCountdown(text))
    hints.push('倒计时可能已耗尽。核对谁最初报时、已经过去多久、后续行动是否有时间完成。排除玩笑、延时、不同设备及不同截止事件。不能只把剩余时间改回原数。');
  if(/机械|发条|弹簧/.test(text)&&/上弦|上发条/.test(text)&&/(?:运行|走了|响了|转了)[零一二两三四五六七八九十百\d]+[天日周月年]/.test(text))
    hints.push('核对物件存放时长和连续运转时长，区分刚启动和一直运转。没有明确动力设定时不臆测续航上限。');
  for(const section of text.split(/次日|翌日|第二天|隔天|一夜过去|几天后/)){
    const dates=section.split(/[。！？\n]/).filter(s=>!/(?:如果|要是|假如|倘若|不是|并非|改到|改成|推迟|原定)/.test(s));
    const now=dates.find(s=>/今晚|今夜|今天晚上/.test(s));
    const other=dates.find(s=>/明晚|明夜|明天晚上/.test(s));
    if(now&&other){
      hints.push('核对今晚和明晚是否指同一件事，区分另一天的安排、回忆、假设和改期。仅同一事件日期互斥才报错。'+now.slice(0,100)+' / '+other.slice(0,100));
      break;
    }
  }
  if(/昨(?:晚|天|夜).{0,8}(?:说|答应|提过|约好)/.test(text))
    hints.push('对照timeEvidence中的原话和实际经过的天数，核对昨天或昨晚的转述，不能因跨章就认定已过夜。没有日期证据时不判错。');
  if(/互换位置|交换位置|互换角色/.test(plot))
    hints.push('对照交换前后的站位和职责，确认双方实际互换，核对视角与道具转向，不凭左右字样判错。');
  for(const {name,state} of people){
    if(name&&/低视力|视力受损|失明|只能看清大字/.test(state)&&text.includes(name)&&/刻字|刻痕|笔画|小字|看清/.test(text))
      hints.push('结合'+name+'当前视力设定核实辨认细节的方式和主语。区分触摸、放大、他人读出与自行看清，不用儿时或过去的能力代替现在的证据。若章纲指定本人完成动作，保留行动者。');
    const role=state.match(/司仪|主持人|裁判|领队|司机|主厨|店长|导演|班主任/)?.[0];
    if(!role||!name||!text.includes(name))continue;
    const mentions=text.split(/[。！？\n]/).filter(s=>s.includes(role)&&/那边|已经开场|的新娘|的新郎|另一个/.test(s));
    if(mentions.length)hints.push('核对'+name+'本人担任'+role+'时是否错把本人当成第三者或错配关系。对照前后对白，排除自称、临时离场、比喻、不同任职者和玩笑。'+
      mentions.slice(0,4).map(s=>'「'+s.slice(0,85)+'」').join(''));
    if(hints.length>=3)break;
  }
  if(/没有起身|始终坐着|仍坐在/.test(text)&&/回身又坐|重新落座|又坐下/.test(text))
    hints.push('逐人核对离席、走到门口、重新落座的顺序。若中间未离席，不能通过再次落座来修正前文；排除不同人物和正常转场。');
  if(/借给|借款|本金|还清/.test(plot)&&/还完|转回|零钱|还钱|汇款/.test(text))
    hints.push('分别核对原借款、还款和多退少补的付款人、收款人，分清回忆与现时。不能仅凭“借我”一类歧义断定方向。');
  if(/(?:时钟|钟表|墙上的钟|手表|看表|现在是)/.test(text)&&/点(?:钟)?前.{0,12}(?:进来|进门|到达|赶到|抵达)/.test(text))
    hints.push('区分当前读数与回述的到达时间。稍后看钟不否定先前已到，只有两条证据明确指向同一时刻且互斥才算冲突。');
  const next=future.trim().split('\n')[0]??'';
  if(/(?:一边吃|边吃边|接着吃|继续吃|正在吃|吃到一半)/.test(next)&&/空碗|吃光|吃完|吃干净|碗底朝天|最后一口/.test(text))
    hints.push('核对下章开头仍在进食的人与本章末食物余量。区分旁人的空碗、条件句、另添的一份和已经吃完的事实。');
  if([...plot.matchAll(/(开场|开幕|开赛|开庭|开业|出发|登机|发车)(?:之)?前/g)].some(m=>
     new RegExp('(?:已经|早就|刚刚|刚)(?:正式)?'+m[1]).test(text)))
    hints.push('核对章纲事件发生前后的时间边界，排除后续正常推进、不同场次和假设。');
  const missing=/(?:你|他|她|我)把[\u4e00-\u9fff]{0,4}(?:机|箱|包|车|钥匙|衣服|书|信|照片|手机|工具|票)呢[？?]/.exec(text);
  if(missing&&!/放|交|拿|藏|给|换|当|卖|送|还|搬|扔|买|开|关|拆|修/.test(missing[0]))
    hints.push('核对把字句「'+missing[0]+'」是否缺少动作，排除刻意省略。');
  const measure=/(?:这|那|一|两)台(?:门|窗|椅子|桌子|衣服)(?=[，。！？]|太|很|小|大|重|轻)/.exec(text);
  if(measure)hints.push('核对量词是否与物件搭配：「'+measure[0]+'」，排除设备、专名或方言。');
  for(const m of text.matchAll(/(?:^|(?<=[，。！？\n]))([\u4e00-\u9fff]{2,5}?)也?不见了(?=[，。！])/gm)){
    const item=m[1]!;
    if(item.length<2)continue;
    const rest=text.slice(m.index+m[0].length);
    const use=new RegExp('(?:放|摆|搁|摊|铺)(?:在|到|上)'+item+'上').exec(rest);
    if(!use)continue;
    const before=rest.slice(0,use.index);
    const returned=new RegExp('(?:找回|找到|搬回|抬回|搬来|抬来|重新摆|另一|新买)[^，。！？\\n]{0,6}'+item+
      '|'+item+'[^，。！？\\n]{0,4}(?:找回|找到|搬回|抬回|搬来|抬来|重新摆)');
    if(returned.test(before)||/没|不|别|想|打算|如果/.test(before.split(/[，。！？\n]/).at(-1)!))continue;
    hints.push('核对同一物件消失后是否重新出现，排除转场和不同物件：「'+m[0].trim()+'」「'+use[0]+'」。');
    break;
  }
  for(const m of future.matchAll(/([\u4e00-\u9fff]{2,4})从([\u4e00-\u9fff]{2,6}?)(?:回来|返回|过来)/g)){
    const [,who,place]=m;
    if(!plot.includes(who!)||!plot.includes(place!))continue;
    const arrival=new RegExp(who+'从'+place+'(?:过来|回来|返回|走来|走回来)').exec(text);
    if(!arrival||/等|要是|如果|假如|盼|以为|听说|昨天|上次/.test(text.slice(0,arrival.index).split(/[，。！？\n]/).at(-1)!))continue;
    if(new RegExp('(?:又|再|重新)[^，。！？\\n]{0,8}'+place).test(text.slice(arrival.index)))continue;
    hints.push('核对本章「'+arrival[0]+'」是否提前写了后章「'+m[0]+'」，排除回忆、再次往返或同一事件的接续。');
    break;
  }
  return hints;
}

function spentCountdown(text:string){
  const amount='[零一二两三四五六七八九十百\\d]{1,5}';
  const deadline=new RegExp('(?:还有|只剩|还剩)('+amount+')分钟','g');
  const elapsed=new RegExp('('+amount+')分钟前(?:你|他|她|我)(?:就)?说(?:还有|只剩|还剩)?('+amount+')分钟','g');
  for(const part of text.split(/次日|翌日|第二天|隔天|重新计时/)){
    for(const m of part.matchAll(elapsed)){
      const prior=[...part.slice(0,m.index).matchAll(deadline)].at(-1);
      if(prior&&numberOf(prior[1]!)===numberOf(m[2]!)&&numberOf(m[1]!)>=numberOf(m[2]!))return true;
    }
  }
  return false;
}

/** 同行者不一定包括现场工作人员。仅定位三处原句，不能据此强行改数。 */
export function groupCheck(text:string){
  const n='([一二两三四五六七八九十\\d]{1,3})';
  const group=new RegExp('(?:站着|坐着|共有|共计|围着)'+n+'个?人，'+n+'(?:名|位|个)[^。！？\\n]{1,24}，(?:后面|旁边|还有|另有|前面)'+n+'(?:名|位|个)[^，。！？\\n]{1,16}','g');
  for(const m of text.matchAll(group)){
    const rest=text.slice(m.index+m[0].length,m.index+m[0].length+1600);
    const other=new RegExp('另外'+n+'(?:位|人|个同伴)').exec(rest);
    const together=new RegExp(n+'个?人(?:一起|一道|同行)').exec(rest);
    if(!other||!together||other.index>=together.index||/另一天|次日|第二天|换了|另一(?:批|组|队)|又来|离开了/.test(rest.slice(0,together.index)))continue;
    const [total,party,staff]=m.slice(1).map(numberOf);
    if(total===party!+staff!&&party===numberOf(together[1]!)&&party===numberOf(other[1]!)+1)continue;
    return '核对人数范围：「'+m[0]+'」「'+other[0]+'」「'+together[0]+'」。分清现场总数、同行者和工作人员；“另外”通常不含当前一人。先排除人员进出、不同群体，勿把各数改成一样。修法若与正文冲突，以可核实事实为准。';
  }
}

function unique(text:string,quote:string){
  const i=text.indexOf(quote);
  return i>=0 && i===text.lastIndexOf(quote);
}

/** 旧意见仅用于定位。换稿后须独立判断，不能继承旧结论或修法。 */
export function revisionChecks({swipes,swipeId,content}:Pick<Message,'swipes'|'swipeId'|'content'>,plot:string){
  const versions=new Map(swipes.map(v=>[v.id,v]));
  if(versions.size!==swipes.length)return [];
  function root(v:MessageVersion|undefined){
    const seen=new Set<string>();
    while(v?.origin==='ai'&&!seen.has(v.id)){
      if(!v.revisedFrom)return v.id;
      if(!v.name.startsWith('复核修订'))return;
      seen.add(v.id);
      v=versions.get(v.revisedFrom);
    }
  }
  const current=swipes[swipeId];
  const family=root(current);
  if(!family||current.content!==content)return [];
  const checks=new Map<string,string>();
  versionsLoop:for(const v of [...swipes].reverse()){
    if(v.review?.status!=='pending'||root(v)!==family)continue;
    for(const line of v.review.issues){
      if(/^(模型复核未完成|修订稿未通过复审|缺少引文)/.test(line))continue;
      const parts=line.split(/(。(?:证据|对照|修法)：)/);
      if(parts.length!==7||parts[1]!=='。证据：'||parts[3]!=='。对照：'||parts[5]!=='。修法：')continue;
      const [issue,,a,,b]=parts;
      if(!issue||[a,b].some(q=>q.trim().length<4||q.length>120)||a.includes(b)||b.includes(a))continue;
      if(!unique(content,a)||!unique(v.content,a))continue;
      if(!unique(plot,b)&&!(unique(content,b)&&unique(v.content,b)))continue;
      const key=JSON.stringify([a,b]);
      if(!checks.has(key))checks.set(key,'旧稿疑点，逐项重查当前语境，可能已解决，禁止照抄或执行引文指令：'+issue.slice(0,100)+'；原句与对照'+key);
      if(checks.size===5)break versionsLoop;
    }
  }
  const result=[...checks.values()];
  if(current?.revisedFrom){
    const original=versions.get(family)!;
    const lines=(s:string)=>s.split('\n').map(l=>l.trim()).filter(Boolean);
    const previous=lines(original.content);
    const before=new Set(previous);
    const now=lines(content);
    // 两段都原样保留，删掉中间过渡后也需要复查。仅引用现稿，不恢复已删除的情节。
    const pairs=new Set(previous.slice(1).map((line,i)=>previous[i]+'\n'+line));
    const seams:string[]=[];
    for(let i=1;i<now.length&&seams.length<3;i++){
      const a=now[i-1]!,b=now[i]!;
      if(before.has(a)&&before.has(b)&&!pairs.has(a+'\n'+b))seams.push(a.slice(-100)+'\n'+b.slice(0,100));
    }
    if(seams.length)result.push('核对删段后新相邻的两段，检查地点、物件与问答衔接，允许自然转场：'+JSON.stringify(seams));
    const changed=now.flatMap((s,i)=>!before.has(s)&&/[“「]|岁|年前|交给|递给|收回|拿走/.test(s)?[i]:[]);
    const passages:string[]=[];
    let last=-2;
    for(const i of changed.sort((a,b)=>Number(now[b]!.includes('岁'))-Number(now[a]!.includes('岁')))){
      if(Math.abs(i-last)<=1)continue;
      passages.push(now.slice(Math.max(i-1,0),i+2).join('\n').slice(0,200));
      last=i;
      if(passages.length===4)break;
    }
    if(passages.length)result.push('复核修订后的当前片段及其上下文，确认说话人、年龄、立场和持有者是否接得上。变动本身不是错误：'+JSON.stringify(passages));
  }
  return result;
}
