import {readFile,writeFile,mkdtemp,rm,cp} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import type {SecretsFull} from '../../../server/src/services/upstream';
const dir=resolve(['website','website-edit'].includes(process.argv[2])?'../logs/serial-live/website-final':'../logs/serial-live/flash',process.argv[2]==='sample'?'单章复测':'.');
const temp=await mkdtemp(join(tmpdir(),'serial-test-'));
process.env.DATA_DIR=temp;
import {WRITING_MODEL,REVIEW_MODEL} from '@shared/llm/source';
import {source,model} from './channel.mts';
const mode=process.argv[2];
try{
  if(mode==='website-edit'){
    await import('../website/site.mts');
    globalThis.fetch=async()=>{throw Error('离线校订禁止调用模型')};
    const {run}=await import('./suite.mts');
    await run(dir,temp,'website');
  }else if(mode==='plan'){
    globalThis.fetch=async()=>{throw Error('离线禁止调用')};
    const {run}=await import('./suite.mts');
    await run(resolve('../logs/serial-live'),temp,mode);
  }else{
  const channels=JSON.parse(await readFile('../data/secrets.json','utf8')) as SecretsFull;
  const origins={claude:'https://api.minimaxi.com',zhipu:'https://open.bigmodel.cn'};
  if(process.env.SERIAL_REVIEW_KEY){
    if(mode==='probe')console.log('临时审核密钥与本地配置',channels.zhipu?.apiKey===process.env.SERIAL_REVIEW_KEY?'相同':'不同');
    channels.zhipu={apiKey:process.env.SERIAL_REVIEW_KEY};
    delete process.env.SERIAL_REVIEW_KEY;
  }
  const selected:SecretsFull={};
  if(mode!=='probe'&&source!=='claude')throw Error('正式写作必须使用 MiniMax');
  for(const key of (['claude','zhipu'] as const)){
    if(!(mode==='website'&&process.env.SITE_REVIEW==='glm')&&!['edit','retry'].includes(mode)&&key!==source)continue;
    const channel=channels[key];
    if(!channel?.apiKey||new URL(channel.baseUrl||origins[key]).origin!==origins[key])throw Error(key+' 通道不匹配');
    selected[key]=channel;
  }
  await writeFile(join(temp,'secrets.json'),JSON.stringify(selected),{mode:0o600});
  if(mode==='website')await import('../website/site.mts');
  const baseFetch=globalThis.fetch;
  let count=0;
  let reported='';
  globalThis.fetch=async(input,init)=>{
    const origin=new URL(String(input)).origin;
    const parsed=JSON.parse(String(init?.body)) as {max_tokens:number;model:string};
    const key=origin===origins.claude?'claude':origin===origins.zhipu?'zhipu':null;
    if(!key||!selected[key]||parsed.model!==(key==='claude'?WRITING_MODEL:REVIEW_MODEL)||++count>(mode==='website'?300:125))throw Error('拒绝未授权请求');
    console.log(new Date().toISOString(),count,key,parsed.model);
    console.log('请求预算',parsed.max_tokens);
    const r=await baseFetch(input,init);
    console.log('HTTP',r.status);
    if (!r.ok) {
      const info=await r.clone().json().catch(()=>null) as {error?:{message?:string;code?:string};base_resp?:{status_msg?:string}}|null;
      const reason=info?.error?.message??info?.base_resp?.status_msg??'';
      console.log('上游错误',info?.error?.code??r.status,reason.replace(/[A-Za-z0-9_-]{20,}/g,'***').slice(0,120));
    }
    if(r.ok && r.headers.get('content-type')?.includes('application/json')){
      const data=await r.clone().json() as {model:string;stop_reason:string;usage?:{output_tokens:number};content?:{type:string;text?:string}[];choices?:{message:{content:string};finish_reason:string}[]};
      if(mode==='website'){
        const text=data.content?.filter(c=>c.type==='text').map(c=>c.text).join('')??'';
        if(text)await writeFile(join(dir,'response-'+Date.now()+'-'+count+'.txt'),text);
      }
      const choice=data.choices?.[0];
      reported=data.model??'';
      if(choice?.message.content?.includes('characterState')&&parsed.max_tokens===3000){
        await writeFile(join(dir,'memory-sample.txt'),choice.message.content);
      }
      if(choice)console.log('输出',choice.finish_reason,choice.message.content?.length,'状态字段',choice.message.content?.includes('characterState'));
      console.log('模型',data.model,'结束原因',data.stop_reason,'输出',data.usage?.output_tokens,'文本长度',data.content?.map(c=>c.text?.length??0));
    }
    if(r.body && r.headers.get('content-type')?.includes('event-stream')){
      let bytes=0,seen=false;
      const decoder=new TextDecoder();
      return new Response(r.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
        transform(chunk,c){
          const s=decoder.decode(chunk,{stream:true});
          const model=s.match(/"model"\s*:\s*"([\w.-]+)"/)?.[1];
          if(model&&!seen){seen=true;console.log('响应模型',model);}
          if(s.includes('"type":"error"'))console.log('上游错误帧');
          bytes+=chunk.length;c.enqueue(chunk);
        },flush(){console.log('流字节',bytes)}
      })),{status:r.status,headers:r.headers});
    }
    return r;
  };
  if(mode==='probe'){
    const {runGenerate}=await import('../../../server/src/services/llm/index');
    let answer='';
    for await(const e of runGenerate({source,model,params:source==='zhipu'?{max_tokens:256,temperature:0.1}:{max_tokens:512},stream:false,messages:[{role:'user',content:'只回复数字1'}]})){
      if(e.kind==='error')throw Error(e.code);
      if(e.kind==='text')answer+=e.text;
    }
    if(reported.toLowerCase()!==model.toLowerCase()||answer.trim()!=='1')throw Error('响应型号或文本不符合要求');
    console.log('探测通过',reported,'回复',answer.trim());
  }else{
    const {mkdir,copyFile}=await import('node:fs/promises');
    await mkdir(dir,{recursive:true});
    await copyFile(join(dir,'../outline.txt'),join(dir,'outline.txt'),1).catch((e:NodeJS.ErrnoException)=>{if(e.code!=='EEXIST')throw e});
    if(mode==='book'||mode==='screen'){
      const {author}=await import('../book-live/author.mts');
      await author(dir,mode);
    }else{
      const {run}=await import('./suite.mts');
      await run(dir,temp,mode);
    }
  }
  }
}catch(e){console.error((e as Error).name,(e as Error).message.replace(/(?:sk-|eyJ)[\w.~-]+/g,'***').slice(0,240));process.exitCode=1}
finally{await rm(join(temp,'secrets.json'),{force:true});if(mode!=='probe'&&mode!=='plan')await cp(temp,join(dir,'state'),{recursive:true});await rm(temp,{recursive:true,force:true,maxRetries:4});}
