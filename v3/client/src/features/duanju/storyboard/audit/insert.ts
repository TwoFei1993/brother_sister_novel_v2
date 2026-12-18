import type { DuanjuShot } from '@shared/duanju';

/** 补镜不复用旧镜素材，不修改其他集。position=0 表示集首。 */
export function insertDraft(shots: DuanjuShot[], episodeId:string, position:number): DuanjuShot[] {
  const episode = shots.filter(s => s.episodeId === episodeId).sort((a,b)=>a.index-b.index);
  const draft: DuanjuShot = {
    id: 'shot-' + Date.now() + '-' + Math.random().toString(36).slice(2),
    episodeId, index:position+1, shotSize:'中景', cameraMove:'固定', actionStart:'', actionEnd:'',
    staging:'', dialog:'', sound:'', gridParts:[], gridPrompt:'',durationSec:8,frames:[],
    characterIds:[], propIds:[], sceneId:null, updatedAt:Date.now(),
  };
  episode.splice(position,0,draft);
  return [
    ...shots.filter(s=>s.episodeId!==episodeId),
    ...episode.map((s,i)=>s.index===i+1 ? s : {...s,index:i+1,updatedAt:Date.now()}),
  ];
}
