import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import request from 'supertest';

import { createApp } from '../../../app';
import { signToken } from '../../../middleware/auth';
import { readDuanjuProject } from '../../../routes/duanju/project';

const voice = vi.hoisted(() => vi.fn(async (_text:string, _id:string) => Buffer.from('语音')));
vi.mock('../../../routes/tts', async (load) => ({
  ...await load<typeof import('../../../routes/tts')>(), synthesizeMinimaxAudio: voice,
}));
vi.mock('../../../routes/duanju/media/assertMergeReady', () => ({ assertMergeReady: vi.fn() }));

const state = vi.hoisted(() => ({ low: false, failRename: false, cwd: '', srt: '', onEncode: async () => {} }));
vi.mock('node:fs/promises', async (load) => {
  const fs = await load<typeof import('node:fs/promises')>();
  return {
    ...fs,
    statfs: async () => ({ bavail: state.low ? 0 : 1000000, bsize: 4096 }),
    rename: async (src: string, dst: string) => {
      if (state.failRename && dst.endsWith('.png')) throw Object.assign(new Error('模拟写满'), { code: 'ENOSPC' });
      return fs.rename(src, dst);
    },
  };
});

// 隔离外部媒体命令，保留真实目录、文件与路由。
vi.mock('node:child_process', async (load) => ({
  ...await load<typeof import('node:child_process')>(),
  execFile: (cmd: string, args: string[], opts: { cwd?: string }, cb: (err: Error | null, value?: { stdout: string }) => void) => {
    if (cmd === 'ffmpeg' && opts.cwd) {
      state.cwd = opts.cwd;
      void state.onEncode().then(async () => {
        state.srt = await readFile(resolve(opts.cwd!, 'subs.srt'), 'utf8');
        await writeFile(resolve(opts.cwd!, args.at(-1)!), '成片');
      }).then(() => cb(null), cb);
    } else cb(null, { stdout: args.at(-1)?.endsWith('.mp3') ? 'codec_type=audio\nduration=2' : args.includes('-show_streams') ? 'codec_type=video\ncodec_type=audio\nduration=5' : '2' });
  },
}));

let root: string;
const app = createApp();
const post = (suffix: string) => request(app).post('/api/works/w/duanju/' + suffix).set('Cookie', 'token=' + signToken());
const folder = () => join(root, 'works/w/duanju');
const ep = randomUUID();
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'media-save-'));
  vi.stubEnv('DATA_DIR', root);
  vi.stubEnv('ACCESS_PASSWORD', 'test123');
  vi.stubGlobal('fetch', vi.fn());
  await mkdir(join(folder(), 'videos'), { recursive: true });
  await writeFile(join(folder(), 'videos/shot.mp4'), '镜头');
  await writeFile(join(folder(), 'project.json'), JSON.stringify({
    revision: 1, episodes: [{ id: ep, index: 1 }],
    characters: [], shots: [{ index: 1, episodeId: ep, dialog: '', finalVideo: { path: 'duanju/videos/shot.mp4' } }],
  }));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  state.failRename = state.low = false;
  if (state.cwd && state.cwd.startsWith(join(tmpdir(), 'duanju-merge-'))) await rm(state.cwd, { recursive: true, force: true });
  state.cwd = '';
  state.onEncode = async () => {};
  voice.mockClear();
  await rm(root, { recursive: true, force: true });
});

it('空间不足时在付费生成之前终止，给出明确提示', async () => {
  state.low = true;
  const res = await post('lab/generate').send({
    provider: 'seedream', brief: 'b', prompt: 'p', kind: 'scene', aspect: '16:9',
    width: 2560, height: 1440, characterIds: [], sceneIds: [], refs: [],
  });
  expect(res.status).toBe(507);
  expect(res.body.error).toContain('空间不足');
  expect(fetch).not.toHaveBeenCalled();
});

it('图片临时文件改名时写满，返回 507 并清理文件', async () => {
  state.failRename = true;
  const res = await post('lab/refs').attach('file', Buffer.alloc(2048), 'test.png');
  expect(res.status).toBe(507);
  expect(res.body.error).toContain('空间不足');
  expect(await readdir(join(folder(), 'images'))).toEqual([]);
});

