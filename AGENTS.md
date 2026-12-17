# AGENTS.md — DSH 插件集合工作区说明

## 项目定位

**DeepSeek Harness 插件集合仓库**：`plugins/<id>/` 下每个目录是一个独立安装的插件包，一个仓库可以放多个插件。
装哪个装哪个——DSH 里每个插件是 Plugins 页面上的一张卡片，独立开关、卸载、升级、版本号。

当前插件：

| 插件 | 定位 |
|---|---|
| `handoff` | 会话交接：把整个会话后缀替换成一份可复核的交接单，先落盘备份再替换。 |
| `kinemesh` | 三维模型/动画资源的 AI 预览与分析（动析）：提取动画片段/骨骼/网格信息与单位体检、按视角截图（kinemesh_render）、会话内预览面板与「发送给 AI 分析」；同 core 另有 Skill+CLI 与 MCP 出口。 |
| `delete-guard` | 目录删除守卫：仅在完全权限（全文件权限且非 Auto 预设）下启用；只拦截 C 盘（用户临时目录除外）的目录删除；先 deny 并提示 AI 修复，执意执行时必须提交目录和理由申请审批，批准后本会话内该目录树放行；脚本侧为启发式扫描，沙箱兜底。 |
| `stock-push` | 股票推送：宿主持久订阅股票量化服务的 SSE，页面看实时推送与历史，Agent 读取推送状态、最近事件与历史记录。 |
| `teamagents` | 角色化多 Agent 群聊协作：普通任务组 / 流程任务组，Lead 派发任务给子代理成员，角色绑定 Agent preset。 |

已停用、保留作开发参考：`aiworkflow`（原「AI 工作流」）已从安装链路下架，源码在 `reference/aiworkflow/`，文档在 `docs/reference/aiworkflow/`。

面向 DSH 以外的 AI Agent 工具，只支持 **Skill** 和 **MCP** 两种形式。

必读文档：

- kinemesh 设计文档（M1–M5 已实施）：[docs/plugins/kinemesh/design.md](docs/plugins/kinemesh/design.md)
- 文档规则与插件索引：[docs/README.md](docs/README.md)
- 多插件仓库结构（已实施）：[docs/2026-10-30-multi-plugin-repo-design.md](docs/2026-10-30-multi-plugin-repo-design.md)
- 归档参考：aiworkflow 设计文档（已停用，仅供新工具开发参考）：[docs/reference/aiworkflow/design.md](docs/reference/aiworkflow/design.md)

## 目录结构

```
plugins/<id>/   # 一个插件 = 一个 npm 包；Host + Client 两半，构建成 index.js / client.js
  package.json  # dsh.bundle.patch + dsh.client；包名全局唯一
  cordis.patch.yml
  src/          # 插件源码：Host 入口、工具注册、Client 入口等按插件需要组织
  market.json   # 市场展示元数据（标题/描述/关键词）
shared/src/     # 公用层（依赖最底层）：DSL 类型、校验、快照、执行引擎、SQLite 表结构、只读查询。
                # 插件的 Host/Client 两半都从这里 import；这里**不得** import 任何 plugins/*
market/         # 插件市场索引（format 1，一个索引列全部插件）
scripts/        # 构建 / 检查 / 发布 / 索引 / 文档检查，全部按 plugins/* 循环
reference/      # 已停用代码的归档（aiworkflow），只作开发参考，不参与构建 / 发布 / 安装
tests/<id>/     # 与插件目录同名的 vitest（内存 node:sqlite），共用 tests/support/
docs/           # 跨插件正式文档（文档规则、仓库级设计）
docs/plugins/<id>/  # 每个插件一个文档目录：README.md（入口）+ design.md（架构）
docs/reference/ # 归档代码的参考文档（不参与 check:docs 的插件校验）
docs/dev/       # 开发临时文档：阶段验收后删除，结论回写正式文档
```

## 常用命令

```bash
npm run typecheck    # shared + 每个插件（提交前必过）
npm test             # vitest
npm run build        # 构建全部插件；`-- --only <id>` 只构建一个
npm run check:plugin # 重建并与暂存区比对，防止产物与源码脱节
npm run check:docs   # 文档目录 / README 链接 / 市场索引完整性
npm run check        # 上面四项串起来
npm run release:plugin [-- --only <id>]   # 构建 → 提交 → 刷新索引 → 提交索引 → 打印安装链接
```

可选：本机装了 CodeGraph 时，用 `codegraph status` / `codegraph query <符号>` / `codegraph callers <符号>`
查调用关系；索引在 `.codegraph/`（本地重建，已 gitignore），改动后用 `codegraph sync` 增量更新。

## 架构红线（不可绕过）

