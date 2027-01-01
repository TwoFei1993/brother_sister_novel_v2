import {it,expect,vi,afterEach} from 'vitest';
import {runGenerate} from '../services/llm';
import {bansChapterDialogue} from '@shared/hooks/chapter-check';

const channel={apiKey:'primary-example',fallbackApiKey:'spare-example',baseUrl:'https://api.minimaxi.com/anthropic'};
vi.mock('../storage/store',()=>({readJson:async()=>({claude:channel})}));
vi.mock('../services/usage',()=>({recordUsage:async()=>{}}));
afterEach(()=>vi.unstubAllGlobals());

async function run(){
  const output:string[]=[];
  for await(const ev of runGenerate({source:'claude',model:'MiniMax-M3.1-Flash',stream:false,
    messages:[{role:'user',content:'测试'}]}))if(ev.kind==='text')output.push(ev.text);
  return output.join('');
}

it('额度用完才启用备用，后续请求仍从主密钥开始',async()=>{
  const keys:string[]=[];
  vi.stubGlobal('fetch',async (_url:string,init:RequestInit)=>{
    keys.push(new Headers(init.headers).get('x-api-key')!);
    expect(init.redirect).toBe('error');
    if(keys.length===1)return new Response('已达到 Token Plan 用量上限 (2056)',{status:429});
    return Response.json({content:[{type:'text',text:'成功'}]});
  });
  expect(await run()).toBe('成功');
  expect(await run()).toBe('成功');
  expect(keys).toEqual([channel.apiKey,channel.fallbackApiKey,channel.apiKey]);
});
it.each([[429,'rate limit'],[401,'auth'],[503,'busy']] as const)('错误 %i 不切换',async(status,msg)=>{
  const send=vi.fn(async()=>new Response(msg,{status}));
  vi.stubGlobal('fetch',send);
  await expect(run()).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});
it('自定义代理不能获得备用密钥',async()=>{
  const original=channel.baseUrl;
  channel.baseUrl='https://api.minimaxi.com.example.invalid';
  const send=vi.fn(async()=>new Response('{"code":2056}',{status:429}));
  vi.stubGlobal('fetch',send);
  try{
    await expect(run()).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  }finally{channel.baseUrl=original}
});
it('备用失败后停止且不泄露密钥',async()=>{
  const send=vi.fn().mockResolvedValueOnce(new Response('{"code":2056}',{status:429}))
    .mockResolvedValueOnce(new Response(channel.fallbackApiKey,{status:400}));
  vi.stubGlobal('fetch',send);
  await expect(run()).rejects.toThrow('***');
  expect(send).toHaveBeenCalledTimes(2);
});
it('区分片中画面、场景限制和整章禁令',()=>{
  for(const s of ['解说一段无对白画面','片头没有对白','镜头中没有对话','无对白的电影']){
    expect(bansChapterDialogue(s)).toBe(false);
  }
  for(const s of ['全章不许出现台词，动作推进。','本章禁止对白','无对白','要求：不要任何对话']){
    expect(bansChapterDialogue(s)).toBe(true);
  }
});
