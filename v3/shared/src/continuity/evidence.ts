import type {ReviewIssue as Issue} from '../message';
import {hasNameCountError} from './quality/facts';

export type LocationProof={
  current:boolean;
  inHistory:boolean;
  inSettings:boolean;
  independent:boolean;
  inFuturePlan?:boolean;
};
const compact=(s:string)=>s.replace(/\s/g,'');
const punctuation:Record<string,string>={'“':'"','”':'"','「':'"','」':'"','『':'"','』':'"','‘':"'",'’':"'",'，':',','：':':','！':'!','？':'?','；':';','（':'(','）':')'};
const fold=(s:string)=>s.replace(/[“”「」『』‘’，：！？；（）]/g,c=>punctuation[c]!);
const key=(s:string)=>fold(compact(s));
const valid=(s:string)=>compact(s).length>=4&&/[\p{L}\p{N}]/u.test(s);
const repeated=/重复|复用|照搬|重演|重放|雷同|复制|完全相同/;
const crossChapter=/(?<!当)前[章文]|历史|上一?章|跨章|第[一二三四五六七八九十百零〇两\d]+章/;
const contradiction=/矛盾|冲突|不一致|交接|归属|易主|时序|时间线|知情|泄露|章纲|设定(?!选项)/;
const localDefect=/截断|残句|未闭合|未完成输出|混入|输出污染|机械重复|连续堆叠|循环|病句|错别字|多出结构助词|标点残缺/;

// 不能仅凭模型声称“应为一张”改动原文。姓名和字数同句明示时可直接计数。
function needsCountProof(issue:string,evidence:string){
  if(/纸张数量|张数|(?:申请表?|表单|单据|纸片)的?数量|(?:应为|应是|应该是|只有|应改为)[半一二两三四五六七八九十\d]+张/.test(issue))return true;
  if(!/(?:姓名|名字|签名|署名).{0,8}(?:字数|个字)|字数.{0,6}(?:姓名|名字|签名|署名)/.test(issue))return false;
  return !hasNameCountError(evidence);
}

/** 线上用原文位置，离线回放只用已保存的命中记录。未知位置一律不作命中。 */
export function evidenceDecision(item:Pick<Issue,'issue'|'evidence'|'prior'|'scope'>,proof:LocationProof,requirePair:boolean):
  'ok'|'missing-current'|'missing-pair'|'missing-prior'|'self'{
  const {issue,evidence,prior,scope}=item;
  if(!proof.current||!valid(evidence))return 'missing-current';
  if(!prior){
    if(scope==='conflict'||scope==='repeat')return 'missing-pair';
    // 只识别原句中明确的写作自评。人物泄密、对照设定及跨章冲突仍需第二处证据。
    if(scope==='single'&&/(?:作者|编辑)(?:式)?(?:设定|写作)?(?:备注|说明|批注|自评)/.test(issue)&&
       /[，。；：](?:完全)?符合(?:固定|人物|本章)?设定[。！]?$/.test(evidence.trim())&&
       !crossChapter.test(issue)&&!/矛盾|冲突|不符|不一致|知情|时序|交接|归属|泄露秘密/.test(issue))return 'ok';
    if(!requirePair&&!scope)return 'ok';
    if(needsCountProof(issue,evidence))return 'missing-pair';
    if(crossChapter.test(issue)||contradiction.test(issue)||(/不符/.test(issue)&&!localDefect.test(issue)))return 'missing-pair';
    if(scope==='single'||localDefect.test(issue))return 'ok';
    return 'missing-pair';
  }
  if(!valid(prior))return 'missing-prior';
  const same=key(evidence)===key(prior);
  if(same||scope==='repeat'){
    if(scope==='conflict'||scope==='single'||(!scope&&!repeated.test(issue)))return 'self';
    if(/矛盾|冲突|不一致/.test(issue)){
      const movement=key(evidence).match(/(?:转身|回身)?(?:走下|走出|离开|跨出|退出|走进|返回)[\u4e00-\u9fff]{2,12}[。！]?$/)?.[0];
      if(scope!=='repeat'||!repeated.test(issue)||!movement||!key(prior).endsWith(movement))return 'self';
    }
    return proof.inHistory||(!crossChapter.test(issue)&&proof.independent)?'ok':'self';
  }
  if(!proof.inHistory&&/(?<!当)前章|上一?章|跨章/.test(issue)){
    if(!proof.inFuturePlan||scope!=='conflict'||!/(?:下一?章|后续章|后章)/.test(issue)||
       /(?<!当)前章|上一?章|前文|历史/.test(issue))return 'missing-prior';
  }
  return proof.inHistory||proof.inSettings||proof.independent?'ok':'missing-prior';
}

