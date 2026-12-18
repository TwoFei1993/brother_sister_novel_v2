/** 真实 FFmpeg 合成、字幕和下载检查。所有输入均为临时测试素材。 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DuanjuProjectSchema } from '@shared/duanju';
import request from 'supertest';

const run = promisify(execFile);
const dir = await mkdtemp(join(tmpdir(), 'v3-merge-'));
try {
  process.env.DATA_DIR = dir;
  process.env.ACCESS_PASSWORD = randomUUID();
  const { createApp } = await import('../src/app.ts');
  const { signToken } = await import('../src/middleware/auth.ts');
  const app = createApp();
  const cookie = 'token=' + signToken();
  const path = join(dir, 'works/w/duanju');
  const ep = randomUUID();
  await mkdir(join(path, 'videos'), { recursive:true });
  await run('ffmpeg', ['-v','error','-f','lavfi','-i','color=blue:s=288x504:r=12',
    '-f','lavfi','-i','sine=frequency=220','-t','5','-c:v','libx264','-c:a','aac',join(path,'videos/shot.mp4')]);
  await run('ffmpeg', ['-v','error','-f','lavfi','-i','color=green:s=320x480:r=24',
    '-t','5','-c:v','libx264',join(path,'videos/silent.mp4')]);
  const script='场1 内 · 客厅 · 日\n甲：走吧。\n乙：好。';
  const project = DuanjuProjectSchema.parse({
    revision:1, script:{source:'manual', text:script,confirmed:true,updatedAt:1}, style:'写实',targetEpisodes:1,
    protagonists:'甲乙',scenes:[],createdAt:1,updatedAt:1,
    reviewCards:{summary:'a',eventChain:['a'],conflict:'a',characterRelations:'a',emotionPoints:['a'],visualActions:['a'],
      riskReplacements:[], confirmed:{summary:true,eventChain:true,conflict:true,characterRelations:true,emotionPoints:true,visualActions:true}},
    characters:['甲','乙'].map(name=>({id:name,name,profile:name,sheetImages:[],updatedAt:1,voiceId:name})),
    episodes:[{id:ep,index:1,script,title:'出门',synopsis:'出门'}],
    shots:['shot','silent'].map((file,i)=>({id:file,episodeId:ep,index:i+1,scriptScene:1,shotSize:'中景',cameraMove:'固定',
      gridParts:['坐下','起身','转身','出门'],gridPrompt:'', actionStart:'起身',actionEnd:'出门',endState:'站在门外',
      staging:'同框',dialog:i?'':'走吧。；好。',speaker:i?'':'甲、乙',durationSec:5,characterIds:['甲','乙'],
      finalVideo:{path:'duanju/videos/'+file+'.mp4',uploadedAt:1},updatedAt:1})),
  });
  await writeFile(join(path,'project.json'), JSON.stringify(project));
  await request(app).post('/api/works/w/duanju/merge/' + ep).set('Cookie',cookie).expect(422);
  await request(app).post('/api/works/w/duanju/delivery/' + ep).set('Cookie',cookie)
    .send({revision:1, shotIds:project.shots.map(s=>s.id)}).expect(200);
  // 真实混音用不同频率的合成音代替云端配音。禁用所有外部请求。
  await writeFile(join(dir,'secrets.json'), JSON.stringify({claude:{apiKey:'offline-mock'}}));
  const voices:string[] = [];
  globalThis.fetch = async (_url, init) => {
    const input:{voice_setting:{voice_id:string};text:string} = JSON.parse(String(init?.body));
    voices.push(input.voice_setting.voice_id + input.text);
    const f = join(dir, 'tone' + voices.length + '.mp3');
    await run('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency='+voices.length*440,'-t','1',f]);
    return Response.json({data:{audio:(await readFile(f)).toString('hex')}});
  };
  const res = await request(app).post('/api/works/w/duanju/merge/' + ep).set('Cookie',cookie);
  assert.equal(res.status,200,res.text);
  assert.deepEqual(voices,['甲走吧。','乙好。']);
  assert.equal(res.body.subtitles,2);
  assert.equal(res.body.ttsVoiced,2);
  assert.equal(res.body.shots,2);
  assert.equal(res.body.durationSec,10);
  assert.match(res.body.path,/^duanju\/videos\/merged-E1-[\w-]+\.mp4$/);
  const out = join(dir,'works/w',res.body.path);
  const {stdout} = await run('ffprobe',['-v','error','-show_entries','stream=codec_type','-of','csv=p=0',out]);
  assert.match(stdout,/video/);
  assert.match(stdout,/audio/);
  // 解码各对白窗口，正弦波正向过零计数应接近两段模拟音色频率。
  for (const [offset, frequency] of [[0.2,220],[2.2,440],[4.0,880]] as const) {
    const {stdout:pcm} = await run('ffmpeg',['-v','error','-ss',String(offset),'-i',out,'-t','0.5',
      '-ac','1','-ar','16000','-f','s16le','pipe:1'],{encoding:'buffer'});
    let cycles = 0;
    for (let i = 2; i < pcm.length; i += 2) {
      if (pcm.readInt16LE(i-2) <= 0 && pcm.readInt16LE(i) > 0) cycles++;
    }
    assert(Math.abs(2 * cycles - frequency) < 15, '配音窗口异常 ' + offset + ' 秒，频率 ' + 2*cycles);
  }
  const download = await request(app).get('/api/works/w/duanju/files/'+res.body.path.split('/').pop()).set('Cookie',cookie);
  assert.equal(download.status,200);
  assert.equal(Number(download.headers['content-length']), (await readFile(out)).length);
  console.log('真实转码、两段配音频率与时间窗口、音视频轨道及下载长度校验通过');
} finally {
  await rm(dir,{recursive:true,force:true});
}
