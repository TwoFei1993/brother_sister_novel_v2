import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import * as llm from '../services/llm';
import {collectWithDefense} from '../services/llm/defense';
import './novel-fixture';

const args={source:'claude' as const,model:'test',messages:[],maxTokens:300,retryIdle:true,isCancelled:()=>false};
beforeEach(()=>{vi.stubEnv('LLM_TASK_RETRY_DELAYS_MS','1,1')});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs()});

it('首帧前空闲只重试一次，不增加预算',async()=>{
 const call=vi.spyOn(llm,'runGenerate').mockImplementation(async function*(){
   throw new llm.UpstreamIdleError('首帧前超时');
 });
 const result=await collectWithDefense(args);
 expect(result.lastErr).toContain('首帧前超时');
 expect(call).toHaveBeenCalledTimes(2);
 expect(call.mock.calls[0]).toEqual(call.mock.calls[1]);
});
it('空闲重试恢复正文，取消后不再调用',async()=>{
 const call=vi.spyOn(llm,'runGenerate').mockImplementationOnce(async function*(){
   throw new llm.UpstreamIdleError('首帧前超时');
 }).mockImplementation(async function*(){
   yield {kind:'text' as const,text:'完整正文。',raw:null};
 });
 expect((await collectWithDefense(args)).text).toBe('完整正文。');
 await collectWithDefense({...args,isCancelled:()=>true});
 expect(call).toHaveBeenCalledTimes(2);
});
it('已出字后的超时不按首帧空闲重试',async()=>{
 const call=vi.spyOn(llm,'runGenerate').mockImplementation(async function*(){
   yield {kind:'text' as const,text:'半句',raw:null};
   yield {kind:'error' as const,code:'LLM_TIMEOUT' as const,message:'超时'};
 });
 expect((await collectWithDefense(args)).lastErr).toContain('超时');
 expect(call).toHaveBeenCalledTimes(1);
});
