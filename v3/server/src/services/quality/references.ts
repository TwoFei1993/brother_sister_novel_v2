import { join } from 'node:path';
import { listDir, readJson } from '../../storage/store';
import type { Work } from '@shared/work';

const groups = {character:'characters',worldbook:'worldbooks',faction:'factions',item:'items'} as const;
export type Folder = typeof groups[keyof typeof groups] | 'presets' | 'regex-scripts';

export function references(w:Work) {
  const refs = new Map<Folder, Set<string>>([
    ['characters',new Set(w.characterIds)], ['worldbooks',new Set(w.worldbookIds)],
    ['factions',new Set(w.factionIds)], ['items',new Set(w.itemIds)],
    ['presets',new Set(w.presetId ? [w.presetId] : [])], ['regex-scripts',new Set(w.regexScriptIds)],
  ]);
  for (const b of w.bindings ?? []) refs.get(groups[b.kind])?.add(b.assetId);
  return refs;
}

/** 某本书的 work.json 存在但无法解析：引用关系无法确认，调用方必须据此拒绝删除（不能静默跳过） */
export class CorruptWorkError extends Error {
  constructor(readonly workId: string, options?: ErrorOptions) {
    super(`作品 ${workId} 的 work.json 无法解析`, options);
    this.name = 'CorruptWorkError';
  }
}

export async function* referencedWorks(root:string) {
  for (const dir of await listDir(join(root,'works'))) {
    if (!/^[\w-]+$/.test(dir)) continue;
    let work: Work | null;
    try {
      work = await readJson<Work>(join(root,'works',dir,'work.json'));
    } catch (err) {
      throw new CorruptWorkError(dir, { cause: err });
    }
    if (work) yield {id:dir, refs:references(work)};
  }
}

/** 仍引用着 folder/id 这项资产的作品 id 列表（按作品目录顺序） */
export async function referencingWorks(root:string, folder:Folder, id:string): Promise<string[]> {
  const found: string[] = [];
  for await (const {id:workId, refs} of referencedWorks(root)) {
    if (refs.get(folder)?.has(id)) found.push(workId);
  }
  return found;
}
