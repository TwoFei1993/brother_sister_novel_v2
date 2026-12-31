import {z} from 'zod';

export const revisionPrompt='只修复 fixes 里的事实错误，逐一改完关联句，服从章纲和固定事实。' +
  '正文是带行号的段落。不要重写没问题的部分，禁止发明替代线索和新剧情。' +
  '只输出 JSON {"edits":[{"line":1,"text":"该行替换后的完整正文"}]}，每个原行号限用一次。' +
  '只列要改的行，删除用空串，补充直接写在对应行。不要输出行号前缀、标题、分析或格式标记。';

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

export function applyRevision(original:string,raw:string){
  const {edits}=patches.parse(JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/gi,'')));
  const lines=original.split('\n');
  const positions=locations(original);
  const seen=new Set<number>();
  for(const {line,text} of edits){
    const pos=positions[line-1];
    if(pos===undefined||seen.has(line)||/^\[\d+\]/m.test(text))throw Error('修订行号异常');
    seen.add(line);
    lines[pos]=text;
  }
  return lines.join('\n').replace(/\n{3,}/g,'\n\n').trim();
}

export const trimPrompt='你是编辑。当前正文超长，从带编号的正文中选择可以独立删除的整段，优先反复说明、重复动作和环境描写。' +
  '不要删开头、结尾、关键因果、唯一引证、行动结果或问答的一半，删除后必须连贯。' +
  '方括号内是段号，圆括号内是段落字数。按最适合删除的顺序列出段号，先合计所选字数，必须至少达到 trimGoal.minimumRemoval，尽可能达到 preferredRemoval。不要把字数当段号，仅输出 JSON {"remove":[5,7,10]}。';

export function trimRevision(original:string,raw:string,min:number,max:number,margin=0){
  const {remove}=z.strictObject({remove:z.array(z.number().int().positive()).min(1).max(300)})
    .parse(JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/gi,'')));
  const lines=original.split('\n');
  const positions=locations(original);
  let size=original.replace(/\s/g,'').length;
  const goal=Math.max(min,max-Math.max(0,margin));
  for(const n of new Set(remove)){
    if(n<=1||n>=positions.length||size<=goal)continue;
    const pos=positions[n-1]!;
    const length=lines[pos]!.replace(/\s/g,'').length;
    if(size-length<min||(size<=max&&size-length<goal-margin))continue;
    lines[pos]='';
    size-=length;
  }
  return lines.join('\n').replace(/\n{3,}/g,'\n\n').trim();
}
