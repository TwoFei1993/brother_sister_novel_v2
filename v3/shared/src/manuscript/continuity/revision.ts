import {z} from 'zod';
import {scatteredEvidence} from '../evidence';

/** 逐字出现的分句优先。局部对应只防止整段误删，不据此改句或认定剧情已落实。 */
export function trimAnchors(plot:string,body:string){
  const anchors=new Set<string>();
  for(const part of plot.split(/[，,。；;！\r\n]+/)){
    const clause=part.trim();
    if(clause.length<4)continue;
    if(body.includes(clause)){
      anchors.add(clause);
      continue;
    }
    for(const match of clause.matchAll(/(?=([\p{Script=Han}\d]{6}))/gu)){
      const phrase=match[1]!;
      const at=body.indexOf(phrase);
      if(at<0||body.indexOf(phrase,at+1)>=0)continue;
      anchors.add(phrase);
      break;
    }
  }
  const literal=[...anchors];
  for(const quote of scatteredEvidence(plot,body)){
    if(!literal.some(phrase=>quote.includes(phrase)))anchors.add(quote);
  }
  return [...anchors];
}

export const revisionPrompt='只修复 fixes 里的事实错误，逐一改完关联句，服从章纲和固定事实。前文不可修改，以前文结尾为起点调整本章，不要为了圆场虚构额外交接。' +
  '正文是带行号的段落。不要重写没问题的部分，禁止发明替代线索和新剧情。改对白前确认每句是谁说的，核对改动前后的相邻问答、否定条件、年龄与动作。保留原先正确的说话人和数字，别把修法中的举例当成事实。' +
  '只输出 JSON {"edits":[{"line":1,"text":"该行替换后的完整正文"}]}，每个原行号限用一次。' +
  '只列要改的行，删除用空串，补充直接写在对应行。最多替换60段，含删除在内合计最多300段，确保修改后仍在range内。preserve中每条原句至少保留一处。不要输出行号前缀、标题、分析或格式标记。';

const patches=z.strictObject({
  edits:z.array(z.strictObject({
    line:z.number().int().positive(),
    text:z.string().trim().max(2000),
  })).min(1).max(60),
});

function locations(text:string){
  return text.split('\n').flatMap((line,i)=>line.trim()?[i]:[]);
}

export function numbered(text:string,withLength=false){
  const lines=text.split('\n');
  return locations(text).map((pos,i)=>'['+(i+1)+'] '+(withLength?'（'+lines[pos]!.replace(/\s/g,'').length+'字）':'')+lines[pos]).join('\n');
}

const localPatches=patches.extend({
  edits:z.array(patches.shape.edits.element).min(1).max(300)
    .refine(items=>items.filter(item=>item.text).length<=60),
});

// 只移除本轮新增的尾句动作。要求同一具名人物在紧随其后的原文里逐字执行，
// 且中间没有返回、再出发或切换时空。保留后文原句并交给整章复核。
function avoidEarlyExit(original:string,revised:string,following:string[]){
  const m=/^([\u4e00-\u9fff]{2,4}?)(?:在|按|抬|看|收|低|整理|确认|摸|拍|把|将|站)[^“”「」。！？\n]{3,110}，(?:这才|随后|便|随即)(转身(?:走下|走出|离开|跨出|退出)[\u4e00-\u9fff]{2,12}。)$/.exec(revised);
  if(!m||!original.startsWith(m[1]!)||original.includes(m[2]!))return revised;
  const action=m[2]!;
  for(const line of following){
    if(/回来|返回|回到|折回|折返|重新|再次|又走|次日|翌日|后来|之后|回忆|想起/.test(line))break;
    if(line.startsWith(m[1]!)&&line.endsWith('，'+action)&&!/[“”「」：。！？]/.test(line.slice(0,-1)))
      return revised.slice(0,revised.lastIndexOf('，'))+'。';
  }
  return revised;
}

