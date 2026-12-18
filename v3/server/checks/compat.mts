import {readdir,readFile,mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import request from 'supertest';
import {createApp} from '../src/app';
import {signToken} from '../src/middleware/auth';
import {normalizeShots} from '@shared/duanju/legacy';
import type {DuanjuProject} from '@shared/duanju';

const root = resolve('../data/works');
const tmp = await mkdtemp(join(tmpdir(),'audit-old-'));
process.env.DATA_DIR = tmp;
process.env.ACCESS_PASSWORD = 'isolated-test';
let tested = 0, failed = 0;
try {
  const app = createApp();
  for (const entry of await readdir(root,{withFileTypes:true})) {
    if (!entry.isDirectory()) continue;
    const raw = await readFile(join(root,entry.name,'duanju/project.json'),'utf8')
      .catch((err:NodeJS.ErrnoException)=>{ if (err.code !== 'ENOENT') throw err; return null; });
    if (!raw) continue;
    const p: DuanjuProject = JSON.parse(raw);
    if (!p.shots.length) continue;
    const d = join(tmp,'works',entry.name,'duanju');
    await mkdir(d,{recursive:true});
    await writeFile(join(d,'project.json'),raw);
    const shots = normalizeShots(p).shots.map((t,i)=>i===0?{...t,dialog:'隔离编辑测试',updatedAt:Date.now()}:t);
    const res = await request(app).patch('/api/works/'+entry.name+'/duanju')
      .set('Cookie','token='+signToken()).send({revision:p.revision,shots});
    const saved: DuanjuProject = JSON.parse(await readFile(join(d,'project.json'),'utf8'));
    const ok = res.status===200 && saved.shots.length===shots.length &&
      shots.every((s,i)=>s.id===saved.shots[i].id && s.dialog===saved.shots[i].dialog &&
        JSON.stringify(s.gridParts)===JSON.stringify(saved.shots[i].gridParts) && s.createdAt===saved.shots[i].createdAt && s.sound===saved.shots[i].sound);
    console.log(entry.name.slice(0,6),shots.length,shots.filter((s,i)=>!p.shots[i].gridParts && s.gridParts.length===4).length,res.status,ok?'通过':'失败');
    tested++;
    if (!ok) failed++;
  }
  console.log({tested,failed});
  if (failed || !tested) process.exitCode=1;
} finally { await rm(tmp,{recursive:true,force:true}); }
