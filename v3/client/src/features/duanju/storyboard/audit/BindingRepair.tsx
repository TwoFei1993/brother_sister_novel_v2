import { useState } from 'react';
import type { DuanjuProject,DuanjuShot } from '@shared/duanju';
import { useDuanjuStore } from '../../store';

interface Props {project:DuanjuProject;workId:string;disabled:boolean}
/** 场景下拉里「保持为空镜」的取值（真实场景 id 不会是它） */
const EMPTY_SCENE='__empty__';
const dismissedKey=(workId:string)=>'duanju-empty-ok:'+workId;
/** 作者确认过「就是空镜」的镜头 id，按作品记在本机：不再出现在待绑定清单里 */
function loadDismissed(workId:string):Set<string>{
  try{
    const list:unknown=JSON.parse(localStorage.getItem(dismissedKey(workId))??'[]');
    return new Set(Array.isArray(list)?list.filter((x):x is string=>typeof x==='string'):[]);
  }catch{ return new Set(); }
}
export default function BindingRepair({project,workId,disabled}:Props){
  const saving=useDuanjuStore(s=>s.saving);
  const [error,setError]=useState('');
  const [dismissed,setDismissed]=useState(()=>loadDismissed(workId));
  const cast=new Set(project.characters.map(c=>c.id));
  const places=new Set(project.scenes.map(s=>s.id));
  const issues=project.shots.flatMap(shot=>{
    const missing=[...new Set(shot.characterIds.filter(id=>!cast.has(id)))];
    // 没填场景的镜头列出来等作者绑定（补镜默认就是空场景）；作者确认过「就是空镜」的不再提醒。
    // 此前没有出口：每补一镜提示框就常驻，只能随便绑一个场景才能消掉，反而制造错误绑定
    const scene=!shot.sceneId ? !dismissed.has(shot.id) : !places.has(shot.sceneId) || !!shot.unresolvedScene;
    return missing.length||scene?[{shot,missing,scene}]:[];
  });
  if(!issues.length) return null;
  const groups=new Map<string,DuanjuShot[]>();
  for(const issue of issues)for(const old of issue.missing){
    const rows=groups.get(old)??[];
    rows.push(issue.shot);
    groups.set(old,rows);
  }
  async function batch(old:string,id:string,rows:DuanjuShot[]){
    if(!cast.has(id)||disabled||saving)return;
    const name=project.characters.find(c=>c.id===id)?.name;
    if(!confirm('将 '+rows.length+' 镜中的失效角色 '+old+' 全部替换为 '+name+'？已有素材不变，请逐镜复核。'))return;
    const state=useDuanjuStore.getState();
    if(state.saving||state.project!==project){setError('分镜已更新，请重新核对。');return}
    const selected=new Set(rows);
    const shots=project.shots.map(s=>selected.has(s)?{...s,updatedAt:Date.now(),
      characterIds:[...new Set(s.characterIds.map(c=>c===old?id:c))]}:s);
    setError('');
    if(!await state.patch(workId,{shots}))setError('批量保存失败，请刷新核对。');
  }
  async function change(shot:DuanjuShot,id:string,old?:string){
    if(!id || disabled || saving) return;
    const state=useDuanjuStore.getState();
    if(state.saving || state.project!==project){
      setError('分镜已更新，请核对当前版本后重新选择。');
      return;
    }
    const fields=old?{characterIds:[...new Set(shot.characterIds.map(c=>c===old?id:c))]}:
      id===EMPTY_SCENE?{sceneId:undefined,unresolvedScene:undefined}:{sceneId:id,unresolvedScene:undefined};
    // 没填场景、也没有待定标记的镜头选「保持为空镜」：只是记下「不再提醒」，不改分镜
    if(id===EMPTY_SCENE && !shot.sceneId && !shot.unresolvedScene){
      const live=new Set(project.shots.map(s=>s.id));
      const next=new Set([...dismissed].filter(x=>live.has(x)));
      next.add(shot.id);
      setDismissed(next);
      try{ localStorage.setItem(dismissedKey(workId),JSON.stringify([...next])); }catch{ /* 隐私模式：仅本次有效 */ }
      return;
    }
    const shots=project.shots.map(s=>s===shot?{...s,...fields,updatedAt:Date.now()}:s);
    setError('');
    if(!await state.patch(workId,{shots})) setError('保存失败，请刷新后核对。');
  }
  return <details className="mb-3 rounded border border-amber-500/60 p-3 text-sm">
    <summary className="cursor-pointer">全剧资料检查 · {issues.length} 镜有角色失效或场景待绑定</summary>
    <p className="my-2 text-xs">选择后只保存该镜。已有图片和视频需自行复核，空镜可以暂留空。</p>
    {Array.from(groups,([old,rows])=>rows.length>1&&<label key={old} className="mb-2 block break-all">
      批量修复 {old} · {rows.length} 镜
      <select data-batch-cast value="" disabled={disabled||saving} className="w-full rounded border bg-[hsl(var(--bg))] p-2"
        onChange={e=>void batch(old,e.target.value,rows)}>
        <option value="">选择后确认批量替换…</option>
        {project.characters.map(c=><option key={c.id} value={c.id}>{c.name} · {c.id}</option>)}
      </select>
    </label>)}
    {error && <p role="alert">{error}</p>}
    <div className="max-h-80 space-y-2 overflow-auto">
      {issues.map(({shot,missing,scene})=><article key={shot.id} className="rounded border p-2">
        <strong>第 {project.episodes.find(e=>e.id===shot.episodeId)?.index??'?'} 集 · 镜 {shot.index}</strong>
        <p className="break-words text-xs">{[shot.staging,shot.actionStart,shot.speaker,shot.dialog].filter(Boolean).join(' · ').slice(0,180)}</p>
        {missing.map(id=><label key={id} className="block break-all">失效角色 {id}
          <select value="" className="w-full rounded border bg-[hsl(var(--bg))] p-2" disabled={disabled||saving}
            onChange={e=>void change(shot,e.target.value,id)}>
            <option value="">替换为…</option>{project.characters.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>)}
        {scene && <label>场景 {shot.unresolvedScene}
          <select value="" className="w-full rounded border bg-[hsl(var(--bg))] p-2" disabled={disabled||saving}
            onChange={e=>void change(shot,e.target.value)}>
            <option value="">选择场景…</option>
            {/* 空镜的出口：选了就不再提醒（补镜默认就是空场景，否则每补一镜提示框就常驻）；
                模型标了「场景未定」的选它则清掉标记 */}
            <option value="__empty__">保持为空镜（不再提醒）</option>
            {project.scenes.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
          </select></label>}
      </article>)}
    </div>
  </details>;
}
