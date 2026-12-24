/**
 * 全书剧情知识图谱：flow 增量接口离线基准与回归（独占文件）。
 *
 * 对比对象（旧版 → 新版）：
 * - 提示词：mindPrompt + linkPrompt（全书量级） → chapterPrompt（仅图谱部分，预算 1500 估算 Token）
 * - 体检：checkLinks + mindAudit（全书扫） → auditChapter（只出本章结果）
 *
 * 规模：100 / 300 / 500 章、每章约 3000 字；策略接近 schema 上限
 * （别名 120、知识 300、因果 40 条含多层链）。验收点在第 total 章末尾
 * （n=total，history=前 n-1 章，与旧版全书前 n-1 章同源等长），未来记录用 n+1。
 * 预热后取中位毫秒，只打印不硬断言耗时。
 */
import {describe,expect,test,beforeAll,vi} from 'vitest';
import {chapterPrompt} from './select';
import {auditChapter} from './incremental';
import {mindPrompt,mindAudit} from '../mind';
import {linkPrompt,checkLinks} from '../../story/events';
import type {Policy} from '../../policy';
import {policySchema} from '../../policy';
import type {BookRow,Finding} from '../../inspect';
import {countTokensApprox} from '../../../engine/budget/tokenize';

vi.setConfig({testTimeout:240_000});

/** 接口约定的默认预算（估算 Token） */
const TOKEN_BUDGET=1500;
/** 本章人物（探针全部挂在其名下） */
const FOCUS='林昭';

interface Env{
  policy:Policy;rows:BookRow[];n:number;nIdx:number;history:BookRow[];
  activeAlias:string;knownFact:string;futureMark:string;lateFact:string;effectOk:string;
}

const pad=(i:number,w:number)=>String(i).padStart(w,'0');
const SENT=[
  '陈默沿着湿滑的石阶往山顶走，他知道这条山道在暴雨后很难通行，两侧松林被夜风吹得哗哗作响，远处偶尔传来更夫的梆子声。',
  '林昭提着灯笼穿过破败的山神庙，雨水顺着檐角滴落，她数着断裂的台阶，心里盘算着天亮之前必须赶到渡口。',
  '更夫老周缩在屋檐下搓着手，火把的光在石壁上晃动，他望着山道尽头，把蓑衣又裹紧了几分。',
  '渡口的船工把缆绳系在木桩上，河水拍打船帮，掌柜的隔着柜台清点货物，算盘珠子响成一串。',
] as const;
const sentAt=(i:number):string=>SENT[i%SENT.length]??'';
const SURN='陈林苏沈顾陆秦孟';
const GIVEN='昭远霜川衍';
const charAt=(s:string,i:number)=>s[i]??'';
const factOf=(k:number)=>'秘辛'+pad(k,3)+'号：玉盒夹层藏有半页残图之证';
const phraseOf=(i:number)=>'因果环节'+pad(i,2)+'之约';
const markOf=(i:number)=>'章界印记'+pad(i,4);
/** 每章 14 行 × 4 句 ≈ 3000 字，章间轮转组合 */
const fill=(i:number)=>Array.from({length:14},(_,k)=>{
  const o=(i*7+k)%SENT.length;
  return sentAt(o)+sentAt(o+1)+sentAt(o+2)+sentAt(o+3);
}).join('\n');

