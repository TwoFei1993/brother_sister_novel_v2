# 兄妹小说 V3

酒馆式双模式小说 + 短剧的 AI 创作站。提示词引擎是纯函数，放在 `shared/`，客户端与服务端共用；服务端是 Express 薄代理（协议转换、密钥、JSON 文件存储）并同源托管 React 19 SPA。

## 目录结构

```
v3/
├─ client/    # React 19 + Vite + Tailwind 4 前端：桌面端 + 手机端（/m 路由）
├─ server/    # Node + Express + TS 服务端（开发端口 3001）
├─ shared/    # 前后端共享的 TS 类型、zod schema 与提示词引擎（@v3/shared）
├─ mobile/    # 安卓 WebView 壳（Capacitor）：只加载线上地址，网站更新即生效
├─ scripts/   # 全部启停 / 构建 / 测试 / 备份 / 部署脚本（bash）
├─ docs/      # 正式文档（部署指南、功能说明、运维）
├─ data/      # 运行时数据（不入库，仅 .gitkeep）
└─ logs/      # 日志输出（不入库，仅 .gitkeep）
```

## 快速开始

```bash
cd v3
bash scripts/dev.sh   # 首次运行会自动 pnpm install
```

- 前端：http://localhost:5173 （`/api` 已代理到 3001）
- 后端探活：http://localhost:3001/api/ping → `{"ok":true}`
- `Ctrl+C` 同时退出前后端。

## 常用命令

一律走 `scripts/` 下的 .sh，不直接敲 pnpm / npm。`package.json` 的 scripts 也都委托到这里。

| 目的 | 命令 |
| --- | --- |
| 前后端一起起 | `bash scripts/dev.sh` |
| 只起前端（后端 3001 已在跑） | `bash scripts/dev-client.sh` |
| 三包类型检查 | `bash scripts/typecheck.sh` |
| 单包测试（可带过滤串） | `bash scripts/test-pkg.sh client\|server\|shared [过滤串…]` |
| 全量测试 | `bash scripts/test.sh` |
| 发版门禁：类型检查 + 三包单测 | `bash scripts/ci-verify.sh` |
| 生产构建 | `bash scripts/build.sh` |
| 备份数据 | `bash scripts/backup.sh` |
| 本地生产验证（构建后启动） | `bash scripts/deploy.sh` |
| 看某本书最终发给模型的提示词 | `bash scripts/probe-prompt.sh <workId> [关键词…]` |
| 本地生图引擎 | `comfy-start.sh` / `comfy-stop.sh` / `comfy-status.sh` |

client 测试串行跑（`--no-file-parallelism`），全量约 5 分钟；只测个别文件时带过滤串。

## 发布流程

1. push 到 `main` 且改动涉及 `v3/**`；
2. CI 先跑发版门禁 `scripts/ci-verify.sh`（三包类型检查 + 三包单测），**不过就不构建、不发布**；
3. 通过后构建镜像并推到 `ghcr.io/twofei1993/brother_sister_novel_v2:latest`；
4. 服务器定时拉取 `latest` 自动更新（约 10 分钟内生效）。

因为推送后很快自动上线，推送前先在本地跑一遍 `bash scripts/ci-verify.sh`。

## 文档指引

- 部署与运维：`docs/部署指南.md`、`docs/运维/`
- 功能说明：`docs/短剧功能说明.md`、`docs/短剧试验台与分集剧本说明.md`
- 设计总纲与实施计划：`../docs/酒馆化改版设计.md`、`../docs/plans/`
- 讨论稿与评审记录：仓库根的 `../discuss/`
