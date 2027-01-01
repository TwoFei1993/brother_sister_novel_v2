import {inspectIssue} from './evidence';
import {ReviewEvidenceSchema} from '../message';

export const unverifiedPrefix='缺少引文，仅供人工核对：';
export class EvidenceError extends Error {
  readonly verified:readonly string[];
  constructor(message:string,verified:readonly string[]=[]){
    super(message);
    this.verified=verified;
  }
}

// 只移回模型明确引出的本章章纲原话，不替它推测证据或覆盖已填的 prior。
function citedPlot(issue:string,plot:string){
  if(!plot||/前章|前文|上章|上一章|跨章|后续|历史|第.{1,6}章/.test(issue))return;
  const quotes=[...issue.matchAll(/(?:本章)?章纲(?:中)?(?:要求|规定|指定)?(?:的|为|是|：)?“([^”\n]{4,100})”/g)];
  const quote=quotes[0]?.[1];
  if(quotes.length===1&&quote&&plot.includes(quote))return quote;
}

/** 引文可来自本章较早段落、当前生效的前章版本或作者设定。不得用未来正文证明当前事实。 */
export function verifiedIssues(raw:string,body:string,references:readonly string[],strict:boolean,objective=false,settings:readonly string[]=[],plot='',future=''){
  const v=ReviewEvidenceSchema.parse(JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')));
  if(v.plot&&v.characters&&v.instructions&&v.continuity&&!v.issues.length)return [];
  if(!v.issues.length)throw new EvidenceError('模型未提供具体问题和原文引文，请重新复核');

  const issues:string[]=[];
  let failure='';
  for(const item of v.issues){
    if(typeof item==='string'){
      // 旧通道的文字意见仅作待核记录，不能单独触发自动修订。
      if(strict&&!objective){
        failure||='模型未提供可核对的引文：'+item.slice(0,160);
        continue;
      }
      issues.push(strict?unverifiedPrefix+item:item);
      continue;
    }
    const prior=!v.plot&&!item.prior&&item.scope!=='repeat'?citedPlot(item.issue,plot):undefined;
    // 只认请求中逐行发送的带编号章纲。章号不计入最短引文，也不能拿设定证明正文重复。
    const quote=item.prior;
    const numbered=quote?.match(/^第\d+章 (.+)$/)?.[1];
    const sources=quote&&numbered&&numbered.replace(/\s/g,'').length>=4&&future.split('\n').some(line=>line.startsWith(quote))
      ?[...settings,quote]:settings;
    const {anchored,reason}=inspectIssue(prior?{...item,prior}:item,body,references,sources,strict&&!v.continuity);
    if(!anchored){
      failure||='模型'+reason+'，保留原稿：'+item.issue.slice(0,120);
      continue;
    }
    issues.push(anchored.issue+'。证据：'+anchored.evidence+(anchored.prior?'。对照：'+anchored.prior:'')+'。修法：'+anchored.fix);
  }
  if(failure)throw new EvidenceError(failure,issues.filter(s=>!s.startsWith(unverifiedPrefix)));
  return issues;
}
