/**
 * 用户账号服务（安卓 app Phase3 P3.1）：单一作者 + 多读者
 *
 * 存储：data/users.jsonl（一行一用户，密码存 salt+scrypt 哈希，绝不回传）。
 * 种子策略（旧部署无缝升级）：作者凭证与 ACCESS_PASSWORD 对齐
 * （固定 username='author'、id='author'，密码=ACCESS_PASSWORD）——旧单密码登录习惯
 * （只输密码不输用户名）只匹配作者账号，读者密码不能借此冒充。
 * 并发：种子写入与读者注册的「查重+追加」都在同一把锁（USERS_LOCK）内串行，
 * 避免「并发注册同名都查到不存在」「注册追加与种子整文件重写互相覆盖」。
 * 性能：scrypt 走异步（不阻塞事件循环）；每个数据目录在同密码下进程内只真正对齐一次。
 */
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { appendLine, readAll, rewriteAll } from '../storage/jsonl';
import { withWorkLock } from '../middleware/writer';

/** 异步 scrypt（libuv 线程池，不阻塞事件循环）；显式标注返回类型，避免 promisify 对重载函数推断失败 */
const scrypt = promisify(scryptCallback) as (password: string, salt: string, keylen: number) => Promise<Buffer>;

export interface StoredUser {
  id: string;
  username: string;
  displayName?: string;
  role: 'author' | 'reader';
  salt: string;
  hash: string;
  createdAt: number;
}

/** 用户公开形状（去凭证） */
export type PublicUser = Pick<StoredUser, 'id' | 'username' | 'role'> & { displayName?: string };

export function publicOf(u: StoredUser): PublicUser {
  return { id: u.id, username: u.username, displayName: u.displayName, role: u.role };
}

const AUTHOR_ID = 'author';
const AUTHOR_USERNAME = 'author';
const AUTHOR_DISPLAY_NAME = '作者';
/** users.jsonl 的写锁 key（种子与注册共用；与作品 id 空间不冲突） */
const USERS_LOCK = 'users';
/** 已对齐缓存条目上限：超出淘汰最久未命中的数据目录 */
const ALIGNED_MAX = 16;

function usersFile(dataDir: string): string {
  return join(dataDir, 'users.jsonl');
}

async function hashPassword(password: string, salt: string): Promise<string> {
  return (await scrypt(password, salt, 32)).toString('hex');
}

async function verifyPassword(password: string, u: StoredUser): Promise<boolean> {
  const actual = Buffer.from(await hashPassword(password, u.salt));
  const expected = Buffer.from(u.hash);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** 「已对齐」缓存：dataDir → 对齐时的凭据指纹（ACCESS_PASSWORD + 账号文件的 mtime 与大小）。
 *  命中即跳过读盘与哈希；密码变更、账号文件有任何增删改（新读者注册、被覆盖、被换掉）都会失效 */
export interface AlignmentGuard {
  isAligned(dataDir: string, password: string): boolean;
  mark(dataDir: string, password: string): void;
  readonly size: number;
}

export function createAlignmentGuard(maxEntries = ALIGNED_MAX): AlignmentGuard {
  const map = new Map<string, string>();
  return {
    isAligned(dataDir, password) {
      if (map.get(dataDir) !== password) return false;
      // 命中刷新为最近使用（Map 保持插入序，淘汰时删最旧的）
      map.delete(dataDir);
      map.set(dataDir, password);
      return true;
    },
    mark(dataDir, password) {
      if (map.size >= maxEntries && !map.has(dataDir)) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
      }
      map.set(dataDir, password);
    },
    get size() {
      return map.size;
    },
  };
}

const aligned = createAlignmentGuard();

/** 账号文件的「指纹」：修改时间 + 大小。任何增删改都会让它变化 */
function fileStamp(file: string): string {
  const info = statSync(file);
  return `${info.mtimeMs}:${info.size}`;
}

/** 对齐凭据的指纹：密码 + 账号文件当下的样子。「已对齐」缓存按它比对 */
function alignmentKey(password: string, file: string): string {
  return `${password}\n${fileStamp(file)}`;
}

/** 已对齐且账号文件自那以后没变过才算数。只看「密码一样」不够：数据目录被清空或换入（恢复备份、迁移）、
 *  账号文件被别的程序原地覆盖，都会让登录一直 401 或沿着错误的状态走，直到重启才重新对齐 */
