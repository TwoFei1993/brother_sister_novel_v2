type Signing={actor:string;field:string};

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

/** 收尾提示和拦截共用同一组证据。只在明确结局且多项行动同时缺失时退回。 */
export function closingChecks(source:string,plan:string,script?:string){
  const checks:string[]=[];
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
