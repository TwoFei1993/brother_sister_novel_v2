import {expect,it} from 'vitest';
import {adaptationHints,adaptationProblems} from './adaptation';
import {orderBoarding} from './closing';
it('只有原文和梗概均确认时才归位同一动作行内倒置的离站句',()=>{
 const src='舱门关闭。人员登船完毕。运输船离开泊位。';
 const plan='两人登船，舱门关闭，船随后离站。';
 const depart='运输船驶离港口。',board='两人先后入舱，舱门闭合。';
 const fix=(line:string)=>orderBoarding(line,src,plan);
 expect(fix(depart+board)).toBe(board+depart);
 for(const line of [board+depart,'甲：'+depart+board,'如果'+depart+board,depart+'\n'+board,
   depart+'两人没能入舱，舱门闭合。',depart+'两人登上另一艘船，舱门闭合。'])
   expect(fix(line)).toBe(line);
 expect(orderBoarding(depart+board,'',plan)).toBe(depart+board);
 expect(orderBoarding(depart+board,src,'倒叙，'+plan)).toBe(depart+board);
});
it('区分撤离乘客和当班驾驶员，保留飞船实际出发位置',()=>{
 const source='林川是今天的撤离乘客。撤离船是自动驾驶。船离站了。';
 const plan='从环月车站登船。';
 const check=(s:string)=>adaptationProblems(s,source,plan);
 expect(check('林川：我还得开船。').join()).toContain('乘客');
 expect(check('船身震动着离开月面。').join()).toContain('出发');
 expect(check('林川：不用我开船。船离开车站。')).toEqual([]);
 expect(check('周航：我还得开船。')).toEqual([]);
 expect(adaptationProblems('林川：我还得开船。',source+'临时切换手动驾驶。',plan)).toEqual([]);
});
it('填错身份的真相不能只剩一个问题，回答可用同义表达',()=>{
 const plan='他坦白自己故意填错了姓名。';
 const source='姓名栏填你的名字，才能把钥匙交给你。';
 const q='甲：姓名是你故意填的？';
 expect(adaptationProblems(q+'\n乙：我怕来不及。',source,plan).join()).toContain('回答');
 expect(adaptationProblems(q+'\n乙：不是我。\n场7 内·车厢·日\n甲：是我。',source,plan).join()).toContain('回答');
 expect(adaptationProblems(q+'\n乙：是我写的，只有你能来。',source,plan)).toEqual([]);
 expect(adaptationProblems(q,source,'他怀疑有人改了姓名。')).toEqual([]);
});
it('末镜要实际敲拍，不能用手放在膝盖上或口头命令代替',()=>{
 const plan='结尾大家跟着节奏敲拍，故事完结。';
 const check=(script:string)=>adaptationProblems(script,'众人跟着拍子敲着膝头。',plan);
 expect(check('大家的手落到膝头。\n甲：敲两下。').join()).toContain('敲拍');
 expect(check('大家合着拍子，轻叩膝盖。')).toEqual([]);
 expect(check('他们用手指在膝盖上跟着节拍。')).toEqual([]);
 expect(check('他用指节在膝头跟上节奏。')).toEqual([]);
 expect(check('他没用指节在膝头跟上节奏。').join()).toContain('敲拍');
 expect(adaptationProblems('他坐下。','他没有拍手。',plan)).toEqual([]);
 expect(adaptationProblems('他坐下。','众人跟着拍子敲着膝头。','结尾不要敲拍。')).toEqual([]);
});
it('以试步作结必须演出脚下动作，换位和口头指令不能代替',()=>{
 const plot='以两人笑着互换位置试步结束全书。';
 const source='他们都笑了，迈步，手拉手跳了起来。';
 const check=(script:string)=>adaptationProblems(script,source,plot);
 expect(check('两人互换位置。\n甲：迈步。').join()).toContain('试步');
 expect(check('场1 内·舞厅·日\n两人迈步。\n场2 内·屋内·日\n她没迈步。').join()).toContain('试步');
 expect(check('两人换位，相视一笑，试着跳了两步。')).toEqual([]);
 expect(adaptationProblems('互换位置。','他们回家了。',plot)).toEqual([]);
});

