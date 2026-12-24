import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import {newDuanjuProject} from '@shared/duanju';
import {useDuanjuStore} from '../../store';
import BindingRepair from './BindingRepair';
import {insertDraft} from './insert';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
it('失效角色去重与场景分开保存，旧版本不得覆盖',async()=>{
  const project=newDuanjuProject({targetEpisodes:2,style:'动漫风',protagonists:''},1);
  project.characters=[{id:'new',name:'甲',profile:'',sheetImages:[],updatedAt:1}];
  project.scenes=[{id:'room',name:'书房',spec:'',images:[],updatedAt:1}];
  const shot={...insertDraft([],'ep',0)[0]!,characterIds:['old','old','new'],sceneId:'gone',unresolvedScene:'旧景'};
  project.shots=[shot];
  const patch=vi.fn().mockResolvedValue(true);
  const old=useDuanjuStore.getState();
  useDuanjuStore.setState({project,patch,saving:false});
  const div=document.createElement('div');
  const root=createRoot(div);
  try{
    await act(async()=>root.render(<BindingRepair workId="w" project={project} disabled={false}/>));
    const fields=div.querySelectorAll('select');
    expect(fields).toHaveLength(2);
    async function select(i:number,value:string){
      const field=fields[i]!;
      await act(async()=>{field.value=value;field.dispatchEvent(new Event('change',{bubbles:true}));});
    }
    await select(0,'new');
    expect(patch).toHaveBeenCalledWith('w',{shots:[expect.objectContaining({characterIds:['new'],unresolvedScene:'旧景'})]});
    useDuanjuStore.setState({project:{...project,revision:project.revision+1}});
    await select(1,'room');
    expect(patch).toHaveBeenCalledTimes(1);
    expect(div.textContent).toContain('分镜已更新');
    const multi={...project,shots:[shot,{...shot,id:'other',index:2}]};
    useDuanjuStore.setState({project:multi});
    await act(async()=>root.render(<BindingRepair workId="w" project={multi} disabled={false}/>));
    const group=div.querySelector<HTMLSelectElement>('[data-batch-cast]')!;
    const confirm=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await act(async()=>{group.value='new';group.dispatchEvent(new Event('change',{bubbles:true}))});
    expect(patch).toHaveBeenCalledTimes(1);
    await act(async()=>{group.value='new';group.dispatchEvent(new Event('change',{bubbles:true}))});
    expect(patch).toHaveBeenLastCalledWith('w',{shots:multi.shots.map(s=>expect.objectContaining({id:s.id,characterIds:['new'],sceneId:'gone'}))});
    confirm.mockRestore();
    expect(shot.characterIds).toEqual(['old','old','new']);
  }finally{
    await act(async()=>root.unmount());
    useDuanjuStore.setState(old,true);
  }
});
