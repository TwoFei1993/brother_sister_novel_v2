/**
 * core 路由组（设计 §6）：鉴权 + 运行配置/密钥/自检/迁移
 *
 * 鉴权边界（默认拒绝，读者只显式放行）：
 * - /auth：login/register/logout 免登录；check/me 自带 authRequired
 * - GET /health：免鉴权（部署自检需在未登录时可访问）
 * - GET /config：登录即可（读者只回 ttsBaseUrl，见 config.ts）
 * - /config 其余方法、/secrets 全部方法、/migrate：仅作者
 * 本组挂在 app.ts 的 /api 读者白名单守卫之后；组内再按粒度收一次，两层各自独立成立。
 */
import { Router } from 'express';

import { authRequired, authRouter, requireAuthor } from '../../middleware/auth';
import { zodBody } from '../../middleware/validate';
import { configSchema, getConfig, putConfig } from './config';
import { migrateRouter } from './migrate';
import { healthHandler } from './health';
import { secretsRouter } from './secrets';

export const coreRouter = Router();

// ---- 鉴权（Task 3）----
coreRouter.use('/auth', authRouter);

// ---- 自检（Task 5，免鉴权）----
coreRouter.get('/health', healthHandler);

// ---- 运行配置（Task 5）：GET 登录即可；PUT 仅作者；其余方法仅作者且未实现（落 404）----
coreRouter.get('/config', authRequired, getConfig);
coreRouter.put('/config', requireAuthor, zodBody(configSchema), putConfig);
coreRouter.use('/config', requireAuthor);

// ---- LLM 密钥（Task 5）：仅作者（掩码与写入都不给读者）----
coreRouter.use('/secrets', requireAuthor, secretsRouter);

// ---- 旧站数据迁移（Task 31）：路由自带 /migrate 前缀与 requireAuthor ----
coreRouter.use(migrateRouter);