it('末镜明确收纳去向时，不能取出后转交或只收起别的物件',()=>{
 const check=(s:string)=>adaptationProblems(s,'她把旧徽章擦亮，亲手收进外衣口袋。','她把旧徽章收进外衣口袋，以这动作结束全书。');
 for(const s of ['她从口袋取出徽章，递给同伴。','她拿着徽章，把手机放进口袋。','她没有把徽章收进口袋。','她：我把徽章收进口袋。']){
   expect(check(s).join()).toContain('末镜');
 }
 expect(check('她将徽章擦亮，放进外衣口袋。')).toEqual([]);
});

it.each(['林岚看着拉链。','林岚没有拉上拉链。','拉链被她拉开。','林岚：快点（指着拉链）。','场9 内·拉链车间·日\n林岚：走。','林岚：“我来拉上拉链。”'])('末场只有物件或反向动作仍须复核 %s',s=>{
 expect(adaptationProblems(s,'林岚拉上背包的拉链。','末镜为林岚拉上背包的拉链。').join()).toContain('末镜');
});
it.each(['林岚没说话，把背包拉链拉到了顶。','特写：她将拉链慢慢拉紧。','林岚：走吧。（把拉链拉好）','她捏住拉链，往上一拉。','她拉上了拉链。'])('允许末场动作换写 %s',s=>{
 expect(adaptationProblems(s,'林岚拉上背包的拉链。','末镜为林岚拉上背包的拉链。')).toEqual([]);
});
it.each(['他不拉上拉链。','她看着拉链，把窗帘拉上。','她的手停在拉链上，没有动。','她说：“我已经拉上拉链。”','她不能拉上拉链。'])('排除否定、转述和旁边的物件 %s',s=>{
 expect(adaptationProblems(s,'她拉上拉链。','末镜为她拉上拉链。').join()).toContain('末镜');
});
it.each(['她不慌不忙地拉上拉链。','她把拉链往上拉到尽头。','她拉上拉链，没再回头。','她终于把拉链拉了上去。'])('保留伴随动作 %s',s=>{
 expect(adaptationProblems(s,'她拉上拉链。','末镜为她拉上拉链。')).toEqual([]);
});
it('梗概强调不做动作，或原文没有肯定该动作时不强求执行',()=>{
 expect(adaptationProblems('她停下。','她不拉上拉链。','末镜为她不拉上拉链。')).toEqual([]);
 expect(adaptationProblems('她停下。','她没有拉上拉链。','末镜为她拉上拉链。')).toEqual([]);
});
it('梗概明确新增的彩色标记需要拍到，不能只在后场对白里提及',()=>{
 const plan='他在树干上留下一道新的白线。';
 const source='他划出一道白线。';
 const check=(s:string)=>adaptationProblems(s,source,plan).join('');
 expect(check('他画了淡痕。\n小李：白线别抹掉。')).toContain('白线');
 expect(check('他划下一道白色的线。')).toBe('');
 expect(check('小李（画上白线）：好了。')).toBe('');
 expect(check('他用白粉笔在树干上画了条线。')).toBe('');
 expect(adaptationProblems('小李：白线别抹掉。','只是旧痕。',plan)).toEqual([]);
});
it('明确写出单字道具时不能将关门写成开门',()=>{
 const check=(s:string)=>adaptationProblems(s,'她关上门。','末镜为她关上门。');
 expect(check('她打开门。').join()).toContain('末镜');
 expect(check('她把门轻轻带上。')).toEqual([]);
});
it('原文和梗概共同指定末镜时，口头吩咐不能替代实际动作',()=>{
 const source='林岚拉上背包的拉链。';
 const plan='最后一个动作是林岚替孩子拉上背包的拉链。';
 const check=(s:string)=>adaptationProblems(s,source,plan).join('');
 expect(adaptationHints(source,plan).join()).toContain('末镜');
 expect(check('林岚：记得拉上背包的拉链。')).toContain('末镜');
 expect(check('林岚拉上背包的拉链。\n场2 外·桥头·日\n两人远去。')).toContain('末镜');
 expect(check('林岚：走。\n她把背包拉链一拉到底。')).toBe('');
 expect(check('林岚（拉上拉链）：走吧。')).toBe('');
 expect(adaptationProblems('林岚：走。','背包丢了。',plan)).toEqual([]);
});
it('同场明确避开的词不能立即说出口，转场、改口与普通动作放行',()=>{
 const cue='两人谁都避开“欠款”两个字。';
 const speech='小吴：欠款我来还。';
 const check=(s:string)=>adaptationProblems(s,'').join('');
 expect(check(cue+'\n'+speech)).toContain('欠款');
 expect(check(cue+'\n场2 内·客厅·夜\n'+speech)).toBe('');
 expect(check(cue+'\n小吴却突然改口。\n'+speech)).toBe('');
 expect(check('她避开“欠款”两个字旁边的污渍。\n'+speech)).toBe('');
 expect(check('老张避开“欠款”两个字。\n'+speech)).toBe('');
 expect(adaptationHints('','两人抢着承认自己迟到。').join()).toContain('自认');
});

