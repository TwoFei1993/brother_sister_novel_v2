type Signing={actor:string;field:string};

/** 只调整新改编稿中相邻的完整动作句。须能从原文、梗概同时核对登船与离站顺序。 */
export function orderBoarding(text:string,source:string,plan:string){
  if(/倒叙|闪回|插叙|回忆|梦境|另一艘|两艘|多艘/.test(plan+text))return text;
  if(!/(?:登船|上了船|入舱)[^。！？\n]{0,30}舱门(?:关闭|闭合)[^。！？\n]{0,35}(?:离站|离港|驶离)/.test(plan))return text;
  const line=/^((?:[\u4e00-\u9fff]{1,5}船)(?:驶离|离开)(?:港口|轨道站|空间站|泊位|码头)。)([^。！？“”：:\n]{1,80}(?:登船|入舱)[^。！？“”：:\n]{0,80}舱门[^。！？“”：:\n]{0,15}(?:关闭|闭合)。)$/gm;
  return text.replace(line,(whole:string,leave:string,board:string)=>{
    if(/未|没|不|若|假如|如果|之前|险些|差点|另一|别的/.test(whole))return whole;
    const ship=leave.split(/驶离|离开/)[0]!;
    if(!source.includes(ship)||/另一艘|两艘|多艘/.test(source))return whole;
    const departure=new RegExp('舱门[^。！？\\n]{0,15}(?:关闭|闭合)[\\s\\S]{0,120}(?:登船完毕|全员登船)[\\s\\S]{0,380}'+ship+'(?:缓慢|随后|开始)?(?:驶离|离开)(?:泊位|空间站|轨道站|码头|港口)');
    return departure.test(source)?board+leave:whole;
  });
}

// 只解析梗概中的明确署名分工，不猜测代词或群体动作。
function signings(source:string,plan:string){
  const pairs:Signing[]=[];
  for(const part of plan.split(/[，,。；;！!\n]/)){
    const m=part.trim().match(/^([\u3400-\u9fff]{2,4})在(?:[^，。]{1,6}的)?([\u3400-\u9fff]{1,6}[联栏])(?:背面|正面|上)?签(?:字|名)$/);
    if(!m||/(?:不|未|没|不要|没有|拒绝|将|想|要|准备|打算)$/.test(m[1]!)||
      !source.includes(m[1]!)||!source.includes(m[2]!))continue;
    pairs.push({actor:m[1]!,field:m[2]!});
  }
  return pairs.filter(p=>!pairs.some(q=>q.field===p.field&&q.actor!==p.actor)
    &&pairs.some(q=>q.actor!==p.actor&&q.field!==p.field));
}

function wrongSigner(script:string,pairs:Signing[]){
  for(const clause of script.split(/[，,。！!；;\n]/)){
    const m=clause.trim().match(/^([\u3400-\u9fff]{2,4}?)(?:最终|随后|亲自)?在([\u3400-\u9fff、]{1,30}?)签(?:字|名|下名字|下姓名|下了名字)$/);
    if(!m||!pairs.some(p=>p.actor===m[1]))continue;
    const fields=m[2]!.split('、').map(s=>s.replace(/^.{1,6}的/,'').replace(/(?:正面|背面|上)$/,''));
    if(pairs.some(p=>fields.includes(p.field)&&p.actor!==m[1]))return true;
  }
  return false;
}

const outcomes:[string,RegExp,RegExp][]=[
  ['寄出',/寄出|寄走|邮寄(?!地址|方式|窗口|须知)/,/寄出|寄走|寄给|寄了|邮寄(?!地址|方式|窗口|须知)|投递(?!点|箱)|(?:投进|投入|塞进|放进)(?:了)?邮筒|投邮|寄达/],
  ['领回',/领回|取回|认领(?!须知|窗口|处|单|手续)/,/领回|取回|认领(?!须知|窗口|处|单|手续)|领走|拿回|归还|交还|物归原主|失而复得/],
  ['授课',/第一[堂节]课|试讲|试课|授课/,/上课|开课|下课|试讲|试课|授课|试听|第[一1][堂节]|跟我做/],
  ['获救',/获救|脱险|救上岸/,/获救|脱险|上岸|救回|救起|安全了|救了出来/],
  ['重逢',/重逢|团聚|相认/,/重逢|团聚|相认|相拥|抱住|拥抱|团圆|终于见/],
];

