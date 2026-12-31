# 项目记忆（给 Codex 看的速览）

> 通用部分（项目概况、命令、规矩）与 `CLAUDE.md` 是同一份内容的两份副本，改一处要同步另一处。带日期的功能笔记只写在本文件后半部分。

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

## 生成稳定性维护（2026-12-18）

- 备份、离线质量检查、浏览器和真实转码验收见 `v3/docs/运维/生成稳定性与离线验收.md`。先构建再跑 `v3/scripts/checks/ui.sh`。
- 小说同书互斥依赖单进程活动索引。不要启动多个后端共用数据目录。媒体使用 `storage/media.ts` 安全写入。
- 两端的批量生成共用 BatchGenerateDialog，手机入口在「创作 → 管理」。智谱文本和生图共用密钥，设置单通道使用 PATCH 保留其他通道。
- 小说与短剧严格复验见 `v3/docs/运维/小说与短剧交付复验.md`。旧项目副本编辑验证走 `bash v3/scripts/checks/compat.sh`。短剧自主定稿仅解锁编辑，正式合成需六卡与逐镜复核。
- 小说每个候选版本独立保存 review。服务端 `novel-gen/steps/review.ts` 统一完成判定，待核稿不计完成数。桌面和手机共享 ChapterReview 和 ChapterSelection。模型复核默认关闭，离线测试不得调用收费通道。
- 小说正文允许目标的 80% 至 140%（含边界），统一用 `v3/shared/src/hooks/chapter-length.ts` 计算。超限保稿，不自动追加收尾。润色前后长度差限制仍为 10%。

## 2026-12-23 创作与改编

- 两端共用 client/src/features/studio 下的快捷开书、任务与费用、章节范围改编、引用修复。上架或改编前需加载完整目录。自动拆解是可选计费操作。
- 章节记忆由服务端 novel-gen/steps/history.ts 核对版本前缀。对白窗口由 shared/src/duanju/dialog.ts 统一生成。历史资产不得按名字猜配，恢复脚本默认只读。
- 操作、测试及计量口径见 v3/docs/运维/创作与改编功能复验.md。模型评测默认离线，未经确认不运行 --online。

- 历史资产复查用 bash v3/scripts/checks/recovery/audit.sh --check。按原 ID 从已登记主机只读取回、恢复及比对见 v3/docs/运维/创作与改编功能复验.md。迁移不覆盖本地已有作品。

## 长篇创作与资料保护（2026-12-23）

- 操作与限制见 v3/docs/运维/长篇创作与资料保护.md。小说按章抽取需作者开启，默认每三章。重复正文由服务端复核，疑似重复、明确日期倒退与局部修订共用 QualityPanel。小说生成通过率只反映复核结果。
- 短剧按集号读取上集末镜，分镜工作台可手动修复角色与场景。禁止凭姓名猜改历史资料。
- dev.sh 随开发环境定期运行 backup-cycle.sh，默认存 v3/backups/cycles，周期内全量与增量一起保留，隔离还原验证走 checks/backup-compare.sh。作者回收站位于「任务与费用」，按原 ID 恢复，不覆盖。

## Paseo 协作核验（2026-12-23）

- 即使 list_profiles 为空，也要查 list_models 的 claude 列表。本机已实测 claude/glm-5.4[1M] 与 claude/glm-5.3-flash[1M]，只使用这两个型号。终端 MiniMax 环境与 Paseo 任务分别核验，不改全局配置。
- 本项目执行全局深度协作分工。复杂开发默认让 GLM-5.4 独立实现非视觉功能、接口或缺陷修复并自测，让 GLM-5.3-Flash 独立编写和运行回归测试并维护中文文档。Codex 负责核心设计、共享契约、所有视觉工作、差异审查、整合及桌面和手机验收。工作量参考 40% / 40% / 20%（Codex / 5.4 / Flash），按范围调整。
- 开发和测试任务在授权范围内开放读写及工具，按模块指定互斥文件和验收条件，不限制为短答。审查任务只读，禁止转委派。只用 v3/scripts/ 下的 .sh 运行验证，使用隔离数据和模拟上游。不得读取真实作品、密钥或私人日志，不调用收费创作接口，不启停他人服务，不自行提交、推送或部署。
- 首次使用或配置变更后先做隔离验证。大型任务报告列出各模型任务 ID、本轮输入和输出 Token、缓存读取、实际改动文件、执行的测试及结果、主控复核修正与风险。无法核实的项标为未知。脚本 bash v3/scripts/checks/glm-proof.sh 默认复查历史会话，新会话按 v3/docs/运维/GLM协作核验.md 传入对应 ID，核验由 Codex 执行。
- 十项复审核验见 v3/docs/运维/十大提升分模块复审.md。GLM 核验默认检查正式复审的 5.4 短任务与 Flash 会话，长任务取消记录可按文档单独复查。
- 连写恢复回归用 bash v3/scripts/test-pkg.sh server memory-recovery。补读从最后有效快照后开始，最多 12 章、约 1.2 万字符，不另加模型调用。

