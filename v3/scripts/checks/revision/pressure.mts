import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {MessageSchema} from '@shared/message';
import {WorkSchema} from '@shared/work';
import {chapterRange} from '@shared/hooks/chapter-length';
import {bodyLength} from '@shared/hooks/novel-review';
import {trimAnchors,trimRevision} from '@shared/manuscript/continuity/revision';

// 在内存中模拟模型同时选中关键对白与大量中间段。输出仅记录统计，禁止回写。
const dirs=process.argv.slice(2);
assert(dirs.length,'请提供包含 work.json 与 messages.jsonl 的测试书目录');
let chapters=0,over=0,questions=0,protectedRows=0,within=0,exact=0,matched=0,fragments=0;
let challenged=0;
for(const dir of dirs){
 const read=(file:string)=>readFile(join(dir,file),'utf8');
 const {settings}=WorkSchema.parse(JSON.parse(await read('work.json')));
 const {min,max}=chapterRange(settings.targetChapterWords??4000);
 for(const row of (await read('messages.jsonl')).trim().split(/\r?\n/)){
  const msg=MessageSchema.parse(JSON.parse(row));
  if(!msg.chapter)continue;
  chapters++;
  const body=msg.swipes[0]!.content;
  if(bodyLength(body)<=max)continue;
  over++;
  const lines=body.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const plot=settings.chapterOutlines?.find(item=>item.index===msg.chapter!.index)?.plot??'';
  const preserve=plot.split(/[。；;！\r\n]+/).map(s=>s.trim()).filter(s=>s.length>=4&&body.includes(s));
  exact+=preserve.length;
  const anchors=trimAnchors(plot,body);
  for(const phrase of anchors){
    const id=lines.findIndex(line=>line.includes(phrase))+1;
    if(id<=1||id>=lines.length||body.indexOf(phrase)!==body.lastIndexOf(phrase))continue;
    const raw=JSON.stringify({remove:[id]});
    // 先确认没有保护时确实会被删。问答等原本就不能单删的段落不重复计数。
    if(trimRevision(body,raw,min,max).includes(phrase))continue;
    assert(trimRevision(body,raw,min,max,0,false,[],plot).includes(phrase));
    challenged++;
  }
  if(anchors.length)matched++;
  fragments+=anchors.length;
  const middle=lines[Math.floor(lines.length/2)]!;
  // 额外指定一个真实段落作为作者要求保留的内容，确保有针对性的删除压力。
  preserve.push(middle);
  const chosen=Math.floor(lines.length/2)+1;
  const attempt=(ids:number[])=>trimRevision(body,JSON.stringify({remove:ids.slice(0,300)}),min,max,0,false,preserve,plot);
  for(let i=1;i<lines.length;i++){
    if(/“[^”]+[？?]”$/.test(lines[i-1]!)&&/^“[^”]+”/.test(lines[i]!)){
      if(i===lines.length-1||i+1===chosen)continue;
      assert.equal(bodyLength(attempt([i+1])),bodyLength(body),'仅建议删除答句时误删正文');
      questions++;
    }
  }
  const trimmed=attempt([chosen,...lines.map((_,i)=>i+1)]);
  assert(trimmed.startsWith(lines[0]!)&&trimmed.endsWith(lines.at(-1)!));
  assert(preserve.every(s=>trimmed.includes(s)));
  assert(anchors.every(s=>trimmed.includes(s)));
  protectedRows++;
  assert(bodyLength(trimmed)>=min);
  if(bodyLength(trimmed)<=max)within++;
 }
}
assert(over>0,'未找到超长首稿');
console.log({chapters,over,protectedRows,exact,matched,fragments,challenged,questions,within});
