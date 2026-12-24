# 项目记忆（给 Claude 看的速览）

「兄妹小说 V3」：酒馆式双模式小说 + 短剧的 AI 创作站。整体介绍与目录结构见 `v3/README.md`。
代码在 `v3/`（pnpm workspace）：`client`（React 19 + Vite + Tailwind 4；`client/src/engine/` 只是指向 shared 的转发壳）、`server`（Express，开发端口 3001）、`shared`（前后端共享的 TS 类型、zod schema 与提示词引擎 `shared/src/engine/`）。根目录的旧版 V2 站偶尔才同步，功能都做在 `v3/`。安卓 App 是 WebView 壳，网站更新即生效。

## 怎么跑（一律走 `v3/scripts/` 下的 .sh，不直接敲 pnpm / npm）

| 目的 | 命令 |
| --- | --- |
| 前后端一起起 | `bash v3/scripts/dev.sh` |
| 只起前端（后端 3001 已在跑） | `bash v3/scripts/dev-client.sh` |
| 三包类型检查 | `bash v3/scripts/typecheck.sh` |
| 单包测试（可带过滤串） | `bash v3/scripts/test-pkg.sh client\|server\|shared [过滤串…]` |
| 全量测试 | `bash v3/scripts/test.sh` |
| 发版门禁：类型检查 + 三包全量测试 | `bash v3/scripts/ci-verify.sh` |
| 生产构建 | `bash v3/scripts/build.sh` |
| 两端界面冒烟（构建产物 + 真实浏览器） | `bash v3/scripts/checks/ui.sh` |
| 只提交一部分文件前的隔离验证 | `bash v3/scripts/tools/isolated-verify.sh <路径>… [-- <client 过滤串…>]` |
| 看某本书最终发给模型的提示词 | `bash v3/scripts/probe-prompt.sh <workId> [关键词…]` |
| 本地生图引擎 | `comfy-start.sh` / `comfy-stop.sh` / `comfy-status.sh` |

一次性实验与验证脚本在 `scripts/experiments/`，开发辅助工具在 `scripts/tools/`；`scripts/` 顶层只放命令入口。

运行时数据在 `v3/data/`（不入库；`secrets.json` 里是密钥，不要打印），日志统一在 `v3/logs/`。

## 这里的规矩

- **常有多个会话同时改 `v3/`。** 动手前先看 `git status` 和 `git log`；提交只 `git add` 明确路径，不带别人的在途改动；不启动 / 不杀不是自己起的服务（后端 3001、引擎 8188）。
- **服务端请求体是严格校验的**（zod `strictObject`）：新增字段要同步改 `shared` 里的 schema，内部对象不要整个当请求体传。
- **校验 schema 统一放 `shared`**：只有 `server` 和 `shared` 依赖 zod，`client` 不依赖——前端要用校验规则就 import `@shared/…` 里导出的 schema，不要在 `client/src` 里写 `import { z } from 'zod'`（主工作区里也许能过，干净安装后 CI 会挂）。
- **主工作区全绿不代表「只提交其中一部分」后 CI 能过。** 工作区常混着别人未提交的改动；分批提交前用 `bash v3/scripts/tools/isolated-verify.sh <要提交的路径>…` 在「HEAD + 这些路径的当前内容」上验一遍，它会装依赖并跑类型检查与测试，不动主工作区。
- **发版有门禁，且推送后很快自动上线。** push 到 `main` 后 `docker-publish` 先跑 `scripts/ci-verify.sh`，不过就不构建、不发布；服务器约 10 分钟内自动拉取 `latest`。推送前先在本地跑一遍门禁。
- **仓库是公开的。** 服务器地址、密码、密钥、Token 一律不得写进任何入库文件——包括脚本的默认值、文档示例、测试夹具。需要凭据的脚本必须从参数或环境变量读，不设默认值。写进讨论稿的漏洞利用细节，在修复上线之前不要提交。
- **读者可达的接口要在 `server/src/middleware/reader-access.ts` 登记。** `/api` 是默认拒绝、显式放行读者；不登记就只有作者能访问。登记新接口时确认响应已裁剪（作品数据走 `routes/works/reader-view.ts` 的白名单视图），对读者开放的写接口还要按用户限流（`rateLimit('write')`，在 `app.ts` 装配）。
- **仓库根的 `酒馆代码/` 不入库**（第三方内容），依赖它的测试必须写成夹具缺失就跳过（`describe.skipIf(!fixturesAvailable)`），不能在收集阶段直接读文件——否则 CI 的干净检出上永远是红的。写新测试时只用入库的夹具。
- **`useWorkStore.upsertLocal` 是「找得到就替换、找不到就追加」。** 任何异步操作（润色、改名、生成、回滚、采纳候选）完成后再往 store 写消息，一律用 `useWorkStore.getState().upsertLocalFor(workId, message)`——它先确认 store 里还是这本书，不是就不写并返回 false。直接调 `upsertLocal` 的话，期间切了书，旧书的消息会被追加进新书的列表与上下文。`loadWork` 有请求序号守卫，新增的加载类方法照此办理。
- **部署在反向代理之后要设 `TRUST_PROXY=1`**（`docker-compose.prod.yml` 已设）；端口直连不要设。采信 `X-Forwarded-For` 的前提是请求确实经过可信代理，否则客户端可以伪造地址绕过限流。
- **结构探索用 `codegraph_explore`。** `code-review-graph` 的图谱是空的，它的查询一律返回「0 问题」，不可信。
- **数据模型优先强类型**；单文件不超过 300 行，每层目录不超过 8 个条目。
- **所有功能更新和修正都要同步到手机端**（`/m` 路由与 `mobile/` 下的界面）：桌面端与手机端是同一产品的两个入口，新增用户可见的功能（下拉、按钮、设置项）时两端必须都接；修 bug 时若只涉及一端，检查另一端是否有同类问题；验收标准包含「手机端可见/可用」。两端共用逻辑抽成共用组件（如 `features/bookshelf/NewWorkOptions.tsx`、`features/workbench/OutlineRunPanel.tsx`）。（同款问题已出现 5 次：手机端新建缺风格/形态下拉、手机端书架缺批量生成入口、预设文风选择最初只做桌面、手机端按大纲写缺章数弹层直接写满 12 章、原著资料联网搜索入口只做在桌面弹窗。）
- **本地引擎（ComfyUI）空闲时才能用来测试**——先确认队列是空的、别的会话没在用。花钱的云端调用不自动跑。
- 推送前确认待推内容自洽（混着别人未提交的改动时尤其要单独检出验证）；推送后确认 `docker-publish` 这个 workflow 成功，并向用户说明服务器是否已拉取。
- 正式文档写 `v3/docs/`，讨论稿与设计写根目录 `discuss/`，一律中文。

## 入门读物

- `v3/README.md`
- `v3/docs/短剧功能说明.md`、`v3/docs/短剧试验台与分集剧本说明.md`
- `discuss/` 下按日期命名的设计共识与实施计划
- 带日期的功能笔记（生成稳定性维护、长篇连载验收、全书剧情知识图谱、备份与恢复）在 `AGENTS.md` 的后半部分；那份文件的通用部分与本文件是同一份内容的两份副本，改一处要同步另一处。
