import {draftProblems,measureDraft,repeatParagraphs} from '../continuity/draft';
import { DEFAULT_TARGET_CHAPTER_WORDS } from './chapter-length';
import { manualVersion, manualVersionName, type Message } from '../message';
import { MAX_SWIPES } from './generation-flow';

export type ChapterReview = NonNullable<Message['swipes'][number]['review']>;


export function needsReview(m:Message):boolean {
  const review=m.swipes[m.swipeId]?.review;
  return review ? review.status==='pending' : m.extra.truncatedSwipeId===m.swipeId;
}

interface CheckInput {
  target:number;
  title?:string;
  plot?:string;
  instructions:string;
}

export function bansChapterDialogue(rules:string):boolean {
  // 章纲中的电影片段、局部场景及人物台词不构成整章禁令。
  return rules.split(/[，。！？；\n]/u).some(clause =>
    /^\s*(?:(?:要求|限制|写作要求|注意)[：:]\s*)?(?:(?:本章|整章|全章|全篇|全文|全程|这一章|这章|本章节|本章正文|正文)\s*(?:中|内|都|必须|要求|全程|一律|绝对|[：:])?\s*)?(?:无|没有|禁止|不能|不许|不得|不准|不要|不写|严禁)(?:有|出现|包含|使用|写|任何|一句|人物|直接|的)*(?:台词|对话|对白)\s*[！!。.；;]*$/u.test(clause));
}

function literalChecks(text:string, rules:string, issues:string[]) {
  if (bansChapterDialogue(rules)) {
    const quote=text.match(/[“「『"][^”」』"\n]+[”」』"]|(?:说道|喊道|问道|答道|低声说)[：:][^\n]+|^[\p{L}]{1,5}[：:][^\n]+/mu);
    if(quote) issues.push('要求无对白，疑似台词「'+quote[0].slice(0,42)+'」');
  }
  const forbidden=/(?:禁止|不能|不许|不得|不准|不要|严禁)(?:出现|提及|使用|写出|包含|提到)[ \t]*[“「『"]?([^。！？；，\n”」』"：:]{1,30})/g;
  for(const match of rules.matchAll(forbidden)){
    for(const word of match[1]!.split('、').map(w=>w.trim()).filter(Boolean)){
      if(text.includes(word)) issues.push('出现禁用内容「'+word+'」');
    }
  }
  for(const match of text.matchAll(/(?<![一二三四五六七八九十\d])([一二三四五六七八九十\d])个字[：:]\s*[“「『"]?([\u3400-\u9fff]{1,20})(?=[。！？”」』"\n]|$)/g)){
    const stated=Number(match[1])||'〇一二三四五六七八九十'.indexOf(match[1]!);
    if(stated!==match[2]!.length) issues.push('「'+match[2]+'」实际为'+match[2]!.length+'字，文中写成'+match[1]+'字');
  }
}

export function checkChapter(msg:Message,input:CheckInput):string[]{
  const {target,title,plot,instructions}=input;
  const text=msg.content;
  const issues:string[]=[];
  const {count,range:{min,max},outside}=measureDraft(text,target);
  if(outside) issues.push('正文 '+count+' / '+target+' 字，允许范围为 '+min+' 至 '+max+' 字');
  issues.push(...draftProblems(text));
  literalChecks(text,instructions,issues);
  const normalize=(s:string)=>s.replace(/^第[一二三四五六七八九十百千零〇两\d]+章\s*/,'').replace(/\s/g,'');
  if(title?.trim() && normalize(title)!==normalize(msg.chapter?.title??'')) issues.push('章名与大纲「'+title+'」不符');
  if(plot && plot.length>=12){
    const pairs=Array.from(plot.matchAll(/(?=([\u3400-\u9fff]{2}))/g));
    if(pairs.length && !pairs.some(m=>text.includes(m[1]!)))
      issues.push('未找到章纲中的连续词组，请核对剧情「'+plot.slice(0,50)+'」');
  }
  const repeated=repeatParagraphs(text,msg.chapter?.index??0)[0];
  if(repeated)issues.push('段落重复「'+repeated.excerpt+'…」');
  if(/^(?:#{1,6}\s+|第[一二三四五六七八九十百千零〇两\d]+章[ \t])|<\/?(?:think|thinking|status|new_assets)\b/im.test(text))
    issues.push('正文夹带标题或模型标记');
  if(/^（新角色[：、].*新势力.*新世界观设定.*）[。]?\s*$/m.test(text))
    issues.push('正文夹带模型的设定提取说明，请移除后核对');
  return [...new Set(issues)].slice(0,10);
}

/** 已审核的版本留作回退；同一手改草稿再次保存时不重复创建版本。 */
export function reviseChapter(m:Message,content:string,fork=false,target=DEFAULT_TARGET_CHAPTER_WORDS):Message {
  if(content===m.content) return m;
  const base=m.swipes[m.swipeId];
  if(!base) throw new Error('当前版本不存在，请刷新后再编辑');
  const swipes=[...m.swipes];
  let swipeId=m.swipeId;
  if(fork || swipes.some(v=>v.revisedFrom===base.id) ||
    (base.review && (base.origin!=='手改'||base.review.status!=='pending'))){
    if(swipes.length>=MAX_SWIPES) throw new Error('候选已满，请先整理版本');
    swipeId=swipes.length;
    swipes.push({...manualVersion(content,manualVersionName(base.name,swipes.map(v=>v.name))),revisedFrom:base.id});
  }
  const review=base.review||fork?{target,...base.review,status:'pending' as const,issues:['正文已有改动，请核对后再继续']}:undefined;
  swipes[swipeId]={...swipes[swipeId]!,content,review};
  return {...m,content,swipes,swipeId};
}
