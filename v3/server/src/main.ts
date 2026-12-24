/**
 * 服务端启动入口：读环境变量 → 装配 app → 监听
 *
 * env：
 * - PORT            监听端口（默认 3001）
 * - ACCESS_PASSWORD 作者登录密码（必配；未配置时不自动创建 / 对齐作者账号——全新部署无法登录，
 *                  已有账号的部署仍可用原密码登录）
 * - DATA_DIR        数据目录（默认 ../data，相对 server/ 解析为绝对路径）
 * - AUTH_SECRET     token 密钥（可选；多实例部署需固定，单实例随机即可）
 */
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApp } from './app';
import { logger } from './middleware/logger';
import { sweepInterruptedTasks, scheduleArchive } from './routes/llm/taskIndex';
import { migrateMessageVersions } from './services/message-migrate';
import { sweepStaleTempFiles } from './storage/sweep';
import { installProcessGuards } from './startup/process-guards';

// 进程级兜底最先安装：之后的任何启动步骤失控都只落日志、不退出（取舍见 process-guards.ts）
installProcessGuards(logger);

// server/ 目录（main.ts 位于 src/ 下，上一级即 server/）
const SERVER_ROOT = fileURLToPath(new URL('..', import.meta.url));

const port = Number(process.env.PORT ?? 3001);
const dataDir = resolve(SERVER_ROOT, process.env.DATA_DIR ?? '../data');

if (!process.env.ACCESS_PASSWORD) {
  logger.warn('未设置 ACCESS_PASSWORD：不会创建或对齐作者账号，全新部署无法登录，请配置环境变量后重启');
}
mkdirSync(dataDir, { recursive: true });

// 存量 swipes → 结构化版本（幂等，无旧数据时零写回）；失败仅告警不阻断启动（读取路径宽松，可下次再迁）
migrateMessageVersions(dataDir)
  .catch((err) => logger.warn(`消息版本迁移失败（不影响启动，重启可重试）：${String(err)}`))
  .then(() => sweepInterruptedTasks())
  .then(n => {
    if (n > 0) logger.info(`已清扫重启滞留任务 ${n} 个（标记 failed，可重新提交）`);
  })
  .catch(err => logger.warn({ err }, '滞留任务清扫失败'))
  // 崩溃残留的临时文件（*.tmp / .upload-* / duanju-merge-*，只删超过 10 分钟的）
  .then(() => sweepStaleTempFiles({ dataDir, tmpDir: tmpdir() }))
  .then(removed => {
    if (removed.length > 0) logger.info(`已清理残留临时文件 ${removed.length} 个`);
  })
  .catch(err => logger.warn({ err }, '残留临时文件清扫失败'))
  .then(() => {
    // 先清扫再接受提交，否则重启窗口内的新任务会被误判为旧任务。
    scheduleArchive();
    const server = createApp().listen(port, () => {
      logger.info(`服务已启动 http://localhost:${port}（数据目录：${dataDir}）`);
    });
    // 监听失败（端口被占等）是 server 上的 error 事件：没人监听就成了未捕获异常，被进程兜底吞掉——
    // 进程活着却永不监听，Docker 也不会重启它。启动阶段失败必须退出，让容器编排拉起重试。
    server.on('error', (err) => {
      logger.error({ err, port }, '服务监听失败，进程退出');
      process.exit(1);
    });
  })
  .catch((err) => {
    logger.error({ err }, '服务启动失败，进程退出');
    process.exit(1);
  });