function alignedOnDisk(dataDir: string, password: string): boolean {
  const file = usersFile(dataDir);
  if (!existsSync(file)) return false;
  return aligned.isAligned(dataDir, alignmentKey(password, file));
}

/**
 * 启动种子（幂等）：确保作者账号存在且密码与 ACCESS_PASSWORD 对齐；env 未配则跳过。
 * 每次登录都会调用：同目录同密码且账号文件自上次对齐后没变过时命中缓存直接返回；密码轮换、
 * 账号文件丢失或被改动（含新读者注册）后，下一次登录会重新读盘核对——作者账号仍然对得上就只刷新缓存，
 * 对不上（或不存在）才重算哈希并写回。
 */
export async function seedAuthor(dataDir: string): Promise<void> {
  const password = process.env.ACCESS_PASSWORD;
  if (!password) return;
  if (alignedOnDisk(dataDir, password)) return;
  await withWorkLock(USERS_LOCK, async () => {
    if (alignedOnDisk(dataDir, password)) return; // 锁内二次确认：并发登录只对齐一次
    const file = usersFile(dataDir);
    const all = await readAll<StoredUser>(file);
    const existing = all.find((u) => u.id === AUTHOR_ID);
    if (existing && (await verifyPassword(password, existing))) {
      aligned.mark(dataDir, alignmentKey(password, file));
      return;
    }
    const salt = randomBytes(16).toString('hex');
    const seeded: StoredUser = {
      id: AUTHOR_ID,
      username: AUTHOR_USERNAME,
      displayName: '作者',
      role: 'author',
      salt,
      hash: await hashPassword(password, salt),
      createdAt: existing?.createdAt ?? Date.now(),
    };
    const next = existing ? all.map((u) => (u.id === AUTHOR_ID ? seeded : u)) : [...all, seeded];
    await rewriteAll(file, next);
    aligned.mark(dataDir, alignmentKey(password, file));
  });
}

/**
 * 登录校验：username 给定精确匹配；缺省只验作者账号（旧单密码习惯），
 * 不再对每个读者账号逐个算 scrypt（账号越多登录越慢，且读者密码会以读者身份登上）。
 */
export async function verifyLogin(dataDir: string, password: string, username?: string): Promise<StoredUser | null> {
  const all = await readAll<StoredUser>(usersFile(dataDir));
  const candidates = username ? all.filter((u) => u.username === username) : all.filter((u) => u.role === 'author');
  for (const u of candidates) {
    if (await verifyPassword(password, u)) return u;
  }
  return null;
}

/** 按 id 查公开用户（/auth/me、评论署名用）；不存在返回 null */
export async function findUserById(dataDir: string, uid: string): Promise<PublicUser | null> {
  const all = await readAll<StoredUser>(usersFile(dataDir));
  const u = all.find((x) => x.id === uid);
  return u ? publicOf(u) : null;
}

export type RegisterResult = { ok: true; user: StoredUser } | { ok: false; error: string };

/** 读者注册：username 唯一；role 恒为 reader（作者账号仅种子通道）。查重与追加在同一把锁内 */
export async function registerReader(
  dataDir: string,
  username: string,
  password: string,
  displayName?: string,
): Promise<RegisterResult> {
  const file = usersFile(dataDir);
  return withWorkLock(USERS_LOCK, async (): Promise<RegisterResult> => {
    const all = await readAll<StoredUser>(file);
    if (all.some((u) => u.username === username)) {
      return { ok: false, error: '用户名已被占用' };
    }
    // 作者的用户名与昵称不让读者占用：否则任何人都能以「作者」的名义在评论区发言
    if (username.toLowerCase() === AUTHOR_USERNAME) return { ok: false, error: '该用户名不能使用' };
    if (displayName?.trim() === AUTHOR_DISPLAY_NAME) return { ok: false, error: '该昵称不能使用' };
    const salt = randomBytes(16).toString('hex');
    const user: StoredUser = {
      id: randomBytes(8).toString('hex'),
      username,
      displayName: displayName?.trim() || username,
      role: 'reader',
      salt,
      hash: await hashPassword(password, salt),
      createdAt: Date.now(),
    };
    await appendLine(file, user);
    return { ok: true, user };
  });
}
