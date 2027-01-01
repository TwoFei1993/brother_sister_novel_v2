import {isCurrent} from './context';

export type Fact=
  | {type:'life';name:string;value:'死亡'|'复活'|'活着'|'行动'}
  | {type:'role';name:string;value:string;mode:'撤销'|'变更'|'陈述'}
  | {type:'item';name:string;item:string;to?:string;acquire?:boolean}
  | {type:'secret';name:string;value:string;mode:'未知'|'说出'|'获知'|'被告知'};

const role=/^([\p{Script=Han}]{2,4}?)(?:的真实身份|的身份|身份)?(不再是|改任|转职为|成为了?|成了|当上了?|仍然是|依旧是|还是|仍是|其实是|就是|是)(?:一名|一个|一位)?([\p{Script=Han}]{2,10})$/u;
const life=/^([\u4e00-\u9fff]{2,4}?)(?:已经|早已|终于|当场|再次|又|已|还|仍)?(战死|死亡|死去|去世|死了|断气|丧命|牺牲|身亡|遇害|被杀|死而复生|复活|活了过来|苏醒复生|活着|健在)(?:了|在.*)?$/;
const transfer=/^([\u4e00-\u9fff]{2,4}?)(?:把|将)(?:那枚|那把|那件|那块|那封)?(.{2,12}?)(?:交给|交还给|递给|送给|转交给|还给|赠给|转赠给|转让给)了?([\u4e00-\u9fff]{2,4})$/;
const own=/^(.{2,12}?)(?:归|属于|落入|在)([\u4e00-\u9fff]{2,4}?)(?:所有|手里|手中|保管)$/;
const hold=/^([\u4e00-\u9fff]{2,4}?)(?:又|重新)?(拿着|拿出|掏出|握着|握紧|持有|拥有|佩戴着?|取出|亮出|举起|捡起|拿回|夺回|收回|接过|获得|得到)了?(?:那枚|那把|那件|那块|那封)?([\u4e00-\u9fff]{2,12})$/;
const speak=/^([\u4e00-\u9fff]{2,4}?)(?:低声|轻声|大声|笑着|突然|缓缓|又|终于)?(?:说|问|喊|回答|开口|走|跑|笑|站起|起身|点头|摇头|推门|推开|拔剑|转身|来到|回到|回来|出现在|冲进|赶到|敲门|睁开|接过|取出|拿出|握着|递给|写下|伸手|抬头)/;
const secret=/^([\u4e00-\u9fff]{2,4}?)(?:仍然|仍|还|尚|并|早已|已经|终于|已)?(不知道|不知晓|不知|知道|知晓|得知|获悉|发现|说出|道出|透露|泄露|揭穿|告诉|说|喊道|说道)了?[：:]?(.+)$/;
const quoted=/[“「『"]([^”」』"]*)[”」』"]/g;

export function* clauses(text:string){
  // 标点在引语内时，不把引语后半句误读为旁白。
  const quotes:string[]=[];
  const masked=text.replace(quoted,(_,speech:string)=>'「'+(quotes.push(speech)-1)+'」');
  for(const sentence of masked.split(/(?<=[。！？!?；;])/)){
    if(/^(?:如果|若是|假如|倘若|传闻|据说|听说|回想|回忆|当年|梦中|梦里)/.test(sentence.trim()))continue;
    for(const raw of sentence.split(/[，,]/)){
      const part=raw.trim().replace(/[。！!；;]$/,'').replace(/「(\d+)」/g,(m,i:string)=>quotes[Number(i)]===undefined?m:'“'+quotes[Number(i)]+'”');
      if(part)yield part;
    }
  }
}

// 只凭“甲是乙”无法区分角色身份、方位、比喻和临时状态。无身份标记时需有明确称谓。
const occupation=/(?:医生|医师|大夫|捕快|护卫|侍卫|学生|老师|警察|律师|掌柜|刺客|公主|皇帝|皇后|太子|国王|商人|猎户|巫师|剑修|修士|弟子|掌门|老板|总裁|经理|主任|教授|队长|船长|院长|校长|将军|警官|法官|引航员|档案员|调查员|[师侠兵侯王])$/;
const invalidActor=/^(?:他们|她们|我们|你们|她[从在向把又已立正]|他[从在向把又已立正]|左手|右手|(?:另?一只?|双)手$|一边|要么|照片上|却还|飞船又)|(?:立刻|已经|从怀里|手里|口袋里|身后|面前|上方|下方)$/;

export function facts(part:string):Fact[]{
  const out:Fact[]=[];
  const s=part.replace(/^(?:次日|翌日|此时|随后|这时|原来|如今|后来|突然|只见)/,'');
  const k=s.match(secret);
  // “不知道”本身提供认知边界，不能据此推定人物知晓。
  if(k&&k[2]!.startsWith('不')&&isCurrent(s.replace(k[2]!,'知道'))){
    return [{type:'secret',name:k[1]!,mode:'未知',value:k[3]!}];
  }
  const narrative=s.replace(quoted,'').replace(/[：:]$/,'');
  if(!isCurrent(narrative)||/^[“「『"]/.test(s))return out;
  const l=narrative.match(life);
  if(l)return [{type:'life',name:l[1]!,value:/复活|复生|活了过来/.test(l[2]!)?'复活':
    /健在|活着/.test(l[2]!)?'活着':'死亡'}];
  const r=s.match(role);
  const personRole=r&&!invalidActor.test(r[1]!)&&
    (/身份|改任|转职|当上|一名|一位/.test(s)||occupation.test(r[3]!));
  if(r&&personRole&&!/^(?:[一二三四五六七八九十两]+[个人种次处张份条枚项件]|其中|里面|外面|上面|下面|这里|那里|之前|之后|原来|当时|现在|今天|昨天|明天|对面|旁边|背面|正面|前面|后面|中间|本来|这次|那次|这个|那个|他们|我们|你们|自己|第一|第二|第三|时间|日期|编号|名字|原因|问题|结果|答案|声音|照片|记录|内容|目的|意思)$/.test(r[1]!)&&
     !/^(?:一[台只件张份条段本枚根套块把页种次行]|[零一二三四五六七八九十]+[年月日点时分秒])/.test(r[3]!)&&
     !/(?:只是|才是|却是|本是|都是|就是这样|总是|要是|算是|像是|那是|这是|原来是)/.test(s)&&!/^(?:个|真的|假的|这样|那样|一个|我的|他的|她的|为了)/.test(r[3]!)){
    return [{type:'role',name:r[1]!,value:r[3]!,mode:r[2]==='不再是'?'撤销':/改任|转职|成|当上/.test(r[2]!)?'变更':'陈述'}];
  }
  const t=s.match(transfer),h=s.match(hold),o=s.match(own)??s.match(/^(.{2,12}?)属于([\u4e00-\u9fff]{2,4})$/);
  const holder=t?.[1]??o?.[2]??h?.[1];
  if(holder&&invalidActor.test(holder))return out;
  if(t)out.push({type:'item',item:t[2]!,name:t[1]!,to:t[3]!});
  else if(o)out.push({type:'item',item:o[1]!,name:o[2]!});
  else if(h)out.push({type:'item',name:h[1]!,item:h[3]!,acquire:/捡起|拿回|夺回|收回|接过|获得|得到/.test(h[2]!)});
  const actor=t?.[1]??h?.[1]??narrative.match(speak)?.[1];
  if(actor)out.push({type:'life',name:actor,value:'行动'});
  if(k?.[2]==='告诉')out.push({type:'secret',name:k[1]!,mode:'被告知',value:k[3]!});
  if(k&&!/不知|没听说|没说|[？?]/.test(k[3]!)){
    out.push({type:'secret',name:k[1]!,mode:/知道|知晓|获悉|得知|发现/.test(k[2]!)?'获知':'说出',value:k[3]!});
  }
  return out;
}