## 2026-12-23 二十章连载验收

- 操作入口与限制见 v3/docs/运维/二十章连载验收.md。两端共用 MemorySection 与 workbench/serial，连载策略由 shared/src/manuscript 校验。按作品设置的模型只替换同通道模型 ID。
- 重建走作者专用 POST /api/works/:id/rebuild。空请求只预览，单章请求按 revision 和正文指纹写入，使用 activeIndex 同书互斥。严禁离线验收向真实通道发送正文。
- 20 章模拟回归用 bash v3/scripts/test-pkg.sh server serial-twenty book-rebuild serial-policy。排行仅统计记录来源的版本，显式采纳与自动选中分开，成本为估价。
- 章纲证据由 shared/src/manuscript/evidence.ts 同时供体检和严格连写使用，按行匹配并展示原文。重建预览返回 stamp，执行前和写入前均校验整书版本。本批调用上限包括补读，完成时 resume 为 0。
- 2026-12-24 人物关系与剧情因果的实现和测试在 shared/src/manuscript/story，桌面与手机共用 StoryEditor。匹配依据是作者提供的原文短语。

- 2026-12-24 对白按 writingPolicy.voices 分章生效。全书体检共用 story/pace 与 editing/impact。手改版本 revisedFrom 标记来源，后文修订走 messages/:mid/sync，锁内校验前后稿后另存。测试和限制见 v3/docs/运维/二十章连载验收.md。
- 2026-12-24 跨章事实在 shared/src/manuscript/continuity 中按章与行核对，audit 用于全书体检，linked 对比前后稿。人物时间点可填写身份、持有物、生死和未知秘密。联动候选共用 SyncPanel，保留作者核对。
## 2026-12-24 全书剧情知识图谱

- 规则见 v3/shared/src/manuscript/graph，别名按起止章解析，消息按章及同章登记顺序传播。因果按章号和精确短语接续，hintId 只关联原伏笔，不自动修改回收状态。
- 桌面与手机共用 MemorySection → PolicyEditor → GraphEditor。识别候选须作者确认。全书体检与严格连写共用 mindAudit。离线测试见 v3/docs/运维/全书剧情知识图谱.md。
新图谱检索与增量体检见 v3/shared/src/manuscript/graph/flow。graphBudget 默认 1500，仅限制图谱估算量。性能复验用 bash v3/scripts/test-pkg.sh shared graph-scale，内存紧张时用 BUILD_SERIAL=1 bash v3/scripts/build.sh。

- 2026-12-24 剧情知识候选由 writingPolicy.graphExtract 控制，默认关闭。生成与重建共用 steps/knowledge.ts，核验证据和合并见 shared/src/manuscript/extraction。两端共用 serial/graph/KnowledgeInbox，采纳走 graph-decision 校验版本。操作与离线复验见 v3/docs/运维/全书剧情知识图谱.md。

## 三十章与十集实测（2026-12-29）

- 小说到计划末章、短剧到目标末集时自动改用收束提示。短剧按原文改编时从场 1 起连续编号，8–12 场，每场有对白，800–1500 字。续写和局部重写沿用原格式。两端共用 pipeline/episodeGen.ts。
- MiniMax-M4 用 Claude 兼容协议，记忆抽取和重建用流式读取。明确的套餐用尽与暂时限流分开处理。世界书注入、快照有效性和知识候选采纳要分别验证，不能按 HTTP 200 判断。
- 本地隔离稿、章纲、报告与原始版本在 v3/logs/serial-live，不入库。离线重验用 bash v3/scripts/checks/serial-live/run.sh report，要求测试库、逐集稿与原稿齐全。preview 只验证完整三章组的切片。--online 需要用户授权，会调用真实接口。不要将公开仓库当作品备份。

