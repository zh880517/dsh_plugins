# TeamAgents（角色群组）

**把「一个复杂任务的普通会话」升级成「一个 IM 群聊」。**

预先定义**角色**（Agent 人格：身份描述 + 职责提示词 + 默认模型/强度）与**预分组**（角色阵容）；新建会话时
选一个分组，该会话即成为 TeamAgents 房间——主 Agent（Lead）就是这个会话本身，群成员是 Lead 派生出的
真实子代理会话。用户在原生输入框发任务（可 `@成员` 定向），Lead 拆解并派发；成员独立上下文干活、产出回群；
`@成员` 的消息只有被 @ 的角色处理。**核心价值：上下文隔离的团队协作，全部交互长在宿主既有 UI 上
（零新窗口、零自定义发送通路）。**

这是本仓库的第五个 DSH 插件，包目录 [`plugins/teamagents/`](../../../plugins/teamagents/)。
M1 已交付插件骨架与**角色/预分组配置页**；群聊房间与成员协作从 M2 起按里程碑推进（见下文路线表）。

---

## 安装

构建产物 `index.js`、`client.js` 已随仓库提交，安装时不需要 clone、不需要在本机构建。

**本机开发**（仓库根目录，装到缺省 desktop profile，`link:` 挂本地目录）：

```powershell
.\scripts\install-profile.ps1 -Plugin teamagents
```

**任意机器**：DSH 侧栏 **Plugins → Add plugin**，粘贴：

```
git+https://github.com/zh880517/dsh_plugins.git#main&path:/plugins/teamagents
```

- `#main` 跟随主分支；要固定版本就换成包含构建产物的 commit（`npm run release:plugin -- --only teamagents` 会打印）；
- `&path:/plugins/teamagents` 指定包在仓库子目录里；
- 装完重开 DSH，左侧导航出现「TeamAgents」图标，进入即配置页。

---

## 当前版本能做什么（M1：配置页）

- **独立配置页**（左侧导航「TeamAgents」图标 → 整页面板，页内左导航切两个视图）：
  - **角色**：卡片列表 + 新建/编辑/删除。字段：名称（必填，**禁空白字符**——@ 文本解析按空白切段，含空格的名字无法被 @）、
    身份描述、职责提示词、默认模型与推理强度（下拉来自 `GET /teamagents/models`，留空 = 跟随 Lead 当前路由）、
    头像色、排序、启用开关（卡片带启用/已停用徽标）。删除有确认（提示：仅影响此后开启的会话）。
  - **预分组**：名称 + 描述 + 成员编排（从角色库下拉添加、上移/下移排序）。
  - 删除角色自动从引用它的预分组中移除（接口返回受影响的分组数）。
- **Host REST**（与宿主同源的 `/teamagents` 前缀）：`GET /teamagents/state`（诊断）、`GET /teamagents/models`
  （模型/强度目录）、角色 CRUD（`/teamagents/roles`）、预分组 CRUD（`/teamagents/teams`）。
- 数据落 `~/.teamagents/teamagents.db`（`node:sqlite`，单连接 WAL，懒打开）。

M1 还没有任何会话内功能：房间开启、群聊页签、派发、@路由都在后续里程碑。

---

## 后续里程碑

| 里程碑 | 内容 |
|---|---|
| M2 | 新建会话入口选分组（enable/disable）+ Lead 章程/工具挂载 + 群聊页签条件注册 + 用户/Lead 消息投影 |
| M3 | dispatch 派发 + 成员子代理拉起 + 成员消息投影 + settlement + 成员栏与状态机 |
| M4 | @按钮 + pre-step @路由（解析/过滤/转投/幂等）+ 成员间 mention + interrupt |
| M5 | 打磨：@高亮、文件链接、快捷 @、UX review 修复 |
| M6 | 门禁全绿 + release + 本机安装验证 + 文档定稿 |

完整路线与出口标准见 [design.md](./design.md) §15。

---

## 设计思想（摘要）

1. **房间即会话** — TeamAgents 房间就是一个普通 DSH 会话（开启功能后）：工具调用、权限沙盒、上下文压缩、
   fork/恢复、原生输入框全部照旧；插件只增加页签、成员栏、@路由与群聊投影。
2. **会话日志是唯一事实源** — 群消息流是插件对多份会话日志的派生投影，SQLite 消息表是可重建的缓存。
3. **派发是引导，不是约束** — Lead 章程引导它按「群主」行事；原生 `subagent` / `send_message` 能力保留。
4. **@即路由，严格 IM 语义** — `@成员` → 只有该成员处理；`@Lead` 或无 @ → Lead 处理；`@所有人` → 全体成员。
5. **角色配置确定性注入** — 成员提示词、模型、强度由 Host 从角色快照直接组装，不经 Lead 转述。

完整架构、数据流、13 条评审决策记录（D1–D13）与已知局限见 [design.md](./design.md)。

---

## 数据与权限

- 数据目录 `~/.teamagents/`，数据库 `teamagents.db`；首次使用自动建库并跑迁移。测试用环境变量
  `TEAMAGENTS_HOME` 重定向到临时目录，不污染真实 home。
- Host 半只注册 `ctx.webServer` 的 `/teamagents` 前缀路由，与宿主同源；不另起端口、不要 token。
- Host 半依赖 DSH 的 `webServer` 服务（M1 仅此一项，M2 起追加 tools/agents/subagents），缺 `webServer` 的组合里不激活。

---

## 开发

```bash
npm run typecheck                 # shared + 所有插件
npm test                          # vitest（tests/teamagents/）
npm run build -- --only teamagents
npm run check                     # typecheck + test + check:plugin + check:docs
npm run release:plugin -- --only teamagents   # 构建 → 提交 → 刷新市场索引 → 打印安装链接
```

装到本机 profile 后，改 Host 半需要让条目重新加载（`plugin_manager` 先关再开）；改 Client 半需要重新
构建并重载条目——只有 `pnpm run dev:web` 在跑时才有无刷新热更。

---

## 文档

- 架构与关键决策：[design.md](./design.md)
- 仓库文档规则与插件索引：[docs/README.md](../../README.md)
- 根目录插件表：[README.md](../../../README.md)
- 插件源码与包内短版说明：[plugins/teamagents/README.md](../../../plugins/teamagents/README.md)
