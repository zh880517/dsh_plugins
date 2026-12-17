# DSH 插件集合

DeepSeek Harness 插件集合：**每个插件是一个独立包，装哪个装哪个**。一个仓库可以放多个插件，
DSH 侧就是 Plugins 里的多张卡片，各自安装、开关、卸载、升级。

## 插件

| 插件 | 一句话 | 安装 | 文档 |
|---|---|---|---|
| handoff | 用一次摘要把整个会话后缀换成一份可复核的交接单 | `git+https://github.com/zh880517/dsh_plugins.git#main&path:/plugins/handoff` | [docs/plugins/handoff](docs/plugins/handoff/README.md) |
| kinemesh | 游戏三维模型/动画资源的 AI 预览与分析（动析）：动画片段/骨骼/网格信息、单位体检、按视角截图、动作分析与骨架识别、**独立 mesh 文件绑定**（动作不带 mesh 时按文件内容识别网格文件并按骨骼名绑定，含根朝向校正）、**独立预览页层级列表**（进程内记录、可删除）；三入口（侧边栏独立预览页 / `/kinemesh` 命令 / 会话页签），预览支持显示方式切换、root motion 锁定、轴参考 | `git+https://github.com/zh880517/dsh_plugins.git#main&path:/plugins/kinemesh` | [docs/plugins/kinemesh](docs/plugins/kinemesh/README.md) |
| delete-guard | 目录删除守卫：仅在完全权限（全文件权限且非自动审查预设）下启用；只拦截 C 盘（用户个人临时目录除外）的目录删除；每轮第一次先拒绝并提示 AI 修复（明令禁止绕过），修复后如仍坚持，可用 `request_directory_delete_approval` 带目录与理由申请审批，批准后本会话内该目录树直接放行；覆盖 pwsh 与脚本启发式扫描，真正兜底是 workspace-write 沙箱 | `git+https://github.com/zh880517/dsh_plugins.git#main&path:/plugins/delete-guard` | [docs/plugins/delete-guard](docs/plugins/delete-guard/README.md) |
| stock-push | 接收股票量化服务（node-server）的 AI 选股/持仓与卖出实时推送：宿主持久订阅 SSE，页面走同源增量路由看推送与历史，Agent 可查推送状态、最近事件与历史记录 | `git+https://github.com/zh880517/dsh_plugins.git#main&path:/plugins/stock-push` | [docs/plugins/stock-push](docs/plugins/stock-push/README.md) |
| teamagents | 角色化多 Agent 群聊协作：预定义角色与任务组，新建会话升级成 IM 群聊房间，Lead 派发任务给真实子代理成员。任务组二分（v1.14）：**普通任务组** = 角色阵容 + 团队约定，执行时 Lead 自由派发、无闸门；**流程任务组** = 一张流程图（手写画布编辑器：节点绑定角色、每节点恰一条默认出口、12 条校验、撤销/自动布局），节点内角色并行执行，出边 >1 时由 Lead 读提示词与成员产出后 `decide` 推进，回边不限次数，手动派发受节点闸门限制。房间顶部有**节点执行状态条**（八态 / 节点轨道 / 分支 chips / 结束折叠 / 坏图降级）。角色可绑定 DSH Agent preset 获得专属技能与工具集，8 个内置卡通人头像按角色颜色染色；`@成员` 定向路由、成员栏状态与停止/重置团队、成员间 @ 交接、文件链接与产物复制、会话临时目录；气泡正文渲染 Markdown（标题 / GFM 表格 / 列表 / 引用 / 分隔线）；AI 可管理配置（工具直接增删改角色与任务组）。v1.16 补流程可靠性：节点并发上限（默认 2）与排队、成员失败/对账失联暂停并给出原因、`flow_run retry` 只重派失败/未完成角色、开房快照/preset 预检 warning。v1.14 为破坏性重构：流水线 / 循环 / 一次性成员 / 会话策略 / rebuild 全部移除 | `git+https://github.com/zh880517/dsh_plugins.git#main&path:/plugins/teamagents` | [docs/plugins/teamagents](docs/plugins/teamagents/README.md) |

> 已停用但保留作开发参考：`aiworkflow`（AI 工作流）已从安装链路下架，源码在 [`reference/aiworkflow/`](reference/aiworkflow/README.md)，
> 文档在 [`docs/reference/aiworkflow/`](docs/reference/aiworkflow/README.md)。它不再出现在插件表、市场索引或安装脚本中。

## 安装

在 DSH 侧栏 **Plugins → Add plugin** 里粘一条 spec（也可以让 Agent 调 `plugin_manager` 的 `install_bundle`）：

