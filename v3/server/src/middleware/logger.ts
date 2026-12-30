/**
 * 结构化日志：pino 落盘 + pino-http 请求日志
 *
 * 按天滚动采用轻量自轮转（不引 pino-roll：其日期只能作文件后缀，
 * 不满足 `server-YYYYMMDD.log` 命名）：自实现一层 Writable，
 * 每次写入前核对当天日期，跨天自动切换到新文件流，旧流 end() 收尾。
 *
 * 脱敏：自定义 req 序列化器只保留 method/url/remoteAddress——pino-http 默认会把请求头
 * （含 cookie 里的登录 token）整份写进日志；url 中敏感参数名（token/key/password…）打码。
 * 保留期：模块加载（=进程启动）时清理超过 LOG_RETENTION_DAYS 天的 server-*.log（默认 30；0=不清理）。
 */
import { createWriteStream, mkdirSync, type WriteStream } from 'node:fs';
import { readdir, unlink } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Writable } from 'node:stream';

import pino from 'pino';
import { pinoHttp } from 'pino-http';

// v3/logs/（workspace 根，与 data/ 同级；可用 LOG_DIR env 覆盖）。
// 每次写入时实时读 env（与 DATA_DIR 同约定：测试注入临时目录即生效）
const DEFAULT_LOG_DIR = resolve(fileURLToPath(new URL('../../../logs/', import.meta.url)));

function logDir(): string {
  return process.env.LOG_DIR ?? DEFAULT_LOG_DIR;
}

/** 当天日志文件绝对路径：server-YYYYMMDD.log */
function logFileFor(dir: string, date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return resolve(dir, `server-${y}${m}${d}.log`);
}

/** 按天切换文件流的 Writable：pino 每行 JSON 经此落盘（目录或日期任一变化都切流） */
function createDailyStream(): Writable {
  let current: WriteStream | null = null;
  let currentKey = '';
  const stream = new Writable({
    write(chunk, _enc, cb) {
      if (chunk.length === 0) return cb();
      const dir = logDir();
      const today = logFileFor(dir, new Date());
      const key = `${dir}\n${today}`;
      if (key !== currentKey || !current) {
        mkdirSync(dir, { recursive: true });
        current?.end();
        current = createWriteStream(today, { flags: 'a' });
        currentKey = key;
      }
      current.write(chunk, cb);
    },
    final(cb) {
      if (current) current.end(cb);
      else cb();
    },
  });
  // pino 在目标没有 flush 时会立即回调。空写入排在已有日志之后，不产生新文件。
  return Object.assign(stream, {
    flush(done?: (err?: Error | null) => void) {
      stream.write('', done);
    },
  });
}

/** 全局日志实例：级别可用 env LOG_LEVEL 覆盖（模块加载时读一次） */
export const logger = pino(
  { level: process.env.LOG_LEVEL ?? 'info', timestamp: pino.stdTimeFunctions.isoTime },
  createDailyStream(),
);

/** 敏感 query 参数名（不区分大小写）：命中则值打码 */
const SENSITIVE_KEY_RE = /(token|key|secret|passw(or)?d|signature|sig|auth|credential)/i;

/** url 脱敏：只动 query 部分，敏感参数名的值替换为 [REDACTED] */
export function redactUrl(url: string): string {
  const q = url.indexOf('?');
  if (q < 0) return url;
  const redacted = url
    .slice(q + 1)
    .replace(/([^=&]+)=([^&]*)/g, (pair, key: string) => (SENSITIVE_KEY_RE.test(key) ? `${key}=[REDACTED]` : pair));
  return `${url.slice(0, q + 1)}${redacted}`;
}

/** 请求序列化器：只保留 method/url/remoteAddress（请求头一律不落日志） */
export function reqSerializer(req: IncomingMessage & { remoteAddress?: string }): { method: string; url: string; remoteAddress: string | undefined } {
  return {
    method: req.method ?? '',
    url: redactUrl(req.url ?? ''),
    remoteAddress: req.remoteAddress,
  };
}

/** 响应序列化器：只保留状态码。默认序列化器会把响应头全部写进日志——
 *  登录 / 注册响应的 Set-Cookie 里就是 7 天有效的登录 token，只脱敏请求侧等于没脱。 */
export function resSerializer(res: { statusCode?: number; getHeaders?: () => unknown }): { statusCode: number | undefined } {
  return { statusCode: res.statusCode };
}

/** 请求日志中间件：/api/ping 探活不打日志（dev.sh 轮询噪音）；请求与响应都只记必要字段，头一律不落日志 */
export const httpLogger = pinoHttp({
  logger,
  autoLogging: {
    ignore: (req) => (req.url ?? '').startsWith('/api/ping'),
  },
  serializers: { req: reqSerializer, res: resSerializer },
});

const LOG_FILE_RE = /^server-(\d{4})(\d{2})(\d{2})\.log$/;

/** 保留天数：LOG_RETENTION_DAYS（非负整数；非法回退 30），0 表示不清理 */
export function logRetentionDays(): number {
  const n = Number(process.env.LOG_RETENTION_DAYS);
  return Number.isInteger(n) && n >= 0 ? n : 30;
}

/** 本地日期 → 天数序号（按日历日比较，免受夏令时误差影响） */
function dayNumber(d: Date): number {
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
}

/**
 * 清理 dir 下超过 retentionDays 天的 server-YYYYMMDD.log，返回删掉的文件名。
 * 只认「server-日期.log」命名：其他文件与无法解析的一律不动；目录不存在返回空；retention≤0 不清理。
 */
export async function cleanupOldLogs(dir: string, retentionDays: number): Promise<string[]> {
  if (!(retentionDays > 0)) return [];
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const today = dayNumber(new Date());
  const removed: string[] = [];
  for (const name of names) {
    const m = LOG_FILE_RE.exec(name);
    if (!m) continue;
    const ageDays = today - dayNumber(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (ageDays < retentionDays) continue;
    await unlink(join(dir, name)).catch(() => undefined); // 单个删除失败不中断其余
    removed.push(name);
  }
  return removed;
}

// 启动清理：异步、失败只告警，不阻断启动。
// 测试进程（NODE_ENV=test）跳过：单测会反复加载本模块，不该去动开发机上真实的日志目录。
if (process.env.NODE_ENV !== 'test') {
  void cleanupOldLogs(logDir(), logRetentionDays()).catch((err) => logger.warn({ err }, '日志保留期清理失败'));
}