type Hit={start:number;end:number;quote:string};

/** 只折叠排版符号。保留原文偏移，修订指令中的引文必须来自实际文本。 */
function locate(source:string,phrase:string,exclude?:Hit,allowLayout=false):Hit|undefined{
  const target=key(phrase);
  if(!valid(target))return;
  const plain=key(source);
  const candidate=allowLayout&&!plain.includes(target)?layoutMatch(plain,target):target;
  if(!candidate)return;
  let start=plain.indexOf(candidate);
  while(start>=0){
    const end=start+candidate.length;
    if(!exclude||end<=exclude.start||start>=exclude.end){
      let count=0,from=0;
      for(let i=0;i<source.length;i++){
        if(/\s/.test(source[i]!))continue;
        if(count===start)from=i;
        if(++count===end)return {start,end,quote:source.slice(from,i+1)};
      }
    }
    start=plain.indexOf(candidate,start+1);
  }
}
// 仅为长引文补回漏抄的引号和成对强调标记。所有字词和句中标点必须连续一致。
// 索引始终映射回源文本，不能用编辑距离或分段匹配的结果自动修稿。
function layoutMatch(plain:string,target:string){
  // 计时对白带明确署名时，只恢复原文中闭引号，不能从否定句中截取子串。
  const timed=/^([\p{L}\d]{1,10}[零〇一二两三四五六七八九十百\d]+(?:分钟|秒钟|小时)。)([\u4e00-\u9fff]{2,4}说,)$/u.exec(target);
  if(timed){
    const exact='"'+timed[1]+'"'+timed[2];
    return plain.includes(exact)&&plain.indexOf(exact)===plain.lastIndexOf(exact)?exact:undefined;
  }
  if((target.match(/[\p{L}\p{N}]/gu)?.length??0)<10)return;
  const core=target.replace(/^"([^"]+)"$/,'$1').replace(/^(\*{1,2})([^*]+)\1$/,'$2');
  // 模型在整个句子外另加一层双引号时，恢复内层引语。方向及位置必须与正文吻合。
  if(core!==target&&/^[^'"]+:'[^'"]+'$/.test(core)){
    const nested=core.replace(/'/g,'"');
    if(plain.includes(nested)&&plain.indexOf(nested)===plain.lastIndexOf(nested))return nested;
  }
  // 不允许把原作的旁白改成对白，也不把任意星号当排版。
  if(/["*]/.test(core))return;
  if(!plain.includes('"')&&!plain.includes('**')){
    return plain.includes(core)&&plain.indexOf(core)===plain.lastIndexOf(core)?core:undefined;
  }
  const positions:number[]=[];
  let projected='';
  const marks=/\*\*([^*]{1,100})\*\*/g;
  const skip=new Set<number>();
  for(const m of plain.matchAll(marks)){
    const i=m.index!,end=i+m[0].length;
    skip.add(i).add(i+1).add(end-2).add(end-1);
  }
  for(let i=0;i<plain.length;i++){
    if(plain[i]==='"'||skip.has(i))continue;
    positions.push(i);
    projected+=plain[i];
  }
  const at=projected.indexOf(core);
  if(at<0||at!==projected.lastIndexOf(core))return;
  const start=positions[at]!,end=positions[at+core.length-1]!+1;
  const original=plain.slice(start,end);
  if(original.length-core.length>8)return;
  return original;
}

// 模型偶尔把末尾句号写成冒号。只对本章单处缺陷恢复唯一的长原句，不推断语气或事实。
function recoverEnding(body:string,item:Issue){
  if(item.scope==='repeat'||item.scope==='conflict'||!localDefect.test(item.issue))return;
  const target=key(item.evidence);
  if(!/[。.:,;]$/.test(target))return;
  const core=target.slice(0,-1);
  if((core.match(/[\p{L}\p{N}]/gu)?.length??0)<10)return;
  const plain=key(body);
  const start=plain.indexOf(core);
  if(start<0||start!==plain.lastIndexOf(core))return;
  const end=plain[start+core.length];
  if(!end||!/[。.:,;]/.test(end))return;
  if(item.prior&&end!=='.')return;
  if(end==='.'&&(!target.endsWith('。')||/[.\d]/.test(plain[start+core.length+1]??'')))return;
  return locate(body,core+end);
}

function firstHit(sources:readonly string[],phrase:string,allowLayout=false){
  for(const source of sources){
    const hit=locate(source,phrase);
    if(hit)return hit;
  }
  if(!allowLayout||(phrase.match(/[\p{L}\p{N}]/gu)?.length??0)<10)return;
  let unique:Hit|undefined;
  for(const source of sources){
    const hit=locate(source,phrase,undefined,true);
    if(!hit)continue;
    if(unique)return;
    unique=hit;
  }
  return unique;
}

export function inspectIssue(item:Issue,body:string,history:readonly string[],settings:readonly string[],requirePair:boolean,future=''){
  const current=locate(body,item.evidence,undefined,true)??recoverEnding(body,item);
  if(!current)return {reason:'本章引文无法唯一核实，请检查改写、数字或拼接'};
  const prior=item.prior;
  const earlier=prior?firstHit(history,prior,true):undefined;
  const independent=prior?locate(body,prior,current,true):undefined;
  if(item.scope==='conflict'&&!earlier&&independent&&independent.start>=current.end&&
     /已(?:经)?(?:写到|移到|来到|抵达|站在|走到|到达|退到).{0,35}却/.test(item.issue)&&
     !/后来|之后|随后|回忆|倒叙|回到/.test(item.issue)&&
     key(body).lastIndexOf(key(current.quote))===current.start){
    return {reason:'对照引文的顺序不能证明此前已经移动'};
  }
  // 模型有时给整段章纲额外套引号。仅去一层外引号，内部仍须逐字连续命中。
  const inner=prior?.trim().match(/^(?:“([^“”]+)”|"([^"]+)")$/u);
  const core=inner?.[1]??inner?.[2];
  const setting=prior&&!earlier&&!independent
    ?firstHit(settings,prior)??(core&&(core.match(/[\p{L}\p{N}]/gu)?.length??0)>=10?firstHit(settings,core):undefined)
    :undefined;
  const inFuturePlan=!!setting&&future.split('\n').some(line=>line.startsWith('第')&&
    (line.startsWith(setting.quote)||line.replace(/^第\d+章 /,'').includes(setting.quote)));
  const proof={current:true,inHistory:!!earlier,independent:!!independent,inSettings:!!setting,inFuturePlan};
  const anchored={...item,evidence:current.quote,prior:(earlier??independent??setting)?.quote};
  const decision=evidenceDecision({...anchored,prior:anchored.prior??prior},proof,requirePair);
  if(decision==='ok')return {anchored};
  const reasons={
    'missing-current':'本章引文过短或无有效文字',
    'missing-pair':'缺少第二处对照引文',
    'missing-prior':'对照引文无法核实，请检查前章或设定',
    self:'引文无法证明有两处独立来源',
  };
  return {reason:reasons[decision],missingPair:decision==='missing-pair'};
}

export function anchorIssue(...args:Parameters<typeof inspectIssue>){
  return inspectIssue(...args).anchored;
}
