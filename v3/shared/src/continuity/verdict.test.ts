import {it,expect} from 'vitest';
import {verifiedIssues} from './verdict';

const quote='林宁把铜锁交给小禾';
it('跨章冲突明确指向下一章时，只认实际提供的后续章纲，不替代历史',()=>{
 const prior='林宁把铜锁放在柜台';
 const inspect=(issue:string,future:string)=>verifiedIssues(JSON.stringify({plot:true,characters:true,continuity:false,
   instructions:true,issues:[{issue,evidence:quote,prior,scope:'conflict',fix:'核对'}]}),quote,[],true,false,[prior],'',future);
 const next='第2章 '+prior+'。';
 expect(inspect('下一章仍要持有锁，跨章矛盾',next)).toHaveLength(1);
 expect(()=>inspect('下一章跨章矛盾','')).toThrow();
 expect(()=>inspect('上一章与下一章跨章矛盾',next)).toThrow();
 expect(()=>inspect('跨章矛盾',next)).toThrow();
});
const item=(issue:string,evidence=quote,prior='',scope?:string)=>({issue,evidence,prior,scope,fix:'核对'});
const check=(items:ReturnType<typeof item>[],body=quote,history:string[]=[],settings:string[]=[])=>verifiedIssues(
 JSON.stringify({plot:true,characters:true,continuity:false,instructions:true,issues:items}),body,history,true,false,settings);

it('短时间对白仅在说话人、标点和连续原句唯一时补回缺失的引号',()=>{
 const body='“还剩七分钟。”林宁说，“快走。”';
 const inspect=(s:string)=>check([item('与前文的倒计时矛盾','还剩七分钟。林宁说，','还剩三分钟。','conflict')],s,['还剩三分钟。']);
 expect(inspect(body).join()).toContain('还剩七分钟。”林宁说，');
 for(const s of [body+body,body.replace('七','九'),body.replace('林宁','陈江'),body.replace('。','？'),body.replace('“还','“不止还')])
   expect(()=>inspect(s)).toThrow();
});

