import { execFileSync } from 'node:child_process';
import { join, resolve, basename, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFile, lstat, mkdir, writeFile, link, unlink, readdir } from 'node:fs/promises';
import { CharacterAssetSchema } from '../../shared/src/card';
import { WorldbookAssetSchema } from '../../shared/src/worldbook';
import { PresetAssetSchema } from '../../shared/src/preset';
import { FactionAssetSchema } from '../../shared/src/assets/faction';
import { ItemAssetSchema } from '../../shared/src/assets/item';
import { RegexAssetSchema } from '../src/routes/library/regex';
import { referencedWorks, type Folder } from '../src/services/quality/references';

const schemas = { characters:CharacterAssetSchema, worldbooks:WorldbookAssetSchema,
  factions:FactionAssetSchema, items:ItemAssetSchema, presets:PresetAssetSchema, 'regex-scripts':RegexAssetSchema };
const root = resolve(process.env.DATA_DIR || '../data');
const args = process.argv.slice(2);
const check = args.includes('--check');
if (check && args.length !== 1) throw Error('--check 只用于独立检查本地引用');
const listOnly = args.includes('--list-missing');
const apply = args.includes('--apply');
const sources = args.filter(s=>s!=='--check' && s!=='--apply' && s!=='--list-missing').map(s=>resolve(s));
if (!check && !listOnly && !sources.length) {
  const folder = resolve('../backups');
  for (const f of (await readdir(folder)).sort().reverse()) if (f.endsWith('.tar.gz')) sources.push(join(folder,f));
}
const archives = new Map<string,Set<string>>();
for (const source of sources) {
  if ((await lstat(source)).isDirectory()) continue;
  const list = execFileSync('tar',['-tzf',basename(source)],{cwd:dirname(source),encoding:'utf8', maxBuffer:64*1024*1024});
  archives.set(source,new Set(list.split(/\r?\n/)));
}
function valid(raw:string, folder:Folder, id:string) {
  try {
    const asset = schemas[folder].safeParse(JSON.parse(raw));
    return asset.success && asset.data.id === id;
  } catch { return false; }
}
async function find(folder:Folder,id:string) {
  const name = folder+'/'+id+'.json';
  for (const source of sources) {
    const members = archives.get(source);
    const member = members && ['data/'+name,'./data/'+name,name].find(m=>members.has(m));
    if (members && !member) continue;
    // 仅取已知目录及白名单 ID 的字节到内存，绝不将归档目录树解到磁盘。
    const raw = member ? execFileSync('tar',['-xOzf',basename(source),member],{cwd:dirname(source),encoding:'utf8',maxBuffer:32*1024*1024})
      : await readFile(join(source,name),'utf8').catch((err:NodeJS.ErrnoException)=>{
          if(err.code === 'ENOENT') return '';
          throw err;
        });
    if (valid(raw,folder,id)) return raw;
  }
}
async function install(folder:Folder,id:string,raw:string) {
  const dir = join(root,folder);
  await mkdir(dir,{recursive:true});
  if (!(await lstat(dir)).isDirectory()) throw Error('拒绝写入链接目录');
  const temp = join(dir,'.restore-'+randomUUID());
  await writeFile(temp,raw,{flag:'wx',mode:0o600});
  try { await link(temp,join(dir,id+'.json')); }
  finally { await unlink(temp); }
}
const seen = new Set<string>();
const totals = {works:0,affected:0,missing:0,invalid:0,found:0,restored:0};
for await (const {id:work,refs} of referencedWorks(root)) {
  totals.works++;
  let affected = false;
  for (const [folder,ids] of refs) for (const id of ids) {
    if (!/^[\w-]+$/.test(id)) { totals.invalid++; affected=true; continue; }
    const file = join(root,folder,id+'.json');
    const raw = await readFile(file,'utf8').catch((err:NodeJS.ErrnoException)=>{
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    if (raw !== null && valid(raw,folder,id)) continue;
    affected=true;
    if (!listOnly) console.log('作品',work,'引用',folder,id,raw===null?'缺失':'结构或标识不符，保留原件');
    if (seen.has(file)) continue;
    seen.add(file);
    if (raw!==null) { totals.invalid++; continue; }
    totals.missing++;
    if (listOnly) { console.log(folder+'/'+id+'.json'); continue; }
    const match = await find(folder,id);
    if (!match) continue;
    totals.found++;
    if (apply) { await install(folder,id,match); totals.restored++; }
  }
  if (affected) totals.affected++;
}
if (!listOnly) console.log(apply?'按原标识恢复':'只读预览', '备份源',sources.length,totals);

if (check && totals.affected) process.exitCode = 1;
