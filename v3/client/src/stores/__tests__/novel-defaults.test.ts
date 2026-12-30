import {expect,it} from 'vitest';
import {taskPrefsOf} from '../../lib/llmTask';
import {useSettingsStore} from '../settings';
import {defaultNovelSettings} from '@shared/work';
import {chapterRange} from '@shared/hooks/chapter-length';
import {reviewer} from '@shared/llm/source';
import {newDuanjuProject} from '@shared/duanju';
import {episodeTaskBody} from '../../features/duanju/lib/pipeline/episodeGen';

it('新书默认 4000 字，标准篇幅含 3000 和 5000 边界，自定短章仍允许多写 40%',()=>{
  expect(defaultNovelSettings.targetChapterWords).toBe(4000);
  expect(chapterRange(4000)).toMatchObject({min:3000,max:5000});
  expect(chapterRange(1000)).toMatchObject({min:800,max:1400});
});
it('单章与批量任务采用默认写作模型并开启复核',()=>{
  const prefs=useSettingsStore.getInitialState().llmPrefs;
  expect(taskPrefsOf(prefs)).toMatchObject({source:'claude',model:'MiniMax-M3.1-Flash',semanticReview:true});
});
it('短剧改编、续写、重写均使用默认写作模型',()=>{
  const prefs=useSettingsStore.getInitialState().llmPrefs;
  const ep={id:'ep1',index:1,title:'启程',synopsis:'出发',sourceStart:'天亮了',sourceEnd:'船开了。'};
  const project=newDuanjuProject({targetEpisodes:10,style:'动漫风',protagonists:''},1);
  const adapted={...project,episodes:[ep],script:{...project.script,text:'天亮了，船开了。',scope:'full' as const}};
  const second={...ep,id:'ep2',index:2};
  const tasks=[
    episodeTaskBody(adapted,ep,prefs),
    episodeTaskBody({...adapted,episodes:[ep,second],script:{...adapted.script,scope:'episode1'}},second,prefs),
    episodeTaskBody(adapted,ep,prefs,{kind:'rewrite'}),
  ];
  expect(tasks.map(t=>t.label)).toEqual(['改编剧本·第1集','续写剧本·第2集','重写剧本·第1集']);
  for(const task of tasks)expect(task).toMatchObject({source:'claude',model:'MiniMax-M3.1-Flash'});
});
it('旧版 M4 改为 Flash，保留其他通道、主题、显式关闭和用户自选型号',async()=>{
  const migrate=useSettingsStore.persist.getOptions().migrate!;
  const saved=await migrate({llmPrefs:{source:'claude',model:'MiniMax-M4'},uiTheme:'ink'},5);
  expect(saved).toMatchObject({llmPrefs:{model:'MiniMax-M3.1-Flash',semanticReview:true},uiTheme:'ink'});
  const custom=await migrate({llmPrefs:{source:'openai',model:'chosen',semanticReview:false},
    modelsBySource:{claude:'MiniMax-M4',gemini:'chosen2'}},5);
  expect(custom).toMatchObject({llmPrefs:{source:'openai',model:'chosen',semanticReview:false},
    modelsBySource:{claude:'MiniMax-M3.1-Flash',gemini:'chosen2'}});
  expect(reviewer('claude','  ')).toEqual({source:'zhipu',model:'glm-5.3-flash'});
  expect(reviewer('claude','chosen')).toEqual({source:'claude',model:'chosen'});
});
