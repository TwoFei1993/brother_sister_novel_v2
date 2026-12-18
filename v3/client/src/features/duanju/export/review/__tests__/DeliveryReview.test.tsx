import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { newDuanjuProject, type DuanjuShot } from '@shared/duanju';
import { DeliveryReview } from '../DeliveryReview';
import { deliveryStamp, visualIssues } from '@shared/duanju/delivery';

const p = newDuanjuProject({targetEpisodes:1,style:'写实',protagonists:'甲'},1);
p.script = {text:'天亮。',confirmed:true,updatedAt:1,source:'manual'};
p.reviewCards = {summary:'日出',eventChain:['破晓'],conflict:'夜色',characterRelations:'独自',emotionPoints:['喜'],
  visualActions:['抬头'],riskReplacements:[],
  confirmed:{summary:true,eventChain:true,conflict:true,characterRelations:true,emotionPoints:true,visualActions:true}};
p.episodes = [{id:'e',index:1,title:'序',synopsis:'天亮。',script:'场1 外 · 日\n天亮。'}];
const shot: DuanjuShot = {id:'s',episodeId:'e',index:1,shotSize:'全景',cameraMove:'固定',staging:'门外',dialog:'',
  actionStart:'夜色',actionEnd:'出日',endState:'天亮',sound:'鸟鸣',propIds:[],characterIds:[],durationSec:6,
  scriptScene:1,gridParts:['景一','景二','景三','景四'],frames:[],gridPrompt:'',updatedAt:1,
  finalVideo:{path:'duanju/videos/one.mp4',uploadedAt:2}};
p.shots=[shot];

it('已阅勾选不跨视频版本，支持手机对照动作、声音与成片', async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const c=document.createElement('div');
  const root=createRoot(c);
  try {
    await act(async()=>root.render(<DeliveryReview project={p} workId="w" episodeId="e"/>));
    expect(c.textContent).toContain('出日');
    expect(c.textContent).toContain('鸟鸣');
    expect(c.textContent).toContain('场1 外');
    expect(c.textContent).toContain('景四');
    const check=()=>c.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    await act(async()=>check().click());
    expect(check().checked).toBe(true);
    const changed={...p,shots:[{...shot,dialog:'早上好'}]};
    await act(async()=>root.render(<DeliveryReview project={changed} workId="w" episodeId="e"/>));
    expect(check().checked).toBe(false);
  }finally{await act(async()=>root.unmount());vi.unstubAllGlobals();}
});

it('补过图的旧视频和未解决审片意见均需重审',()=>{
  const next={...p,shots:[{...shot,frames:[{index:1,rolls:1,image:{id:'image',path:'p.png',prompt:'p',createdAt:3}}]}]};
  expect(visualIssues(next,'e').join()).toContain('晚于视频');
  expect(deliveryStamp(p,'e')).not.toBe(deliveryStamp(next,'e'));
  expect(visualIssues({...p,reviewNotes:[{id:'n',targetType:'shot',targetId:'s',status:'open',text:'缺画面',frameNo:1,timeSec:0,createdAt:1,updatedAt:1}]},'e').join()).toContain('审片意见');
});