function buildEnv(total:number):Env{
  const n=total,nIdx=n-1;
  const names=[FOCUS,...Array.from({length:39},(_,i)=>charAt(SURN,i%8)+charAt(GIVEN,(i/8|0)%5)+charAt(GIVEN,(i*3+1)%5))];
  const people:Policy['people']=names.map(name=>({name,from:1,
    state:name+'此刻潜行于山中，行踪不定',known:'',unknown:'无'}));
  // FOCUS 的第 0 条别名不带 until，保证第 n 章仍活跃。
  const aliases:NonNullable<Policy['aliases']>=names.flatMap((name,i)=>[0,1,2].map(j=>({
    name,alias:name+'的门中代号'+pad(i*3+j,2),kind:(['化名','称谓','伪装'] as const)[j],
    from:1+(i*3+j)%(total-10),
    until:(i+j)%3===0&&!(i===0&&j===0)?total-5:undefined})));
  // 149 个事实 ×（持有人亲历 @f、他人转告 @f+3）：来源合法，ledger 不产生认知来源问题。
  const knowledge:NonNullable<Policy['knowledge']>=[];
  const focusFacts:string[]=[];
  const push=(name:string,from:number,f:string,source='')=>{
    knowledge.push({name,from,fact:f,source});
    if(name===FOCUS&&source==='')focusFacts.push(f);
  };
  for(let k=0;k<149;k++){
    const f=1+(k*7)%(total-8);
    const holder=k%20===0?FOCUS:(names[1+k%39]??FOCUS);
    // 转告人不得与来源相同（排除 name===source 的无效记录）
    let li=(k+7)%names.length;
    let listener=names[li]??FOCUS;
    while(listener===holder){li=(li+1)%names.length;listener=names[li]??FOCUS;}
    push(holder,f,factOf(k));
    push(listener,f+3,factOf(k),holder);
  }
  // 取一条本章前已获知的事实（在写入未来探针前定格）。
  const knownFact=focusFacts[focusFacts.length-1]??factOf(0);
  // 未来记录探针：第 n+1 章才获知（不存在于书内，第 n 章写「知道」即提前知情）。
  const lateFact='秘辛探针之七：长老会密令藏于铜匣暗格';
  push(FOCUS,n+1,lateFact);
  // 因果 40 条（上限）：36 条链式多层 + 4 条本章探针（fromP/n2 均在书内）。
  const rootMiss='断裂之根：血宴盟书被焚';
  const rootStep2='中继之果：盟约抄本流出';
  const rootStep3='终局之果：各派齐聚渡口';
  const causeA='本章铺垫之约：玉佩一分为二';
  const effectOk='本章承接之果：玉佩合璧认亲';
  const causeB='断裂铺垫之约：密信投入火盆';
  const effectMissing='断裂之果：密文当众宣读';
  const n2=n-4,fromP=n-8;
  const links:NonNullable<Policy['links']>=[
    {from:2,cause:rootMiss,due:n2,effect:rootStep2},
    {from:n2,cause:rootStep2,due:n,effect:rootStep3},
    {from:fromP,cause:causeA,due:n,effect:effectOk},
    {from:fromP,cause:causeB,due:n,effect:effectMissing},
  ];
  // 36 条边均匀分布，下一节点的 from 等于上一节点的 due。
  let f=3;
  for(let i=0;i<36;i++){
    const due=3+Math.floor((total-15)*(i+1)/36);
    links.push({from:f,cause:phraseOf(i),due,effect:i<35?phraseOf(i+1):'链尾之果：风暴过境'});
    f=due;
  }
  const policy:Policy={review:'',memory:'',strict:false,limit:0,style:'',
    people,aliases,knowledge,links};
  expect(links).toHaveLength(40);
  policySchema.parse(policy);
  // 正文：每章约 3000 字；探针章写入伏笔/兑现/提前知情行与唯一印记。
  const rows:BookRow[]=[];
  for(let i=1;i<=total;i++){
    let text=fill(i)+'\n'+markOf(i)+'，此章行止如常。';
    if(i===fromP)text+='\n前章伏笔：'+causeA+'；'+causeB+'。';
    if(i===n2)text+='\n本章兑现：'+rootStep2+'。';
    if(i===n){
      text+='\n'+FOCUS+'知道'+lateFact+'。';
      text+='\n本章兑现：'+effectOk+'。';
    }
    rows.push({chapter:i,text});
  }
  return {policy,rows,n,nIdx,history:rows.slice(0,nIdx),
    activeAlias:FOCUS+'的门中代号'+pad(0,2),
    knownFact,
    futureMark:markOf(n+1),lateFact,effectOk};
}

/** 旧版本章体检 = 全书 mindAudit + checkLinks 过滤本章 */
function legacyChapter(env:Env):Finding[]{
  return [...mindAudit(env.policy,env.rows),...checkLinks(env.policy.links,env.rows)]
    .filter(f=>f.chapter===env.n);
}
const sig=(fs:Finding[])=>fs.map(f=>f.kind+'|'+f.line+'|'+f.detail).sort();