it('同章位置的后续变化不能证明较早时刻已经移动，仍允许正常引用后来结果',()=>{
 const first='两根球杆碰到了桌面。',last='他们走到了门口。';
 const problem=item('两人已写到门口，却仍在桌边，位置矛盾',first,last,'conflict');
 expect(()=>check([problem],first+last)).toThrow(/顺序/);
 expect(check([problem],last+first)).toHaveLength(1);
 expect(check([{...problem,issue:'此前没有转场，后来却在门口，位置矛盾'}],first+last)).toHaveLength(1);
});
it('两处独立的同一离场动作可同时构成位置矛盾和重复，单一引文不能',()=>{
 const a='许清回头望了一眼，这才转身走下楼梯。',b='许清笑了笑，转身走下楼梯。';
 const repeated=item('离场动作重复且位置矛盾',a,b,'repeat');
 expect(check([repeated],a+b)).toHaveLength(1);
 expect(()=>check([{...repeated,prior:a}],a)).toThrow();
 expect(()=>check([{...repeated,prior:'许清坐在楼梯上。'}],a+'许清坐在楼梯上。')).toThrow();
});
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
it('长引文漏掉对白或强调标记时，必须回填唯一连续的原文',()=>{
 const raw='明天一早出发。”她说，“门票放在书桌的左边。';
 const plain='明天一早出发。她说，门票放在书桌的左边。';
 expect(check([item('残句',plain)],raw)[0]).toContain(raw);
 expect(check([item('截断','门前挂着写有今日不营业的木牌。')],'门前挂着写有**今日不营业**的木牌。')[0]).toContain('**今日不营业**');
 expect(check([item('残句','**（请在这里选择接下来的章节方向）**')],'*（请在这里选择接下来的章节方向）*')[0]).toContain('（请在这里选择接下来的章节方向）');
 expect(check([item('截断','“我们会一直等到最后一个人。”')],'“我们会一直等到最后一个人。')[0]).toContain('我们会一直等到最后一个人。');
 expect(check([item('残句','The railway station was closed。')],'The railway station was closed.')[0]).toContain('closed.');
 expect(()=>check([item('残句',plain)],raw+raw)).toThrow(/引文/);
});
it('防止排版容错改变说话人、时间、否定词或证据来源',()=>{
 for(const [raw,changed] of [
   ['“明天走。”她说。屋子又安静下来。','“明天走。”她说。“屋子又安静下来。”'],
   ['只剩二十二分钟就会结束最后一场比赛。','只剩二十六分钟就会结束最后一场比赛。'],
   ['他没有把箱子交给等在门外的车夫。','他把箱子交给等在门外的车夫。'],
   ['北站还在营业，她说，南站已经关门。','北站还在营业，南站已经关门。'],
   ['他的证件已经留在了收发室的门口。','苏青的证件已经留在了收发室的门口。'],
 ] as const)expect(()=>check([item('句尾截断',changed)],raw)).toThrow(/引文/);
 expect(()=>check([item('与前章位置冲突',quote,'铜锁已被熔毁','conflict')],quote+'。铜锁已被熔毁。')).toThrow(/前章/);
});
it('跨章对照也可去模型的外包引号，不能引用设定代替前章',()=>{
 const old='旅客在月台尽头排队领取纸票。';
 const current='旅客在候车室排队领取纸票。';
 const issue=item('与前章位置冲突',current,'“'+old+'”','conflict');
 expect(check([issue],current,[old])[0]).toContain('对照：'+old);
 expect(()=>check([issue],current,[],[old])).toThrow(/前章/);
 expect(()=>check([issue],current,[old,old])).toThrow(/引文/);
});
it('处理嵌套引号、英文句点与设定选项，不改数字分隔符',()=>{
 const direct='她走上讲台说道：“今天下午暂停训练。”';
 const quoted='“她走上讲台说道：‘今天下午暂停训练。’”';
 expect(check([item('正文混入设定选项',quoted)],direct)[0]).toContain('她走上讲台说道：“今天下午暂停训练。');
 const part='The office is closed';
 const ref='门口的牌子已换下';
 expect(check([item('本章混入英文',part+'。',ref)],part+'.', [ref])[0]).toContain('closed.');
 expect(()=>check([item('混入数字','预计本月运费将涨到三百元另加12。')],'预计本月运费将涨到三百元另加12.80')).toThrow(/引文/);
});

it('只从明确标注的本章章纲原话补回缺失对照，拒绝其他章、改写、重复和伪造来源',()=>{
 const body='她说想去外地读书。';
 const plot='她承认想争取名额，最终自己也没有去成。';
 const check=(issue:string,prior='',currentPlot=plot)=>verifiedIssues(JSON.stringify({
   plot:false,continuity:true,characters:true,instructions:true,
   issues:[{scope:'single',issue,evidence:body,fix:'按章纲说明结果',prior}],
 }),body,[],true,false,[plot],currentPlot);
 const issue='章纲要求的“最终自己也没有去成”未落实。';
 expect(check(issue)[0]).toContain('对照：最终自己也没有去成');
 expect(()=>check(issue,'','别的章纲')).toThrow();
 expect(()=>check(issue,'臆造的上一段话')).toThrow();
 expect(()=>check('前章与本章冲突，'+issue)).toThrow();
 expect(()=>check(issue.replace('没有','已经'))).toThrow();
 expect(()=>check(issue+issue)).toThrow();
});
it('章纲对照可去一层外引号，拒绝改字和短句',()=>{
 const line='她把收音机交给站在门边的老人。';
 const conflict=(prior:string)=>check([item('章纲冲突',quote,prior,'conflict')],quote,[],[line]);
 expect(conflict('“'+line+'”')[0]).toContain('对照：'+line);
 expect(()=>conflict('“'+line.replace('老人','青年')+'”')).toThrow();
 expect(()=>conflict('“门边的老人”')).toThrow();
});
