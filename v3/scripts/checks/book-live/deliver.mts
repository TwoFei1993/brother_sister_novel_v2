import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {bodyLength} from '@shared/hooks/novel-review';
import {chapterRange} from '@shared/hooks/chapter-length';
import {screen} from './screen.mts';
globalThis.fetch=async()=>{throw Error('禁止联网')};
const dir=resolve('../logs/serial-live/flash');
const load=(file:string)=>readFile(join(dir,file),'utf8');
const outline=(await load('outline.txt')).trim().split(/\r?\n/);
const chapters:string[]=[];
const results=['# 雾港校时簿','', '正文用 MiniMax-M3.1-Flash 依细纲分组生成，再逐章校订。字数计标点、不计空白和标题。分集剧本严格取连续三章，时长仅为估算。','','|章|章名|字数|','|---|---|---:|'];
const seen=new Map<string,number>();
const {min,max}=chapterRange(4000);
for(const [i,plan] of outline.entries()){
 const text=(await load('章'+(i+1)+'.txt')).trim().replace(/\r?\n+/g,'\n\n');
 const size=bodyLength(text);
 const compact=text.replace(/\s/g,'');
 if(size<min||size>max||!/[。！？…”」]$/.test(text)||/【空缺】|^#|\bundefined\b|<think>|章纲|下章预告/m.test(text))throw Error('检查正文 '+(i+1));
 for(let k=0;k+100<=compact.length;k++){
   const key=compact.slice(k,k+100);
   if(seen.has(key))throw Error('百字重复 '+seen.get(key)+'、'+(i+1)+' '+key.slice(0,30));
   seen.set(key,i+1);
 }
 chapters.push(text);
 results.push('|'+[i+1,plan.split('|')[1],size].join('|')+'|');
}
if(chapters.length!==30)throw Error('章数不符');
const total=chapters.reduce((n,t)=>n+bodyLength(t),0);
results.push('','正文共 '+total+' 字。逐章核对字数、句尾、模板残留、去空白后连续百字重复。');
console.log('小说',chapters.length,total);
await screen(dir,outline,chapters,true);
const body=chapters.map((t,i)=>'第'+(i+1)+'章 '+outline[i].split('|')[1]+'\n\n'+t);
await writeFile(join(dir,'雾港校时簿-小说.txt'),['雾港校时簿',...body].join('\n\n\n'));
await writeFile(join(dir,'验收记录.md'),results.join('\n')+'\n'+await load('分集检查.md'));