const source='“试工一天，不给钱？”师傅说：“工钱一天八十。”';
const decision='她说：“我不辞职。”';
const plan='她拒绝辞职。';

const contract='周平在新表的借款人栏签字，孙宁在担保人栏背面签字。';
const end='两人寄出合同。周平领回证件，去学校试上第一堂课，以孩子挥手收束全书。';
const original=contract+'周平寄出合同，认领了证件。上课铃响了。';
it.each([
  '场1 外·邮筒旁·日\n场2 内·认领窗口·日',
  '他指着邮筒。墙上挂着认领须知。',
  '明天再寄出合同。过两天才去领回证件。',
  '她想寄出合同，也想领回证件。',
  '他尚未寄出合同，也未曾领回证件。',
  '他们将会寄出合同并领回证件。',
  '周平：能寄出合同、领回证件吗？',
])('场头、地点和计划不能代替已发生的收尾：%s',script=>{
  const two='寄出合同，领回证件，收束全书。';
  expect(adaptationProblems(script,original,two).join()).toContain('收尾');
  expect(adaptationProblems('结束。',script,end)).toEqual([]);
});
it('避免把否定无关事实的短语当成对后续行动的否定',()=>{
  expect(adaptationProblems('他毫不犹豫地寄出合同。她没费力就领回证件。',original,end)).toEqual([]);
  expect(adaptationProblems('他把信投进邮筒。她签字拿回证件。',original,end)).toEqual([]);
  expect(adaptationProblems('寄出了吗？她寄出了合同。取到了吗？他领回证件。',original,end)).toEqual([]);
});
it('未发生的签字不能作为梗概分工，明确代签含动作修饰仍拦截',()=>{
  const neg='周平不在借款人栏签字，孙宁在担保人栏签字。';
  expect(adaptationHints(neg,neg).join()).not.toContain('分别签字');
  expect(adaptationProblems('孙宁在新表的借款人栏签下了名字。',original,contract).join()).toContain('签字');
});
it('明确分工的两处签字不能合并给一个人，保留正确动作和不确定表述',()=>{
  expect(adaptationHints(original,contract).join()).toContain('借款人栏');
  for(const bad of ['孙宁最终在借款人栏、担保人栏背面签下名字。','孙宁在借款人栏签名。']){
    expect(adaptationProblems(bad,original,contract).join()).toContain('签字');
  }
  for(const ok of [contract,'周平和孙宁分别在借款人栏、担保人栏签字。','孙宁没有在借款人栏签字。','孙宁在借款人栏签字？','假如孙宁在借款人栏签字。']){
    expect(adaptationProblems(ok,original,contract)).toEqual([]);
  }
  expect(adaptationProblems('孙宁在借款人栏签字。','只有姓名周平与孙宁',contract)).toEqual([]);
});
it('明确收束且原文和梗概共同支持的多项结局同时缺失才拦截',()=>{
  expect(adaptationProblems(contract,original,contract+end).join()).toContain('收尾');
  expect(adaptationProblems('他们把合同投进邮筒，取回证件，开始授课。',original,contract+end)).toEqual([]);
  expect(adaptationProblems(contract,original,end.replace('收束全书','作铺垫'))).toEqual([]);
  expect(adaptationProblems(contract,'没有寄出合同。',end)).toEqual([]);
  expect(adaptationProblems(contract,original,'两人并未寄出合同，也没有领回证件。以离别收束全书。')).toEqual([]);
});

it.each(['别辞职！','你不辞职？','我不得不辞职。','我不再继续工作。','我没有理由辞职吗？','这事不容推辞。',
 '我没说过不辞职。','我无法继续工作。','明天不能继续上班。','请你继续工作。','我不辞而别。'])(
 '劝说、疑问、反向表态及无关词不能代替决定：%s',line=>{
   expect(adaptationProblems('甲：'+line,decision,plan).join()).toContain('辞职');
 });
