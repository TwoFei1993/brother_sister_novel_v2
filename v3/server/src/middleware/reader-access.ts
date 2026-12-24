/**
 * /api 读者可达白名单（P3.1 权限分级：默认拒绝，显式放行读者）
 *
 * 规则：请求属于「读者可达」→ next()（路由层自带 authRequired / 路由内分级 / 响应裁剪）；
 * 其余一律 requireAuthor。这张表是读者能碰到什么的唯一入口——
 * ★ 新增读者接口必须在这里登记，并同时确认响应已裁剪（作品数据见 routes/works/reader-view.ts）。★
 * 不登记 = 只有作者能访问。
 *
 * 读者侧页面实际用到的接口（grep v3/client/src 核对，2026-12-24）：
 *   - 登录/注册/登出/当前用户：pages/LoginPage.tsx、hooks/useLogout.ts、App.tsx、features/mobile/misc/MePage.tsx → /auth/*
 *   - 探活：features/settings/TtsPanel.tsx → GET /health
 *   - 运行配置里的 TTS 地址（听书）：App.tsx、hooks/useTts.ts、lib/tts/tts-player.ts → GET /config（只回 ttsBaseUrl）
 *   - 阅读书架：features/mobile/read/ReadShelf.tsx → GET /works（已按上架过滤）
 *   - 阅读页：features/mobile/read/Reader.tsx → GET /works/:id（读者视图）、GET /works/:id/messages（只回已上架章节）、
 *     GET|POST /works/:id/comments、DELETE /works/:id/comments/:cid（只能删自己的，路由内校验）
 *   - 听书合成：lib/tts/tts-player.ts → POST /tts/minimax
 *   - 留言板：api/community.ts → /community/*（路由内 authRequired；回复作者专属、删除限本人/作者）
 */
import type { RequestHandler } from 'express';

import { requireAuthor } from './auth';

type RuleMethod = 'GET' | 'POST' | 'DELETE' | 'GET|POST' | 'ANY';

interface ReaderRoute {
  method: RuleMethod;
  /** 匹配挂载在 /api 下、已去掉尾斜杠的路径 */
  test: RegExp;
  note: string;
}

const ID = '[^/]+';

export const READER_ROUTES: readonly ReaderRoute[] = [
  { method: 'ANY', test: /^\/auth(?:\/|$)/, note: '登录/注册/登出免登录；check/me 自带 authRequired' },
  { method: 'GET', test: /^\/health$/, note: '探活免鉴权' },
  { method: 'GET', test: /^\/config$/, note: '运行配置：读者只回 ttsBaseUrl（routes/core/config.ts）' },
  { method: 'ANY', test: /^\/community(?:\/|$)/, note: '留言板：路由内 authRequired + 作者/本人分级' },
  { method: 'ANY', test: /^\/tts(?:\/|$)/, note: '听书合成：路由内 authRequired，按用户限流' },
  { method: 'GET', test: /^\/works$/, note: '阅读书架：已按上架过滤' },
  { method: 'GET', test: new RegExp(`^/works/${ID}$`), note: '作品详情：未上架 404 + 读者视图白名单' },
  { method: 'GET', test: new RegExp(`^/works/${ID}/messages(?:/|$)`), note: '消息流：只回已上架章节' },
  { method: 'GET|POST', test: new RegExp(`^/works/${ID}/comments$`), note: '评论读写' },
  { method: 'DELETE', test: new RegExp(`^/works/${ID}/comments/${ID}$`), note: '删除评论：路由内校验归属（本人或作者）' },
];

/** 请求是否读者可达（白名单命中）。path 为去掉 /api 前缀的路径 */
export function isReaderReachable(method: string, path: string): boolean {
  // 与 Express「非严格路由」一致：/works/ 等价 /works
  const normalized = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  return READER_ROUTES.some((r) => r.test.test(normalized) && (r.method === 'ANY' || r.method.split('|').includes(method)));
}

/**
 * 读者可达的「写」请求：发评论、删自己的评论、留言板发帖与删除。
 * 这些入口对任何注册读者开放，且都落盘，按登录用户限流（装配见 app.ts）。
 */
export function isReaderWrite(method: string, path: string): boolean {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  const normalized = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  return new RegExp(`^/works/${ID}/comments(?:/[^/]+)?$`).test(normalized) || /^\/community(?:\/|$)/.test(normalized);
}

/** /api 守卫：读者可达则放行到路由层，否则作者专属 */
export const readerAccessGuard: RequestHandler = (req, res, next) => {
  if (isReaderReachable(req.method, req.path)) {
    next();
    return;
  }
  requireAuthor(req, res, next);
};
