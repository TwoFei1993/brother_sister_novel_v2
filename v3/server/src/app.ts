/**
 * Express 应用装配（工厂函数，supertest 与 main.ts 共用）
 *
 * 中间件顺序：安全头 → 请求日志 → JSON 解析(50mb) → 登录/注册限流 → 静态托管(存在时)
 * → 探活 → /api 读者白名单守卫（默认拒绝，见 middleware/reader-access.ts）→ API 路由组
 * → 404 → 统一错误处理（zod/HttpError→400，其余→500 人话）
 */
import { existsSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import multer from 'multer';
import { ZodError } from 'zod';

import { httpLogger, logger } from './middleware/logger';
import { isDiskFull, SPACE_ERROR } from './storage/media';
import { authRequired } from './middleware/auth';
import { isReaderWrite, readerAccessGuard } from './middleware/reader-access';
import { rateLimit } from './middleware/rate-limit';
import { trustProxySetting } from './middleware/trust-proxy';
import { HttpError, formatZodError } from './middleware/validate';
import { communityRouter } from './routes/community';
import { ttsRouter } from './routes/tts';
import { coreRouter } from './routes/core';
import { dataDir } from './routes/core/paths';
import { extractRouter } from './routes/extract';
import { libraryRouter } from './routes/library';
import { llmRouter } from './routes/llm';
import { worksRouter } from './routes/works';

// client 构建产物目录（scripts/build.sh 产出；开发期不存在则跳过托管）
const PUBLIC_DIR =
  process.env.PUBLIC_DIR ?? resolve(fileURLToPath(new URL('../public/', import.meta.url)));

/** 404 兜底：API 与静态资源都未命中 */
function notFound(_req: Request, res: Response): void {
  res.status(404).json({ error: '接口不存在' });
}

/** 统一错误处理：zod/HttpError → 400 人话；坏 JSON → 400；未知 → 500（细节进日志） */
function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (isDiskFull(err) || (err instanceof HttpError && err.status === 507)) {
    logger.warn({ err }, '存储空间不足');
    res.status(507).json({ error: SPACE_ERROR });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({ error: `请求不合法：${formatZodError(err)}` });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err instanceof SyntaxError && (err as { status?: number }).status === 400) {
    res.status(400).json({ error: '请求体不是合法 JSON' });
    return;
  }
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: '文件超过大小限制' }); // 上传超限是客户端问题，非 500（review #8）
    return;
  }
  logger.error({ err }, '未处理异常');
  res.status(500).json({ error: '服务器内部错误，请查看服务端日志' });
}

/** /data-assets 只放行位图：角色卡 <id>.json 与头像同目录，里面有完整私有提示词；svg 可带脚本也不放行 */
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif)$/i;