function asserted(text:string,action:RegExp){
  // 先排除场头与疑问句，再只看动作前的语气。地点、打算和完成动作不能混为一谈。
  for(const line of text.split('\n')){
    if(/^\s*场\s*\d+\s*[内外]/.test(line))continue;
    for(const sentence of line.split(/[。！!；;]|(?<=[？?])/)){
      if(/[？?]|如果|假如|要是/.test(sentence))continue;
      for(const clause of sentence.split(/[，,]/)){
        const hit=action.exec(clause);
        if(!hit)continue;
        const before=clause.slice(0,hit.index).replace(/毫不犹豫|没费力|没多久|不久后|好不容易/g,'');
        if(/未能|未曾|不能|不再|无法|不曾|没有|并未|尚未|能否|是否|打算|准备|计划|希望|禁止|拒绝|明天|过几天|过两天|下周|改天|将会|将要|不会/.test(before))continue;
        if(/(?:不|未|没|想|想要|要|别|等)(?:再|去|把.{1,8})?$/.test(before))continue;
        return true;
      }
    }
  }
  return false;
}

function travelChecks(source:string,plan:string,script?:string){
  const checks:string[]=[];
  if(/船(?:是|由|采用|开启)?自动驾驶/.test(source)&&!/手动驾驶|接管驾驶|改为人工|切换手动/.test(source)){
    for(const match of source.matchAll(/(?:^|[。\n！？])([\u4e00-\u9fff]{2,4}?)是(?:今天的|本次的?|这次的?)?(?:撤离)?乘客/g)){
      const name=match[1]!;
      if(!script||script.split('\n').some(line=>line.startsWith(name+'：')&&
        /(?:：|，|。)我(?:还得|得|要|来|负责|还要)(?:去)?(?:开船|驾驶飞船)[。，！]/.test(line)))
        checks.push(name+'本次是乘客，原文明确船为自动驾驶，勿把平时的职业写成此次任务。');
    }
  }
  if(/环月|月球轨道/.test(plan)&&/船离站|离开泊位|脱离空间站/.test(source)&&!/离开月面|从月面起飞/.test(source)
    &&(!script||/船(?:身|体)?[^。！？：\n]{0,9}离开月面[。，！]/.test(script)))
    checks.push('核对出发位置。船从轨道站离开，不能改成从月面起飞。');
  if(/包里[^。\n]{0,55}备用外套/.test(source)&&/把外套抽出|从包里拿出外套/.test(source)
    &&(!script||/脱下备用外套/.test(script)&&!/穿上备用外套/.test(script)))
    checks.push('备用外套原本收在包内，是从包里取出，不能直接脱下。');
  return checks;
}

function answerCheck(source:string,plan:string,script?:string){
  if(!/坦白[^。\n]{0,40}故意填/.test(plan)||!/(?:姓名栏|死者栏|签收栏)填[^。\n]{0,10}名字/.test(source))return;
  if(script){
    const at=script.search(/(?:姓名|名字|死者栏)[^。\n？]{0,14}填[^。\n？]{0,6}[？?]/);
    if(at<0)return;
    const reply=script.slice(at).split(/^场\s*\d+/m,1)[0]!.replace(/^[^？?]*[？?]/,'');
    if(reply.split(/[。！\n]/).some(answer=>!/[？?]|不是我|并非我|我没有/.test(answer)&&
      /(?:是我|我(?:故意|亲手|把.{1,8})?(?:填|写|改)|填了你|填你的|用你的名字|我用你|我动的|我干的|：是[，]|：对[，]|：(?:是|对)$)/.test(answer)))return;
  }
  return '原文明确承认故意填入他人姓名，请保留当事人的回答和这样填写的原因，不能只留提问。';
}

/** 改编提示与校验共用有来源的约束。 */
export function closingChecks(source:string,plan:string,script?:string){
  const checks=travelChecks(source,plan,script);
  const answer=answerCheck(source,plan,script);
  if(answer)checks.push(answer);
  const pairs=signings(source,plan);
  if(pairs.length&&(script===undefined||wrongSigner(script,pairs))){
    checks.push('按梗概分别签字，不可合并代签：'+pairs.map(p=>p.actor+'签'+p.field).join('、'));
  }
  const ending=plan.slice(-240);
  if(!/收束全[书剧]|全[书剧]完|大结局|(?:本集|本章)完结/.test(ending)||/未完待续|不(?:要|得)?收束|并非大结局/.test(ending))return checks;
  const missing=outcomes.filter(([,action,shown])=>asserted(ending,action)&&asserted(source,shown)
    &&(script===undefined||!asserted(script,shown)));
  if(missing.length>=2)checks.push('请为收尾留出场次，演出原文与梗概共同要求的结果：'+missing.map(([label])=>label).join('、'));
  return checks;
}