- **安装单位是插件包，不是仓库**：每个插件一条 spec（`git+…#<ref>&path:/plugins/<id>`），各自独立开关、卸载、版本；没有“一键装全部”。
- **依赖方向只能是 `plugins/*/` → `shared/`**：插件之间**不准互相 import**；共享逻辑放 `shared/src/`，构建时内联。
- **插件构建产物必须提交**：`plugins/<id>/index.js` 与 `client.js` 是别人从 GitHub 安装时直接取的产物，改完源码必须 `npm run build` 一起提交。
- **改代码必须 bump 版本**：每个插件独立 semver；`release:plugin` 会拒绝「内容变了、版本号没变」，否则市场索引里同一版本会对应多个 commit。
- **命名空间自带前缀**：bundle 包名全局唯一；loader row id、Host 路由前缀（如 `/kinemesh`）、Client slot / 面板 id 都要按插件加前缀，避免同 profile 多插件冲突。
- **文档与插件一一对应**：新增 `plugins/<id>/` 必须同时建 `docs/plugins/<id>/{README,design}.md`，并在根 README 与 `docs/README.md` 各加一行链接；`npm run check:docs` 会拦。
- **停用代码放 `reference/`**：停用插件时从 `plugins/`、`market/index.json`、根 README 插件表与 profile 依赖中移除，源码与文档分别迁入 `reference/<id>/`、`docs/reference/<id>/`；归档代码不再参与 build / market / release / install-profile。
- **DSH 以外的 AI Agent 工具只支持 Skill 和 MCP**：不要恢复独立服务、install / hook 宿主集成或其它 Agent 客户端深度适配。

### 归档参考（aiworkflow）

aiworkflow 已停用并从安装链路下架；代码在 `reference/aiworkflow/`，文档在 `docs/reference/aiworkflow/`。
其设计文档中的经验（SQLite 唯一事实源、逐步披露、报错三段式、快照执行等）仍可供新插件参考，
但不要把归档目录直接装回 profile。

## 编码约定

- TypeScript strict + ESM：相对导入**必须带 `.js` 扩展名**。
- 插件里只准引用 `@shared/*`、自身目录内的相对路径、`node:` 内建与**声明的构建期第三方依赖**（根 devDependencies 或插件 package.json 里声明、构建时内联进产物：React / React Flow / three.js 等，运行期零安装）；越界会被 `tests/<id>/layering.test.ts` 拦下。
- `shared/src/` 不得 import 任何 `plugins/*`；不要引入 HTTP 框架或原生 SQLite 绑定（`better-sqlite3` 等）。数据库访问只通过最小 `SqlDatabase` / `SqlWriter` 接口，Host 半用 `node:sqlite` 适配。
- `shared/src/index.ts` 只导出浏览器半也能用的纯逻辑；依赖 `node:fs` 的模块（`flows.ts`）走显式子路径 `@shared/flows.js`，不进 client bundle。`node:sqlite` 的适配在各插件 `src/sqlite.ts`（Host 半专用）。
- 测试按插件分组（`tests/<id>/`），共用 `tests/support/` 的内存 `node:sqlite` 库，不要退回 `better-sqlite3`。
- **构建/发布脚本只写 `scripts/`，插件目录里不放构建脚本；新增插件不改脚本分支逻辑**。约定产物按入口存在性构建：`src/viewer-page.ts` → `viewer.js`、`src/cli.ts` → `skill/cli/<id>.cjs`、`src/mcp-server.ts` → `mcp/<id>-mcp.js`（没有入口的插件不受影响），存在即随源码一起提交，`check:plugin` / 市场索引会校验。
- 阶段开发流程：实现 → 测试跑通 → 在阶段记录里勾选并 git commit。

## 已知注意点

- `docs/dev/` 是临时文档，生命周期结束整体删除；正式结论回写 `docs/plugins/<id>/` 或根目录正式文档。
- 页面优先与宿主同源（`dsh web` 或桌面版内置 Web 视图）；桌面壳用 `file://` 载入渲染器时，Client 用 `__DSH_TRANSPORT__.streamBaseUrl` 解析 Host 源，Host 的 CORS 头放行 null origin（见 `endpoint.ts` / `host.ts`）。
- 插件 Client 半只从宿主拿 `react` / `react-dom`；不要 `import 'react/jsx-runtime'`（历史参考见 `docs/reference/aiworkflow/editor.md`）。
- 本机 profile 的插件依赖是 `link:` 指向 `plugins/<id>`；目录迁移、停用或归档时必须同步改 `~/.dsh/profiles/<profile>/package.json` 并清理 node_modules 链接（或用 `plugin_manager` / `install-profile.ps1` 卸载）。

## 安装 / 卸载插件到 DSH profile

- **永远不要在 `~/.dsh/profiles/<profile>/` 里直接跑 `npm install` 或 `pnpm install`**：那会重解析整个依赖树，
  把 DSH 宿主自己管理的 `node_modules/@deepseek-ai/` 核心包（dsh-base、dsh-web-app 等）全部删掉，导致
  下次启动 51 个插件全 pending → 2 required 崩溃（2026-11-24 实际发生过）。
- 正确姿势是用 `plugin_manager` 工具的 `install_bundle`（target = 插件包的**绝对目录路径**），或让用户
  在 DSH 的 Plugins 页面手动安装。
- 本仓库提供安装脚本 **`scripts/install-profile.ps1`**，封装了正确的安装流程：
  ```powershell
  # 安装 / 更新指定插件到当前 profile（缺省 desktop）
  .\scripts\install-profile.ps1 -Plugin kinemesh
  # 安装全部插件
  .\scripts\install-profile.ps1 -All
  # 卸载指定插件
  .\scripts\install-profile.ps1 -Plugin kinemesh -Uninstall
  ```
