import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {expect,it} from 'vitest';
import {z} from 'zod';
import {anchorIssue,evidenceDecision} from './evidence';

const line=z.number().int().positive().nullish();
const item=z.object({
  reason:z.string(),quote:z.string().optional(),line,prior:z.string().nullish(),priorLine:line,
  chapter:z.number().optional(),within:line,verified:z.boolean(),
});
const chapter=z.object({key:z.string().regex(/^\d+-\d+$/),n:z.number(),issues:z.array(item),verified:z.boolean()});
const clean=(s:string)=>s.replace(/\s/g,'');
const excerpts=z.array(z.object({seq:z.number(),list:z.array(z.object({
  j:z.number(),n:z.number(),issues:z.array(z.object({quote:z.string(),line})),
}))}));
const dir=resolve('../logs/recheck-143');
const enabled=process.env.REPLAY_REVIEW==='1';

it.skipIf(!enabled)('回放已保存的 143 章证据，不访问作品或模型',()=>{
  const data=readFileSync(resolve(dir,'online.jsonl'),'utf8').trim().split(/\r?\n/);
  expect(JSON.parse(data.pop()!)).toMatchObject({total:143,bad:0});
  const rows=data.map(s=>chapter.parse(JSON.parse(s)));
  expect(rows).toHaveLength(143);
  expect(new Set(rows.map(r=>r.key)).size).toBe(143);
  // 补测旧报告中确实定位过的短摘录。无法证明全章唯一，不计入正文放行结果。
  const previous=resolve(dir,'../read-review-data.json');
  const samples=new Map<string,string[]>();
  if(existsSync(previous)){
    for(const book of excerpts.parse(JSON.parse(readFileSync(previous,'utf8')))){
      for(const entry of book.list)samples.set([book.seq-1,entry.j,entry.n].join('-'),
        entry.issues.filter(a=>a.line).map(a=>a.quote));
    }
  }
  let recoveredSamples=0;
  const results=rows.map(r=>{
    // 仅当旧版拒绝一条已定位、满足长度且无对照的意见时，才能反推该章要求双引文。
    const pair=r.issues.some(a=>!a.verified&&!a.prior&&a.line&&clean(a.quote??'').length>=4);
    const issues=r.issues.map((a,i)=>{
      const evidence=a.quote??'';
      if(!a.line&&!a.prior&&samples.get(r.key+'-'+r.n)?.some(sample=>
        anchorIssue({issue:a.reason,evidence,fix:'仅验证引文'},sample,[],[],true)))recoveredSamples++;
      const legacy=!!a.line&&clean(evidence).length>=4&&(a.prior
        ? clean(a.prior).length>=4&&clean(a.prior)!==clean(evidence)&&!!(a.priorLine||a.within)
        : !pair);
      expect(legacy).toBe(a.verified);
      const proof={
        current:!!a.line,
        inHistory:!!a.priorLine&&a.chapter!==undefined&&a.chapter<r.n,
        inSettings:false,
        independent:!!a.within&&!!a.prior&&clean(a.prior)!==clean(evidence)
          &&!clean(evidence).includes(clean(a.prior))&&!clean(a.prior).includes(clean(evidence)),
      };
      const decision=evidenceDecision({issue:a.reason,evidence,prior:a.prior},proof,pair);
      const ok=decision==='ok';
      if(ok&&!a.verified){
        expect(proof.current).toBe(true);
        if(a.prior)expect(proof.inHistory&&clean(a.prior)===clean(evidence)).toBe(true);
      }
      return {key:r.key,index:i+1,old:a.verified,ok,decision,paired:!!a.prior} as const;
    });
    expect(issues.every(a=>a.old)).toBe(r.verified);
    return {key:r.key,old:r.verified,ok:issues.every(a=>a.ok),issues};
  });
  const issues=results.flatMap(r=>r.issues);
  const restored=issues.filter(a=>!a.old&&a.ok);
  const stats={
    chapters:rows.length,issues:issues.length,recoveredSamples,
    blockedBefore:issues.filter(a=>!a.old).length,blockedAfter:issues.filter(a=>!a.ok).length,
    pendingBefore:results.filter(r=>!r.old).length,pendingAfter:results.filter(r=>!r.ok).length,
    single:restored.filter(a=>!a.paired).length,repeated:restored.filter(a=>a.paired).length,
    newlyBlocked:issues.filter(a=>a.old&&!a.ok).length,
    missingCurrent:issues.filter(a=>a.decision==='missing-current').length,
  };
  expect(stats).toMatchObject({issues:219,blockedBefore:118,pendingBefore:74,repeated:6,missingCurrent:33});
  expect(stats.single).toBeGreaterThanOrEqual(28);
  expect(stats.newlyBlocked).toBeLessThanOrEqual(1);
  expect(stats.pendingAfter).toBeLessThan(stats.pendingBefore);
  const reasons={ok:'引文通过',self:'不能证明有两处独立来源','missing-current':'本章未定位',
    'missing-prior':'无有效对照来源','missing-pair':'需要第二处引文'};
  const report=[
    '# 143 章审核证据离线回放','',
    '使用上次已保存的 '+issues.length+' 条模型意见。未调用模型，没有读取或修改小说。','',
    '| 指标 | 原规则 | 新规则 |','|---|---:|---:|',
    '| 证据被拦的意见 | '+stats.blockedBefore+' | '+stats.blockedAfter+' |',
    '| 含待核意见的章节 | '+stats.pendingBefore+' | '+stats.pendingAfter+' |','',
    '恢复单处证据 '+stats.single+' 条，跨章重复证据 '+stats.repeated+' 条。新增拦截 '+stats.newlyBlocked+' 条。','',
    '证据通过只代表引用满足要求。没有完整正文，无法重跑字符定位或确认剧情真伪。旧版连续性标志由已定位却缺少对照的拒绝记录推断，逐条与已存结果比对。','',
    '在早期已定位的摘录中补测，可重新定位 '+recoveredSamples+' 条。摘录无法证明整章唯一，以上统计未将其放行。','',
    '记录编号对应上次只读复核报告括号内的编号。意见序号从 1 起。','',
    '| 记录 | 意见序号 | 原判 | 新判 |','|---|---:|---|---|',
    ...issues.filter(a=>!a.ok||!a.old).map(a=>'| '+a.key+' | '+a.index+' | '+(a.old?'通过':'拦截')+' | '+
      (a.ok?(a.paired?'跨章重复证据通过':'单处证据通过'):reasons[a.decision])+' |'),
  ];
  writeFileSync(resolve(dir,'离线证据回放.md'),report.join('\n')+'\n');
  console.log(JSON.stringify(stats));
  writeFileSync(resolve(dir,'offline-evidence.json'),JSON.stringify({stats,results},null,2));
});
