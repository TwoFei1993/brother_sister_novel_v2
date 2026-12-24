import { useState } from 'react';
import type { DuanjuProject,DuanjuShot } from '@shared/duanju';
import { useDuanjuStore } from '../../store';

interface Props {project:DuanjuProject;workId:string;disabled:boolean}
/** 场景下拉里「保持为空镜」的取值（真实场景 id 不会是它） */
const EMPTY_SCENE='__empty__';
export default function BindingRepair({project,workId,disabled}:Props){
  const saving=useDuanjuStore(s=>s.saving);
  const [error,setError]=useState('');
  const cast=new Set(project.characters.map(c=>c.id));
  const places=new Set(project.scenes.map(s=>s.id));
  const issues=project.shots.flatMap(shot=>{
    const missing=[...new Set(shot.characterIds.filter(id=>!cast.has(id)))];
    // 没填场景的空镜不算待绑定（与审核规则一致：只有填了却失效的才报）；填了却找不到、或模型标了「场景未定」的才要人处理
    const scene=(!!shot.sceneId && !places.has(shot.sceneId)) || !!shot.unresolvedScene;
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
            {/* 模型标了「场景未定」但这就是空镜：明确选「空镜」清掉标记，不必随便绑一个场景才能消掉提示 */}
            <option value="__empty__">保持为空镜（清除待绑定标记）</option>
            {project.scenes.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
          </select></label>}
      </article>)}
    </div>
  </details>;
}
