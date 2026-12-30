import type {ReviewIssue as Issue} from '../message';

export type LocationProof={
  current:boolean;
  inHistory:boolean;
  inSettings:boolean;
  independent:boolean;
};
const compact=(s:string)=>s.replace(/\s/g,'');
const punctuation:Record<string,string>={'“':'"','”':'"','「':'"','」':'"','『':'"','』':'"','‘':"'",'’':"'",'，':',','：':':','！':'!','？':'?','；':';','（':'(','）':')'};
const fold=(s:string)=>s.replace(/[“”「」『』‘’，：！？；（）]/g,c=>punctuation[c]!);
const key=(s:string)=>fold(compact(s));
const valid=(s:string)=>compact(s).length>=4&&/[\p{L}\p{N}]/u.test(s);
const repeated=/重复|复用|照搬|重演|重放|雷同|复制|完全相同/;
const crossChapter=/(?<!当)前[章文]|历史|上一?章|跨章|第[一二三四五六七八九十百零〇两\d]+章/;
const contradiction=/矛盾|冲突|不一致|交接|归属|易主|时序|时间线|知情|泄露|章纲|设定/;
const localDefect=/截断|残句|未闭合|未完成输出|混入|输出污染|机械重复|连续堆叠|循环|病句|错别字|多出结构助词|标点残缺/;

/** 线上用原文位置，离线回放只用已保存的命中记录。未知位置一律不作命中。 */
export function evidenceDecision(item:Pick<Issue,'issue'|'evidence'|'prior'|'scope'>,proof:LocationProof,requirePair:boolean):
  'ok'|'missing-current'|'missing-pair'|'missing-prior'|'self'{
  const {issue,evidence,prior,scope}=item;
  if(!proof.current||!valid(evidence))return 'missing-current';
  if(!prior){
    if(scope==='conflict'||scope==='repeat')return 'missing-pair';
    if(!requirePair&&!scope)return 'ok';
    if(crossChapter.test(issue)||contradiction.test(issue)||(/不符/.test(issue)&&!localDefect.test(issue)))return 'missing-pair';
    if(scope==='single'||localDefect.test(issue))return 'ok';
    return 'missing-pair';
  }
  if(!valid(prior))return 'missing-prior';
  const same=key(evidence)===key(prior);
  if(same||scope==='repeat'){
    if(scope==='conflict'||scope==='single'||(!scope&&!repeated.test(issue)))return 'self';
    if(/矛盾|冲突|不一致/.test(issue))return 'self';
    return proof.inHistory||(!crossChapter.test(issue)&&proof.independent)?'ok':'self';
  }
  return proof.inHistory||proof.inSettings||proof.independent?'ok':'missing-prior';
}

type Hit={start:number;end:number;quote:string};

/** 只折叠排版符号。保留原文偏移，修订指令中的引文必须来自实际文本。 */
function locate(source:string,phrase:string,exclude?:Hit):Hit|undefined{
  const target=key(phrase);
  if(!valid(target))return;
  const plain=key(source);
  let start=plain.indexOf(target);
  while(start>=0){
    const end=start+target.length;
    if(!exclude||end<=exclude.start||start>=exclude.end){
      let count=0,from=0;
      for(let i=0;i<source.length;i++){
        if(/\s/.test(source[i]!))continue;
        if(count===start)from=i;
        if(++count===end)return {start,end,quote:source.slice(from,i+1)};
      }
    }
    start=plain.indexOf(target,start+1);
  }
}
// 模型偶尔把末尾句号写成冒号。只对本章单处缺陷恢复唯一的长原句，不推断语气或事实。
function recoverEnding(body:string,item:Issue){
  if(item.prior||item.scope==='repeat'||item.scope==='conflict'||!localDefect.test(item.issue))return;
  const target=key(item.evidence);
  if(!/[。:,;]$/.test(target))return;
  const core=target.slice(0,-1);
  if((core.match(/[\p{L}\p{N}]/gu)?.length??0)<10)return;
  const plain=key(body);
  const start=plain.indexOf(core);
  if(start<0||start!==plain.lastIndexOf(core))return;
  const end=plain[start+core.length];
  if(!end||!/[。:,;]/.test(end))return;
  return locate(body,core+end);
}

function firstHit(sources:readonly string[],phrase:string){
  for(const source of sources){
    const hit=locate(source,phrase);
    if(hit)return hit;
  }
}

export function anchorIssue(item:Issue,body:string,history:readonly string[],settings:readonly string[],requirePair:boolean){
  const current=locate(body,item.evidence)??recoverEnding(body,item);
  if(!current)return;
  const prior=item.prior;
  const earlier=prior?firstHit(history,prior):undefined;
  const independent=prior?locate(body,prior,current):undefined;
  const setting=prior&&!earlier&&!independent?firstHit(settings,prior):undefined;
  const proof={current:true,inHistory:!!earlier,independent:!!independent,inSettings:!!setting};
  if(evidenceDecision(item,proof,requirePair)!=='ok')return;
  return {...item,evidence:current.quote,prior:(earlier??independent??setting)?.quote};
}
