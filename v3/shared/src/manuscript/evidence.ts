import {clues,consecutive,type Passage} from './outline/passages';
import {refusalEvidence} from './outline/refusal';
type Match={step:string;line?:number;quote?:string;passages?:Passage[]};
const filler=new Set(['他们','我们','自己','然后','没有','一个','这个','那个','终于','已经','突然','于是','但是','因为','所以','这里','时候']);
function locate(step:string,lines:string[],forTrim=false):Match{
  let winner:Match={step};
  let best=forTrim?2:1;
  const pairs=[...new Set(Array.from(step.matchAll(/(?=([\p{L}\d]{2}))/gu),m=>m[1]!))].filter(w=>!filler.has(w));
  for(const [i,line] of lines.entries()){
    const exact=line.indexOf(step);
    if(exact>=0){
      const offset=Math.max(0,exact-Math.max(0,Math.floor((120-step.length)/2)));
      return {step,line:i+1,quote:line.slice(offset,offset+120)};
    }
    const candidates=pairs.map(key=>({key,pos:line.indexOf(key)})).filter(c=>c.pos>=0).sort((a,b)=>a.pos-b.pos);
    for(const first of candidates){
      let count=1,last=first;
      const used=forTrim?[step.indexOf(first.key)]:undefined;
      for(const next of candidates){
        if(next.pos-first.pos>=115)break;
        if(next.pos<last.pos+2||Math.abs(step.indexOf(next.key)-step.indexOf(last.key))<2)continue;
        if(used){
          const at=step.indexOf(next.key);
          if(used.some(pos=>Math.abs(pos-at)<2))continue;
          used.push(at);
        }
        last=next;
        count++;
      }
      let score=count;
      if(forTrim){
        if(count<3)continue;
        // 只对当前命中范围评分，不能借用同一长段另一处的关键词。
        const fragment=line.slice(first.pos,last.pos+2);
        if(Array.from(fragment.matchAll(/(?=([\p{L}\d]{4}))/gu)).some(m=>step.includes(m[1]!)))score+=1;
        if(!/[？?]/.test(line.slice(first.pos,last.pos+22)))score+=0.5;
      }
      if(score>best){
        best=score;
        const start=Math.max(0,first.pos-Math.floor((118-last.pos+first.pos)/2));
        winner={step,line:i+1,quote:line.slice(start,start+120)};
      }
    }
  }
  return winner;
}
/** 只在精简时作为整段保护线索，不改变体检和语义判定。 */
export function scatteredEvidence(plot:string,text:string){
  const lines=text.split(/\r?\n/);
  const quotes:string[]=[];
  for(const step of plot.split(/[。；;！\r\n]+/).map(s=>s.trim())){
    if(step.length<6||step.length>180||text.includes(step))continue;
    const {quote}=locate(step,lines,true);
    if(!quote||text.indexOf(quote)!==text.lastIndexOf(quote))continue;
    quotes.push(quote);
  }
  return quotes;
}
export function outlineEvidence(plot:string,text:string):Match[]{
  const lines=text.split(/\r?\n/);
  return plot.split(/[。；;！\r\n]+/).map(p=>p.trim()).filter(Boolean).map(step=>{
    const parts=step.split(/[，,]/).map(s=>s.trim()).filter(Boolean);
    if(parts.length<2)return refusalEvidence(step,lines)??locate(step,lines);
    if(parts.length>8||step.length>180)return locate(step,lines);
    const partial=locate(step,lines);
    const full=consecutive(parts,lines);
    if(full)return {step,...full[0],passages:full};
    // 改写沿用同行词组定位；原样照抄开头却省略后半项时，不能只凭开头判中。
    const prefix=parts.slice(0,-1);
    const literalStart=prefix.join('').length>=6&&(text.includes(prefix.join('，'))||consecutive(prefix,lines));
    const allPresent=parts.every(part=>text.includes(part));
    if(partial.line&&!literalStart&&!allPresent)return partial;
    const nearby=clues(parts,lines,filler);
    if(nearby)return {step,passages:nearby};
    if(partial.line&&partial.quote)return {step,passages:[{line:partial.line,quote:partial.quote}]};
    return {step};
  });
}
