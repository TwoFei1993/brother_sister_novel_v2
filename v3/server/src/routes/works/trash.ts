/**
 * 回收站（删书不直接删目录）：data/trash/<作品id>/<13 位毫秒>-<uuid>/work.json + 其余文件。
 * - GET  /trash                         列出可恢复的快照
 * - POST /trash/:id/:snapshot           恢复到原位（已有同名作品则拒绝）
 * - DELETE /trash/:id/:snapshot         彻底删除单个快照（作者专属；拒绝符号链接）
 * - TRASH_RETENTION_DAYS=<正整数>        每日归档 tick 清理超过该天数的快照；未设置不清理
 *   短剧作品含视频可达 GB 级，没有出口会让磁盘只增不减。
 */
import { isAbsolute, join, relative } from 'node:path';
import { lstat, rename, rm } from 'node:fs/promises';
import type { RequestHandler } from 'express';
import type { Work } from '@shared/work';
import { HttpError } from '../../middleware/validate';
import { withWorkLock } from '../../middleware/writer';
import { listDir, readJson } from '../../storage/store';
import { assertSafeId, worksDir } from './works';

const snapshotPattern=/^\d{13}-[\da-f-]{36}$/;
const ID_RE=/^[\w-]+$/;
const DAY=86_400_000;
export function trashRoot():string{ return join(worksDir(),'..','trash'); }
export const listTrash:RequestHandler=async(_req,res)=>{
  const rows:Array<{id:string;snapshot:string;title:string}>=[];
  for(const id of await listDir(trashRoot())){
    if(!ID_RE.test(id)) continue;
    for(const snapshot of await listDir(join(trashRoot(),id))){
      if(!snapshotPattern.test(snapshot)) continue;
      const work=await readJson<Work>(join(trashRoot(),id,snapshot,'work.json'));
      if(work?.id===id) rows.push({id,snapshot,title:work.title});
    }
  }
  res.json(rows.sort((a,b)=>b.snapshot.localeCompare(a.snapshot)));
};
export const restoreWork:RequestHandler=async(req,res)=>{
  const {id,snapshot}=req.params;
  assertSafeId(id);
  if(!snapshotPattern.test(snapshot)) throw new HttpError(400,'无效的备份编号');
  await withWorkLock(id,async()=>{
    const from=join(trashRoot(),id,snapshot);
    const to=join(worksDir(),id);
    const existing=await lstat(to).catch((e:NodeJS.ErrnoException)=>{
      if(e.code!=='ENOENT') throw e;
      return null;
    });
    if(existing) throw new HttpError(409,'当前作品已存在，不覆盖');
    const work=await readJson<Work>(join(from,'work.json'));
    if(!work || work.id!==id || !(await lstat(from)).isDirectory()) throw new HttpError(404,'未找到该作品');
    await rename(from,to);
  });
  res.json({ok:true});
};

/** 快照目录的 lstat：必须是真实目录（符号链接 / junction 一律不算） */
async function snapshotDir(trash:string,id:string,snapshot:string):Promise<string|null>{
  const dir=join(trash,id,snapshot);
  // id 与 snapshot 已过白名单正则，这里再确认解析结果仍在 trash 根内（双保险）
  const rel=relative(trash,dir);
  if(rel.startsWith('..')||isAbsolute(rel)) return null;
  const info=await lstat(dir).catch((e:NodeJS.ErrnoException)=>{
    if(e.code==='ENOENT') return null;
    throw e;
  });
  if(!info?.isDirectory()||info.isSymbolicLink()) return null;
  return dir;
}

/** DELETE /trash/:id/:snapshot：彻底删除一个快照（视频等大文件的唯一出口） */
export const purgeTrashSnapshot:RequestHandler=async(req,res)=>{
  const {id,snapshot}=req.params;
  assertSafeId(id);
  if(!snapshotPattern.test(snapshot)) throw new HttpError(400,'无效的备份编号');
  const dir=await snapshotDir(trashRoot(),id,snapshot);
  if(!dir) throw new HttpError(404,'未找到该备份');
  await rm(dir,{recursive:true,force:true});
  res.json({ok:true});
};

/** 清理超过 retentionDays 天的快照：只动合法命名的快照目录、跳过符号链接；作品层目录保留。返回被清掉的目录 */
export async function purgeExpiredSnapshots(retentionDays:number,now=Date.now()):Promise<string[]>{
  const trash=trashRoot();
  const cutoff=now-retentionDays*DAY;
  const purged:string[]=[];
  for(const id of await listDir(trash)){
    if(!ID_RE.test(id)) continue;
    for(const snapshot of await listDir(join(trash,id))){
      if(!snapshotPattern.test(snapshot)||Number(snapshot.slice(0,13))>=cutoff) continue;
      const dir=await snapshotDir(trash,id,snapshot);
      if(!dir) continue;
      await rm(dir,{recursive:true,force:true});
      purged.push(dir);
    }
  }
  return purged;
}

/** 环境变量 TRASH_RETENTION_DAYS：正整数才生效，未设置 / 空 / 非法一律视为不清理 */
export function trashRetentionDays():number|undefined{
  const raw=process.env.TRASH_RETENTION_DAYS?.trim();
  if(!raw||!/^\d+$/.test(raw)) return undefined;
  const days=Number(raw);
  return Number.isInteger(days)&&days>0?days:undefined;
}
