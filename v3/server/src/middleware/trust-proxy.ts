/**
 * 是否信任反向代理带来的 X-Forwarded-*（决定 req.ip 与 req.secure 的取值）。
 *
 * 默认不信任。当前生产是容器端口直连，无条件「信任一跳」时任何客户端都能伪造 X-Forwarded-For：
 * 每次请求换一个「IP」就绕过了登录 / 注册限流，或者冒充作者的地址把作者锁在门外。
 *
 * 部署在 caddy / nginx 之后时设 TRUST_PROXY=1（信任一跳）；经 CDN 或多跳代理时填可信网段，
 * 写法与 Express 一致，如 TRUST_PROXY=loopback 或 TRUST_PROXY=10.0.0.0/8,172.16.0.0/12。
 * 填 true 也按「信任一跳」处理——Express 对 true 的含义是信任所有跳数，那等于不设防。
 */
export function trustProxySetting(): boolean | number | string {
  const raw = process.env.TRUST_PROXY?.trim();
  if (!raw) return false;
  if (raw === 'true') return 1;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}