export function applyRevision(original:string,raw:string,preserve:readonly string[]=[]){
  const {edits}=localPatches.parse(JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/gi,'')));
  const lines=original.split('\n');
  const positions=locations(original);
  const seen=new Set<number>();
  for(const {line,text} of edits){
    const pos=positions[line-1];
    if(pos===undefined||seen.has(line)||/^\[\d+\]/m.test(text))throw Error('修订行号异常');
    seen.add(line);
    lines[pos]=text;
  }
  const before=original.split('\n');
  for(const {line,text} of edits){
    const pos=positions[line-1]!;
    const next=positions.slice(line,line+6);
    if(next.some((_,i)=>seen.has(line+i+1)))continue;
    lines[pos]=avoidEarlyExit(before[pos]!,text,next.map(i=>before[i]!.trim()));
  }
  const edited=lines.join('\n').replace(/\n{3,}/g,'\n\n').trim();
  if(preserve.some(s=>s&&original.includes(s)&&!edited.includes(s)))throw Error('修订丢失受保护原句');
  return edited;
}

const trimRules='你是编辑。当前正文超长，从带编号的正文中选择可以独立删除的整段，优先反复说明、重复动作和环境描写。' +
  '不要删开头、结尾、关键因果、唯一引证、行动结果或问答的一半，删除后必须连贯。保留 preserve 中已经出现的原句至少一处。' +
  '方括号内是段号，圆括号内是段落字数。按最适合删除的顺序列出段号，先合计所选字数，必须至少达到 trimGoal.minimumRemoval，尽可能达到 preferredRemoval。不要把字数当段号，';
export const trimPrompt=trimRules+'仅输出 JSON {"remove":[5,7,10]}。';

export const trimAndEditPrompt=trimRules+
  '同时按 fixes 修正事实和文字问题，核对动作先后、物件去向与时间，保留人物口吻与关键细节。'+
  '仅输出 JSON {"remove":[5,7,10],"edits":[{"line":3,"text":"修正后的完整单段"}]}。'+
  '两组都使用原段号，不得重叠。替换段不加编号或字数，不换行，不留空。';

const removals=z.strictObject({remove:z.array(z.number().int().positive()).min(1).max(300)});
const combined=removals.extend(patches.shape);

/** 连续追问和直接回答一起保留或删除。只合并明确带引号的相邻对白。 */
function removalGroups(lines:string[],positions:number[]){
  const groups:number[][]=[];
  let question=false;
  let group:number[]=[];
  for(const [i,pos] of positions.entries()){
    const line=lines[pos]!.trim();
    if(!question||!/^“[^”]+”/.test(line))group=[];
    group.push(i+1);
    groups[i+1]=group;
    question=/“[^”]+[？?]”$/.test(line);
  }
  return groups;
}

export function trimRevision(original:string,raw:string,min:number,max:number,margin=0,edit=false,preserve:readonly string[]=[],plot=''){
  const data:unknown=JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/gi,''));
  const changes=edit?combined.parse(data):undefined;
  const remove=new Set((changes??removals.parse(data)).remove);
  const protectedPhrases=preserve.filter(s=>s&&original.includes(s));
  if(changes){
    for(const {line,text} of changes.edits){
      if(!text||/[\r\n]/.test(text))throw Error('压缩修订段落无效');
      // 删除清单是候选项。优先保住明确订正的事实，篇幅交由下一轮复审。
      remove.delete(line);
    }
    original=applyRevision(original,JSON.stringify({edits:changes.edits}),protectedPhrases);
    if(original.replace(/\s/g,'').length<min)throw Error('修订后低于篇幅下限');
  }
  const lines=original.split('\n');
  const positions=locations(original);
  const groups=removalGroups(lines,positions);
  const phrases=[...protectedPhrases,...trimAnchors(plot,original)];
  const anchors=phrases.map(phrase=>positions.filter(pos=>lines[pos]!.includes(phrase))).filter(set=>set.length);
  let size=original.replace(/\s/g,'').length;
  const goal=Math.max(min,max-Math.max(0,margin));
  const visited=new Set<number[]>();
  for(const n of remove){
    if(size<=goal)break;
    const group=groups[n];
    if(!group||visited.has(group))continue;
    visited.add(group);
    if(group.some(id=>id<=1||id>=positions.length||!remove.has(id)))continue;
    const batch=new Set(group.map(id=>positions[id-1]!));
    if(anchors.some(set=>set.every(pos=>!lines[pos]||batch.has(pos))))continue;
    const length=group.reduce((sum,id)=>sum+lines[positions[id-1]!]!.replace(/\s/g,'').length,0);
    if(size-length<min||(size<=max&&size-length<goal-margin))continue;
    for(const pos of batch)lines[pos]='';
    size-=length;
  }
  return lines.join('\n').replace(/\n{3,}/g,'\n\n').trim();
}