it('整集合成下载地址和项目引用一致且文件可读，临时目录已清理', async () => {
  const res = await post('merge/' + ep);
  expect(res.status).toBe(200);
  const path = (await readDuanjuProject('w')).episodes[0]!.mergedVideo!.path;
  expect(res.body.path).toBe(path);
  expect(await readFile(join(root, 'works/w', path), 'utf8')).toBe('成片');
  await expect(readdir(state.cwd)).rejects.toMatchObject({ code: 'ENOENT' });
});

async function saveShots(shots: Array<{index:number; file?:string; durationSec?:number}>) {
  await writeFile(join(folder(), 'project.json'), JSON.stringify({
    revision:1, episodes:[{id:ep,index:1,mergedVideo:{path:'duanju/videos/old.mp4',mergedAt:1}}],
    characters:[{id:'a',name:'甲',voiceId:'one'},{id:'b',name:'乙',voiceId:'two'}],
    shots:shots.map(s=>({index:s.index,durationSec:s.durationSec,episodeId:ep,dialog:'停下。；等我。',speaker:'甲、乙',characterIds:['a','b'],
      finalVideo:s.file ? {path:'duanju/videos/'+s.file} : undefined})),
  }));
}

it('统一列出未上传、文件丢失及空文件镜号，保留上次完整成片',async()=>{
  await writeFile(join(folder(),'videos/empty.mp4'),'');
  await saveShots([{index:1,file:'shot.mp4'},{index:2},{index:3,file:'gone.mp4'},{index:4,file:'empty.mp4'}]);
  const res=await post('merge/'+ep);
  expect(res.status).toBe(400);
  expect(res.body.error).toMatch(/S2.*S3.*S4/);
  expect(voice).not.toHaveBeenCalled();
  expect((await readDuanjuProject('w')).episodes[0]?.mergedVideo?.path).toContain('old.mp4');
});

it('双人对白分两句定时，分别调用指定音色',async()=>{
  await saveShots([{index:1,file:'shot.mp4'}]);
  const res=await post('merge/'+ep);
  expect(res.status).toBe(200);
  expect(voice.mock.calls).toEqual([['停下。','one'],['等我。','two']]);
  expect(state.srt).toContain('00:00:02,000 --> 00:00:03,500\n停下。');
  expect(state.srt).toContain('00:00:03,500 --> 00:00:05,000\n等我。');
  expect(res.body).toMatchObject({subtitles:2,ttsVoiced:2});
});

it('指定配音失败时不静默降级，不覆盖旧片',async()=>{
  await saveShots([{index:1,file:'shot.mp4'}]);
  voice.mockRejectedValueOnce(new Error('模拟上游异常'));
  const res=await post('merge/'+ep);
  expect(res.status).toBe(502);
  expect(res.body.error).toContain('甲');
  expect((await readDuanjuProject('w')).episodes[0]?.mergedVideo?.path).toContain('old.mp4');
});

it('合成期间再次提交相同集被拒；期间换了台词（素材变化）则不接收旧成片',async()=>{
  await saveShots([{index:1,file:'shot.mp4'}]);
  let status=0;
  state.onEncode=async()=>{
    state.onEncode=async()=>{};
    status=(await post('merge/'+ep)).status;
    const cur=await readDuanjuProject('w');
    cur.shots[0]!.dialog='别走。';
    await writeFile(join(folder(),'project.json'), JSON.stringify({...cur,revision:cur.revision+1}));
  };
  const res=await post('merge/'+ep);
  expect(status).toBe(409);
  expect(res.status).toBe(409);
  expect(await readdir(join(folder(),'videos'))).toEqual(['shot.mp4']);
});

