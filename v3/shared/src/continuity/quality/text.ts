const digits='零一二三四五六七八九';
export function numberOf(input:string):number {
 const s=input.replaceAll('〇','零').replaceAll('两','二');
 if(/^\d+$/.test(s))return Number(s);
 for(const [unit,factor] of [['万',10000],['千',1000],['百',100],['十',10]] as const){
   const at=s.indexOf(unit);
   if(at>=0)return (at?numberOf(s.slice(0,at)):1)*factor+numberOf(s.slice(at+1));
 }
 return Number([...s].map(x=>digits.indexOf(x)).join(''));
}

function clockProblem(text:string){
 const n='([零〇两一二三四五六七八九十0-9]{1,3})';
 const time=n+'[点时](?:整|'+n+'分)';
 const correction=new RegExp('从'+time+'校正(?:到|为)'+time,'g');
 for(const m of text.matchAll(correction)){
   const near=text.slice(Math.max(0,m.index-100),m.index);
   const offsets=[...near.matchAll(new RegExp('([快慢])了?'+n+'分钟','g'))];
   if(!offsets.length||new Set(offsets.map(x=>x[1]+x[2])).size>1||/假设|并非|不是|误以为/.test(near))continue;
   const offset=offsets[0]!;
   const minutes=(i:number)=>numberOf(m[i]!)*60+numberOf(m[i+1]??'零');
   const delta=numberOf(offset[2]!)*(offset[1]==='慢'?1:-1);
   if((minutes(1)+delta-minutes(3))%1440!==0)
     return '时差不符：'+offset[0]+'，请核算「'+m[0]+'」，慢钟加、快钟减，只校正一次';
 }
}

export function textProblems(text:string){
 const issues:string[]=[];
 const clock=clockProblem(text);
 if(clock)issues.push(clock);
 for(const m of text.matchAll(/([零〇两一二三四五六七八九十\d]{1,3})月([零〇两一二三四五六七八九十\d]{1,3})日/g)){
   const month=numberOf(m[1]!);
   const day=numberOf(m[2]!);
   if(month<1||month>12||day<1||day>([4,6,9,11].includes(month)?30:month===2?29:31)){
     issues.push('日期异常「'+m[0]+'」，请核对月份与天数');
     break;
   }
 }
 const injected=text.match(/(?<=[\u4e00-\u9fff])\/[a-z]{4,12}(?=[\u4e00-\u9fff])/g);
 const word=(injected&&injected.length>=3&&new Set(injected).size<injected.length?injected:null)
   ??text.match(/(?<=[。！？；，])[ \t]*[a-z]{6,}(?=[ \t]*[\u4e00-\u9fff])/)
   ??text.match(/(?<=[\u4e00-\u9fff])\.[a-z]{4,}(?=[他她我你它]一[眼下把脚拳])/)
   ??text.match(/(?<!英语|英文|单词|术语|命令|输入|输出|叫作|名叫|名为|写着|代号)(?<=[\u4e00-\u9fff])[ \t]+[a-z]{7,}(?=[ \t]+[\u4e00-\u9fff]|[，。])/);
 if(word)issues.push('疑似混入外文「'+word[0].trim()+'」，核对是否为必要专名或原话');
 const lines=text.split(/\n+/).map(x=>x.trim()).filter(Boolean);
 const open=lines.findIndex((s,i)=>/”[^“”]{1,16}[，：]“[^“”]+[。！？]$/.test(s)&&
   !/^“/.test(lines[i+1]??'')&&!/^[^“]*”/.test(lines[i+1]??''));
 if(open>=0)issues.push('段内对白疑似未闭合，请核对引号「'+lines[open]!.slice(0,42)+'」');
 return issues;
}