```
git+<仓库地址>.git#<ref>&path:/plugins/<插件 id>
```

- `#<ref>`：分支名（如 `main`）或 40 位 commit；钉版本用包含构建产物的 commit。
- `&path:/plugins/<id>`：插件包在仓库里的目录。**一次安装只装一个插件**，装第二个再加一条 spec。
- 构建产物已提交，安装时不在本机构建；装完自动加入 profile 的 bundle 列表并启用，重开 DSH 生效。
- 升级 = Remove 后按新 commit 重装（DSH 目前没有原地升级）。

启用了插件市场（Discover）实验 bundle 后，也可以添加索引来源，在市场里逐个安装：

```
https://raw.githubusercontent.com/zh880517/dsh_plugins/main/market/index.json
```

### 第三方 Agent 工具装 Skill（交给 AI Agent 自己装）

kinemesh 的 Skill/CLI/MCP 也给 DSH 之外的 Agent（Claude Code / Codex / 其它）用，**一条说明文档即可让
对方的 AI 自己装**——把这条链接发给它并说「按这个装 kinemesh 技能」：

```
https://github.com/zh880517/dsh_plugins/blob/main/docs/plugins/kinemesh/install-skill.md
```

安装说明（含 Claude/Codex 全局技能目录、raw 下载命令、自检清单、升级卸载、常见问题）：
[docs/plugins/kinemesh/install-skill.md](docs/plugins/kinemesh/install-skill.md)。

## 仓库结构

```
plugins/<id>/        每个插件一个独立的 npm 包（Host + Client，构建成 index.js / client.js）
  package.json       dsh.bundle.patch 声明它是插件；dsh.client 声明浏览器半
  src/               源码
  index.js client.js 构建产物（要提交）
  market.json        市场展示元数据（标题/描述/关键词）
shared/src/          构建期内联层：DSL、校验、执行引擎、SQLite 表结构、只读查询
tests/<id>/          与插件目录同名的测试
market/index.json    一个索引列全部插件（format 1）
scripts/             构建 / 检查 / 发布 / 索引 / 文档检查，全部按 plugins/* 循环
reference/aiworkflow/ 已停用的 aiworkflow 源码（开发参考，不参与构建 / 发布 / 安装）
docs/plugins/<id>/   每个插件一个文档目录（入口 README.md + design.md）
docs/reference/      已停用代码的归档文档（不参与 check:docs 的插件校验）
docs/dev/            开发临时文档，验收后删除
```

依赖方向固定：`plugins/*/ → shared/`，插件之间不互相 import（有测试守着）。所有插件共用一份 `shared/`，
构建时各自内联，不做运行期跨包依赖。

## 开发

```bash
npm install
npm run typecheck        # shared + 每个插件
npm test                 # vitest
npm run build            # 构建全部插件；`-- --only <id>` 只构建一个
npm run check:plugin     # 重建并与暂存区比对，防止产物与源码脱节
npm run check:docs       # 每个插件必须有 docs/plugins/<id>/ 且 README 链接到它
npm run check            # typecheck + test + check:plugin + check:docs
npm run release:plugin   # 构建 → 提交 → 刷新市场索引 → 提交索引 → 打印安装链接
npm run release:plugin -- --only kinemesh
npm run release:plugin -- --dry-run    # 只看会做什么，不动 git 历史
```

新增一个插件：

1. 建 `plugins/<id>/`（复制现有插件的 package.json / cordis.patch.yml / tsconfig.json 与 src 骨架，改包名、row id 前缀、路由前缀）；
2. 建 `docs/plugins/<id>/README.md` 与 `design.md`；
3. 在本文的「插件」表加一行，在 `docs/README.md` 的插件索引加一行；
4. 跑 `npm run build -- --only <id>` 与 `npm run check:docs`；
5. 跑 `npm run release:plugin -- --only <id>` 生成索引条目。

> 为什么产物要提交：pnpm 11 默认拦下 git 依赖的 `prepare` 脚本，安装时会多一步「允许脚本并重试」；
> 把产物放进仓库就是零构建、零脚本。构建是确定性的（同源码两次构建哈希一致、不含机器路径/时间戳）。

## 文档

- 文档索引与规则：[docs/README.md](docs/README.md)
- 每个插件一个文档目录：`docs/plugins/<id>/`（入口 + 架构）；代码目录里的 README 只留短版并链到它。
- 归档参考：aiworkflow 设计文档（架构与关键流程图）：[docs/reference/aiworkflow/design.md](docs/reference/aiworkflow/design.md)
- 多插件改造方案（已实施）：[docs/2026-10-30-multi-plugin-repo-design.md](docs/2026-10-30-multi-plugin-repo-design.md)
