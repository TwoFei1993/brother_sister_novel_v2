import {it,expect} from 'vitest';
import {verifiedIssues} from './verdict';

const quote='林宁把铜锁交给小禾';
const item=(issue:string,evidence=quote,prior='',scope?:string)=>({issue,evidence,prior,scope,fix:'核对'});
const check=(items:ReturnType<typeof item>[],body=quote,history:string[]=[],settings:string[]=[])=>verifiedIssues(
 JSON.stringify({plot:true,characters:true,continuity:false,instructions:true,issues:items}),body,history,true,false,settings);

it('按每条问题判断是否需要对照，兼容旧的单处问题',()=>{
 const cut=item('章末明显截断','木船突然驶向');
 expect(check([cut,item('物件冲突',quote,'铜锁已被熔毁','conflict')],quote+'。木船突然驶向。',['铜锁已被熔毁。'])).toHaveLength(2);
 expect(check([item('异常字符',quote,'','single')])).toHaveLength(1);
 expect(()=>check([item('人物身份矛盾',quote,'','single')])).toThrow(/引文/);
 expect(check([item('正文混入英文，与叙述语言不符')])).toHaveLength(1);
 expect(()=>check([item('位置冲突')])).toThrow(/引文/);
 expect(()=>check([item('本章与前章矛盾，且混入了另一份文稿')])).toThrow(/引文/);
});
it('重复必须有两处独立来源，设定及单次出现不能自证',()=>{
 const same=item('与前章逐字重复',quote,quote);
 expect(check([same],quote,[quote])).toHaveLength(1);
 expect(()=>check([same],quote,[],[quote])).toThrow(/引文/);
 expect(()=>check([same],quote+quote)).toThrow(/引文/);
 expect(check([item('本章段落重复',quote,quote,'repeat')],quote+'。'+quote)).toHaveLength(1);
 expect(()=>check([item('段落重复','哈哈哈哈','哈哈哈哈','repeat')],'哈哈哈哈哈')).toThrow(/引文/);
 expect(()=>check([item('位置矛盾',quote,quote)],quote,[quote])).toThrow(/引文/);
 expect(()=>check([item('物件冲突',quote,'铜锁交给小禾')])).toThrow(/引文/);
});
it('排版差异回填原句，拒绝改写、数字变化与不同位置的拼接',()=>{
 const body='她说：“铜锁在仓库，编号十二。”';
 const issue=check([item('句尾截断','她说:「铜锁在仓库,编号十二。」')],body)[0];
 expect(issue).toContain(body);
 for(const bad of ['铜锁不在仓库','铜锁在仓库，编号十三','她说编号十二','铜锁…编号十二','。。。。']){
   expect(()=>check([item('句尾截断',bad)],body+'。。。。')).toThrow(/引文/);
 }
});
it('对照引文也须回填原文，单句缺陷带伪对照不放行',()=>{
 expect(check([item('位置冲突',quote,'铜锁，已经熔毁')],quote,['铜锁,已经熔毁'])[0]).toContain('铜锁,已经熔毁');
 expect(()=>check([item('末尾截断',quote,'凭空杜撰文字')])).toThrow(/引文/);
});
it('仅恢复唯一长引文的末尾停顿符，拒绝疑问、歧义和词内截断',()=>{
 const core='行李已经由北门值班人员接收';
 const run=(body:string)=>check([item('当前章节输出混入',core+'：')],body);
 expect(run(core+'。')[0]).toContain(core+'。');
 for(const body of [core+'？',core+'。'+core+'。',core+'完毕。']){
   expect(()=>run(body)).toThrow(/引文/);
 }
});