const median=(ms:number[])=>[...ms].sort((a,b)=>a-b)[ms.length>>1]??0;
const bench=(fn:()=>void,warm:number,rounds:number)=>{
  for(let i=0;i<warm;i++)fn();
  const t:number[]=[];
  for(let i=0;i<rounds;i++){
    const s=performance.now();fn();t.push(performance.now()-s);
  }
  return median(t);
};

for(const total of [100,300,500]){
  describe('graph-scale '+total+' 章（末章验收 n='+total+'）',()=>{
    let env:Env;
    beforeAll(()=>{env=buildEnv(total);});

    test('chapterPrompt：预算、相关人物、无未来泄漏',()=>{
      const prompt=chapterPrompt(env.policy,env.n,FOCUS,env.rows);
      const tokens=countTokensApprox(prompt);
      // 预算
      expect(tokens).toBeLessThanOrEqual(TOKEN_BUDGET);
      // 本章相关人物：focus 本名与本章活跃别名
      expect(prompt).toContain(FOCUS);
      expect(prompt).toContain(env.activeAlias);
      // 本章应承接的因果结果与本章前已获知的事实
      expect(prompt).toContain(env.effectOk);
      expect(prompt).toContain(env.knownFact);
      // 无未来泄漏：第 n+1 章印记与 n+1 章才获知的事实不得出现
      expect(prompt).not.toContain(env.futureMark);
      expect(prompt).not.toContain(env.lateFact);
    });

    test('auditChapter：无未来章结果，且与旧版全书本章体检等价',()=>{
      const current=env.rows[env.nIdx];
      expect(current?.chapter).toBe(env.n);
      if(!current)return;
      const fresh=auditChapter(env.policy,current,env.history);
      for(const f of fresh)expect(f.chapter).toBe(env.n);
      const legacy=legacyChapter(env);
      // 探针保证本章确有问题可查：提前知情 + 计划结果缺失 + 多层因果链断裂
      for(const word of ['提前知情',missingProbe(env),'因果链断裂']){
        expect(word).not.toBe('');
        expect(sig(legacy).some(s=>s.includes(word))).toBe(true);
      }
      // 体检等价：本章 kind+line+detail 集合一致（history 与全书版前 n-1 章同源等长）
      expect(sig(fresh)).toEqual(sig(legacy));
    });

    test('基准：PromptToken 与体检耗时（中位毫秒，预热后）',()=>{
      const prompt=chapterPrompt(env.policy,env.n,FOCUS,env.rows);
      const legacyPrompt=mindPrompt(env.policy,env.n)+'\n'+linkPrompt(env.policy.links,env.n,env.rows);
      const newTok=countTokensApprox(prompt),oldTok=countTokensApprox(legacyPrompt);
      const current=env.rows[env.nIdx];
      if(!current)return;
      const fullMs=bench(()=>{
        checkLinks(env.policy.links,env.rows);mindAudit(env.policy,env.rows);
      },1,5);
      const incMs=bench(()=>auditChapter(env.policy,current,env.history),2,7);
      const promptMs=bench(()=>chapterPrompt(env.policy,env.n,FOCUS,env.rows),2,7);
      console.log('graph-scale 基准（第 '+env.n+' 章末尾验收，预热后中位数）：');
      console.table({
        章数:total,旧版PromptToken:oldTok,新版PromptToken:newTok,
        '新版/旧版':(newTok/Math.max(oldTok,1)).toFixed(2)+'（预算 '+TOKEN_BUDGET+'）',
        组装ms:promptMs.toFixed(3),
        全书体检ms:fullMs.toFixed(1),单章体检ms:incMs.toFixed(3),
        加速比:(fullMs/Math.max(incMs,0.001)).toFixed(0)+'x',
      });
      // 只断言 token 关系，毫秒仅记录
      expect(newTok).toBeLessThanOrEqual(TOKEN_BUDGET);
      expect(newTok).toBeLessThan(oldTok);
    });
  });
}

/** 本章「计划结果缺失」探针短语（避免魔法串） */
function missingProbe(env:Env):string{
  return env.policy.links?.find(l=>l.due===env.n&&l.effect.includes('断裂之果'))?.effect??'';
}
