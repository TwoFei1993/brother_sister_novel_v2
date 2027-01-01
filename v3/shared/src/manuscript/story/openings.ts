import type {BookRow} from '../inspect';

export const standardPacing='按事件轻重分配篇幅，场景数随剧情变化。若作者未指定节奏，可以约100个自然段为参考，长短随情节变化。全文约4000字，写到约3000字时开始落实本章结果，避免重复线索或补写总结。不标场次，完成即停，无需用满输出上限。';

/** 仅比较叙述首句的完整短分句。对白、题记、诗行和残缺开头不猜测。 */
export function opening(text:string){
  const lines=text.slice(0,500).split('\n');
  for(const [i,line] of lines.entries()){
    const s=line.trim();
    if(!s||/^(?:#{1,6}\s*|第[零一二三四五六七八九十百千万两〇\d]+章(?:\s|$))/.test(s))continue;
    const phrase=s.match(/^([\p{Script=Han}]{5,18})[，。]/u)?.[1];
    return phrase?{text:phrase,line:i+1}:undefined;
  }
}

export function chapterRhythm(rows:readonly BookRow[],chapter:number){
  const prior=(n:number)=>opening(rows.find(r=>r.chapter===n)?.text??'')?.text;
  const last=prior(chapter-1);
  const echo=last&&last===prior(chapter-2)
    ? '前两章都以「'+last+'」起笔，除非作者有意复沓，这次换个入口。':'';
  return echo+'服从作者文风和章纲。开场从本章人物正在做的事或上次选择的后果切入。'+
    '让读者从动作和各人不同的说话方式看出他们想要什么、怕付出什么代价。'+
    '每轮对话都应有所推进，省掉相互复述的问答。关系或局面有变化后，不再用旁白解释同一层意思。';
}