it('合成期间换了镜头视频文件（素材路径变化）同样作废',async()=>{
  await saveShots([{index:1,file:'shot.mp4'}]);
  await writeFile(join(folder(),'videos/other.mp4'),'另一个镜头');
  state.onEncode=async()=>{
    state.onEncode=async()=>{};
    const cur=await readDuanjuProject('w');
    cur.shots[0]!.finalVideo={path:'duanju/videos/other.mp4',uploadedAt:1};
    await writeFile(join(folder(),'project.json'), JSON.stringify({...cur,revision:cur.revision+1}));
  };
  const res=await post('merge/'+ep);
  expect(res.status).toBe(409);
  expect(res.body.error).toContain('素材已变化');
  expect((await readdir(join(folder(),'videos'))).sort()).toEqual(['other.mp4','shot.mp4']);
});

it('合成期间改了不在镜头 characterIds 里的角色（旁白 / 画外音）的音色：同样作废',async()=>{
  await saveShots([{index:1,file:'shot.mp4'}]);
  const before=await readDuanjuProject('w');
  expect(before.shots[0]!.characterIds).not.toContain('c-narrator'); // 前提：这个角色不在镜头的角色表里
  before.characters.push({...before.characters[0]!,id:'c-narrator',name:'旁白',voiceId:'narrator-old'});
  await writeFile(join(folder(),'project.json'), JSON.stringify(before));
  state.onEncode=async()=>{
    state.onEncode=async()=>{};
    const cur=await readDuanjuProject('w');
    // 配音是按「名字」在全部角色里找说话人的，所以这个角色的音色会进成片
    cur.characters.find(c=>c.id==='c-narrator')!.voiceId='narrator-new';
    await writeFile(join(folder(),'project.json'), JSON.stringify({...cur,revision:cur.revision+1}));
  };
  const res=await post('merge/'+ep);
  expect(res.status).toBe(409);
  expect(res.body.error).toContain('素材已变化');
});

it('合成期间只加了审片意见 / 只动了 revision：成片照常接收，revision 置为当前值 +1',async()=>{
  await saveShots([{index:1,file:'shot.mp4'}]);
  state.onEncode=async()=>{
    state.onEncode=async()=>{};
    const cur=await readDuanjuProject('w');
    cur.revision=5;
    cur.reviewNotes=[{id:'n1',status:'open',targetType:'episode',targetId:ep,timeSec:1,frameNo:1,text:'这里灯光太暗',createdAt:1,updatedAt:1}];
    cur.style='改成水墨'; // 与合成无关的顶层字段
    await writeFile(join(folder(),'project.json'), JSON.stringify(cur));
  };
  const res=await post('merge/'+ep);
  expect(res.status).toBe(200);
  const cur=await readDuanjuProject('w');
  expect(cur.episodes[0]!.mergedVideo!.path).toBe(res.body.path);
  expect(cur.revision).toBe(6);
  expect(cur.reviewNotes).toHaveLength(1);
  expect(cur.style).toBe('改成水墨');
  expect(await readFile(join(root,'works/w',res.body.path),'utf8')).toBe('成片');
});

it('视频实测时长偏离计划时，在配音前提示镜号和秒数',async()=>{
  await saveShots([{index:1,file:'shot.mp4',durationSec:8}]);
  const res=await post('merge/'+ep);
  expect(res.status).toBe(400);
  expect(res.body.error).toMatch(/S1.*5.00.*8/);
  expect(voice).not.toHaveBeenCalled();
});

it('角色名两端的空白不应让指定音色静默失效',async()=>{
  await saveShots([{index:1,file:'shot.mp4'}]);
  const cur=await readDuanjuProject('w');
  cur.characters[0]!.name=' 甲 ';
  await writeFile(join(folder(),'project.json'), JSON.stringify(cur));
  const res=await post('merge/'+ep);
  expect(res.body.ttsVoiced).toBe(2);
});

it('同名角色的音色无法唯一识别时终止，避免错配',async()=>{
  await saveShots([{index:1,file:'shot.mp4'}]);
  const cur=await readDuanjuProject('w');
  cur.characters.push({...cur.characters[0]!,id:'c',voiceId:'three'});
  await writeFile(join(folder(),'project.json'), JSON.stringify(cur));
  const res=await post('merge/'+ep);
  expect(res.status).toBe(400);
  expect(res.body.error).toContain('同名');
  expect(voice).not.toHaveBeenCalled();
});
