type Match={step:string;line?:number;quote?:string};
const filler=new Set(['他们','我们','自己','然后','没有','一个','这个','那个','终于','已经','突然','于是','但是','因为','所以','这里','时候']);
function locate(step:string,lines:string[]):Match{
  let winner:Match={step};
  let best=1;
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
      for(const next of candidates){
        if(next.pos-first.pos>=115)break;
        if(next.pos<last.pos+2||Math.abs(step.indexOf(next.key)-step.indexOf(last.key))<2)continue;
        last=next;
        count++;
      }
      if(count>best){
        best=count;
        const start=Math.max(0,first.pos-Math.floor((118-last.pos+first.pos)/2));
        winner={step,line:i+1,quote:line.slice(start,start+120)};
      }
    }
  }
  return winner;
}
export function outlineEvidence(plot:string,text:string):Match[]{
  const lines=text.split(/\r?\n/);
  return plot.split(/[。；;！\r\n]+/).map(p=>p.trim()).filter(Boolean).map(step=>locate(step,lines));
}