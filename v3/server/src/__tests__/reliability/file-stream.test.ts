// R2：短剧产物文件流的错误监听——stat 之后文件消失 / 客户端中途断开，进程不崩、请求被结束、源流被销毁。
// node:fs 内建模块经 vi.mock 包装 createReadStream：missing=true 时把真实流指向不存在的同名 .gone 文件，
// 即「stat 成功、open 时 ENOENT」的时序；同时捕获流对象以断言 destroy。
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { get, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express, { type Express, type NextFunction, type Response } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { HttpError } from '../../middleware/validate';
import { serveDuanjuFile } from '../../routes/duanju/images';
import { wrap } from '../../routes/works/works';

type ReadStream = import('node:fs').ReadStream;

const state = vi.hoisted(() => ({
  missing: false,
  streams: [] as unknown[],
}));
vi.mock('node:fs', async (load) => {
  const actual = await load<typeof import('node:fs')>();
  return {
    ...actual,
    createReadStream: (p: import('node:fs').PathLike, opts?: { start?: number; end?: number }) => {
      const stream = actual.createReadStream(state.missing ? `${String(p)}.gone` : p, opts);
      state.streams.push(stream);
      return stream;
    },
  };
});

let root: string;
let app: Express;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'v3-file-stream-'));
  process.env.DATA_DIR = root;
  const dir = join(root, 'works', 'w1', 'duanju', 'images');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'a.png'), Buffer.alloc(512 * 1024, 1));
  await writeFile(join(dir, 'v.mp4'), Buffer.alloc(512 * 1024, 2));
  app = express();
  app.get('/works/:id/files/:name', wrap(serveDuanjuFile));
  // 与 app.ts 同语义：HttpError → 自带状态码
  app.use((err: unknown, _req: unknown, res: Response, _next: NextFunction) => {
    res.status(err instanceof HttpError ? err.status : 500).json({ error: err instanceof Error ? err.message : String(err) });
  });
  state.missing = false;
  state.streams = [];
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** 捕获未捕获异常：修复前流上的 error 无人监听会从这里冒出来 */
function trapUncaught(): { spy: ReturnType<typeof vi.fn>; stop: () => void } {
  const spy = vi.fn();
  process.on('uncaughtException', spy);
  return { spy, stop: () => { process.off('uncaughtException', spy); } };
}

it('全量下载：stat 之后文件消失 → 404 结束请求，进程不崩', async () => {
  state.missing = true;
  const trap = trapUncaught();
  try {
    // 还没写出字节，响应头实际未发出：走 next → 404「文件不存在」
    const res = await request(app).get('/works/w1/files/a.png').timeout({ deadline: 3000 });
    expect(res.status).toBe(404);
    // 预设的文件大小 Content-Length 已清掉：与实际 JSON 正文一致，不会让客户端多等 512KB
    expect(res.headers['content-length']).toBe(String(Buffer.byteLength(JSON.stringify({ error: '文件不存在' }))));
    await new Promise((r) => setImmediate(r));
    expect(trap.spy).not.toHaveBeenCalled();
  } finally {
    trap.stop();
  }
});

it('Range 分段：stat 之后文件消失 → 404 结束请求，进程不崩', async () => {
  state.missing = true;
  const trap = trapUncaught();
  try {
    const res = await request(app).get('/works/w1/files/v.mp4').set('Range', 'bytes=0-99').timeout({ deadline: 3000 });
    expect(res.status).toBe(404);
    await new Promise((r) => setImmediate(r));
    expect(trap.spy).not.toHaveBeenCalled();
  } finally {
    trap.stop();
  }
});

it('客户端中途断开时销毁源流，句柄不挂到 GC', async () => {
  const server = await new Promise<Server>((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  try {
    const { port } = server.address() as { port: number };
    await new Promise<void>((resolve, reject) => {
      get(`http://127.0.0.1:${port}/works/w1/files/a.png`, (res) => {
        res.once('data', () => { res.destroy(); resolve(); });
        res.on('error', () => undefined);
      }).on('error', reject);
    });
    await new Promise((r) => setTimeout(r, 50));
    const source = state.streams[0] as ReadStream;
    expect(source).toBeDefined();
    expect(source.destroyed).toBe(true);
  } finally {
    await new Promise<void>((ok) => server.close(() => ok()));
  }
});

it('正常文件照常 200 全量返回（回归：错误处理不影响正常路径）', async () => {
  const res = await request(app).get('/works/w1/files/a.png');
  expect(res.status).toBe(200);
  expect(res.headers['content-length']).toBe(String(512 * 1024));
  expect(res.body.length).toBe(512 * 1024);
  expect(EventEmitter.listenerCount(state.streams[0] as EventEmitter, 'error')).toBeGreaterThan(0);
});

/** 上面 beforeEach 把 v.mp4 放在 images 目录下（那几条用例要的都是「文件不存在」）；真要读视频得放到 videos 目录 */
async function putVideo(): Promise<void> {
  const dir = join(root, 'works', 'w1', 'duanju', 'videos');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'v.mp4'), Buffer.alloc(512 * 1024, 2));
}

it('正常的 Range：206，长度与 Content-Range 正确', async () => {
  await putVideo();
  const res = await request(app).get('/works/w1/files/v.mp4').set('Range', 'bytes=100-199');
  expect(res.status).toBe(206);
  expect(res.headers['content-range']).toBe(`bytes 100-199/${512 * 1024}`);
  expect(res.headers['content-length']).toBe('100');
  expect(res.body.length).toBe(100);
});

it('Range 起点越界 → 416，且不带 Content-Length', async () => {
  await putVideo();
  // 修复前 416 响应带着预设的文件大小：客户端按它等一个不存在的响应体，以连接中断收场
  const res = await request(app).get('/works/w1/files/v.mp4').set('Range', 'bytes=999999-').timeout({ deadline: 3000 });
  expect(res.status).toBe(416);
  expect(res.headers['content-range']).toBe(`bytes */${512 * 1024}`);
  expect(res.headers['content-length']).toBeUndefined();
});

it('Range 终点小于起点 → 当作没发 Range，200 全量', async () => {
  await putVideo();
  const res = await request(app).get('/works/w1/files/v.mp4').set('Range', 'bytes=100-50').timeout({ deadline: 3000 });
  expect(res.status).toBe(200);
  expect(res.body.length).toBe(512 * 1024);
});
