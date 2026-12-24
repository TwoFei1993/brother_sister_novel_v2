// R12：备份脚本 backup-cycle.sh 的锁被强杀 / 重启后残留——锁里有 pid，用 kill -0 判断持有者是否还活着：
// 活着就跳过，不活着就清掉旧锁重试一次。在沙箱目录里跑脚本副本（不碰真实 data/ 与 backups/）。
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';

const SCRIPT = join(process.cwd(), '..', 'scripts', 'backup-cycle.sh');
let sandbox: string;

function bash(code: string): { status: number | null; stdout: string } {
  const r = spawnSync('bash', ['-c', code], { encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout.trim() };
}

function runBackup(): { status: number | null; log: string } {
  const r = spawnSync('bash', ['scripts/backup-cycle.sh'], {
    cwd: sandbox,
    env: { ...process.env, BACKUP_DIR: 'backups/cycles', BACKUP_WEEK: '2026-W01' },
    encoding: 'utf8',
  });
  return { status: r.status, log: readFileSync(join(sandbox, 'logs', 'backup-cycle.log'), 'utf8') };
}

const lockDir = () => join(sandbox, 'backups', 'cycles', '.lock');
const backups = () => join(sandbox, 'backups', 'cycles', '2026-W01');

beforeAll(() => {
  sandbox = mkdtempSync(join(tmpdir(), 'v3-backup-lock-'));
  mkdirSync(join(sandbox, 'scripts'), { recursive: true });
  copyFileSync(SCRIPT, join(sandbox, 'scripts', 'backup-cycle.sh'));
  mkdirSync(join(sandbox, 'data', 'works', '测试书'), { recursive: true });
  writeFileSync(join(sandbox, 'data', 'works', '测试书', 'text.txt'), '样章');
});

afterAll(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

it('遗留锁（持有进程已不在）被清掉并照常备份，跑完锁目录释放', () => {
  // 一个已经退出的 bash 的 pid
  const dead = bash('echo $$').stdout;
  mkdirSync(lockDir(), { recursive: true });
  writeFileSync(join(lockDir(), 'pid'), dead);
  const r = runBackup();
  expect(r.status, r.log).toBe(0);
  expect(r.log).toContain('清理遗留锁');
  expect(existsSync(lockDir())).toBe(false);
  const parts = readdirSync(backups());
  const d = new Date(); // 文件名用本地日期（脚本 date +%Y%m%d）
  const today = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  expect(parts).toEqual([`000000-${today}`]);
  expect(existsSync(join(backups(), parts[0]!, 'archive.tar.gz'))).toBe(true);
}, 60_000);

it('锁的持有者还活着：跳过本次、锁保留；持有者退出后下一次照常拿到锁', async () => {
  rmSync(backups(), { recursive: true, force: true });
  const sleeper = spawn('bash', ['-c', 'echo $$ > live.pid; sleep 40'], { cwd: sandbox, stdio: 'ignore', detached: false });
  try {
    const pidFile = join(sandbox, 'live.pid');
    for (let i = 0; i < 100 && !existsSync(pidFile); i += 1) await new Promise((r) => setTimeout(r, 50));
    const live = readFileSync(pidFile, 'utf8').trim();
    mkdirSync(lockDir(), { recursive: true });
    writeFileSync(join(lockDir(), 'pid'), live);
    const r = runBackup();
    expect(r.status).toBe(1);
    expect(r.log).toContain('已有备份任务在跑');
    expect(existsSync(lockDir())).toBe(true);
    expect(existsSync(backups())).toBe(false);
    bash(`kill ${live} 2>/dev/null`);
    await new Promise((r) => setTimeout(r, 300));
  } finally {
    sleeper.kill();
  }
  const again = runBackup();
  expect(again.status, again.log).toBe(0);
  expect(again.log).toContain('清理遗留锁');
  expect(existsSync(lockDir())).toBe(false);
  expect(readdirSync(backups())).toHaveLength(1);
}, 60_000);
