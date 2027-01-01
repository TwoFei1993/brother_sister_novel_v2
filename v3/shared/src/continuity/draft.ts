import {textProblems} from './quality/text';
import {bodyLength} from '../hooks/novel-review';
import {chapterRange} from '../hooks/chapter-length';

export function measureDraft(text:string,target:number){
  const count=bodyLength(text);
  const range=chapterRange(target);
  return {count,range,outside:count<range.min||count>range.max};
}

export function paragraphHistory(rows:readonly {chapter?:{index:number}|null;content:string}[],index:number){
  const seen=new Map<string,number>();
  for(const row of rows){
    if(row.chapter&&row.chapter.index<index)repeatParagraphs(row.content,row.chapter.index,seen);
  }
  return seen;
}

export function repeatParagraphs(text:string,chapter:number,seen=new Map<string,number>()){
  const repeats:{line:number;source:number;excerpt:string}[]=[];
  text.split('\n').forEach((line,i)=>{
    const part=line.replace(/\s/g,'');
    if(part.length<40)return;
    const source=seen.get(part);
    if(source===undefined)seen.set(part,chapter);
    else repeats.push({line:i+1,source,excerpt:part.slice(0,32)});
  });
  return repeats;
}

/** 只提示可以明确定位的输出残片。留白、短对白和省略号不作截断处理。 */
export function draftProblems(text:string):string[]{
  const issues=textProblems(text);
  const aside=text.match(/(?:^|[。！？])\s*(不对[，,]\s*用户要求(?:不自行统计|(?:不能|不要|不许|不得)(?:写出|提前写|抢写|自行统计|添加新角色|增加支线))[^。！？“”「」\n]{0,32}[。！？])(?![”」])/m);
  if(aside)issues.push('写作指令混入叙述，请移除并衔接前后动作「'+aside[1]+'」');
  const end=text.trimEnd().slice(-200);
  if(/(?:[「“『][他她我你它]|(?:坠向|摔向|冲向|伸向|望向|奔向|扑向|递给|交给|推向|朝着|对着)|[」”』][\u4e00-\u9fff])。$/.test(end)
    || /(?:^|\n)\s*#{1,6}[。.]?$/.test(end)){
    issues.push('章末疑似残句，请补齐末句或清除残留标记「'+end.slice(-23)+'」');
  }
  const last=text.trimEnd().split('\n').at(-1)??'';
  if(/(?:坠向|摔向|伸向|递给|交给|朝着|对着|突然发现|刚要开口却|[，、：])$/.test(last))
    issues.push('章末疑似残句，请核对「'+end.slice(-23)+'」');
  if(/[。！？]$/.test(last)&&/(?:[：:][“「『]|^[“「『])[^”」』\n]{5,}$/.test(last))
    issues.push('章末对白缺少闭引号，请根据语境补齐');
  const loop=text.match(/([\u4e00-\u9fff]{2,12})(?:\s*(?:——|—|[-…])\s*\1){5,}/);
  if(loop)issues.push('连续机械重复「'+loop[1]+'」，请恢复原有动作和因果');
  if(/^(?:【(?:写作要求|执行本章|系统指令|本章任务)】|(?:system|assistant|developer)\s*:\s*(?:你是|请输出)|第[零〇一二三四五六七八九十百千\d]+章正文[vV]\d+\s*$)/m.test(text))
    issues.push('疑似输出指令或版本标签混入正文');
  return issues;
}
/** 只提醒与作者材料相关的细则，避免把校对举例写成道具或情节。 */
export function continuityGuide(context:string){
  return [
    '姓名沿用人物表及章纲，未命名的配角先用身份称呼。检查代词指向和性别，不虚构知情人或传话人。',
    /次日|翌日|第二天|第二日/.test(context)&&'事件后第二天按事件日期加两天，次日加一天。',
    /慢钟|快钟|时标|校时|对时|钟差|(?:钟|表盘|手表|时计)[^。！？\n]{0,16}[快慢偏差][了约近]?[零一二三四五六七八九十两\d]+[时分秒]/.test(context)&&'慢钟加、快钟减，独立时标不重复校正。',
    /台阶|阶梯|石阶|楼梯/.test(context)&&'核对台阶编号与行进方向。',
    '逐场核对时间差、人数、物件的取得交接和人物知情范围。承接上一段落点，已在场的人不重复进场，已经交出的物件须取回才能再递。变化要有过渡动作。',
    /拆卸|可拆|拆开|拆下|脱下/.test(context)&&'拆下的部件要重新装好才能使用。',
    '不要混入写作指令、版本标签或无关外语。控制篇幅，预留末段，写完句子并闭合引号，悬念也须完整落句。',
  ].filter(Boolean).join('');
}