## 2026-12-29 默认模型与标准章

- 桌面和手机共用设置 v6。小说正文、修订和短剧剧本默认 MiniMax-M3.1-Flash，小说语义初审与复审默认智谱 glm-5.3-flash。旧版 Claude 通道 M4 迁移为 Flash，显式关闭复核继续生效。短剧保留剧本规则校验。
- 标准小说、番茄连载与起点连载新书目标每章 4000 字。该目标按 3000–5000 字含边界验收，其他目标仍按 80%–140%。短篇与剧本按各自模板初始化。离线回归见 novel-defaults 与 novel-completion。

## 2026-12-30 分组生成与独立验收

- MiniMax-M3.1-Flash 与 M4 一样要求自适应思考，显式禁用会报 400。小说分段通过 draftBudget 按剩余篇幅预留输出，作者上限优先。
- 新稿目录为 v3/logs/serial-live/flash。分组测试稿使用独立章纲生成和人工校订，区别于网站连续生成。离线运行 bash v3/scripts/checks/serial-live/run.sh deliver 复核 30 章、10 集及逐集原文切片，保留原稿和分组复核记录。
- Coding Plan 只在官方支持的编程工具中独立复核合成测试样本。网站自动审核走标准 API。不得将套餐密钥写入项目或以编程工具充当网站后端。

## 网站自动修订与跨章复验

- 操作见 v3/docs/运维/网站连写与改编复验.md。小说复核使用原章节、版本和正文校验，严格模式最多两轮修订并复审。作者明确提供的字面订正按章生效。早期时刻原文引证只用于模型复核，避免因出现相同时间直接误判。
- 网站测试书在 v3/logs/serial-live/website-final，单独使用 MiniMax 审核，不修改站点默认值。离线模拟和成品复验分别走 bash v3/scripts/checks/serial-live/run.sh simulate 和 website-report。勿并发操作同一测试库，真实生成只在明确授权后运行。

## 自动审核误报与原稿保护

- 体检和生成共用 shared/src/continuity/draft.ts 的篇幅、段落与末句检查。全书体检只提示章号异常，不重排存储记录。语义复核和可核实引文的边界见 v3/docs/运维/网站连写与改编复验.md。离线复现使用合成样例，不向仓库写入历史作品或复核原文。

## 审核引文与离线回放

- shared/src/continuity/evidence.ts 对单处缺陷、事实冲突和重复分别核实。历史正文与设定分开，设定不能证明正文重复。审核请求的 scope 按意见填写，旧结果仍兼容。
- 已有 143 章记录仅在本地用 bash v3/scripts/checks/website/replay.sh 回放。日志和原文摘录禁止入库。缺少原文时不推断未命中的句子已恢复。

- 复核引文允许回填漏抄的引号与加粗标记，仅用于唯一、连续的长引文。跨章问题对照必须来自早期正文。不要把相似段落当作自动修订证据。

## 2026-12-31 生成修订与改编离线回归

- 真实样本只读检查走 `bash v3/scripts/checks/website/regression.sh`，报告另存至 v3/logs/生成修订离线回归.md。模拟流程走 `bash v3/scripts/checks/serial-live/run.sh simulate`。区别见 v3/docs/运维/网站连写与改编复验.md。
- 共享检查位于 shared/src/continuity/quality。修订需检查原始基稿，不得用修法代替对照证据。代词等疑点交给语义复核。短剧按原文改编的检查共用 pipeline/episodeGen.ts。

## 2026-12-31 全新长篇实测后续

- 人物状态的生成与引用共用 personStateLine，带生效章号的引文仅登记实际注入的行。章纲原句缺失对照时，只恢复明确引用且与本章逐字相符的一处引文。
- 超长稿的无效意见留在旧稿，独立的篇幅问题可以继续处理，候选须完整复审。首帧前空闲允许 MiniMax 写作同预算重试一次。回归用 novel-idle、novel-review-guard、continuity/quality 与 continuity/verdict。
