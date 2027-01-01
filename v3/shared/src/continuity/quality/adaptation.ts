import {missingIds} from './facts';
import {closingChecks} from './closing';
import {textProblems,numberOf} from './text';

export const fidelityGuide='逐章对照谁向谁借出或借入、谁接收、抄录、转报或没有转报，保留否定及证据的版本顺序。不得拼接不同版本的处理步骤。保留车号等识别信息、求援行动及救援结果。分清实际时刻、表盘读数和独立时标，逐字核对日期。场头只用“场1 内·地点·日”这类格式，地点用中文，场号从1连续递增。';

const wage=/(?:工钱|工资|日薪)(?:一天|每天|是|为)?[零两一二三四五六七八九十百千\d]+/;
function paidWork(source:string){
 const question=/不给钱[？?]/.exec(source);
 return !!question&&!/不给钱[。！!]/.test(source)&&wage.test(source.slice(question.index+question[0].length));
}
function deniesPayment(script:string){
 return script.split('\n').some(line=>{
  for(const m of line.matchAll(/(?:试工|干活|干一天)(?:[^？?！!。\n]{0,12}[，,])?\s*不给钱[。！!]/g)){
   const before=line.slice(0,m.index).split(/[。！？?!]/).at(-1)??'';
   if(/如果|要是|假如|倘若|听说|据说|传言|并非|不是说/.test(before))continue;
   const after=line.slice(m.index+m[0].length).trim();
   if(/^(?:我?说错了|不对|改口)[，,：:]/.test(after)&&wage.test(after.slice(0,36)))continue;
   return true;
  }
  return false;
 });
}
/** 只采信陈述。劝说、反问与被迫辞职都不能证明本人决定留下。 */
function statements(text:string){
 return text.split(/[，,。！!；;\n]/).filter(clause=>
   !/[？?]|(?:吗|么|呢)[”」"]?$|不得不|不能不|不再|并非|如果|要是|假如|没(?:有)?说过?|没有拒绝|请你|无法|不能继续|不继续/.test(clause));
}
function refusesResignation(source:string,synopsis:string){
 return statements(synopsis).some(s=>s.includes('拒绝辞职'))&&statements(source).some(s=>
   /不(?:会|肯|愿|想)?辞职|拒绝辞职|我(?:偏|就)?不辞(?:了)?[”」"]?$/.test(s));
}
function keepsJob(script:string){
 const staying=new Set<string>();
 for(const [i,line] of script.split('\n').entries()){
   // 无署名的动作行只在本行内判断，不猜测跨行指代。
   const speaker=line.trim().match(/^([\p{L}\d·]{1,12})(?:（[^）]+）)?[：:]/u)?.[1]??'#'+i;
   for(const clause of statements(line.trim())){
     if(/我(?:已经|已)?(?:决定|确定|正式)(?:辞职|离职)/.test(clause))staying.delete(speaker);
     else if(/不(?:会|肯|愿|想|打算)?(?:辞职|离职|丢工作|离开岗位)|拒绝(?:辞职|离职)|不辞(?:了)?[”」"]?$|继续(?:上班|工作)|留在.{0,8}(?:岗位|上班)|保留工作/.test(clause))
       staying.add(speaker);
   }
 }
 return staying.size>0;
}
export function adaptationHints(source:string,synopsis=''){
 const hints=missingIds(source,synopsis).map(id=>'梗概编号'+id+'在切片未找到，保留身份待查，勿编造缺失数字');
 if(paidWork(source))hints.push('原文“不给钱？”是追问，后文明确了报酬。保留答复，不把疑问改成断言。');
 if(refusesResignation(source,synopsis))hints.push('原文和梗概都要求拒绝辞职，请让当事人明确说出要保留工作的决定。');
 if(/视频|通话/.test(source))hints.push('分清通话双方所在地点。未到场的人不能隔着屏幕递物，转场时交代到达。');
 if(/慢了?.{1,4}分钟/.test(source))hints.push('能敲响不等于准时报时，不能对独立时标再次加减钟差');
 if(/借/.test(source))hints.push('写清物主、借用者与归还者，避免“借我的”这类歧义');
 if(/报警/.test(source)&&/救生圈/.test(source))hints.push('交代报警及落水者的最终状态');
 if(/静默版/.test(source)&&/底噪/.test(source))hints.push('分别交代静默版与填入底噪的版本');
 return [...hints,...closingChecks(source,synopsis)];
}

export function adaptationProblems(script:string,source:string,synopsis=''){
 const issues=[...textProblems(script),...closingChecks(source,synopsis,script)];
 if(paidWork(source)&&deniesPayment(script))
   issues.push('原文已明确报酬，不要把“不给钱？”的疑问改成不给钱的断言');
 if(refusesResignation(source,synopsis)&&!keepsJob(script))
   issues.push('请明确呈现原文与梗概中拒绝辞职的决定');
 const absent=new Set(missingIds(source,synopsis));
 for(const id of missingIds(script,synopsis)){
   if(!absent.has(id))issues.push('请保留原文和梗概共同指定的编号：'+id);
 }
 for(const m of source.matchAll(/([一二三四五六七八九十\d]+)月([一二三四五六七八九十\d]+)日/g)){
   const typo=m[1]!+m[2]+'日';
   if(numberOf(typo.slice(0,-1))>31&&script.includes(typo)&&!source.includes(typo))
     issues.push('疑似漏写月份「'+typo+'」，核对原文「'+m[0]+'」');
 }
 for(const m of script.matchAll(/([零〇两一二三四五六七八九十\d]+点(?:整|[零〇两一二三四五六七八九十\d]+分))，?我(?:替[他她]|向[\u4e00-\u9fff]{1,5})?转报了/g)){
   const time=m[1]!;
   const relevant=source.split(/[。！？\n]/).filter(s=>s.includes(time));
   if(relevant.some(s=>/转抄单|补.{0,2}摘要/.test(s))&&!relevant.some(s=>s.includes('转报')))
     issues.push(time+'原文为转抄或补摘要，缺少「'+m[0]+'」的依据，请保留接收与转报的区别');
 }
 if(/(?:钟|表)[^。！？\n]{0,10}慢了?.{1,4}分钟/.test(source)&&/(?:当时|当晚|那晚|当夜).{0,10}(?:还)?能准时(?:敲响|报时)/.test(script)&&!source.includes('准时敲响'))
   issues.push('原文存在慢钟，核对能敲响与准时敲响的区别');
 if(/静默版/.test(source)&&/底噪/.test(source)&&/两版|两个版本/.test(script)&&/底噪/.test(script)&&!/静默|静音|留白|无声|空白/.test(script))
   issues.push('请分别说明静默版和补底噪版，避免合并处理步骤');
 if(/独立时标/.test(source)&&/独立时标/.test(script)&&/(?:把|将)(?:慢钟|表盘)(?:读数|时间)(?:又|再次|重复)加/.test(script)&&!/(?:慢钟|表盘)(?:读数|时间)(?:又|再次|重复)加/.test(source))
   issues.push('请对照原文确认重复校正的对象是独立时标还是慢钟读数');
 if(/报警/.test(source)&&/救生圈/.test(source)&&/救生圈/.test(script)&&!/报警|报案|求援|求救|救上|获救|上岸|救回/.test(script))
   issues.push('原文有报警及救援结果，剧本只交代救援动作，请补足结果');
 if(/是[^，。\n]{1,8}借我的/.test(script)&&/借走|借出|借给|借用/.test(source))
   issues.push('请按原文把“借我的”改为明确的借入或借出方向');
 return [...new Set(issues)];
}
