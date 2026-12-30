import {missingIds} from './facts';
import {textProblems,numberOf} from './text';

export const fidelityGuide='逐章对照谁向谁借出或借入、谁接收、抄录、转报或没有转报，保留否定及证据的版本顺序。不得拼接不同版本的处理步骤。保留车号等识别信息、求援行动及救援结果。分清实际时刻、表盘读数和独立时标，逐字核对日期。场头只用“场1 内·地点·日”这类格式，地点用中文，场号从1连续递增。';

export function adaptationHints(source:string,synopsis=''){
 const hints=missingIds(source,synopsis).map(id=>'梗概编号'+id+'在切片未找到，保留身份待查，勿编造缺失数字');
 if(/慢了?.{1,4}分钟/.test(source))hints.push('能敲响不等于准时报时，不能对独立时标再次加减钟差');
 if(/借/.test(source))hints.push('写清物主、借用者与归还者，避免“借我的”这类歧义');
 if(/报警/.test(source)&&/救生圈/.test(source))hints.push('交代报警及落水者的最终状态');
 if(/静默版/.test(source)&&/底噪/.test(source))hints.push('分别交代静默版与填入底噪的版本');
 return hints;
}

export function adaptationProblems(script:string,source:string,synopsis=''){
 const issues=textProblems(script);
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