it.each(['我不辞。','我不会离职！','我决定留下来继续上班。','这份工作我不辞了。','我不辞职，你呢？'])(
 '保留明确表态：%s',line=>{
   expect(adaptationProblems('乙：'+line,decision,plan)).toEqual([]);
 });
it.each(['我不辞职？','我不得不辞职。','她拒绝辞职了吗？','我从来没说过不辞职。','她没有拒绝辞职。'])('原文未确定决定时不强求剧本补写：%s',line=>{
  expect(adaptationHints(line,plan).join()).not.toContain('辞职');
  expect(adaptationProblems('她：等一下。',line,plan)).toEqual([]);
});
it('后一句明确修正本人决定时以最后的决定为准',()=>{
  expect(adaptationProblems('她：我不辞职。\n她：我改主意了，我决定辞职。',decision,plan).join()).toContain('辞职');
  expect(adaptationProblems('她：我不辞职。\n小张：我决定辞职。',decision,plan)).toEqual([]);
});
it('原文中早先另一份工作的薪资不能证明后来的试工有报酬',()=>{
 const before='他原来工资每天三百。'+ '换工作后问：“试工一天，不给钱？”';
 expect(adaptationProblems('甲：试工一天，不给钱。',before)).toEqual([]);
});
it.each(['要是试工一天，不给钱。我就不干。','听说试工一天，不给钱。','试工一天，不给钱。说错了，工钱一天八十。'])(
 '条件、转述和明确纠正不按无薪断言拦截：%s',line=>{
  expect(adaptationProblems('甲：'+line,source)).toEqual([]);
 });
it.each(['试工不给钱。','试工一天， 不给钱！','干活，不给钱。'])('仍能识别无薪断言：%s',line=>{
 expect(adaptationProblems('甲：'+line+'\n乙：一天八十。',source).join()).toContain('疑问');
});

it('收纳动作允许原文同义表达和尾声，台词和否定不算完成',()=>{
 const plot='她把借条收进外衣口袋，以这个动作收尾。';
 const source='她没回头，只把旧纸塞进外衣口袋，隔着衣服按了按。\n“走吧。”';
 const check=(s:string)=>adaptationProblems(s,source,plot);
 expect(check('她把借条放进口袋。')).toEqual([]);
 expect(check('她将纸揣入口袋。')).toEqual([]);
 expect(check('她：我要把借条收进口袋。').join()).toContain('末镜');
 expect(check('她没把纸揣入口袋。').join()).toContain('末镜');
 expect(adaptationProblems('她离开。','她没把借条收进外衣口袋。',plot)).toEqual([]);
});

it('梗概和切片同时印证的背面文字必须保留',()=>{
 const plot='卡片背面是他写的“周五去看海”。';
 expect(adaptationProblems('她看了看正面。',plot,plot).join()).toContain('周五去看海');
 expect(adaptationProblems('特写：背面写着“周五，去看海”。',plot,plot)).toEqual([]);
 expect(adaptationProblems('她看了看正面。','她只看到了正面。',plot)).toEqual([]);
});
it('婚礼前催促回场不能宣称司仪已经开场，区分转场与条件句',()=>{
 const plot='婚礼开场前，新郎离开现场。';
 const say='哥哥：司仪已经开场了，快回去。';
 expect(adaptationProblems(say,'',plot).join()).toContain('开场前');
 expect(adaptationProblems('十分钟后。'+say,'',plot)).toEqual([]);
 expect(adaptationProblems('哥哥：要是司仪已经开场了，快回去。','',plot)).toEqual([]);
});
it('区分室内动作混入外景与从窗外观察',()=>{
 const head='场1 外·街口·日\n';
 expect(adaptationProblems(head+'他穿过街道。店里，她打开抽屉。','').join()).toContain('室内');
 expect(adaptationProblems(head+'透过玻璃看见店里，她打开抽屉。','')).toEqual([]);
});
it('替人求职的冲突需原文与梗概共同印证',()=>{
 const plot='他替姐姐报名参加招聘。';
 expect(adaptationProblems('两人和好。',plot,plot).join()).toContain('报名');
 expect(adaptationProblems('姐姐：谁让你替我报了名？',plot,plot)).toEqual([]);
 expect(adaptationProblems('两人和好。','他报名参加马拉松。',plot)).toEqual([]);
});
