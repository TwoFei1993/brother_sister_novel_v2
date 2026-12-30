import type {Policy} from '../policy';
import type {BookRow,Finding} from '../inspect';

export function active(p:Policy,n:number){
  return (p.aliases??[]).filter(a=>a.from<=n&&(a.until===undefined||n<=a.until));
}
export function canonical(p:Policy,name:string,n:number){
  let match:string|undefined;
  for(const a of p.aliases??[]){
    if(a.alias!==name&&a.name!==name)continue;
    if(a.from>n||(a.until!==undefined&&n>a.until))continue;
    if(match!==undefined&&match!==a.name)return undefined;
    match=a.name;
  }
  return match??name;
}
export function ledger(p:Policy,n:number){
  const known=new Map<string,Map<string,number>>();
  const issues:Finding[]=[];
  const entries:{name:string;source:string;fact:string;from:number;line:string}[]=[];
  const tracked=new Set(p.knowledge?.map(k=>k.fact));
  const prior=p.people.flatMap(r=>r.known.split(/[、，,;；\n。]/).map(t=>t.trim())
    .filter(t=>tracked.has(t)).map(fact=>({name:r.name,from:r.from,fact,source:'',legacy:true})));
  for(const k of [...prior,...(p.knowledge??[])].sort((a,b)=>a.from-b.from)){
    if(k.from>n)break;
    const name=canonical(p,k.name,k.from),source=canonical(p,k.source,k.from);
    if(!name||source===undefined||source===name||(source&&!known.get(source)?.has(k.fact))){
      issues.push({chapter:k.from,kind:'认知来源',detail:k.name+'获知「'+k.fact+'」的来源「'+k.source+'」有歧义、为本人或尚不知情'});
      continue;
    }
    const facts=known.get(name)??new Map<string,number>();
    if(!facts.has(k.fact))facts.set(k.fact,k.from);
    known.set(name,facts);
    if(!('legacy' in k))entries.push({name,source,from:k.from,fact:k.fact,
      line:'第'+k.from+'章 '+(source||'亲历')+' → '+name+'：'+k.fact});
  }
  return {entries,known,issues};
}
export function mindPrompt(p:Policy,n:number,record=ledger(p,n)){
  const names=active(p,n).filter(a=>canonical(p,a.alias,n)===a.name)
    .map(a=>a.name+'的'+a.kind+'：'+a.alias);
  const lines=[...names,...record.entries.map(e=>e.line)];
  return lines.length?['【身份与认知】身份对应仅供作者核对，不代表他人知情。各人只能使用自己已获知的事实。',...lines].join('\n'):'';
}
export function mindAudit(p:Policy,rows:BookRow[]):Finding[]{
  const {known,issues}=ledger(p,Infinity);
  for(const a of p.aliases??[]){
    if(canonical(p,a.alias,a.from)===undefined||canonical(p,a.name,a.from)===undefined)
      issues.push({chapter:a.from,kind:'别名歧义',detail:a.alias+' 与 '+a.name+' 对应不唯一，请检查身份区间'});
  }
  // 计划获知时间也约束早期正文。来源无效时只作体检依据，不授予转告能力。
  for(const k of p.knowledge??[]){
    const name=canonical(p,k.name,k.from);
    if(!name)continue;
    const facts=known.get(name)??new Map<string,number>();
    if(!facts.has(k.fact))facts.set(k.fact,Infinity);
    known.set(name,facts);
  }
  for(const rule of p.factRules??[]){
    for(const row of rows){
      if(row.chapter<rule.from || (rule.until && row.chapter>rule.until))continue;
      const at=row.text.indexOf(rule.forbid);
      if(at<0)continue;
      const line=row.text.slice(0,at).split('\n').length;
      issues.push({kind:'事实约束',chapter:row.chapter,line,detail:'第'+line+'行出现「'+rule.forbid+'」，'+rule.reason});
    }
  }
  if(!known.size)return issues;
  for(const {chapter,text} of rows){
    if(!/知道|得知|知晓|说出/.test(text))continue;
    const aliases=active(p,chapter);
    for(const [name,facts] of known){
      const forms=[name,...aliases.filter(a=>a.name===name).map(a=>a.alias)]
        .filter(s=>canonical(p,s,chapter)===name&&text.includes(s));
      if(!forms.length)continue;
      for(const [fact,from] of facts){
        if(chapter>=from||!text.includes(fact))continue;
        text.split('\n').forEach((line,i)=>{
          if(forms.some(form=>['知道','得知','知晓','说出'].some(v=>line.includes(form+v+fact)||line.includes(form+v+'了'+fact))))
            issues.push({chapter,line:i+1,kind:'提前知情',detail:name+(Number.isFinite(from)?'在第'+from+'章才获知':'缺少有效获知记录')+'「'+fact+'」'});
        });
      }
    }
  }
  return issues;
}
