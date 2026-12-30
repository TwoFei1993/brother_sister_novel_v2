import {ReviewEvidenceSchema,ChapterVerdictSchema} from '../message';

export const unverifiedPrefix='缺少引文，仅供人工核对：';
export class EvidenceError extends Error {}
const normalized=(s:string)=>s.replace(/\s/g,'');
const cited=(quote:string,text:string)=>{
  const key=normalized(quote);
  return key.length>=4&&normalized(text).includes(key);
};

/** 引文可来自本章较早段落、当前生效的前章版本或作者设定。不得用未来正文证明当前事实。 */
export function verifiedIssues(raw:string,body:string,references:readonly string[],strict:boolean,objective=false){
  const parsed=ReviewEvidenceSchema.parse(JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')));
  const v=ChapterVerdictSchema.parse(parsed);
  if(v.plot&&v.characters&&v.instructions&&v.continuity&&!v.issues.length)return [];
  if(!v.issues.length)throw new EvidenceError('模型未提供具体问题和原文引文，请重新复核');

  const issues:string[]=[];
  for(const [index,item] of parsed.issues.entries()){
    if(typeof item==='string'){
      // 旧通道的文字意见仅作待核记录，不能单独触发自动修订。
      if(strict&&!objective)throw new EvidenceError('模型未提供可核对的引文：'+item.slice(0,160));
      issues.push(strict?unverifiedPrefix+item:item);
      continue;
    }
    if((strict&&!v.continuity&&!item.prior)||!cited(item.evidence,body)||item.prior&&(
      normalized(item.prior)===normalized(item.evidence)||
      ![body,...references].some(s=>cited(item.prior!,s)))){
      throw new EvidenceError('模型引文在原文或设定中无法核实，保留原稿：'+item.issue.slice(0,120));
    }
    issues.push(v.issues[index]!);
  }
  return issues;
}
