import {canonical,ledger} from '../graph/mind';
import type {BookRow} from '../inspect';
import type {Policy} from '../policy';
import type {Fact} from './facts';
import {eventsOf,affected} from './indexed';

export const kinds=['身份矛盾','生死矛盾','物品归属','秘密泄露'] as const;
type Kind=typeof kinds[number];
type Evidence={chapter:number;line:number;quote:string};
type RecordAt=Evidence&{value:string};
export type Conflict=Evidence&{kind:Kind;subject:string;detail:string;prior:Evidence};
const terms=(s:string)=>s.split(/[、，,;；\n。]/).map(t=>t.trim()).filter(t=>t.length>=2);
function reference(p:Evidence){
  return '第'+p.chapter+'章'+(p.line?'第'+p.line+'行':'人物设定')+'「'+p.quote.slice(0,72)+'」';
}

export function audit(rows:readonly BookRow[],people:Policy['people']=[],policy?:Policy,read=eventsOf):Conflict[]{
  const learned=policy?ledger(policy,Infinity).known:undefined;
  const result:Conflict[]=[];
  const seen=new Set<string>();
  const life=new Map<string,RecordAt>(),roles=new Map<string,RecordAt>(),owners=new Map<string,RecordAt>();
  const secrets=new Map<string,Map<string,Evidence>>();
  function warn(kind:Kind,subject:string,at:Evidence,prior:Evidence,reason:string){
    const key=JSON.stringify([at.chapter,at.line,kind,subject,reason]);
    if(seen.has(key))return;
    seen.add(key);
    result.push({...at,kind,subject,prior,detail:reference(prior)+'。'+reason+'，请核对本章第'+at.line+'行'});
  }
  function apply(f:Fact,at:Evidence){
    const name=policy&&at.line?canonical(policy,f.name,at.chapter):f.name;
    if(!name)return;
    if(f.type==='item'&&f.to&&policy){
      const to=canonical(policy,f.to,at.chapter);
      if(!to)return;
      f={...f,to};
    }
    switch(f.type){
      case 'life':{
        const prev=life.get(name);
        if(prev?.value==='死亡'&&(f.value==='行动'||f.value==='活着')){
          warn('生死矛盾',name,at,prev,name+'已死亡，未找到复活依据');
          return;
        }
        if(prev?.value==='活着'&&f.value==='复活')warn('生死矛盾',name,at,prev,name+'仍存活，却再次复活');
        if(f.value!=='行动')life.set(name,{...at,value:f.value==='死亡'?'死亡':'活着'});
        break;
      }
      case 'role':{
        const prev=roles.get(name);
        if(f.mode==='陈述'&&prev){
          const revoked=prev.value.startsWith('撤销:');
          if(revoked?prev.value.slice(3)===f.value:prev.value!==f.value){
            warn('身份矛盾',name,at,prev,name+'当前被称为'+f.value+'，未找到相应身份变更');
            return;
          }
        }
        roles.set(name,{...at,value:f.mode==='撤销'?'撤销:'+f.value:f.value});
        break;
      }
      case 'item':{
        // 未特指的日常用品可能每人各有一件。明确转交或人物设定登记后仍追踪。
        if(!f.to && !/属于|所有|保管|手中|手里/.test(at.quote) && !owners.has(f.item) && /^(?:魔杖|手机|电话|水杯|杯子|纸巾|雨伞|钢笔|铅笔|圆珠笔|笔记本|手电筒|公文包|背包|钥匙|眼镜|钱包|筷子|茶杯|打火机|香烟)$/.test(f.item))return;
        const prev=owners.get(f.item);
        if(prev&&!f.acquire&&prev.value!==name){
          warn('物品归属',f.item,at,prev,f.item+'此前由'+prev.value+'持有，未找到转给'+name+'的依据');
          return;
        }
        if(!prev||f.acquire||f.to)owners.set(f.item,{...at,value:f.to??name});
        break;
      }
      case 'secret':{
        if(f.mode==='被告知'){
          for(const [listener,topics] of secrets){
            if(!f.value.startsWith(listener))continue;
            for(const [topic,prior] of topics){
              if(!f.value.slice(listener.length).includes(topic))continue;
              if((learned?.get(listener)?.get(topic)??Infinity)<=at.chapter)continue;
              if(prior.line){topics.delete(topic);continue}
              warn('秘密泄露',listener+'·'+topic,at,prior,listener+'尚不知情，却已被'+name+'告知「'+topic+'」');
            }
          }
          return;
        }
        const limits=secrets.get(name)??new Map<string,Evidence>();
        if(f.mode==='未知'){
          if(limits.get(f.value)?.line!==0)limits.set(f.value,at);
          secrets.set(name,limits);
          return;
        }
        for(const [topic,prior] of limits){
          if(!f.value.includes(topic)||(learned?.get(name)?.get(topic)??Infinity)<=at.chapter)continue;
          if(prior.line&&f.mode==='获知'&&/得知|获悉|发现/.test(at.quote)){
            limits.delete(topic);
            continue;
          }
          warn('秘密泄露',name+'·'+topic,at,prior,name+'尚不知情，却已'+f.mode+'「'+topic+'」');
        }
      }
    }
  }
  const settings=people.flatMap(p=>{
    const name=policy?canonical(policy,p.name,p.from):p.name;
    return name?[{...p,name}]:[];
  }).sort((a,b)=>a.from-b.from);
  let cursor=0;
  for(const row of [...rows].sort((a,b)=>a.chapter-b.chapter)){
    while(cursor<settings.length&&settings[cursor]!.from<=row.chapter){
      const p=settings[cursor++]!;
      if(settings.slice(cursor).some(t=>t.from===p.from&&t.name===p.name))continue;
      const at={chapter:p.from,line:0,quote:p.name+' '+p.state};
      secrets.delete(p.name);
      for(const value of terms(p.unknown)){
        if(!terms(p.known).includes(value))apply({type:'secret',name:p.name,value,mode:'未知'},{...at,quote:p.name+'尚不知情 · '+value});
      }
      for(const state of terms(p.state)){
        if(/^(?:已)?(?:死亡|去世|战死|身亡|死了|复活|活着|健在|存活)$/.test(state)){
          life.set(p.name,{...at,value:/死亡|去世|战死|身亡|死了/.test(state)?'死亡':'活着'});
        }
        const role=state.match(/^身份[：:为是]\s*(.+)$/);
        if(role)roles.set(p.name,{...at,value:role[1]!});
        const item=state.match(/^(?:持有物|持有|拥有)[：:]?\s*(.+)$/);
        if(item)owners.set(item[1]!,{...at,value:p.name});
      }
    }
    for(const {fact,line,quote} of read(row))apply(fact,{chapter:row.chapter,line,quote});
  }
  return result;
}

// 固定其他章节，只改变来源章，排除原本就存在的问题。发现依据可早于来源章（例如删掉复活）。
export function linked(before:string,after:string,n:number,rows:readonly BookRow[],people:Policy['people']=[],policy?:Policy){
  if(!n||before===after)return [];
  const old={chapter:n,text:before},next={chapter:n,text:after};
  const read=affected(old,next,policy);
  if(!read)return [];
  const rest=rows.filter(r=>r.chapter!==n);
  const run=(row:BookRow)=>audit([...rest,row],people,policy,read).filter(i=>i.chapter>n);
  const key=(i:Conflict)=>JSON.stringify([i.chapter,i.line,i.kind,i.subject,i.quote]);
  const existing=new Set(run(old).map(key));
  return run(next).filter(i=>!existing.has(key(i)));
}
