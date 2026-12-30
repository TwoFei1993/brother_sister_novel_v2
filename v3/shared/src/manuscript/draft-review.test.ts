import {it,expect} from 'vitest';
import {scan} from './inspect';
import {draftProblems,measureDraft,repeatParagraphs} from '../continuity/draft';
import {verifiedIssues} from '../continuity/verdict';

it('体检与生成统一去掉空白，保留自定义范围、标准章边界和原稿',()=>{
 for(const [target,min,max] of [[4000,3000,5000],[1500,1200,2100]] as const){
  for(const n of [min-1,min,max,max+1]){
   const text='# 风雨\n'+'文'.repeat(n-3);
   const rows=[{chapter:7,text}];
   const hits=scan(rows,target);
   expect(hits.some(h=>h.kind==='篇幅')).toBe(n<min||n>max);
   expect(measureDraft(text,target).count).toBe(n);
   expect(rows[0]?.text).toBe(text);
  }
 }
});
it('长对白重复忽略空格，章号重复和缺口单独提示',()=>{
 const p='“'+'长对白'.repeat(15)+'”';
 const text=p+'\n'+p.replace('长','长 ');
 expect(repeatParagraphs(text,1)[0]?.line).toBe(2);
 const hits=scan([{chapter:1,text},{chapter:1,text:'另一稿'},{chapter:3,text:'雨停了。'}],4000);
 expect(hits.filter(h=>h.kind==='章号')).toHaveLength(2);
 expect(hits.find(h=>h.kind==='重复段落')?.line).toBe(2);
});
it('跨章长片段与整章重复不重复报',()=>{
 const part='林开沿青石河岸走到渡口。窗外浓雾散尽，船靠岸了。'.repeat(8);
 const hits=scan([{chapter:1,text:part},{chapter:2,text:'清晨。'+part},{chapter:3,text:part}],4000);
 expect(hits.filter(h=>h.kind==='重复片段').map(h=>h.chapter)).toEqual([2]);
});
it('完整句、短对白和名词不按残句处理',()=>{
 for(const text of ['他研究水流走向。','他辨别风的转向。','“她。”','「慢点！」','他沉默了……'])expect(draftProblems(text)).toEqual([]);
});
it('核实双引文，拒绝对照不存在或同句自证',()=>{
 const body='田禾推门进屋。';
 const check=(prior:string)=>verifiedIssues(JSON.stringify({plot:true,characters:true,instructions:true,continuity:false,
 issues:[{issue:'位置冲突',evidence:'田禾推门进屋',prior,fix:'交代返程'}]}),body,['田禾远在城外。'],true);
 expect(check('田禾远在城外')).toHaveLength(1);
 expect(()=>check('田禾乘船出海')).toThrow(/引文/);
 expect(()=>check('田禾推门进屋')).toThrow(/引文/);
});
it('识别未闭合对白、悬空末句、循环和外泄指令',()=>{
 for(const text of ['她说：“你明天再过来。','他突然发现','雨声—雨声—雨声—雨声—雨声—雨声','【执行本章】按以下提纲写作']){
   expect(draftProblems(text).length).toBeGreaterThan(0);
 }
});
