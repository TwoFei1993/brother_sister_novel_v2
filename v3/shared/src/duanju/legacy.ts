import type { DuanjuProject, DuanjuShot } from '../duanju';

/** 旧版整图模板仅在四格编号完整、顺序唯一时可无损还原。显式空数组表示作者已清空。 */
function legacyGrid(prompt: string): string[] {
  const rows = [...prompt.matchAll(/^[ \t]*第(\d+)格[：:][ \t]*(.+)$/gm)];
  return rows.length === 4 && rows.every((m,i) => m[1] === String(i+1) && m[2]!.trim())
    ? rows.map(m => m[2]!.trim()) : [];
}

export function normalizeShot(s: DuanjuShot): DuanjuShot {
  if (s.gridParts && s.frames && s.propIds && s.characterIds) return s;
  return {
    ...s, gridParts: s.gridParts ?? legacyGrid(s.gridPrompt ?? ''),
    frames: s.frames ?? [], propIds: s.propIds ?? [], characterIds: s.characterIds ?? [],
  };
}

export function normalizeShots(p: DuanjuProject): DuanjuProject {
  const shots = p.shots?.map(normalizeShot);
  return shots?.some((s,i) => s !== p.shots[i]) ? { ...p, shots } : p;
}
