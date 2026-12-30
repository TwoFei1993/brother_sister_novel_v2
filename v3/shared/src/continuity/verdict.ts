import {inspectIssue} from './evidence';
import {ReviewEvidenceSchema} from '../message';

export const unverifiedPrefix='缺少引文，仅供人工核对：';
export class EvidenceError extends Error {}

/** 引文可来自本章较早段落、当前生效的前章版本或作者设定。不得用未来正文证明当前事实。 */
export function verifiedIssues(raw:string,body:string,references:readonly string[],strict:boolean,objective=false,settings:readonly string[]=[]){
  const v=ReviewEvidenceSchema.parse(JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')));
  if(v.plot&&v.characters&&v.instructions&&v.continuity&&!v.issues.length)return [];
  if(!v.issues.length)throw new EvidenceError('模型未提供具体问题和原文引文，请重新复核');

  const issues:string[]=[];
  for(const item of v.issues){
    if(typeof item==='string'){
      // 旧通道的文字意见仅作待核记录，不能单独触发自动修订。
      if(strict&&!objective)throw new EvidenceError('模型未提供可核对的引文：'+item.slice(0,160));
      issues.push(strict?unverifiedPrefix+item:item);
      continue;
    }
    const {anchored,reason}=inspectIssue(item,body,references,settings,strict&&!v.continuity);
    if(!anchored){
      throw new EvidenceError('模型'+reason+'，保留原稿：'+item.issue.slice(0,120));
    }
    issues.push(anchored.issue+'。证据：'+anchored.evidence+(anchored.prior?'。对照：'+anchored.prior:'')+'。修法：'+anchored.fix);
  }
  return issues;
}
