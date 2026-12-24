import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';

const models=z.enum(['glm-5.4','glm-5.3-flash']);
const common={sessionId:z.string().uuid(),timestamp:z.string().datetime()};
const request=z.object({...common,type:z.literal('api-request'),params:z.object({model:models})});
const reply=z.object({...common,type:z.literal('assistant'),message:z.object({
  id:z.string().regex(/^msg_[\w-]+$/),model:models,
  content:z.array(z.object({type:z.string()})),usage:z.object({output_tokens:z.number().positive()}),
})});
async function inspect(folder:string,id:string,model:string){
  const key=z.string().uuid().parse(id);
  const expected=models.parse(model);
  const input=createReadStream(join(folder,key+'.jsonl'),{encoding:'utf8'});
  const seen=new Set<string>();
  let pending='';
  let unanswered=0;
  for await(const line of createInterface({input,crlfDelay:Infinity})){
    if(!line.startsWith('{"type":"api-request",') && !line.includes('"type":"assistant"')) continue;
    const value:unknown=JSON.parse(line);
    const type=z.object({type:z.string()}).parse(value).type;
    if(type==='api-request'){
      const req=request.parse(value);
      if(req.sessionId!==key || req.params.model!==expected) throw Error();
      if(pending){
        console.log(pending,key,expected,'未找到文本响应，未计入成功次数');
        unanswered++;
      }
      pending=req.timestamp;
    }
    if(type!=='assistant') continue;
    const row=reply.parse(value);
    const m=row.message;
    if(row.sessionId!==key || m.model!==expected) throw Error();
    if(!m.content.some(c=>c.type==='text') || seen.has(m.id)) continue;
    if(!pending) throw Error();
    pending='';
    seen.add(m.id);
    console.log(row.timestamp,key,'请求',expected,'响应',m.model,m.id,'输出 token',m.usage.output_tokens);
  }
  console.log(expected,'已核验文本响应',seen.size,'未确认请求',unanswered+Number(!!pending));
  return seen.size>0 && !pending;
}
async function main(){
  const [workspace='wks_5bd753bea4aa2396',main='4899287c-75fb-499b-9f50-b8fad0da7c4f',flash='3c2c70f8-cd56-43a9-92cf-faf142961ddd']=process.argv.slice(2);
  if(!/^wks_[a-z0-9]+$/.test(workspace)) throw Error();
  const root=join(homedir(),'.claude','projects');
  const matches=(await readdir(root)).filter(d=>d.endsWith('-paseo-workspaces-'+workspace.replace('_','-')));
  if(matches.length!==1) throw Error();
  const folder=join(root,matches[0]!);
  const first=await inspect(folder,main,'glm-5.4');
  const second=await inspect(folder,flash,'glm-5.3-flash');
  if(!first || !second) throw Error();
  console.log('两个型号均有请求和文本响应匹配的记录');
}
main().catch(()=>{
  console.error('未通过核验。请检查工作区、会话 ID、日志格式及请求是否已全部完成。');
  process.exitCode=1;
});