export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  // 是否信任反代带来的 X-Forwarded-*：由 TRUST_PROXY 决定，默认不信任（容器端口直连是当前的生产形态）。
  // 无条件信任时，客户端伪造 X-Forwarded-For 就能绕过限流或把别人锁在门外；理由与取值见 trust-proxy.ts
  app.set('trust proxy', trustProxySetting());
  // 低风险安全头（不加 CSP：站内有内联样式、blob 与 data 资源，CSP 会搞坏功能）
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(httpLogger);
  // 登录/注册限流（按 IP；阈值与开关见 middleware/rate-limit.ts），须在所有 /api 路由之前
  app.use('/api/auth/login', rateLimit('login'));
  app.use('/api/auth/register', rateLimit('register'));
  // 探活免登录：每次都会做一次写盘探针，限流免得被刷
  app.use('/api/health', rateLimit('health'));
  // 读者可达的写请求（发评论、留言板）按登录用户限流，挂在读者白名单守卫之后
  const readerWriteLimiter = rateLimit('write');
  app.use(express.json({ limit: '50mb' }));

  // API 响应禁缓存（反馈：改了配音/上架后阅读页拿到旧数据——APK WebView 会缓存无缓存头的 GET）。
  // /data-assets 头像与静态产物不在 /api 前缀内，不受影响。
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // 角色卡头像静态托管（CardEditor 直接以 /data-assets/<id>.png 引用，无需 API 鉴权）。
  // DATA_DIR 每请求实时读 env（与 libraryDir/dataDir 同约定，测试注入即生效）；
  // handler 按目录惰性缓存，env 变更时重建一次，避免每请求新建 static 实例。
  let avatarStatic: ReturnType<typeof express.static> | null = null;
  let avatarDir = '';
  app.use('/data-assets', (req, res, next) => {
    if (!IMAGE_EXT_RE.test(req.path)) {
      next(); // 非位图：不进 static（最终 404）
      return;
    }
    // 历史兼容：PNG 角色卡导入曾把 avatar 登记成 /data-assets/characters/<id>.png（多一层目录），
    // 而底图实际就在 characters/ 根下——去掉这层前缀，存量数据不用迁移也能显示出头像
    if (req.path.startsWith('/characters/')) req.url = req.url.replace(/^\/characters\//, '/');
    const dir = resolve(dataDir(), 'characters');
    if (dir !== avatarDir || avatarStatic === null) {
      avatarDir = dir;
      avatarStatic = express.static(dir);
    }
    avatarStatic(req, res, next);
  });

  // 静态托管前端构建产物（构建后存在才挂，开发期跳过避免干扰）。
  // index.html 设 no-cache：部署新版后浏览器立取最新入口（JS/CSS 自带 contenthash 长缓存不受影响），
  // 否则用户会因缓存旧入口「部署了却看不到新功能」。
  if (existsSync(PUBLIC_DIR)) {
    app.use(
      express.static(PUBLIC_DIR, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
  }

  // 探活（dev.sh 联动验证用，免鉴权）
  app.get('/api/ping', (_req, res) => {
    res.json({ ok: true });
  });

  // /api 读者白名单守卫（默认拒绝，显式放行读者；表与依据见 middleware/reader-access.ts）。
  // coreRouter 必须挂在其后：曾挂在守卫之前，读者可改 /config、/secrets、/migrate。
  app.use('/api', readerAccessGuard);
  app.use('/api', (req, res, next) => {
    if (isReaderWrite(req.method, req.path)) {
      readerWriteLimiter(req, res, next);
      return;
    }
    next();
  });
  app.use('/api', coreRouter); // 鉴权 / 探活 / 运行配置 / 密钥 / 旧站迁移（组内再按粒度收一次）
  app.use('/api', libraryRouter); // library/ 角色卡·世界书·预设·正则（+factions/copy/items/duanju-assets，作者专属）
  app.use('/api', worksRouter);   // works/ 作品 CRUD + 消息流（messages 子路由 Task 8）
  app.use('/api', llmRouter);     // llm/ 生成代理（SSE）+ 探活 + tokenize（Task 17，作者专属）
  app.use('/api/extract', extractRouter); // extract/ Word 文档文本提取（向导导入，作者专属）
  app.use('/api/community', communityRouter); // P3.2 留言板（登录即可读写，回复作者专属）
  // 听书合成：登录即可用，按登录用户限流（须先过登录态才能按 uid 计数；未登录仍是 401）。
  // 挂在这里而不是 tts 路由内，是为了让限流与登录/注册的限流集中在一处装配。
  app.use('/api/tts', authRequired, rateLimit('tts'));
  app.use('/api/tts', ttsRouter);
  // ---- 后续任务预留挂载位 ----

  // SPA 历史回退：非 API/静态资源且无扩展名的 GET → index.html（react-router 深链接/刷新；
  // 生产构建存在才挂，开发期 Vite dev 自带回退）。带扩展名的资源缺失仍走 404。
  if (existsSync(PUBLIC_DIR)) {
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/data-assets') || extname(req.path)) {
        next();
        return;
      }
      res.sendFile(resolve(PUBLIC_DIR, 'index.html'));
    });
  }

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
