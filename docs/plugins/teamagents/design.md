# TeamAgents — 角色化多 Agent 群聊协作插件 · 设计文档

日期：2026-12-01（v2：按用户交互修订重写——房间=开启功能的普通会话；独立页面仅配置；群聊/成员列表/@按钮挂会话页槽位）
状态：已实施 M1–M28（**v1.14.0**：普通任务组 / 流程任务组二分 + 流程图编辑器 + 流程运行引擎 + 房间节点执行状态条 + 气泡 Markdown 渲染，§34 / §35；v1.14 起移除了开发流水线、循环与方案审阅门、分组级会话策略 / `lifecycle`、一次性任务成员与 `/rebuild`——见下方 ⚠ 说明）
适用范围：`plugins/teamagents/`
图示：关键流程用 Mermaid 内嵌（GitHub / VS Code 直接渲染）。

> 本文档已从 `docs/dev/` 评审稿迁入正式位置，随实现演进：里程碑落地后更新状态行与 §15 对应行。
> v1.0.0 定稿时已把实现期推翻/修正的设计假设回写（§5.2、§5.5、§7.1、§8.2、§8.3、§11、§17；新决策见 §18 D14–D24）。
> 「源码依据」标注的 `dsh-*` 路径均指本机 DSH 安装包 `…\app.asar\dsh\node_modules\@deepseek-ai\` 内的源文件。
>
> **⚠ v1.14.0 破坏性重构（M27 设计 / M28 实施）**：任务组分成**普通任务组 / 流程任务组**（§34），
> 并新增气泡 Markdown 渲染（§35）。**开发流水线**（§22）、**分组级成员会话策略 / `lifecycle`**
> （§19.1、§23、§31）、**房间流程循环与方案审阅门**（原 §33）、**`/rebuild`**、**一次性任务成员**、
> **`room_tasks` 任务板**、`teamagents_loop` / `teamagents_plan_approve` / `teamagents_pipeline_*`
> **自 v1.14 起全部移除，不留兼容层**（迁移 v13 直接删列/删表）。§1–§33 中凡涉及上述能力的段落
> **均为历史记录**，当前口径以 §34 / §35 与 [`flow-dev-plan.md`](./flow-dev-plan.md) §19 为准。

---

## 1. 定位

一个 **DeepSeek Harness（DSH）插件**：把「一个复杂任务的普通会话」升级成「一个 IM 群聊」。

- **角色（Role）**：用户预先定义的 Agent 人格——身份描述 + 职责提示词 + 默认模型/推理强度。设计、开发、评审、测试……角色即提示词。
- **任务组（Team）**：预先编好的角色阵容。
- **开启（Enable）**：在**新建会话**的入口选一个任务组，该会话即成为 TeamAgents 房间——主 Agent（Lead）就是这个会话本身，群成员是 Lead 派生出的**真实子代理会话**（宿主 `subagents` 服务、`spawn` provider）。
- 用户在**原生输入框**发任务（可 @成员 定向），Lead 拆解并派发；成员独立上下文干活、产出回群；**@成员** 的消息只有被 @的角色处理。

**核心价值：上下文隔离的团队协作，全部交互长在宿主既有 UI 上（零新窗口、零自定义发送通路）。**

UI 形态（五个挂点，全部宿主槽位）：

| 挂点 | 槽位 | 内容 |
|---|---|---|
| 独立页面（纯配置） | `sidebar.panellist` 图标 + `main` keyed 面板 | 角色管理、任务组管理 |
| 新建会话入口 | `conversation.hero.options`（新建会话行右侧选项区） | 「角色群组」选择按钮：选了分组才会话开启本功能 |
| 群聊页签 | `conversation.view`（会话页顶部页签，条件注册） | IM 群聊视图：各角色输出、@高亮、文件链接 |
| 成员列表 | 群聊页签内右侧栏 | 每个成员的状态（未激活 / 空闲中 / 工作中 / 已重置（还未激活） / 已结束 / 出错） |
| @按钮 | `conversation.composer.dock`（输入框下方条目区） | 弹成员列表，选一/多/所有人，插入 `@名 ` 到输入框 |

三点边界：

1. **插件不自建 Agent 运行时、不自建消息通路**。房间 = 真实 DSH 会话、成员 = 真实子代理、发送 = 原生 composer。插件做且只做三件事：**组装**（enable 时挂提示词+工具）、**路由**（@消息 pre-step 转投）、**投影**（多会话日志 → 群聊页签）。
2. 只支持 DSH。
3. 消息流是**派生投影**不是事实源（§2 原则 2）。

## 2. 设计原则

1. **房间即会话** — TeamAgents 房间就是一个普通 DSH 会话（开启功能后）。工具调用、权限沙盒、上下文压缩、fork/恢复、侧栏列表、原生输入框全部照旧；插件只增加页签、成员栏、@路由与群聊投影。普通会话与房间之间只差一个「是否 enable」。
2. **会话日志是唯一事实源** — 群消息流是插件对多份会话日志的**派生投影**，SQLite 消息表是缓存（Lead 会话可重放对齐补齐；成员会话离线事件不回补，P2）。
3. **派发是引导，不是约束** — Lead 章程引导它按「群主」行事；原生 `subagent`/`send_message` 能力保留（aiworkflow「引导视角」同哲学）。投影层对原生通路做兜底映射（§8.3），Lead 偶尔绕开专用工具时群聊视图不残缺。**流程任务组例外**（§40 / v1.15.3）：Lead 是房间会话的主 Agent 本身（不是额外角色），章程明确要求收到执行任务先 `teamagents_flow_run start`、运行中不绕开节点自己实现（仍属章程约束，不做运行时拦截）。
4. **@即路由，严格 IM 语义** — 消息里 `@成员` → 只有该成员处理；`@Lead` 或无 @ → Lead 处理；`@所有人` → 全体成员（不含 Lead）。手打的 @ 与按钮插入的 @ 同等路由（都靠文本解析）。
5. **角色配置确定性注入** — 成员的提示词、模型、强度由 Host 从角色快照直接组装进 `startActivation`，不经 Lead 转述。
6. **报错自愈** — 三段式（错在哪 + 正确姿势 + 当前状态）。
7. **降噪投影** — 工具调用、reasoning、settlement 通知不进群消息流；群里只有：用户发言、Lead 发言、成员发言、少量系统事件。
8. **成员间协作走「结构化 @」而非自由直连** — 原生 `send_message` 只允许父↔直接子；成员间交互由插件 Host 中转：`teamagents_mention` 工具 + 统一投递通道（§9.4）。任意同级自由消息（非 @ 形态）仍 P3。

## 3. 架构总览

插件分 Host / Client 两半，跑在 DSH 进程里：

| 半边 | 职责 |
|---|---|
| Host | `node:sqlite`（`~/.dsh/teamagents/teamagents.db`：角色/任务组/房间/消息缓存）；enable 服务（挂章程+工具）；@路由（pre-step 过滤+转投）；派发/投递服务；Lead/成员 Agent 工具；REST 路由 |
| Client | 配置页（角色/任务组管理）、新建会话的分组选择、群聊页签（IM 视图+成员栏）、@按钮（成员选择插入输入框） |

没有独立服务、端口、token 或 MCP 端点。Host 半只在 DSH 提供 `webServer`、`tools`、`agents`、`subagents` 服务时激活；数据目录 `~/.dsh/teamagents/`（`$DSH_HOME/teamagents`），测试用 `TEAMAGENTS_HOME` 重定向。

```mermaid
flowchart LR
  subgraph DSH["DeepSeek Harness 宿主"]
    COMPOSER["原生 composer / sessionController.prompt<br/>（唯一发送通路）"]
    LOOP["agents / AgentLoop<br/>agent/created · agent/pre-step<br/>agent.followup"]
    SUB["subagents 服务<br/>startActivation(spawn) · prompt<br/>interrupt · listDescendants"]
    SESS["Session 日志（唯一事实源）<br/>Lead 会话 + N 个成员子会话"]
    SLOTS["UI 插槽<br/>hero.options / conversation.view<br/>composer.dock / sidebar.panellist+main"]
  end

  subgraph PLUGIN["插件 @teamagents/dsh-plugin"]
    HOST["Host 半 index.js<br/>rooms.ts · route.ts(pre-step) · dispatch.ts<br/>project.ts · tools.ts · db.ts"]
    CLIENT["Client 半 client.js<br/>config 页 · 群聊页签 · 成员栏 · @按钮"]
  end

  DB[("SQLite teamagents.db<br/>roles/teams/rooms/<br/>room_members/room_messages")]

  COMPOSER -->|"用户消息（可含 @文本）"| LOOP
  LOOP -->|"agent/pre-step：@成员消息<br/>滤出 + 转投成员"| HOST
  HOST -->|"subagents.prompt / startActivation"| SUB
  HOST -->|"enable：挂章程 + when 工具"| LOOP
  LEAD["Lead（= 会话本身）"] -.->|"teamagents_* 工具"| HOST
  SUB --> SESS
  LOOP --> SESS
  HOST -->|"ctx.on('session/event')<br/>投影群消息"| SESS
  HOST --> DB
  SLOTS --> CLIENT
  CLIENT -->|"fetch 同源路由<br/>(配置/页签状态/消息轮询)"| HOST
```

三条边界：

- 进程内两个入口：**REST 路由**（Client 配置/状态/消息读取）与 **Lead 的 Agent 工具**；发送本身没有插件入口（原生 composer）。
- Client 半不碰数据库，只 `fetch('/teamagents/*')`。
- 群消息流是投影缓存；会话日志在宿主 SessionStore，删插件数据不影响会话本体。

### 身份模型

| 角色 | 身份来源 | 丢失风险 |
|---|---|---|
| 房间（= Lead 会话） | enable 时绑定的 `session-<uuid>`；**room 主键即 sessionId** | 无 |
| 成员实例 | `startActivation` 返回的 `childId`，存 `room_members.child_session_id` + 角色快照 | 低（子会话持久、catalog 进 Lead 会话日志；失效按需重拉 §5.4） |
| 用户 | 原生 composer 发送（`sessionController.prompt` → `followup`），`source: {kind:'user-rpc'|'user'}` | 无 |
| 工具调用身份 | `exec.agent` 即 live Agent（Lead 或成员，天然满足 exact-parent 校验） | 无 |

## 4. 概念与数据模型

### 4.1 角色 Role（同 v1）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | `role-<uuid>` |
| `name` | string | 群内显示名；**不得含空白字符**（@文本解析按空白切段，含空格的名字无法被 @；配置页校验） |
| `description` | string | 一句话身份描述（tooltip / 名册 / 子代理 `label`） |
| `prompt` | text | 职责提示词（角色章程） |
| `provider` / `model` / `reasoningEffort` | string? | 默认模型与强度；空 = 跟随 Lead 当前路由（子代理 options 合并语义，child-agent.ts:98-119） |
| `color` | string | 头像/气泡色（主题 token 索引；头像染色用它） |
| `avatar` | string | 内置卡通人头像 id（`short/long/bun/curly/cap/glasses/beard/headset`）；空串 = 按角色名稳定散列自动（§21.2，迁移 v6） |
| ~~`lifecycle`~~ | — | **已移除（M24 / D80，迁移 v11 删列）**：会话策略只在任务组里逐成员设置（§31） |
| `agentPreset` | string | 绑定的 Agent preset id（§20，D35）；空 = 继承 Lead 组合。preset 承载角色专属技能与工具集 |
| `sort` / `enabled` | number / bool | 排序与停用 |

### 4.2 任务组 Team（v1.14：普通 / 流程二分）

`teams(id, name, description, prompt, kind, graph)` + `team_members(team_id, role_id, sort)`。

- **`teams.kind`**（迁移 v13）：`'plain'` = 普通任务组（手选名册 + 团队约定）；`'flow'` = 流程任务组
  （`teams.graph` 存 `FlowGraph` JSON，成员由节点绑定角色去重推导、只读）。两种模式**不能互转**，
  复用只能复制（§34.2 / §34.9）。
- **`teams.graph`**：flow 组恒非空、plain 组恒 `''`；解析失败时读取路径把该组降级成 `plain`，
  但团队视图保留 `storedKind:'flow'` + `graphError`，修复只能 `update {kind:'flow', graph}`。
- **`team_members.lifecycle` 已删除**（迁移 v13）：会话策略只在**流程节点**上按角色声明
  `keepSession`（§34.4 `FlowNodeRole`）；普通任务组的成员会话全部复用。
- 主键 `(team_id, role_id)` 不变；enable 时对组内角色做快照（§4.3）。

### 4.3 房间 Room 与成员实例

| 表 | 关键列 |
|---|---|
| `rooms` | `id`（**= sessionId**）, `team_id?`, `team_name?`（快照）, `status: active\|archived`, `enabled_at`, `last_activity`, `scratch_dir?`（会话临时目录绝对路径，§19.2，迁移 v4）, `flow_graph`（flow 组开房快照，迁移 v13）, `flow_run`（流程运行态 JSON，`''` = 未开始，§34.5） |
| `room_members` | `room_id`, `role_id`, `snapshot`（json：name/description/prompt/provider/model/reasoningEffort/color/**agentPreset** **enable 时快照**；旧快照里残留的 `lifecycle` 只读忽略）, `child_session_id?`, `child_name?`（子代理 catalog 名 slug，§7.1）, `member_status: not_started\|running\|idle\|ended\|error\|reset`, `joined_at`, `last_active_at`, `dispatch_count` |
| `room_messages` | 见 §4.4 |

- **快照语义**：enable 即复制角色配置；此后角色库编辑不影响该房间（群内人格稳定）。房间内「同步最新角色配置」P2。
- **成员会话策略**（v1.14）：不再有 `lifecycle`/快照生效值；流程任务组由节点上的 `keepSession` 决定
  离开节点时保留还是重置（§34.4 / §34.5-5），普通任务组全程复用同一子会话。
- **锁定规则**：enable 后、**首条用户消息前**，用户可在新建会话入口改选/关闭群聊（重新快照）；首条用户消息后名册锁定。
- **归档**：跟随原生会话归档（侧栏列表语义天然一致）；插件不自建 archive API；`status` 仅作记录。孤儿房间清理（对应会话已删除）P2 扫尾。

`member_status` 状态机（v1.14 补持久化第六值 `reset`）：

```
not_started ──dispatch/@──▶ running ──subagent/end(completed)──▶ idle ──dispatch/@──▶ running
     │                        │                                              │
     │                        └──interrupt(aborted end)──▶ ended              └──interrupt──▶ ended
     ├──（房间归档）──▶ ended          error：拉起或执行失败（可重试→running）
     └──clearMemberSession（离开流程节点 keepSession=false / stop / reset_team）──▶ reset
```

**`reset`** = 会话已清（`child_session_id = NULL`）、下次派发重新拉起；成员栏显示「已重置（还未激活）」。
v1.14 之前的「一次性（task）成员的差异」随一次性成员一并移除（§19.1 保留为历史）。

**状态来源只有一个**：`subagent/start|end` 事件驱动（§8.2），另有**活性对账兜底**（M14 / D63 / §24.4）：插件重启后成员状态由 `subagents.listDescendants(roomId)` 自动校正——工具 `teamagents_reconcile` 手动触发 + `deliverToMember`/`dispatchToMember` 派发前自动触发；Lead 原生工具拉的「未编入名册子代理」只读行与收编仍留 P2（§17 局限 10/41）。

### 4.4 群消息（投影缓存，同 v1）

`room_messages(room_id, seq, kind: user|lead|member|system, author_role_id?, author_name, content, ts, source_session?, source_seq?, meta?)`；去重键 `(source_session, source_seq)`。`meta.to_role`（定向标记）、`meta.mentions`（@解析结果）、`meta.artifacts`（会话临时目录下的产物路径，§19.3）、`meta.task` 等。

## 5. 房间生命周期

### 5.1 开启（新建会话入口选分组）

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant HERO as 新建会话行（conversation.hero.options）
  participant H as Host 半 rooms.ts
  participant A as agents 服务
  participant DB as SQLite

  U->>HERO: 新建会话（宿主原生，空白会话已建、Agent 已 live）
  U->>HERO: 点「角色群组」→ 选任务组（或手选角色）
  HERO->>H: POST /teamagents/sessions/:id/enable { teamId | roleIds }
  H->>DB: 校验（会话无用户消息=仍空白、未开启过）；生成房间行（id=sessionId）+ room_members 快照
  H->>A: attachLeadScope(agent)：agent.ctx.systemPrompt.section（章程+名册）
  Note over H: 全局 agent/created 监听器负责 resume/重启后的重挂（同函数，§6.1）
  H->>DB: system 消息「群聊已开启，共 N 名成员」
  H-->>HERO: { ok, room } → 前端刷新：群聊页签出现、@按钮出现、hero 显示已选分组 chip
  Note over U: 首条用户消息发出前可改选/关闭群聊（disable → 删房间行 + dispose 章程）
```

- enable 的前置校验：目标会话存在、**尚无用户消息**（空白）、未开启。不满足 → 三段式自愈。
- 模型：Lead 用**原生会话模型菜单**选择（插件不管）；成员用角色快照配置（空则继承 Lead 当前路由）。
- cwd：跟随会话本身（原生）。

### 5.2 用户发言（原生 composer + @路由）

```
用户在原生输入框输入（可含 @文本，由 @按钮 插入或手打）→ 宿主原生发送
  sessionController.prompt → agent.followup(user message) → 进 Lead 会话日志与 inbox
→ Lead 的 agent/pre-step 瀑布监听（注册在 agent.ctx，§6.2）：
    1. 文本解析 @token（@名 / @所有人 / @Lead，按空白切段，成员名匹配 room_members）
    2. 对每个被 @成员执行投递（§9.2：未入群拉起 / 空闲注入 / 忙碌排队）
    3. 消息过滤：保留「@Lead 或无成员 @」的消息进本 step；纯成员 @ 的消息从 step 剔除
       （{...decision, messages: 保留列表}，官方同款改写姿势 model-selection.ts:157-173）
    4. 保留列表为空 → reject 该 step（Lead 本回合不跑模型调用）
→ 投影：保留给 Lead 的消息走宿主 user/message 事件投影（kind=user，meta.mentions=解析结果）；
   被剔除的纯成员 @ 消息由路由在剔除时自落 kind=user 投影行（§8.3 C1）
```

- `agent/pre-step` 是宿主官方的「拒绝 step / 改写进入 step 的消息」瀑布（Event 目录原文）；改写必须 spread 保留 `startsRequestSeries`（官方先例 `model-selection.ts:157-173`）。
- **不过滤**的消息类型：settlement 通知（`source.kind='subagent-settled'`）、成员→Lead 的 agent-message、无 @ 的普通用户消息——这些是 Lead 该处理的。
- 派发投递失败（拉起报错等）：**消息仍留在群聊投影**（C1 自落的 kind=user 行先于投递；被剔除消息本就不进会话日志），并落 system 错误消息；**不**回退给 Lead（保持隔离，用户看到错误可重试或 @Lead）。
- **已核实的宿主语义**（M4 实现前置核验；v1.0.0 定稿口径）：
  - `PreStepDecision = {kind:'reject'} | {kind:'enter'; messages: UserMessage[]; startsRequestSeries?: true}`（`dsh-agent/src/runtime-types.ts:138-146`）。改写进入 step 的正确姿势是 `{...decision, messages: 保留列表}`（spread 保 `startsRequestSeries`，官方先例 `model-selection.ts:157-173`）；**返回 `undefined` 非法**（loop 直接读 `decision.kind`）。
  - **被 claim 的消息 reject 后「既不丢弃也不再发 user/message」**（`agent/inbox/claimed` 文档 `runtime-types.ts:319-322`；`consumed-work.ts:36-38`）：同一 messageId 一次会话只进 pre-step 一次。Host 的 messageId 记忆因此是**防御性幂等**（512 条插入序淘汰，per-attach），不是正确性依赖。
  - **`agent.ctx` 的 pre-step 监听自动按会话过滤**（事件声明注明 scope-filtered，`runtime-types.ts:348-349`；scope admission 沿链向上继承），不必手动判 sessionId。
  - **handler 绝不抛错**：Cordis waterfall 对 listener 无 try/catch，抛错会 reject 整条 pre-step 链并记 `agent/error`（`cordis/src/events.ts:246-261`）——路由自身失败必须降级为「决策原样放行 + warn」（宁可 Lead 多看一条，不吞用户消息）。
  - **reject 判定口径**：终端 fallback 会在 `messages` 后追加运行时上下文段（`source.kind='runtime-context'`），所以「`messages` 为空」≠「用户消息全被剔除」。**剔除后 `kept` 里除 runtime-context 外还有任何消息就 enter**（同批 claim 的成员 settlement / agent-message 必须留给 Lead），只剩上下文段才 `{kind:'reject'}`。
  - **`payload.signal.aborted` 时零副作用**（已取消的 turn 不做拉起/落库；官方先例 `model-selection.ts:162`）。

### 5.3 Lead 派发（工具通路，同 v1）

Lead 章程引导它判断「自己答 / 派成员」；`teamagents_dispatch({role, task, context?})` → 未入群拉起（startActivation，parent=exec.agent）/ idle 复用（subagents.prompt）/ running 自愈拒绝 → 群里落 lead 定向气泡（meta.to_role）→ 工具即回执。成员完成 → 原生 settlement 通知 Lead 继续编排。

### 5.4 恢复（同 v1，绑定会话）

- Lead 不在线（宿主重启/休眠）：原生路径 resume（用户从侧栏打开会话即触发宿主 resume）→ `agent/created` → 插件监听重挂章程/工具。
- 成员子会话：`@`/派发时按需处理（`not_started`/`ended`/child 缺失 → 重拉新子会话，旧会话留历史）；`listDescendants` 名册对账已接线（M14 / D63，§24.4）。
- 插件重启后：重放对齐（v1 只对齐 Lead 会话，§8.3）。

### 5.5 上下文压缩（compact / clear）

- **重挂**：压缩/清空后宿主以 `SessionStartSource='compact'|'clear'` 重 announce → `agent/created` → 章程与 pre-step 监听按 §6.1 幂等重挂（工具走 `when` 每 step 解析，天然不受影响；系统提示词每次请求重新装配，不进日志，压缩不丢章程）。
- **投影不受损**：DSH 会话日志 **append-only**（fork/replay 从日志派生，practices.md 原则 1）；压缩不是删日志，而是**追加** `compaction/start|summary|end` 等事件并以 surface replace 操作标记旧区间（`surfaceOp: {op:'replace', startSeq, endSeq}`，dsh-session/src/types.ts:470-486）。已投影消息的 `(source_session, source_seq)` 去重键依然有效；重放对齐仍能读到原始事件。
- **投影规则**：`compaction/*` 事件与带 replace `surfaceOp` 的表面事件**不作为群消息**（跳过），另落一条 `system` 消息「Lead 上下文已压缩（群聊记录不受影响）」；成员子会话压缩同理（已进群的消息不动，成员自身上下文摘要是宿主原生行为）。
- **Lead 记忆补偿**：压缩后 Lead 对历史派发/成员结果的记忆被摘要——`teamagents_room_context`（群聊投影 = 比 Lead 上下文更持久的外部记忆）与 `teamagents_roster` 是恢复通道；章程明写「上下文被压缩后，先调 room_context 恢复现场再继续编排」。
- **已知行为（接受，不修）**：压缩摘要由宿主对整个表面生成，可能把 @成员 消息的转述卷进 Lead 摘要——@ 是注意力管理不是保密（同 aiworkflow「Agent 看得到全图是次要问题」哲学）；接受弱泄漏，换取宿主原生压缩零改动。
- **实现口径（已核并落地）**：压缩 system 消息的**触发点 = `compaction/end` 且 `data.error === undefined`**（压缩失败则上下文未变，不落提示）；**幂等键 = 该 `compaction/end` 事件自身的 `(session, seq)`**。`compaction/start|summary|prune` 纯跳过；真正的表面替换是紧随其后的**带 replace `surfaceOp`** 的事件（在 `user/message` 分派**之前**检查 `surfaceOp`，避免压缩摘要被误投影成用户消息）；成员子会话同口径（文案主体换成员名）。v1.14 起不再有「建议 rebuild 换新会话」的追加句（`/rebuild` 已随流水线退役）。

## 6. 主 Agent（Lead）组装

### 6.1 attachLeadScope（enable 即时挂载 + agent/created 兜底）

同一个函数两条触发路径：

```ts
function attachLeadScope(agent, room, deps): () => void {
  const router = createPreStepRouter(deps.route);  // route.ts：解析/投递/过滤/reject，绝不抛错（§5.2）
  const disposeSection = agent.ctx.effect(() =>
    agent.ctx.systemPrompt.section({
      name: 'teamagents:lead-charter',
      order: agent.ctx.systemPrompt.getSectionOrder('TEAM_POLICY'), // 宿主团队协作段位
      text: renderLeadCharter(room, room.members),
    }));
  const disposePreStep = agent.ctx.on('agent/pre-step', router); // agent-scope 过滤，只听本会话
  return () => { disposeSection(); disposePreStep(); };          // 同一 disposer 生命周期
}
```

- **enable 时**：`ctx.agents.get(sessionId)` 拿 live agent 直接挂载（新建会话的 Agent 必 live）。
- **agent/created 时**：按 `agent.id ∈ rooms` 过滤重挂。触发源覆盖 `SessionStartSource` 全集（`'startup'|'resume'|'clear'|'compact'`，runtime-types.ts:152）——宿主重启、会话休眠后打开、**上下文压缩/清空后重 announce** 都走这里。`attachLeadScope` 对同一 sessionId **幂等**（先 dispose 旧注册再挂新，防 agent 重建后旧 disposer 悬挂）。插件自身 effect 按 roomId 持有 disposer 双保险（practices.md:19）。
- **disable 时**（空白期关闭群聊）：调 disposer + 删房间行。
- 段落在 agent scope 注册（per-agent shadow 全局段，dsh-system-prompt/src/index.ts:414-422）；不用 `complete:true`，宿主身份/工具/运行时上下文段全保留。

Lead 章程要点（同 v1：名册 + 派发协议 + room_context/roster 补偿通道 + **「上下文被压缩后，先调 room_context 恢复现场再继续编排」** + 「你仍有全部原生能力」）。

v1.15.3（§40）：房间是流程任务组（`flowGraph` 非空）时，静态章程改用「流程任务组 · 编排协议」（收到执行任务先 `teamagents_flow_run({action:'start', task})`；运行中不要自己实现/绕过节点），并另挂 `teamagents:lead-flow` 动态段（`order = TEAM_POLICY + 1`，`text` 是 provider，每次装配重读 `flowSnapshot`）；普通组与升级前逐字一致。

### 6.2 工具挂载（全局注册 + `when`）

`ctx.tools.register(def, { when: ({agent}) => isRoomLead(agent.id) })`（Lead 4 件）、`when: isRoomMember(agent.id)`（mention 1 件，§10）与 `when: !isRoomMember(agent.id)`（配置管理 2 件，§10.1——任意非房间成员会话可见）。`when` 每 step 准备阶段解析——enable/disable 即时生效（对照 dsh-tool-agent-team 的 `when: isEnabled` 先例）；isRoomLead/isRoomMember 集合由房间表派生、enable/disable 时刷新。

### 6.3 名册时效（同 v1）

章程只放静态身份；动态状态靠 `teamagents_roster` 拉取。

## 7. 成员子代理：拉起、投递（同 v1，源码依据不变）

### 7.1 拉起（惰性：首次派发 / 首次 @ 时才创建，D13）

**成员实例惰性创建**：enable 只落名册快照（全员 `not_started`，成员栏显示「未激活」灰点（reset_team 清理过的成员显示「已重置（还未激活）」））；子代理在**首次被派发或首次被 @** 时才 `startActivation`——首个 prompt = 成员章程 + 任务/消息（一次模型调用完成入群+开工，无空转确认回合）。拉起时落 system 消息「<角色名> 已入群」。理由：① 容量池默认 8 是**并发**上限（§19.5），入群即全员拉起会瞬间打满并发、连 Lead 原生 subagent 都没了余量；② 未用到的角色零会话零调用；③ @自动拉起即 IM「拉人进群」语义。备选「入群即全员激活」做成任务组可选项（P2，需容量校验提示）。

`ctx.subagents.startActivation({ provider:'spawn', label: 角色描述, name: childName(slug), prompt:[成员章程+任务], parent: leadAgent, signal, delivery:'parent', agentOptions: 角色快照 })` → `{childId, name, messageId?, result, dispose}`。

- slug 规则：`^[a-z][a-z0-9-]{0,31}$` 且 ≠ `lead`（dsh-subagent/src/names.ts:67-112）；宿主对非法名抛 `INVALID_AGENT_NAME`、对撞名抛 `DUPLICATE_AGENT_NAME`，**不会自动 `-2`**。角色名小写化/非法字符转 `-`；插件侧**预生成**唯一 slug（撞名域 = 房间 `child_name` ∪ 宿主 `subagents.listDescendants` 返回的全部 child 名，见 §28 / D77）+ 撞名有界重试 `-2/-3…`（≤4 次）兜底，空/首字符非法回落 `member-<n>`。群内显示名永远用角色快照 name。
- 模型预检 `llm.resolveCallConfig`；改路由未指 effort 会清父 effort 继承（child-agent.ts:116-117）。
- 深度 = Lead+1；宿主默认 `maxDepth=1` → 成员不再委派（叶子工人）。
- `subagent/catalog` 事件持久化成员关系进 Lead 会话日志。

**实现期核实的 subagents 事件字段（§8.2 状态机消费）**：`subagent/start` 的 payload 是 `SubagentRunInfo = {runId, provider, parentSessionId, id, local}`——**子会话 id 在 `id` 字段**（不是 `childId`/`sessionId`），end 不带 name；`subagent/end` = 上者 + `{stopReason, lastAssistantMessage?}`；stopReason 词表 `completed|aborted|error|max-tokens|refusal`（merge-extensible，消费方须 default 兜底；**没有 "interrupted"**——turn/end 的 interrupted 在宿主归一为 `aborted`）。`subagent/*` 是 emit 模式 + root-scoped：插件根 ctx 监听见全树、宿主已对每个 listener 做 containment（插件仍整体 try/catch）。

成员章程（Host 拼接）：

```
[TeamAgents 成员章程 · Host 注入]
你是群「<房间名>」的成员 <角色名>：<身份描述>。
你的职责章程：<角色 prompt 原文>。
工作方式：独立上下文完成任务；你的最终回复会以你的名义进群展示给用户；
需要澄清时给出具体问题而不是猜测。

群成员名册（@ 交接用）：
- <角色名>：<一行身份描述>（渲染全房间成员）
交接规则：任务完成即正常结束（Lead 会收到完成通知并决定下一步）；
只有当你确知下一步该谁做时才用 teamagents_mention @ 他（含 @Lead）；
不确定就收尾，不要为了交接而交接。
[Lead 派发的任务]
<task 原文>
[补充上下文（可选）]
<context>
```

### 7.2 向在群成员投递

`ctx.subagents.prompt({ requestId, childSessionId, delivery:'queue', content:[{type:'text', text:'[群聊] …'}] }, signal)`（人→子代理官方通道；`sessionController.prompt` 对 subagent 会话拒绝；`sendMessage` 是 Agent↔Agent relay 不用于用户消息）。复用派发同通道，正文头 `[群聊] <房间名> · <发送者> @你：`。

### 7.3 中断、失败与限值

`interrupt(childId, {kind:'user'})`；类型化错误自愈；限值（宿主默认，类型化错误）：`maxActiveSubagents=8`（容量池按子树 root 共享，超限 `ACTIVATION_LIMIT_REACHED`）、`maxDepth=1`（超深 `SubagentDepthError`）。

**容量口径（19.5 修正，实现期源码核实）**：容量池按**同时存在的 activation（并发）**计，不是成员总数——`ActivationPool.reserve` 是并发槽（`activation.ts:16-36`），local 子代理回合 idle 后由 `watchLocalSettlement` → `finishDisposal` 结算并 `releaseSlot`（`manager.ts:972-1021, 1041-1105`），复用走冷恢复（`restoreTarget`，`manager.ts:1216-1264`）。所以**空闲成员不占槽**，上限约束的是「同一时刻在跑的子代理数」；名册人数不设上限。大房间/批量 @ 的瓶颈是并发开工数：DSH 设置页调高 `maxActiveSubagents`，或分批投递。

## 8. 通知与消息投影

### 8.1 双通路通知（同 v1）

原生 settlement（Lead 空闲 queue 唤醒 / 运行中 steer；`subagent-settled` source）驱动 Lead 编排；插件监听 `subagent/start|end` + `session/event` 做状态机与投影。Lead 不在线时通知按宿主语义丢弃（局限 §17）。

### 8.2 成员状态追踪（同 v1）

`subagent/start|end`（root-scoped，全树可见；emit 模式）→ 子会话 id（payload 的 `id`，§7.1）反查 `room_members.child_session_id` → 状态机 + system 消息。`subagent/end.stopReason` 映射：`completed`→idle + system；`aborted`（中断路径，宿主没有 "interrupted" 值）→ended 无消息；`error`/`max-tokens`/`refusal`/未知→error + system（带结束原因标签）。详细错误摘要不在 end payload 里，由 `turn/end(error)` 投影的系统消息承载。

### 8.3 消息投影（会话日志 → 群聊页签）

| 来源会话 | 事件（type + source 过滤） | 投影动作 |
|---|---|---|
| Lead | `user/message`，`source.kind ∈ {user, user-rpc, retry-rpc}`（消息**保留给 Lead**：无 @ 或 @Lead） | **投影** kind=user（@文本解析出 meta.mentions；消息在日志里，无需乐观写入） |
| Lead / pre-step 路由层 | **无 `user/message` 事件**（被剔除的纯成员 @ 消息；reject 不开 step，见 §5.2） | **由 `route.ts` 在剔除时自落** kind=user 投影行（`meta.mentions` 同口径、`source` 空不参与 `(source_session, source_seq)` 去重键）。否则群聊里看不到该消息、`locked` 永不置真（C1） |
| Lead | `user/message`，`source.kind = 'subagent-settled'` | 跳过（成员产出已投影，降噪去重） |
| Lead | `user/message`，`source.kind = 'agent-message'`（senderSessionId=成员） | 兜底映射 kind=member（成员原生 send_message 给 Lead；mention 工具 @Lead 路径也走这里，§9.4，投影时剥 relay 前缀） |
| Lead | `assistant/message` | kind=lead |
| Lead | `tool/call` / `tool/result` 等 | 跳过 |
| 成员子会话 | `user/message`，`source.kind = 'agent-message'`（sender=Lead） | 兜底映射 kind=lead，meta.to_role |
| 成员子会话 | 其余 `user/message`（初始 prompt、@注入、派发注入） | 跳过（dispatch 落 lead 气泡、@消息由 Lead 日志投影，均已覆盖） |
| 成员子会话 | `assistant/message` | kind=member（author=角色快照） |
| 任一 | `turn/end`，`reason.kind = 'error'` | 落 system 消息（含错误摘要）；成员 `error` 态由 `subagent/end` 状态机置（§8.2），其余 `turn/end` reason 跳过 |
| 任一 | `compaction/*`、带 replace `surfaceOp` 的表面事件 | 跳过（§5.5；仅落一条 system 压缩提示） |
| 任一 | `agent/assistant-stream` 等流式事件 | 跳过（v1 无逐 token 流式；成员「工作中」由状态徽标体现，P2 流式） |

去重键 `(source_session, source_seq)`；重放对齐同 v1（Lead 会话最小对齐，成员全量 P2）。

投影取数口的投递语义已源码核实（dsh-session/src/index.ts:66-79, 858-871, 972-985）：`session/event` 对每次 append（单条/批量/插件记录）**统一发布、无事件种类过滤**；唯二边界——构造期种子事件不发布、agent 作用域 listener 按会话归属过滤（插件根 ctx 监听不受此限）。**实现期结论（M3 起已实测并落地）**：插件根 ctx 监听确实收到全部会话（含成员子会话）的事件，无需回退到 `sessionProjections` 方案；重放对齐的回读用 `sessionQuery.readSession`（`listEvents` 记录不带 `data`，无法折叠）。

### 8.4 流式（P2，同 v1）

轮询：房间开启 + 群聊页签选中 **2s** 一拍（`state` + `messages` 同拍）；页签未选中 **6s** 只轮 `messages`（游标保持新鲜，roster 由打开页签时的 `state` 轮刷新）；房间未开启 **6s** 状态探测（外部 enable 也能被发现）；窗口隐藏/无会话暂停。SSE 无先例留 P2。

## 9. @机制（v2：文本解析 + pre-step 路由）

### 9.1 输入侧（@按钮，`conversation.composer.dock`）

- composer 卡片下方注册 @按钮（dock 槽位原文语义「Ambient entries below the composer card」）。**props 已源码核实**（slots.ts:395-402 声明合并 + input.ts:258-293）：session 级槽统一携带 `sessionId` / `useInput`（`InputState.draft`）/ `inputActions`（`InputActions`）——@按钮用 `captureInsertion()` + `insertText(text, span)` 在**光标处**插入 `@<名> ` token（优于 `setDraft` 整体替换：保留既有引用 chips 与光标位置；`setDraft` 会清除 chips）。无 input.left 兜底需要。
- 点击弹出成员选择浮层：复选列表（单选/多选/**所有人**/Lead）。
- **相位说明**（InputBar.tsx:596-599 + ConversationContent.tsx:147-148 实证）：composer.dock 只在**非 hero 相位**（会话已有内容/运行）渲染；空白（hero）阶段没有 @按钮——此阶段手打 `@名` 同样有效（路由按文本解析，与按钮无关）；首条消息发出后 @按钮、群聊页签、成员栏一并出现。
- 仅房间会话显示 @按钮（when: 该会话已 enable）。

### 9.2 路由侧（pre-step 过滤 + 转投，§5.2）

- **解析规则**：空白切段，只认 **ASCII `@`** 开头的 token（全角 `＠` 不触发；`hi@Dev` 这类 mid-token `@` 不算）；token 与名册名严格相等（大小写不敏感），**名册名优先于特殊值**（名册里叫 `Lead`/`all` 的成员按成员解析，不给特殊语义）；特殊值 `所有人`|`all` = 全体成员（**不含 Lead**）、`Lead` = Lead 本人。角色名禁空白（§4.1 校验）保证可解析；`@名，`（标点紧贴）不计入。**手打 `@` 与 @按钮插入走完全相同的文本解析**，没有第二套通路。
- **UI 文案**：@按钮快捷项与预览一律写「全体成员（不含 Lead）」（预览展开成「所有人（N 名成员，不含 Lead）」），避免用户误以为 Lead 也收到；插入文本仍是 `@所有人 `。
- **路由语义**：消息含成员 @ → 逐个投递（未入群自动拉起=「拉人进群」；空闲 `subagents.prompt` queue 开新回合；忙碌排队下一回合）；消息含 @Lead 或无成员 @ → 留给 Lead；两类可并存（@Lead @Developer → 双投）。
- **投递幂等**：以 messageId 记忆已路由消息（pre-step 可能重入）。
- 成员收到的正文头：`[群聊] <房间名> · 用户 @你：<原文>`；不携带全群历史（成员私有上下文=自己会话累积）。

### 9.3 成员间 @（teamagents_mention，同 v1 §9.4）

成员侧 `teamagents_mention({role, content})`（when: isRoomMember）：@成员 → Host 中转（同用户通道）；@Lead → 原生 `sendMessage`（父↔子合法，投影走 agent-message 兜底映射，剥 relay 前缀）。防 ping-pong：同向 pair 无用户/Lead 介入连续 4 次拒绝自愈；章程引导「确知才 @」。

### 9.4 投递矩阵（统一视图）

| 发送方 → 目标 | 通道 | 目标会话收到 | 群聊投影 |
|---|---|---|---|
| 用户 → @成员 | pre-step 转投 → `subagents.prompt`（queue） | user 消息 | user 气泡（meta.mentions） |
| 用户 → 无@ / @Lead | 原生 composer（不过滤） | user 消息 | user 气泡 |
| Lead → 派发成员 | dispatch 工具（startActivation / prompt） | 初始 prompt / user 消息 | lead 定向气泡 |
| 成员 → @成员 | `teamagents_mention` → 同用户通道（Host 中转） | user 消息 | member 定向气泡 |
| 成员 → @Lead | mention 工具 → 原生 `sendMessage` | Lead 收 agent-message relay | member→Lead 定向气泡（`meta.to_role='Lead'`） |
| 成员完成 → Lead | 原生 settlement（不拦） | Lead inbox 通知 | 不投影（降噪） |

## 10. Agent 工具契约（全局注册 + `when` 条件可见）

**Lead 可见**（`when: isRoomLead`）：

| 工具 | 签名 | 说明 |
|---|---|---|
| `teamagents_dispatch` | `{ role, task, context?, writeScopes? }` | 派发/追加任务给成员（拉起或复用）；`writeScopes` = 工作区相对路径数组，仅用于「与其它 running 成员写域重叠」的建议性提示（M14 / D65，不阻止派发） |
| `teamagents_post` | `{ content }` | Lead 群内发言（进度/澄清/汇总/收尾） |
| `teamagents_roster` | `{}` | 名册 + 状态 + 每人最近消息摘要 +（running 成员的 `writeScopes`，M14 / D65） |
| `teamagents_room_context` | `{ limit? }` | 最近 N 条群消息（Lead 被 @路由排除时的补偿通道） |
| `teamagents_flow_run` | `{ action: status\|start\|decide\|stop, task?, branch?, reason? }` | 流程运行面（v1.14 / §34.6）：`start` 需 `task`，`decide` 需 `branch`（未知/空 → 默认出口 + 回执 `note`）；运行态失败走 `{ok:false,error:{code,summary,hint,state}}` 回执（不抛）。仅流程任务组房间可用 |
| `teamagents_reset_team` | `{}` | 团队重置：中断在跑成员并清空会话簿记（`member_status='reset'`）；v1.14 起不再有流水线阶段与 `pipeline_status` 门槛 |
| `teamagents_reconcile` | `{}` | 房间活性对账（M14 / D63）：一次 `listDescendants` 按强证据纠正卡 `running` 的成员行；返回 `ok`（= `status==='ok'`，`unavailable` 时 `false` 且状态未变）+ `status` + `correctedMembers` + `notice`（v1.14 起不再有阶段对账） |

**成员可见**（`when: isRoomMember`）：

| 工具 | 签名 | 说明 |
|---|---|---|
| `teamagents_mention` | `{ role, content }` | @另一成员（或 @Lead）交接；Host 中转（§9.3） |

所有工具第一步校验调用者身份（exec.agent.id ∈ 对应集合），否则三段式自愈；返回过 `jsonSafe`；描述短句化，纪律由章程下发。

**入参上限（超限 → 三段式自愈，不截断）**：`teamagents_post.content` ≤ 8000 字符（`tools.ts` `POST_CONTENT_MAX_CHARS`）；`teamagents_dispatch.task` / `context` 各 ≤ 8000 字符（`DISPATCH_TASK_MAX_CHARS`）；`teamagents_mention.content` ≤ 8000 字符（`mention.ts` `MENTION_CONTENT_MAX_CHARS`）；`teamagents_room_context.limit` 1–200（缺省 20）。`teamagents_roster` 每人的「最近消息摘要」截断到 160 字符（`rooms.ts` `ROSTER_DIGEST_CHARS`，摘要语义、不搬全文）。

### 10.1 配置管理工具（v1.1.0 新增；v1.1.1 补强返回信息）

**任意非房间成员会话可见**（`when: !isRoomMember`，D26），两件工具：

| 工具 | 签名 | 说明 |
|---|---|---|
| `teamagents_role` | `{ action, id?, name?, description?, prompt?, provider?, model?, reasoningEffort?, color?, sort?, enabled?, includePrompt?, confirm? }` | 角色库增删改查 |
| `teamagents_team` | `{ action, id?, name?, description?, prompt?, kind?, graph?, roleIds?, includePrompt?, confirm? }` | 任务组增删改查（`kind` = plain/flow，flow 收 `graph`；`roleIds` **有序**＝成员顺序；`prompt` = 团队约定（M16，≤4000，开房时快照注入 Lead 与成员章程）；`includePrompt` 仅 list 用：默认不给全文，传 true 才带；`list` 默认不含 graph，`includeGraph:true` 才给） |

定位：让 Agent 在任意会话里直接管理配置——用户说「帮我建一个测试工程师角色，并编进评审组」即可，不必去配置页点。工具由 `config-tools.ts` 实现，`host.ts` 全局注册。

**action 语义**（两工具同一套四动作，`action` 必填且是 enum）：`list` 无其它必填；`create` 需 `name`；`update` 需 `id`（形如 `role-<uuid>` / `team-<uuid>`，先 list 取，name 不是 id）；`delete` 需 `id` + `confirm: true`（D27）。

**返回形状**（全部过 `jsonSafe`）：

- `teamagents_role`：`list` → `{ ok, roles: [<角色视图>] }`；`create` → `{ ok, role: <角色视图> }`；`update` → `{ ok, role: <角色视图>, changed: [<字段名>…] }`；`delete` → `{ ok, deleted: true, role: { id, name }, removedFromTeams: [<任务组名>…] }`（`db.deleteRole` 返回 team id，工具层转成**名字**；删除回执的 `role` 是 `{ id, name }` 身份投影，`ok` / `deleted` 保留兼容——D27/D28）。
- 角色视图 = `{ id, name, description, color, sort, enabled, provider, modelId, reasoningEffort, model, teams, prompt? }`：`provider` / `modelId` / `reasoningEffort` 是原始值（空串＝跟随 Lead，半配置也照原样给出）；`model` 是**唯一的展示合成串**——`provider` 与 `modelId` 两侧都非空才有值，半配置或空＝空串（与名册 `rooms.ts modelBadgeOf` 同口径）；`teams` 是该角色所在的**任务组名**（按任务组创建顺序；空数组＝不在任何任务组；由一次 `team_members JOIN teams` 查询生成，`list` 不做 N+1——D28）；`prompt` 仅 `includePrompt: true` 或写回执时返回（列表默认不灌上下文）。
- `teamagents_team`：`list` → `{ ok, teams: [<任务组视图>] }`；`create` → `{ ok, team: <任务组视图> }`；`update` → `{ ok, team: <任务组视图>, changed: [<字段名>…] }`；`delete` → `{ ok, deleted: true, team: { id, name } }`（删除回执的 `team` 是 `{ id, name }` 身份投影——D28）。任务组视图 = `{ id, name, description, kind, storedKind, graphError, nodeCount, edgeCount, memberCount, usedByRooms, hasGraph, hasPrompt, prompt?, members: [{ id, name, color, enabled }], graph? }`（v1.14 / §34.12：**不含 graph**，除非 `includeGraph: true` 或写回执；`storedKind` = 库里原始模式，坏图的 flow 组 `kind` 降级 plain 但它仍是 `flow`；M16 补 `hasPrompt` 恒在、`prompt` 仅在 `includePrompt: true` 或写回执时出现）；`members` 顺序＝成员顺序（flow 组由节点推导），`enabled` 取自角色库。
- **成员写路径（v1.14）**：只有 `roleIds?: string[]`（**有序**＝成员顺序；省略 = 沿用当前名册）。flow 组的成员由 `graph` 推导、**传 `roleIds` → 400**；plain 组传 `graph` → 400。只改名/改描述（两者都不出现）时成员顺序全保留。
- `changed`（仅 `update`，D28 + M13 / D61）= 补丁里**实际改了**的字段名，按输入字段定义顺序给出（角色：`name` / `description` / `prompt` / `provider` / `model` / `reasoningEffort` / `color` / `sort` / `enabled`；任务组：`name` / `description` / `prompt` / `roleIds` / `members`——M16 补任务组的 `prompt`）；补丁里出现的字段值与库中原值相同则不计入，全部相同＝空数组（此时 `updatedAt` 仍会刷新，但配置语义上无改动）。`roleIds` 按**有序数组**比较，顺序变化也算改动。**成员差异补报 `members` 的口径（D61）**：`members` 路径按**有序**逐位比较（仅重排顺序也报 `members`，因为 `sort` 真变了）；`roleIds` 路径按**集合**比较（重排已由 `roleIds` 字段自身表达、不重复补报；成员增删或覆盖值变化才补报 `members`）。

**门槛、容错与错误分类**：

- `delete` 必须显式 `confirm: true`：缺省时在**任何写操作之前**拒绝（D27），state 段列出受影响对象——删角色列引用它的任务组名（不删分组），删分组列成员名单（不动角色库）。
- `includePrompt` 缺省 `false`（prompt 通常很长，默认不灌上下文）。
- 错误一律三段式（summary / hint / state 换行拼接，宿主把 message 原样回给模型），分类：未知/缺失 action、action 与参数不匹配（update/delete 缺 id）、字段校验失败（透传 `validation.ts` 的 summary/hint）、角色重名（NOCASE）、无效 `roleIds`、id 不存在、delete 缺 `confirm: true`、库不可用。state 段给「当前库清单（名字+id）」或「当前有效角色」——模型照着改就能过。
- 可见性（D26）：普通会话与房间 Lead 可见，**房间成员子代理不可见**（叶子工人不该改全局配置）；库不可用时「是不是成员」判定按「不是成员」→ 工具仍可见（调用时三段式说明库故障，不静默隐藏）。`execute` 开头再做一次调用者校验，闭合「子代理刚被拉起、`child_session_id` 尚未落库」的窗口（`dispatch.ts:338` 先 await `startActivation`、`:358` 才写库）。

**与 REST 的关系**：与 §13.2 的角色/任务组路由**共用同一服务层**（`db.ts` 的 CRUD，内部走 `validation.ts` 字段校验），不经 HTTP 自调用（D25）——同一份字段校验与错误分类，工具只是给模型的入口，不复制校验逻辑。

## 11. Client UI（v2 全重写）

### 11.1 独立配置页（`sidebar.panellist` + `main` key `teamagents`）

仅两个视图（页内左导航）：**角色** / **分组**（v1.14：分组视图内再分「普通任务组 / 流程任务组」两区块，§34.8）。

- 角色：卡片列表 + 新建/编辑表单（名称（禁空白校验）、身份描述、职责提示词多行、模型与强度下拉 `GET /teamagents/models`、颜色 token 色板（radio 有可读颜色名与键盘焦点环）、Agent 组合（preset）、头像与头像色）；删除确认（提示：仅影响此后开启的会话）。
- 分组：两区块各自列表与新建入口（无类型切换控件）。普通任务组 = 表单（名称 / 身份描述 / 团队约定 / 角色有序列表）；流程任务组 = 卡片（「N 节点 · M 分支」+ 被几个房间使用）+ 整页画布编辑器（§34.8 / [`flow-ux.md`](./flow-ux.md)）；流程卡片损坏时显示「流程图损坏」并引导进编辑器修复。
- **角色 `enabled` 真生效**：hero 手选与任务组成员候选只列启用角色；按分组开启时**跳过**停用角色（卡片色点/计数同口径并标注「N 名已停用（开启时跳过）」）；手选含停用角色 → 400 `role-disabled`，分组全停用 → 400 `team-no-enabled-members`；**已开启房间不受影响**（按 enable 时快照继续运行）。
- **编辑安全**：切换编辑对象或切视图时若有未保存改动 → 先弹「放弃未保存的修改？」确认（取消则保留原编辑对象）；刷新按钮有 in-flight 标记、过期批次丢弃；删除成功提示 3s 自动清。
- **编辑态表单原位（v1.10.2）**：表单内联渲染在卡片列表**被编辑条目的位置**（手风琴式：前面卡片在上、表单在原位、后面卡片在下，第 N 项自己的卡片不再单独出现）；**新建**表单置顶，**复制**表单插在源条目之后（源卡片保留）；取消/保存后列表恢复。列表非空时不出现空态文案。（v1.10.1 曾只隐藏被编辑卡片，按用户澄清改为原位展开。）
- 首页空库起步（D8：无预置数据）；无房间列表（房间=会话，侧栏原生）。

### 11.2 新建会话入口（`conversation.hero.options`）

- 新建会话行右侧选项区注册「角色群组」按钮（dsh 槽位语义：workspace/preset 控件之后的紧凑选项；仅会话存在时渲染——新建会话即满足）。
- 点击弹任务组选择浮层（`GET /teamagents/teams`，含手选角色入口）；选中 → `POST /teamagents/sessions/:id/enable` → hero 显示「已启用：\<分组名>」chip（首条用户消息前可改选/关闭群聊；之后锁定）。props 已核实：hero.options 携带全套 session props（含 sessionId，slot-catalog.ts:1216-1236）。**hero 区只在空白相位渲染**（ConversationMainPanel.tsx:32-35：未选会话或完全空白时 hero；一旦有内容/运行/首次提问即消失）——「首条用户消息后锁定」与 hero 自然消失对齐，锁定后无需额外 UI 隐藏。
- **文案口径（v1.1.0 修正）**：关闭动作统一叫「关闭群聊」（chip 入口与确认键同名），确认对话框两键为「**关闭群聊 / 取消**」——红色的是关闭（会删该会话的房间与群聊记录），取消只是放弃对话框。此前动作键复用「取消」与对话框取消键完全同字，红色确认键读起来像放弃对话框（用户报告），已拆成独立的 `hero.cancel.confirm` 键；标题/正文同时写明时间窗（仅首条用户消息发出前可关闭；之后名册锁定）与后果。
- 该会话成为房间：群聊页签与 @按钮出现。

### 11.3 群聊页签（`conversation.view`，条件注册）

- **条件注册**：当前会话已 enable（sync 模式——会话切换/enable 动作/6s 状态轮询驱动 `GET /teamagents/sessions/:id`，注册/注销页签；aiworkflow 运行图页签同款动态注册范式，client.tsx:56-96）。props 已核实：渲染 props 带 `sessionId`（+ owner props `inspectCall/openView` 等，本插件不用）；注册项 `id/order/label`（label 走 locale）。**conversation.view 区在会话空白时不渲染**（DefaultConversationViews.tsx:32-43 实证）——enable 发生在 hero 相位，首条消息发出后页签/成员栏/@按钮同批出现。
- 布局：左主区消息流 + 右侧成员栏（可折叠）。
- **消息流**（IM 气泡，按作者区分样式与署名）：
  - `user` 与 `lead` 同侧在右（`lead` 带 Lead 标识，见 §27.4 / D76）；`member` 左侧带角色色边；`system` 居中灰字；`meta.to_role` 渲染「→ @名」标记（统一用角色名）
  - **@处理**：只在 markdown **纯文本段**扫描（围栏代码块 / 行内代码 / 粗体强调符内不解析）；Host 路由解析前同样剥掉围栏与行内代码 span（`message-text.stripCodeSpans`，与 `splitMarkdownBlocks` 同口径）——**代码里的 `@名` 两侧都不路由也不高亮**，粗体因 token 不以 `@` 开头天然两侧一致；成员与 `@Lead` 是可点 chip → 成员卡片浮层（实时状态/描述/模型；随名册轮询更新）；`@所有人` 只高亮（中性静态样式，不可点——组提及没有单人卡片）
  - **文件链接**：正文中的路径类 token 渲染为可点按钮（非导航语义）；v1 点击**复制路径**并 3s toast（失败提示手动选中）；识别口径——URL 优先、代码块/行内代码内不识别、Windows 盘符（含 `:行:列`）/中文目录/`./`·`../` 可识别、含分隔符的相对路径要求末段带已知扩展名或尾 `/`（防 `and/or`、`1/2`、域名片段误判）；接宿主右栏文档预览（sidebar-right 资源协议）留 P2（客户端无通用文件打开 API）
  - Markdown 渲染（代码块等宽，对齐宿主会话页行为）
  - **滚动跟随**：贴底（阈值 8px）才跟随新消息；用户上翻时不抢滚动，底部出现「有新消息 ↓」；切会话复位为贴底
- **成员栏**（右侧）：每行**两行布局**——第一行 `色点 + 角色名`（`title` 全文，截断可找回），第二行 `状态徽标（未激活/已重置（还未激活）/空闲中/工作中/已结束/出错）+ 模型徽标（跟随 Lead 时有语义标注）+ 停止按钮（仅 running/error 显示）`；栏 `overflow-x:hidden` + 第二行 `flex-wrap` 兜底（230px 窄栏不横向溢出）。行点击（Enter/Space 同）→ 插入 `@名 ` 到输入框（快捷 @；@未入群成员即拉起入群，§7.1），插入失败行内提示（不静默）；停止失败行内 `pre-wrap` 两行（summary+hint）、该行下次操作时清除；折叠态用「圆点 + N」显示工作中的成员数；Lead 置顶行（状态=会话运行态）。
- 输入：无独立 composer——用**原生输入框**（页签切换时 composer 常驻，正好形成完整 IM 体验）。

### 11.4 @按钮（`conversation.composer.dock`）

输入框卡片下方条目：@图标按钮 → 成员选择浮层（复选：单/多/所有人/Lead，含状态显示）→ `captureInsertion`+`insertText` 在光标处插入 `@<名> ` 序列（保留引用 chips）。仅房间会话且非 hero 相位显示；props 已核实齐备（§9.1），无兜底需要。

- **浮层与焦点**：浮层 portal 到 `document.body`（composer 座位带 `will-change: transform`，会成为 fixed 后代的包含块）；打开移焦进浮层、`Tab`/`Shift+Tab` 在浮层内循环、`Esc` 关闭（busy 时不响应）、关闭/卸载时焦点回到触发元素；触发按钮不用 `disabled` 表达展开态（改 `aria-expanded`），否则关闭后焦点无处可回。四个浮层（删除确认 / @选择 / hero 选组 / 成员卡片）**共用一个 `useOverlayFocus`**。
- **快捷 @**：成员栏行点击与 @按钮走同一个插入函数（`insertText` 返回 false 时不覆盖用户草稿、给失败提示；`setDraft` 只在宿主两个通道都缺席时退化追加）。

### 11.5 工程纪律（同 v1）

React 单实例/禁 jsx-runtime；不 require `@deepseek-ai/dsh-client-*`；`--dsw-alias-*` token；styles.tsx 单文件；locale en/zh(+zh-CN/zh-Hans)；endpoint 抄 stock-push 三协议版。

## 12. 存储（v1.4.0 迁入 DSH 数据根）

- **数据根**：DSH 的用户数据统一在一个根下（`@deepseek-ai/dsh-home-paths`：「harness 的用户数据位于同一个根目录下」，解析顺序=显式配置 → `$DSH_HOME` → `~/.dsh`）。插件侧照同一规则：`$DSH_HOME`（去空白非空）→ `~/.dsh`；本插件数据目录 `<数据根>/teamagents/`，默认 `~/.dsh/teamagents/teamagents.db`（与 `sessions/`、`storages/`、`skills/` 等并列）。
- **为什么不用 DSH storage domain**：`ctx.storageDomain` 是记录型 KV（后端介质 `~/.dsh/storages`，json/sqlite 两个 backend），适合领域记录；本插件是自定义关系 schema + 自有 MIGRATIONS，迁过去是重写而非搬家。DSH 也没有为第三方插件预留专属数据目录，所以按「数据根下的命名子目录」落盘。
- **旧目录迁移（一次性）**：新库不存在 + 旧库 `~/.teamagents/teamagents.db` 存在 + **未设** `TEAMAGENTS_HOME` 时，用 `VACUUM INTO` 复制旧库到新路径（**旧文件保留作备份，不删**）；复制失败回退旧路径继续工作（不丢数据），诊断见 `GET /teamagents/state`。
- **覆盖**：`TEAMAGENTS_HOME` 仍最优先（测试/开发重定向，设置时不做迁移）；`TEAMAGENTS_LEGACY_HOME` 仅测试用于重定向旧目录。
- 其余同 v1：自建 MIGRATIONS（v1 全量、只追加、高版本拒启）；NodeSqliteDb 适配（SAVEPOINT 前缀 `ta_sp_`）；单连接 WAL；懒打开 + 诊断；不用 shared 层。
- `GET /teamagents/state`：`db = { version, home（**实际落点**，家目录下用 `~/...` 缩写展示；回退态即旧目录）, path（绝对路径）, migratedFrom（本次启动是否发生复制迁移）, migrationError?（仅迁移失败回退时出现的中文诊断） }`。

## 13. DSH 插件接入

### 13.1 包与激活（同 v1）

`@teamagents/dsh-plugin` 1.14.0；`dsh.bundle.patch` + `dsh.client{platform:'web', immediately:true, inject:['@deepseek-ai/dsh-client-ui-conversation']}`；Host `inject = ['webServer','tools','agents','subagents']`（`llm` / `sessionQuery` / `agentPresets` 经 `ctx.get` 可选，缺席时预检/模型目录/重放对齐/预设列表降级、enable 无法核验会话时 503 三段式）；命名前缀 `teamagents`/`ta-` 贯穿。

### 13.2 REST 路由一览（v1.14：任务组二分 + 流程运行面）

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/teamagents/state` | 诊断（available 等）+ 计数 |
| GET | `/teamagents/sessions/:sessionId` | 房间状态（enabled/名册/成员状态/`flow` 视图；未开启 → `{enabled:false}`；页签 sync 与状态条数据源） |
| POST | `/teamagents/sessions/:sessionId/enable` | `{ teamId \| roleIds }` 开启（仅空白会话）；flow 组开房时快照 `flow_graph`（§34.5） |
| POST | `/teamagents/sessions/:sessionId/disable` | 关闭群聊（仅首条用户消息前；删房间与群聊记录） |
| GET | `/teamagents/sessions/:sessionId/messages?after=` | 增量消息（群聊页签轮询） |
| POST | `/teamagents/sessions/:sessionId/interrupt` | `{ roleId }` 停止成员 |
| POST | `/teamagents/sessions/:sessionId/reset-team` | 团队重置（中断在跑成员 + 清会话簿记，`member_status='reset'`） |
| GET | `/teamagents/sessions/:sessionId/flow-run` | `{ flow }` 流程运行态视图（§34.6；普通组房间 → 400 `not-flow-room`） |
| POST | `/teamagents/sessions/:sessionId/flow-run` | `{action:'start',task} \| {action:'decide',branch} \| {action:'stop'}`（§34.6） |
| GET | `/teamagents/roles` | 角色列表 |
| POST | `/teamagents/roles` | 新建角色 |
| PUT | `/teamagents/roles/:id` | 修改角色 |
| DELETE | `/teamagents/roles/:id` | 删除角色 |
| POST | `/teamagents/roles/duplicate` | `{ sourceId, name? }` 复制角色（v1.9.0 / M15：除 id/name/创建时间逐字段复制；自动名 `-副本` 递增；显式重名 → 三段式拒绝；§25.3） |
| GET | `/teamagents/teams` | 任务组列表（`kind` / `storedKind` / `graphError` / `nodeCount` / `edgeCount` / `usedByRooms` / `memberCount`，**不含 graph**） |
| POST | `/teamagents/teams` | 新建任务组：`{ name, description?, prompt?, kind?, graph?, roleIds? }`（plain 带 graph → 400；flow 带 roleIds → 400） |
| GET | `/teamagents/teams/:id` | 单个任务组：**唯一带 `graph` 的读路径**（编辑器数据源） |
| PUT | `/teamagents/teams/:id` | 修改任务组（同上；flow 组必须带 `graph`） |
| DELETE | `/teamagents/teams/:id` | 删除任务组 |
| POST | `/teamagents/teams/duplicate` | `{ sourceId, name? }` 复制任务组（plain：成员顺序 + 团队约定；flow：图深拷贝 + 节点/边 id 重生；显式重名**允许**，与 create 对齐；§25.3 / §34.12-15） |
| GET | `/teamagents/models` | 模型/强度目录（llm 可选） |
| GET | `/teamagents/presets` | Agent preset 列表（`agentPresets` 服务可选；不可用 → `available:false` + reason） |

集合路由只有 GET/POST；`/teams/:id` 额外有 GET（v1.14 编辑器装载），`/roles/:id` 只有 PUT/DELETE（单条读取走列表）。
配置管理工具（§10.1）与上表的角色/任务组路由**共用同一服务层**（`db.ts` 的 CRUD + `validation.ts` 字段校验），行为一致：同一份字段校验、同一套三段式错误分类；工具不经 HTTP、不复制逻辑（D25）。

### 13.3 装载顺序

```mermaid
sequenceDiagram
  participant DSH as DSH 宿主
  participant H as Host 半 index.js
  participant C as Client 半 client.js

  DSH->>H: 激活（inject: webServer, tools, agents, subagents）
  H->>DSH: webServer.register({kind:'prefix', path:'/teamagents'})
  H->>DSH: tools.register × 10（Lead 7 件含 flow_run/reset_team/reconcile + mention 1 件 + 配置管理 2 件，when 条件）
  H->>DSH: ctx.on('agent/created' | 'session/event' |<br/>'subagent/start' | 'subagent/end')
  DSH->>C: 装载 client bundle（inject: slots, locale）
  C->>DSH: sidebar.panellist+main（配置页）、hero.options（分组选择）、<br/>conversation.view（群聊页签，条件注册）、composer.dock（@按钮）
```

## 14. 验证方式（同 v1，补充）

- vitest：内存库；房间状态机、**@解析器**（token 切分/所有人/大小写/手打）、**pre-step 过滤决策**（假 decision/messages 断言改写与 reject 分支、投递幂等）、**压缩边界**（喂 `compaction/start|summary|end` + replace `surfaceOp` 事件序列，断言群消息零污染、system 提示落库、去重键不失效，§5.5）、投影折叠矩阵、工具契约、host 路由（fake ctx）。不真拉 Agent。
- typecheck/build/layering。
- 实机：`install-profile.ps1 -Plugin teamagents` → 新建会话选分组 → 原生输入框发任务 + @ → 观察 dispatch/成员产出/群聊页签/成员栏状态；UX review 子代理（verification.md 流程）。
- 门禁：`git add` 后 `npm run check`；发版跑 `release:plugin -- --only teamagents`（构建 → 提交源码与产物 → 刷市场索引）。

## 15. 里程碑（v2 调整）

> **v1.14 起已移除**：下表中 M8（一次性成员部分）/ M12（开发流水线）/ M13（分组级会话策略）
> 的能力整体退役；M14 只保留活性对账与 `writeScopes` 提示（任务板容量随流水线移除）。
> M17–M28 见 §27–§35 与 [`flow-dev-plan.md`](./flow-dev-plan.md) §14。

| 里程碑 | 内容 | 出口标准 |
|---|---|---|
| M1 ✅ 已完成 | 插件骨架 + 角色/任务组 CRUD + 独立配置页 | 测试绿；配置页实机可用 |
| M2 ✅ 已完成 | 新建会话分组选择（hero）+ enable/disable + 章程/工具挂载 + 群聊页签条件注册 + 用户/Lead 消息投影（原生发送）+ 轮询 | 房间会话与 Lead 群聊闭环（无成员） |
| M3 ✅ 已完成 | dispatch 工具 + 成员拉起 + 成员消息投影 + settlement + 成员栏 + 状态机 | 完整协作闭环 |
| M4 ✅ 已完成 | @按钮 + pre-step 路由（解析/过滤/转投/幂等/防重入）+ 成员间 mention + interrupt | @定向闭环（用户/成员双向）；pre-step 边界测试过 |
| M5 ✅ 已完成 | 打磨：@高亮、文件链接、快捷 @、UX review 修复 | UX review 通过 |
| M6 ✅ 已完成（v1.0.0） | 门禁全绿 + release + 本机安装验证 + 文档定稿 | `npm run check` 绿；市场条目就位 |
| M7 ✅ 已完成（v1.1.0） | AI 配置管理工具（`teamagents_role` / `teamagents_team`）+ 关闭群聊文案修复 + 文档与发版安装 | 两工具契约测试绿；`npm run check` 绿；1.1.0 已发版安装 |
| M8 ✅ 已完成（v1.2.0） | 一次性（任务型）成员 + 会话临时目录 `.teamagents/<sessionId>/` + 产物识别 + 容量口径修正（§19） | 单测 42 文件全绿（含跨层集成用例）；真机验证：真实库迁移 v4、AI 配置工具 lifecycle 往返、REST 旁证、测试数据清理；`npm run check` 绿。**群聊内的一次性成员派发 / 产物 chip / 退场 UI 待用户实机点一遍**（§19.6） |
| M9 ✅ 已完成（v1.3.0） | 角色 Agent Preset 绑定：`roles.agent_preset`（迁移 v5）+ preset 列表路由 + 派发透传 + 配置页下拉（§20） | 单测 45 文件 / 916 例全绿；真机验证：真实库迁移 v5、`GET /presets`（含本地自定义 preset `role-doc-reader` 健康）、角色 `agentPreset` create/list/update(非法拒绝)/删除与清理；`npm run check` 绿。**群聊内 preset 派发与「角色技能仅角色可见」待用户实机点验**（§20.6） |
| M10 ✅ 已完成（v1.4.0） | 插件数据迁入 DSH 数据根：<DSH_HOME>/teamagents/（默认 ~/.dsh/teamagents/）+ 旧 ~/.teamagents 自动复制迁移 + state 暴露 db.home/path/migratedFrom（§12 / D39） | 单测绿（路径优先级/迁移/回退/展示）；真机迁移后新路径落库、旧库保留；`npm run check` 绿 |
| M11 ✅ 已完成（v1.5.0） | 角色头像 + 颜色染色：内置 8 个卡通 SVG、迁移 v6（`roles.avatar`）、自动头像散列、七处展示面（§21） | 单测 48 文件 / 995 例全绿；真机：真实库迁移 v6、REST 角色 `avatar/color` 往返、房间 roster 带 `avatar`；8 头像接触表截图确认造型与染色；client bundle 含头像组件。**GUI 内实际像素观感待用户刷新后点验** |
| M12 ✅ 已完成（v1.6.0） | 开发流水线：任务队列 + 按序自动推进 + 阶段判定协议 + 失败策略 + 混合会话策略（fresh/sticky，D57）+ rebuild（D58）+ reset_team（D59）+ 群聊上下文隔离方案（§22，D43–D59） | 单测 **56 文件 / 1266 例全绿**（含 v6→v7 真库迁移、生产挂点 e2e、并发结算守卫、sticky/fresh 混合链）；`npm run check` 四门绿（typecheck / vitest / check:plugin / check:docs）；1.6.0 已发版并刷新市场索引。**真机点验待用户**：本机真实库迁移 v7、混合流水线全程跑通、压缩 → 同行建议句 → rebuild、teardown → reset_team 阶段边界、Lead 关闭重开后 pending 阶段自动续跑（§22.14 真机清单 / §22.16） |
| M13 ✅ 已完成（v1.7.0） | 分组级成员会话策略 override：`team_members.lifecycle`（迁移 v8）三态、生效值 = 覆盖 ?? 角色默认、enable 快照固化生效值、`members` / `roleIds` 两条写路径与 `changed` 矩阵、`teamagents_team` 与 REST 面、配置页三态选择器/徽标/aria（§23，D60–D61） | 单测 **60 文件 / 1347 例全绿**（含 v7→v8 升级与旧分组默认 `''`、三态往返、roleIds 保留覆盖、同一角色两组相反覆盖各自 enable、分组覆盖 → enable → 流水线 `fresh` 端到端）；`npm run check` 四门绿（typecheck / vitest / check:plugin / check:docs）；1.7.0 已发版并刷新市场索引。**真机点验待用户**：真实库迁移 v8、配置相反策略 → 开房 → 成员栏徽标、建流水线看 fresh/sticky 是否跟随、旧分组 round-trip（§23.8） |
| M14 ✅ 已完成（v1.8.0） | 借鉴宿主 Agent Teams 三件能力（§24，D62–D68）：**活性对账**（`teamagents_reconcile` + 派发前自动，只认 `activity='inactive'`，流水线阶段只 pause 不猜 verdict）、**任务板容量上限**（`ROOM_TASK_LIMIT=200`，严格 `existing+incoming`、整批回滚、不裁剪）、**`writeScopes` 建议性写域重叠提示**（迁移 v9、四通道刷新、只提示不阻止）；另把结算降级（档案落盘失败）显式化进 `pipeline_status`（`degraded`/`degradedReason`/`degradedHint` + Client 一行提示） | 单测 **66 文件 / 1445 例全绿**；整分支总审 1 P0 + 4 P1：P0 = 宿主 service 方法解构丢 `this` 导致活性对账在生产静默失效（已修，并补「依赖 `this` 的假件」——改回解构 23/37 红），连带修 4 处同模式既有缺陷（成员 @Lead 原生通道、流水线 retry/rebuild 解卡、`reset_team` 中断、REST rebuild）；`npm run check` 四门绿；1.8.0 已发版并刷新市场索引。**真机点验待用户**：真实库迁移 v9、`teamagents_reconcile` 在杀子会话/重启后返回 `ok:true` 并纠正、宿主 `activity` 时序、四角色并行 `writeScopes` 提示（§24.11） |
| M15 ✅ 已完成（v1.9.0） | 角色 / 任务组的「复制」（§25，D69–D70）：服务层 `duplicateRole`/`duplicateTeam`（除 id/name/创建时间逐字段复制；分组复制成员顺序 + 三态策略覆盖）、REST `POST /teamagents/roles|teams/duplicate`、工具 `action: 'duplicate'`（**立即创建**）、配置页角色卡/分组卡「复制」按钮（**预填新建表单、保存才创建、打开与取消零请求**）；自动名 `<原名>-副本` + `-副本2` 递增；角色显式重名拒绝、分组显式重名允许（与 create 对齐）；**无新迁移** | 单测 **68 文件 / 1525 例全绿**（`duplicate.test.ts` 36 例 + `duplicate-ui.test.ts` 44 例，含修复轮）；整分支审查见 §25 收口记录；`npm run check` 四门绿；1.9.0 已发版并刷新市场索引。**真机点验待用户**：配置页点复制 → 改名字/提示词 → 保存 → 列表出现新角色；复制分组 → 改策略 → 开房验证顺序与策略跟随（§25.5） |
| M16 ✅ 已完成（v1.10.0） | 分组级团队约定 `teams.prompt`（§26，D71–D72）：迁移 v10（`teams.prompt` + `rooms.team_prompt`）、enable 快照（手选 `roleIds` 为 `''`）、Lead 章程与每个成员章程各注入一段（**空串零注入**）、`duplicateTeam` 复制、`teamagents_team` 的 `prompt` / `includePrompt`（list 默认只给 `hasPrompt`）与 `changed`、REST body/返回、配置页多行框（字符计数与校验同为 `trim` 口径）+ 卡片「含团队约定」；**v1.10.1/v1.10.2 补丁**：配置页编辑表单改为**手风琴式原位展开**（编辑第 N 项表单插在该项位置、新建置顶、复制紧跟源条目之后，角色与分组一致，§11.1） | 单测 **71 文件 / 1599 例全绿**（含 v9→v10 迁移、快照语义、空约定的**字符串级零变化**、D72 两条边界守卫、list 两分支真实 schema 校验）；整分支审查 Critical 0 / Important 0 / Minor 6 全修；`npm run check` 四门绿；1.10.0 已发版并刷新市场索引。**真机点验待用户**：给分组写约定 → 开房 → Lead 与成员都看到；改分组后已开房间不变；空约定行为与升级前一致（§26.6） |

## 16. v1 范围外（v2 更新）

- SSE / 逐 token 流式（P2）
- 成员间任意自由消息（非结构化 @；P3）
- 房间内共享任务板**接官方 Agent Teams 任务板本体**（不搬：产品上自带 `room_tasks` 流水线；只借鉴其活性发现/容量上限/写域提示三件，见 §24 / D62–D68。P2 若要做「成员自己认领任务」必须补 CAS，D68）
- 项目目录共享角色库；消息缓存全量重建；房间 fork
- 附件/图片消息（v1 纯文本）
- 文件链接接宿主文档预览（v1 复制路径；P2）
- 已有会话（非空白）开启功能（仅新建会话入口；enable 对非空白会话 400 拒绝）
- 孤儿房间清理扫尾、成员收编、长驻成员容量回收（P2）

## 17. 已知局限（v2 更新）

> **v1.14 口径**：本清单是历史累积（v1.0–v1.13）。涉及**开发流水线 / 循环与方案审阅 / `lifecycle` 会话策略 /
> 一次性成员 / `room_tasks` 任务板 / `/rebuild`** 的条目（如 20、23–30、31–32 等）**自 v1.14 起失效**
> （对应能力已删除）；v1.14 的新局限见 §34.12 与 §35.7。

1. **Lead 编排质量取决于模型自觉**（同 v1）。
2. **settlement 投递窗口**：Lead 不在线时通知丢弃（同 v1）。
3. **并发容量 8 / 深度 1**：子树容量池默认 8，约束的是**同时开工的子代理数**（成员空闲即结算释放槽位，见 §7.3 口径修正 / §19.5）——同一时刻在跑的子代理超过 8 个才自愈拒绝；maxDepth 默认 1，成员不能再委派（叶子工人；均可在 DSH 设置调高）。
4. **投影完整性窗口**：重放对齐只回读 **Lead 会话**；插件离线期间成员子会话的事件不回补（成员产出若插件错过 live 事件会缺条）。成员全量重放对齐留 P2。
5. **轮询延迟** 2s（同 v1）。
6. **角色快照固化**（同 v1）。
7. **@解析边界**：角色名含空白无法被 @（配置端校验拦截）；围栏代码块与行内代码里的 `@名` 在解析前被剥离（`message-text.stripCodeSpans`），**不路由也不高亮**；`@名，`（标点紧贴）、全角 `＠`、`**@名**`（粗体/强调符包裹）同样不路由也不高亮——展示与路由同边界，用户应直接写 `@名`（名称以特殊字符结尾等极端形态由解析测试矩阵覆盖）。
8. **成员栏只在群聊页签内**：看普通「对话」页签时看不到成员状态（P2 可加右栏全局页签版）。
9. **压缩摘要的弱泄漏**：宿主压缩摘要可能转述 @成员 消息进 Lead 上下文（注意力管理而非保密，§5.5 接受）。
10. **重启后 running 态由活性对账自动校正（M14 / D63）**：插件重启/宿主丢失 `subagent/end` 时，`teamagents_reconcile` 与派发前自动对账会按宿主 `listDescendants` 的 `activity` 把卡住的行收口（§24.4）。**仍存在的边界**：child 被宿主省略、列举抛错/超时、服务缺失时不动状态，仍可能停在「工作中」直到人工 `retry`/`rebuild`（§17 局限 41）。
11. **mention 拉起依赖 Lead live**：成员 @ 未入群成员时以 `ctx.agents.get(roomId)` 作 `startActivation` 的 parent；Lead 不在线 → 宿主 `UNAUTHORIZED`，拉起失败走统一三段式（summary「拉起成员 X 失败：…」+ hint「稍后重试；若持续失败，检查角色配置与宿主 subagents 服务状态后重试」），**不引导 @Lead**（该分支未在真机覆盖）。
12. **折叠态与滚动跟随不持久化**：成员栏折叠状态、滚动跟随标记只存组件 state；`conversation.view` 切页签即卸载，回来复位为展开 / 贴底（P2 可接 localStorage）。
13. **`@所有人` 撞并发上限**：大房间逐成员拉起，**同一时刻在跑**的子代理超过 `maxActiveSubagents`（默认 8）时，超出的成员逐个落 system 错误、消息不回退 Lead；逃生口是 DSH 设置调高容量或改 @单人（空闲成员不占槽，见 §19.5）。
14. **`dispatch_count` 语义**：= Lead 派发 + 用户 @ + 成员 @ 三条通道的总投递次数（字段名沿用，`teamagents_roster` 按此口径展示）。
15. **停止的乐观窗口**：中断成功先在 UI 投影 ended，轮询对齐后由 `pruneSettledEnded` 收口；极端情况下（成员被重新拉起且名册未观测到中间态）标记会残留到下一次对齐——实际不可达，且下次对齐自我修正。
16. **`room_messages` 无保留策略 / GC**：消息缓存随房间寿命单调增长（没有 TTL/裁剪）；disable 时整房删除，长期大房间的库体积随历史增长（P2 再考虑保留策略）。
17. **改选分组的短暂陈旧窗口**：改选分组 = disable+enable；若两者落在两次 state 探测之间，客户端在观察到 teamName/成员数变化前（≤ 一轮 state，2s）可能仍显示旧房间的「群聊已开启」system 行，随后 tracker 复位消息面并从新房间重拉（C3）。
18. **服务端三段式文案只有中文**：Host 返回的 `error.{summary,hint,state}` 固定中文（`ui/i18n.ts` 顶部注释的仓库级约定：不做二次翻译），英文 UI 下错误信息仍是中文。
19. **产物路径的识别边界**：只认会话临时目录下的路径，代码块 / 行内代码内不识别；路径含空格时以空白为 token 终止——cwd 含空格时写成绝对路径的产物不会被识别（相对 `.teamagents/<roomId>/…` 写法仍可识别，D34）。
20. **一次性成员的上下文不跨任务**：`task` 成员每次派发新开子会话（§19.1 / D30），不记得上一轮任务；跨轮信息只能经群聊投影或产物文件传递。
21. **新增/修改 Agent preset 的生效时机**：preset 声明在 DSH 启动时装载；实测修改 profile patch 后仅重载 TeamAgents 插件（plugin_manager 关/开）列表即更新，若未出现则重启 DSH。角色绑定 preset 本身可热更（§20.4 / D37）。
22. **头像只支持内置 8 个**：不支持自定义图片上传（设计取舍：零静态资源/零上传通道，头像随 client bundle 内联；颜色染色由角色 color token 驱动，§21）。
23. **`room_tasks` 无外键、`disableRoom` 不清理任务行**（M12 / O1）：DDL 未写 FK，`disableRoom` 只删 `room_messages/room_members/rooms`。当前不可达（disable 要求房间未锁定，而流水线只能由 Lead 在首条用户消息后创建 → 房间已锁定）；若将来放开「REST 建流水线」或「解锁 disable」，须在 disable 补 `deleteRoomTasks`，否则同 session 重建房间会被残留 active 行卡成 `active-task-exists`（§22.12）。
24. **多 failTo 环在 scratch 降级时的简报轮次退化**（M12 / O4）：正常路径按档案文件名反解轮次（精确）；scratch 不可用或归档文件名不可解析时退化为 `attempts` 且不附重做原因——只影响简报文案，不参与阶段判定（§22.2 / §22.12）。
25. **`stage_child` 无索引**（M12 / O6）：`locateTaskByStageChild` 每个 `subagent/end` 一次 `room_tasks` 全表扫；台账 ≤50 行/房，暂不加索引（§22.12）。
26. **插件重启丢 `subagent/end` 由活性对账兜底（M12 → M14 / D63）**：任务行与成员行可能卡 running；M12 的人工逃生口（control retry/rebuild）保留，M14 追加自动对账（`teamagents_reconcile` + 派发前自动，§24.4）；对账不可用时的边界见局限 41。
27. **压缩建议 rebuild 仅播报、不自动执行**（M12 / D58 / A5）：常驻成员压缩后只在 system 播报同一行追加建议句，换会话需人点 rebuild（或 Lead 调 control）；自动 rebuild 是 P2（§22.12）。
28. **`ctx.agents.get` 作为 parent 的「Lead 空闲但在册」行为待真机确认**（M12 / O7）：与既有 enable/attach/mention（局限 11）同口径，宿主 asar 未展开、无法静态证实；真机点验「关闭 Lead 会话重开 → pending 阶段是否被 `agent/created` kick 自动续跑」（§22.13.10 / §22.14）。
29. **`SubagentDepthError` 与容量满共用 `subagent-limit` 处理**（M12 / O5）：深度超限是持久性错误（不会因事件自愈），阶段会停在 pending 等下一个 kick 且每事件重复播报「容量已满」；需人工 retry 或调高容量，dispatch 层细分 code 记 P2（§22.12）。
30. **档案同步写与 settle 定位查询的开销**（M12 / O11 + O8）：`writeFileSync` 在 `subagent/end` 监听器链内（单文件 KB 级可接受，超大回复多阻塞几 ms）；每个宿主子代理 end 都会做一次 `room_tasks` 反查（零匹配即返回），规模上来后可按成员表短路（§22.12）。
31. **分组写契约是 `members`-only（M13 / O3）**：Client 只发 `members`（不发 `roleIds` 回退），旧 Host（≤1.6.0）不识别 → 空名册；M13 两半必须同期升级（v1.7.0 同版本发布）。反向兼容好于预期：旧 Client → 新 Host 发 `roleIds` 时保留既有覆盖（F1 修复后），不会静默清空（§23.4）。
32. **分组覆盖只影响此后开启的房间（M13 / D3 快照）**：改分组覆盖不改已开启房间的名册快照——要生效需重开房间（disable + enable，仅在首条用户消息前可关闭）；这是快照语义的刻意取舍，不是同步缺陷（§23.5）。
33. **`members` 省略 lifecycle = 清空该成员覆盖**（M13，配置方最易踩的坑）：`{ members: [{ roleId }] }` 不是「保持原策略」而是「覆盖值写 `''` = 跟随角色库」。要保留既有覆盖请用 `roleIds`（纯选择）或把原值显式带上；`members` 是**全量替换**，未列出的成员连同覆盖一起移除（§23.4）。
34. **Client 对缺字段/脏值的降级是一等公民（M13）**：`lifecycleOverride` 缺失/`null`/未知值 → `''`（跟随角色）；`lifecycle`（生效值）缺失/非法 → `resident`；旧后端/旧数据不崩，但**策略显示会按降级值**（可能显示「跟随角色」而实际库里有覆盖——只有 Host 读到脏值时才发生，正常库不可达）（§23.7）。
35. **Client 无真实 DOM 事件派发测试（M13 / F3）**：仓库无 jsdom / react-test-renderer 且不新增依赖；覆盖边界＝「元素树上 `select.onChange` 存在且选项正确」+「组件层 handler `applyMemberLifecycleChange` 直调（归一/落 state/payload）」两段夹住中间，**React 事件系统 → setState → 重渲染这一跳无自动化覆盖**，由代码审查兜底（§23.8）。
36. **有数据的真实库升级面依赖合成 seed 测试（M13 / F8）**：M13 审查时本机真实库为空库（0 角色/0 分组/0 房间），v7→v8 在真实库副本上只验证了「版本号 + 列形状 + integrity ok + 表计数不变」；「既有成员行回填 `''`、旧分组行为不变」由合成 v7 seed（临时文件 + 手工 apply 前 7 段迁移 + 真实 v7 数据）用例保证，有数据的真实库升级待用户真机确认（§23.8）。
37. **Client/Host 双份三态归一 + `LifecycleOverride` 类型单源位置（M13 / rev-t2 O2 + rev-t1 F2）**：Host（`db.ts` 的 `toLifecycleOverride`）与 Client（`ui/logic.ts` 的 `normalizeLifecycleOverride`）各实现一份，当前口径一致但未抽公共模块；`LifecycleOverride` 定义在 Host `db.ts`，`validation.ts` 以 type-only 反向依赖（与既有校验层纪律的妥协），未抽 constants 层——均按已接受债务保留（§23.8）。**M24 / D80 更新**：`toLifecycle` 与 Client 的 `normalizeMemberLifecycle` 已删除（角色库不再有生命周期、展示只读覆盖值），双份归一收敛为「Host 覆盖值 / Client 覆盖值」两处。
38. **hero 开房浮层不显示逐人策略（M13 / F6）**：配置页列表卡片有「N 名成员覆盖会话策略」计数与色点 title「名字 · 生效策略」，但 hero 选组浮层只有 task 计数；卡片色点容器 `.ta-team-dots` 保留既有 `aria-hidden`，读屏拿不到逐人策略（成员名另有可见行）。要精确核对请去配置页（§23.7）。
39. **`roleIds` 入口的覆盖语义是迁移提示（M13）**：旧脚本/旧 Client 用 `roleIds` 重排 → 覆盖按 roleId 保留（安全）；但经 `roleIds` **新增**的成员覆盖恒为 `''`（跟随角色），要非默认策略必须改用 `members`。反过来 `members` 是全量替换：未列出的成员连同覆盖一起移除。两条入口不要混用（同时给 → 400 三段式）（§23.4）。
40. **`room_tasks` 容量上限结构性不可达（M14 / rev-t2 I2）**：单次 `pipeline_create` ≤50 条 × 一房一流水线 × `teardown` 同事务删全部行 ⇒ 正常流程峰值 50 行，`ROOM_TASK_LIMIT=200` 只是防御性护栏；验收用合成状态（测试 direct INSERT），**不要**为让它可达而放宽约束（§24.5）。
41. **活性对账只在强证据下纠正（M14 / D63）**：只认宿主 `listDescendants` 返回的 `kind:'child'` + `activity==='inactive'`；child 缺失（宿主省略）、列举抛错、服务缺失、超时、调用取消一律**零写入**、沿用旧状态。因此「插件重启丢了 end 事件 + 宿主也查不到该 child」的极端组合仍可能保持旧状态，兜底仍是手动 `retry`/`rebuild`。**宿主的 activity 时序待真机确认**：turn 之间为 `inactive`、刚拉起瞬间是否可能短暂 `inactive`——若真机出现「刚拉起即被判失联」，需加时间/状态护栏（当前刻意没有，防误杀优先）。
42. **writeScopes 只是建议性提示（M14 / D65）**：声明的工作区相对写域只用于「与其它 running 成员重叠时提示一行」，**不阻塞、不约束**任何写入；Bash / formatter / 直接文件写入都可绕过，最终 diff 仍由 Lead 复核。同一成员自身多次派发不告警（同一会话内顺序推进）。判定是**字面路径前缀、不做大小写折叠**（`Src` 与 `src` 视为不同），且**流水线阶段派发不带写域**（会把成员行 `write_scopes` 覆盖成 `[]`，建议性提示只覆盖 Lead 的手工 `teamagents_dispatch`）。（§24.6）

## 19. 一次性（任务型）成员与会话临时目录（v1.2.0 / M8）

> **v1.14 起：一次性（任务型）成员与 `lifecycle` 已移除**（§34.1「角色不再有常驻/单任务设置」、
> 迁移 v13 删 `team_members.lifecycle` 与 `roles.lifecycle`）。**会话临时目录 `.teamagents/<sessionId>/`
> 与产物 chip 仍保留**（§19.2 / §19.3 有效），§19.1 / §19.4 / §19.6 为历史记录。

### 19.1 角色生命周期：`resident` / `task`

> **已被 §31（M24 / D80，v1.11.0）取代**：`lifecycle` 不再是角色字段（迁移 v11 删列），只在任务组里逐成员设置；
> `task` 的语义也从「一次派发一个会话」改为「本轮任务内常驻、本轮结束退场」。本节保留为 M8 的历史结论。

| 值 | 语义 | 子会话复用 | 完成后状态 |
|---|---|---|---|
| `resident`（缺省） | 常驻对话成员：@ / 派发即答，跨任务保留上下文 | 同一 `child_session_id` 复用（宿主冷恢复） | `idle`，可继续 @ / 派发 |
| `task` | 一次性任务成员：派一次活、产出产物、交给下游后退场 | **每次投递都新开子会话**（上下文不跨任务） | `ended`（退场），可再次投递（再开新子会话） |

- 存 `roles.lifecycle`（迁移 v4，旧库回填 `resident`）；enable 时进成员快照（`RoomMemberSnapshot.lifecycle`），房间内稳定（角色库改生命周期不影响已开启房间，同 D3 快照语义）。
- **投递矩阵**（§9.4 判定扩展，`deliverToMember` 是唯一收口）：
  - `resident`：child 在且状态 ∈ {running, idle, error} → `subagents.prompt` 复用；其余 → `startActivation`。
  - `task`：仅 `running` → `subagents.prompt`（同一 run 内追加，IM 语义）；其余（not_started / ended / error / 异常 idle）→ **`startActivation` 新子会话**。
- `teamagents_dispatch` 对 `running` 成员维持三段式拒绝；一次性成员的文案改为「正在执行上一个一次性任务，等它退场后再派」。
- 状态机（`task`）：
  ```
  not_started ──投递──▶ running ──completed──▶ ended（退场）
                        ├──aborted──▶ ended
                        └──error / max-tokens / refusal / 未知──▶ error（可重派 = 新子会话）
  ```
  `ended` 与「中断」共用状态值；文案按生命周期区分：`task` → 「已退场」，`resident` → 「已结束」。
- slug 撞名（v1.10.5 修订，§28 / D77）：task 成员每轮新 run 的 slug 会撞上宿主 catalog 里的历史名（catalog 持久，ended 也不移除）；拉起前用 `listDescendants` 把全部 child 名并入撞名域，首次即避开；目录不可用时退回名册口径 + `-2/-3` 有界重试（旧宿主仍可能耗尽后报 `name-conflict`）。
- 上下文隔离的代价（接受）：task 成员不记得上一轮任务；跨轮信息只经群聊投影 / 产物文件传递。`dispatch_count` 对 task 成员即「任务次数」。
- **分组级覆盖优先于角色库默认（M13 / D60，v1.7.0）**：`roles.lifecycle` 仍是**角色默认**，任务组可用 `team_members.lifecycle` 逐成员覆盖它（三态 `''` / `task` / `resident`）。**生效值 = 覆盖 ?? 角色默认**——enable 时按分组取生效值写入成员快照；手选角色（enable 传 `roleIds`）取角色默认。覆盖只属于该分组（主键 `(team_id, role_id)`），不改角色库、不影响其它分组与已开启房间。动机：同一角色在不同场景职责不同——例如 Dev 在「开发组」里要单任务（每轮干净上下文、避免长上下文劣化），在「联调组」里却要常驻（全程带上下文对话）（§23）。

### 19.2 会话临时目录

- 路径：`<会话 cwd>/.teamagents/<roomSessionId>/`；`rooms.scratch_dir` 存绝对路径（迁移 v4，可空）。
- 创建：enable 时从 live Agent 的 `agent.session.header.cwd` 解析并 `mkdirSync(recursive)`；`agent/created` 重挂时幂等补齐（目录被删也能恢复）。cwd 缺失 / 创建失败 → `scratch_dir = NULL`，落一条 system 警告，**开启照常成功**（降级不阻塞）。
- `.teamagents/.gitignore` 固定写入 `*`：整个目录不进用户仓库的 `git status`（不修改用户仓库根的 `.gitignore`）。
- 章程注入（绝对路径）：
  - Lead 章程：「本会话临时目录 …；一次性成员完成后由你决定下游并派发，把产物路径写进 `context`；不要重复派发已退场的任务」。
  - 成员章程：「临时文件与中间产物写这里；收尾时在回复末尾列出产物路径（每行一个）」。
- 生命周期：**不自动清理**（可能是用户要的文件）；disable / 归档不删目录；文档写明可手动删。
- REST：`GET /teamagents/sessions/:id` 的 enabled 分支增加 `scratchDir: string | null`。

### 19.3 产物识别（`meta.artifacts`）

- 投影消息正文时识别「位于本会话临时目录下的路径」：绝对路径前缀 = `scratch_dir`；相对路径前缀 = `.teamagents/<roomSessionId>/`；代码块 / 行内代码内不识别（与 @ 同口径 `stripCodeSpans`）；去重保序 → 并入 `meta.artifacts: string[]`（与既有 `mentions` / `to_role` 合并）。
- 前端：气泡下方渲染产物 chip（点击复制路径，D19 口径）。
- `teamagents_room_context` 的消息行带 `artifacts`：**P2**（v1.2.0 先不做——Lead 从成员结算通知里已能看到最终回复与路径，避免为此改工具输出契约）。

### 19.4 交接（用户拍板：Lead 编排，D31）

- Host **不做**自动转投。一次性成员完成 → 原生 settlement 通知 Lead（含最终输出）→ Lead 决定下游并用 `teamagents_dispatch` 派发（产物路径写进 `context`）。
- 成员章程要求「收尾列出产物路径」；Lead 章程要求「不要重复派发已退场的任务」。
- **M12 回指**：**M12 已实施（v1.6.0）**——声明流水线的房间部分翻转本裁决（§22.10 / D43）：Host 判定结算并自动派发下一阶段；未声明流水线的房间维持本裁决原语义，翻转不改变结算通知与派发矩阵。最终验收由用户确认（§22.15）。

### 19.5 容量口径修正（实现期源码核实）

- 宿主容量池是**并发 activation 数**（`activation.ts:16-36` `ActivationPool`）；local 子代理回合 idle 后由 `watchLocalSettlement` → `finishDisposal` 结算并 `releaseSlot`（`manager.ts:972-1021, 1041-1105`），复用走冷恢复（`restoreTarget`，`manager.ts:1216-1264`）。**空闲成员不占槽**。
- §7.3 与局限 3 / 13 的「已拉起成员常驻即占槽」表述错误，同步修正；`dispatch` 的 `ACTIVATION_LIMIT_REACHED` hint 文案一并改。
- 实测门禁（M8 验收）：同一房间**顺序**派发 ≥9 个不同角色（默认 `maxActiveSubagents=8`）不应触发容量上限。

### 19.6 验收（M8）

- 单测：lifecycle 校验 / 迁移回填 / 快照带 lifecycle；task 投递矩阵（新开会话、running 拒绝、ended 重派、error 重派）；状态机文案；临时目录解析 / 创建失败降级 / `.gitignore`；产物提取（绝对 / 相对 / 代码块 / 去重）；state 增加 `scratchDir`；章程注入；**任务组成员带 lifecycle**。**已完成**（含 `tests/teamagents/integration-m8.test.ts` 跨层链路：enable→临时目录→dispatch→退场→产物投影）。
- 真机：插件热重载 + 真实库迁移 v4 + AI 配置工具的 `lifecycle` 往返（create/list/update/changed）+ REST 旁证 + 测试数据清理。**已完成**（2026-12-02；任务组成员 lifecycle 为真机测试反馈后追加，仅单测覆盖）。
- **待用户实机（需点一下新建会话，浏览器鉴权使自动化无法代点）**：新建空白会话 → 选含「一次性」角色的分组 → `state.scratchDir` 与磁盘目录就绪 → 派一次活（新子会话）→ 再派一次（新会话、旧上下文不在）→ 群聊产物 chip → 成员栏「已退场」→ Lead 派下游读产物。§19.5 的「顺序派发 ≥9 角色不触发容量上限」同批观察。

## 20. 角色 Agent Preset 绑定：角色专属技能与工具集（v1.3.0 / M9）

### 20.1 动机与机制

角色需要「预设 Skill」但**不能作为通用技能出现在普通 Agent 的目录里**。DSH 的 skill 注册表是**宿主层 + 按 scope 分层**的：宿主/preset 之外的 provider 注册进全局层（全员可见），**由 agent preset 常驻组合挂载的 `skill-filesystem`（或技能包插件）注册进该 preset 的层**，每个 Agent 只读自己 scope 链合并出的目录（`dsh-web-app/cordis.patch.yml:545-552` 注释；内置 `cordis` preset 的 `dsh-doc` 技能即此机制）。因此：

- **角色专属技能 = preset 里的技能目录**（`customSkillDirs` 或技能包插件），只对该 preset 的 Agent 可见；
- preset 同时决定该角色的 **persona / 工具集**（最小权限，例如「取文档」角色只给 fs + web + skill，不给 bash）；
- preset 层同名技能**覆盖**宿主同名技能（未来可给单角色定制通用技能行为）。

### 20.2 数据与语义

- `roles.agent_preset`（迁移 v5，默认 `''`）；空 = 不指定，成员沿用 Lead 的 Agent 组合（现状）。
- enable 时进成员快照（`RoomMemberSnapshot.agentPreset`），房间内稳定。
- 派发/`@` 拉起时 `startActivation({ ..., agentPreset })`；宿主把 preset 写进子会话 header（`agent-preset/selected`），冷恢复保持。
- 保存校验只校验**格式**（非空须匹配 `^[a-z0-9][a-z0-9._-]{0,63}$`，无空白/路径分隔符）；**存在性与可部署性在派发时校验**——preset 未部署/已移除 → 三段式自愈（summary「角色绑定的 Agent preset 不存在」+ hint「在配置页重新选择，或清空为继承 Lead」+ state 当前绑定）。
- 一次性（task）成员每次新开子会话仍用同一 preset，装备稳定。

### 20.3 预设列表

- `GET /teamagents/presets` → `{ available: boolean, presets: [{ id, name?, description?, broken? }], reason?: string }`。Host 经 `ctx.get('agentPresets')`（服务可选）取 `list()`；不可用时 `available:false` + 中文 reason，配置页降级为只保留「继承 Lead 的组合」与**当前绑定项**（避免保存时静默重置绑定）并提示预设服务不可用，**不阻塞**角色编辑的其它字段。
- 角色 REST / `teamagents_role` 工具的读写都带 `agentPreset`；房间 state 的 roster 行带 `agentPreset`（成员栏/成员卡可显示 preset 名）。
- 配置页：角色表单「Agent 组合」下拉（缺省「继承 Lead 的组合」）；角色卡片带 preset 徽标。

### 20.4 技能包与 preset 投放（本地优先）

- 技能：标准 `SKILL.md` 目录形态 `<role-skill-root>/<skill-name>/SKILL.md`。
- preset：profile `cordis.patch.yml` 插入 `@deepseek-ai/dsh-agent-preset` 行，`skill-filesystem.customSkillDirs` 指向角色技能根，并挂 `tool-skill` + 角色所需工具；从 `standard` 精简复制一份即可（preset 无 extends，是完整组合）。
- **目录选择**：角色技能根放 `~/.dsh/role-skills/<role>/`（或任意自定义目录），**不要**放 `~/.dsh/skills` 或项目 `.dsh/skills`——那两个是全局根，会全员可见。
- **生效时机**：preset 声明在 DSH 启动时装载；实测修改 profile patch 后**仅重载 TeamAgents 插件（plugin_manager 关/开）preset 列表即更新**，若列表里没出现则重启 DSH。TeamAgents 插件侧改动只需热重载；角色绑定 preset 后可立即派发（preset 已在 roster 中时）。

### 20.5 已知边界

- preset 是**全局可选**的：用户也能手动用该 preset 开普通会话（等于「带着这个角色装备的会话」），不属于技能泄漏。
- preset 的 `skill-filesystem` 默认 `includeDefaultRoots: true`，角色 Agent 仍能看到项目/用户根里的通用技能（通用能力 + 角色专属并存）；要「只给角色技能」可设 `includeDefaultRoots: false` 并显式列 `user-dsh` 等目录。
- Lead 自己（房间会话）的组合由用户开会话时选择的 preset 决定，TeamAgents 不能在房间内改 Lead 的 preset。

### 20.6 验收（M9）

- 单测：迁移回填 `''`、格式校验、快照/roster/state 带 agentPreset、dispatch 带/不带 agentPreset、preset 不存在三段式、`GET /presets` 正常与降级。
- 真机（已完成 2026-12-02）：插件热重载后真实库迁移 v5；`GET /teamagents/presets` 返回内置 4 个 + 本地自定义 `role-doc-reader`（技能目录 `~/.dsh/role-skills/doc-reader`，健康无 broken）；`teamagents_role` 的 `agentPreset` create/list/update（含非法值拒绝、原值不被改坏）/删除与测试数据清理全部通过。
- **待用户实机**：房间内绑定 preset 派发（成员子会话 header 带该 preset、成员按 preset 的工具/技能运行）；「角色技能仅角色可见」——用该 preset 的角色成员能看到 `role-skill-demo`，普通会话 `skill` 工具查不到；绑定不存在 preset 的三段式提示。

## 21. 角色头像与颜色染色（v1.5.0 / M11）

### 21.1 形态

- 角色 = **头像形状 × 地图色**：新增 `avatar`（内置卡通头像 id），用角色既有的 `color` token **染色**；不引入图片文件/静态资源路由，头像随 client bundle 内联发布。
- 预置 8 个**卡通人头像**（`constants.ROLE_AVATARS`，Host/Client 共用 allowlist）：`short / long / bun / curly / cap / glasses / beard / headset`（短发 / 长发 / 丸子头 / 卷发 / 鸭舌帽 / 眼镜 / 胡子 / 耳机）。造型为单色线稿（`stroke=currentColor`，统一头部+半身轮廓，发型/配饰区分），20–40px 可辨识；不用动物造型。
- 染色：外层 `data-color` → CSS `color: var(--dsw-static-<family>-500, #fallback)`（与既有 `.ta-dot` 同源色族），背景 `color-mix(in srgb, currentColor 12–16%, transparent)` 形成色块头像。
- 展示面：角色卡、角色表单（头像选择 + 染色预览；选择器含 9 项 =「自动」+ 8 个内置头像，自动项按名字散列）、成员栏行、群聊成员气泡作者行、成员卡片、@选择浮层、hero 手选角色列表。

### 21.2 数据与兼容

- 迁移 v6：`roles.avatar TEXT NOT NULL DEFAULT ''`。
- 空串 = **自动**：按角色名稳定散列取一个内置头像（同名恒定；老角色升级后自动有头像，不需要回填/迁移数据）。
- 校验：空串合法；非空必须是 8 个 id 之一（REST 与 `teamagents_role` 同口径）。
- enable 时进成员快照（`RoomMemberSnapshot.avatar`），旧快照回填 `''`；state/roster 行带 `avatar`（空 = 客户端按名散列显示）。

### 21.3 验收（M11）

- 单测：迁移回填 `''`；校验矩阵；快照/旧快照回填/state roster；`teamagents_role` 与 REST 往返；`resolveAvatar` 自动散列确定性；UI 渲染（表单头像选择与提交、角色卡、成员栏、气泡作者行、成员卡、@浮层）；i18n zh/en 双侧。
- 真机（已完成 2026-12-02）：真实库迁移 v6；REST 角色 `avatar=fox / color=violet` 往返；房间 state roster 带 `avatar`（经快照注入验证）；8 头像接触表（40px×6 色 + 24/18/16 + 自动散列）目检造型与染色正常；client bundle 含 `ta-avatar`/头像数据。
- **待用户实机**：刷新页面后在配置页给两个角色配不同头像/颜色，确认角色卡、成员栏、群聊气泡、成员卡片、@浮层、hero 手选六处一致染色与像素观感。

## 22. 开发流水线：任务队列与按序自动推进（M12 / v1.6.0，已实施）

> **v1.14 起已整体移除**（D85–D89）：`room_tasks` 表、`rooms.pipeline*` 列、`teamagents_pipeline_*` 三件工具、
> `GET /sessions/:id/pipeline` 与 `/pipeline/control`、`/sessions/:id/rebuild`、群聊页签进度条与控制按钮
> 全部删除，不留兼容层。流程编排由**流程任务组**（§34）取代。本节保留为历史设计与决策记录（D43–D59）。

> 本章**已实施（v1.6.0）**：迁移 v7、服务层、四个 Lead 工具、四条 REST 路由、Client 进度条与控制按钮均已落地，并通过四轮独立审查 + 整分支总审（总裁决 SHIP_WITH_MINOR，0 Critical / 0 必修 Important）。实施后与设计稿的**偏差、已接受债务与测试/UI 残留**见 §22.16。所有断言区分「已核实（源码）」与「设计约定」；裁决 D43–D59（§18）由 Lead 拍板（2026-12-03，§22.15），最终验收由用户确认。用户场景（原话）：「我有一个开发任务列表希望一次按顺序开发完成，如果开发、review、测试这些角色复用一个 agent 会导致上下文过长」「主Agent根据任务轮次决定重新派发新的子Agent，但是涉及到群聊上下文，这个怎么处理？」；修订轮 2 追加（原话）：「推送、部署这类角色从头到尾不重开，开发、review、测试这类角色每一轮都重开」——阶段角色的**会话策略按角色生命周期混合**（§22.2 / D57）；修订轮 3 追加（原话）：「连续开发任务，需要给插件一个重置团队的功能……」——**reset_team 团队重置**（§22.7 / D59）。

### 22.1 目标与形态

- 房间级**任务队列**：用户把开发任务列表交给 Lead，Lead 用 `teamagents_pipeline_create` 声明流水线（阶段→角色映射）+ 任务清单；任务按 `seq` 顺序逐条完成，前一条未到终态不下一条。
- 每条任务走阶段流水线（典型 dev → review → test → push → deploy）；**阶段会话策略由角色生命周期决定（D57，混合持久化；M13 起可由分组级覆盖逐成员改写，§23）**：`task` 角色（开发/review/测试类）＝**fresh**——每次派发 `startActivation` 新子会话（§19.1 已核实：task 成员每次投递新开会话，上下文不跨阶段/跨任务累积），这是用户「角色复用一个 agent 导致上下文过长」的解；`resident` 角色（推送/部署类）＝**sticky（粘滞）**——首次派发拉起，此后结算回 idle、下一任务/下一轮派发走 `deliverToMember` 的 resident 复用分支（`subagents.prompt` 追加进同一子会话），整个流水线从头到尾不换会话。
- 结算驱动推进：Host 在既有 settlement 状态机（`applySubagentEnd`，member-status.ts:84，由 host.ts:409 的插件级根监听器喂 `subagent/end`）之后接管阶段流转；**群聊历史不进入任何成员**，成员间信息走结构化交接包（§22.4——对用户核心疑问的直接回答）。
- **opt-in**：只有声明了流水线的房间（`rooms.pipeline` 非 NULL）才启用自动推进；这是 D31 的翻转边界（§22.10）。普通房间的流水线行为零变化（流水线外的通用能力 rebuild / reset_team 见 §22.7 / D58、D59）。

**走查示例（2 条任务，dev/review/test/push/deploy 五段，前三个角色 task、后两个 resident）**：

```
任务 1：dev①(新会话) → review②(新会话) → test③(新会话) → push④(拉起,粘滞) → deploy⑤(拉起,粘滞)
任务 2：dev⑥(新会话) → review⑦(新会话,判定 fail) → dev⑧(新会话,第 2 轮) → review⑨(新会话)
        → test⑩(新会话) → push(复用④) → deploy(复用⑤)
```

fresh 角色每个阶段尝试各开一个新会话（⑦ fail 回退后 ⑧⑨ 都是全新会话）；sticky 角色全程只有 push/deploy 各一个会话（④/⑤ 拉起后一直复用）——正是用户「推送、部署从头到尾不重开；开发、review、测试每轮重开」的形态。

### 22.2 数据模型（迁移 v7，设计约定）

```sql
-- v7（M12）：开发流水线（§22 / D44）。只追加，不改历史迁移（db.ts:126 惯例）。
CREATE TABLE IF NOT EXISTS room_tasks (
  room_id TEXT NOT NULL,
  task_id TEXT NOT NULL,                    -- task-<uuid>
  seq INTEGER NOT NULL,                     -- 房内任务序（1 起 = 执行顺序）
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',          -- 任务详情/验收口径（进阶段简报）
  stage TEXT NOT NULL DEFAULT '',           -- 当前阶段 id（queued/终态保留最后阶段）
  stage_status TEXT NOT NULL DEFAULT 'pending',  -- 见 §22.3 词汇表
  stage_child TEXT,                         -- 当前阶段派发的子会话 id（结算匹配 + 迟到事件守卫）
  attempts INTEGER NOT NULL DEFAULT 0,      -- 当前尝试轮次（1 起：首派 1，每回退一轮 +1；0=尚未派发）
  dispatch_no INTEGER NOT NULL DEFAULT 0,   -- 阶段派发单调计数（档案文件命名）
  status TEXT NOT NULL DEFAULT 'queued',    -- queued|active|passed|failed|cancelled
  artifacts TEXT NOT NULL DEFAULT '[]',     -- JSON 数组：任务累计产物路径（≤20）
  handoff TEXT NOT NULL DEFAULT '',         -- 最近一次阶段结论摘要（≤40 行）
  handoff_path TEXT,                        -- 结论全文档案文件绝对路径（NULL=降级）
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (room_id, task_id),
  UNIQUE (room_id, seq)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_room_tasks_one_active ON room_tasks(room_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_room_tasks_queue ON room_tasks(room_id, status, seq);
ALTER TABLE rooms ADD COLUMN pipeline TEXT;                                     -- 流水线定义 JSON（NULL=未声明）
ALTER TABLE rooms ADD COLUMN pipeline_status TEXT NOT NULL DEFAULT 'running';   -- running|paused（仅 pipeline 非 NULL 有意义）
```

- **流水线定义存 rooms 新列 JSON 而非独立表**（D44）：单房间单流水线是 1:1 关系，rooms 行数=房间数量级，读路径一次 SELECT 全带出；独立表的收益（多流水线、版本化、历史流水线归档）全部在范围外（§22.12）。

流水线定义 JSON（camelCase 键，同成员快照 json 惯例）：

```json
{
  "stages": [
    { "id": "dev", "role": "开发者", "kind": "work" },
    { "id": "review", "role": "评审者", "kind": "gate" },
    { "id": "test", "role": "测试者", "kind": "gate", "failTo": "dev" },
    { "id": "push", "role": "发布员", "kind": "work" },
    { "id": "deploy", "role": "部署员", "kind": "work" }
  ],
  "autoAdvance": true,
  "maxAttempts": 3
}
```

- **阶段模型 = 通用 stages 数组，不固定三段**（D45）：`kind: work`（执行段，`stopReason=completed` 即过）与 `kind: gate`（门禁段，按 §22.5 判定协议收口）；首阶段必须是 work；`failTo` 可选（缺省 = 第一个 work 段），必须指向已声明的 work 段（防 gate→gate 环）；阶段数 1–6，任务 1–50 条（create 校验）。
- **阶段可引用名册中任意角色，会话策略由角色快照的 lifecycle 决定**（D57，修订轮 2 放开原 D46 的 task-only 约束）：create 校验 `role` ∈ 名册快照（大小写不敏感）——**不再校验生命周期**；`task` 角色＝fresh（每派新会话，走 `deliverToMember`（dispatch.ts:324，已核实）的 task 分支）、`resident` 角色＝sticky（首拉起后走 resident 复用分支，`subagents.prompt` 追加进同一子会话，§19.1 投递矩阵两条分支都是既有行为、零新矩阵）。推送/部署类角色配置为 resident 即得「从头到尾不重开」；开发/review/测试类配置为 task 即得「每轮重开」。**取舍（用户自担）**：resident gate 会累积评审偏见与上下文（长跑后严格度漂移），建议门禁角色用 task；名册与分组里生命周期标记可见（`teamagents_roster` 的 `lifecycle` 字段），配置时即可自查。**分组级覆盖（同角色在不同分组不同策略）已于 v1.7.0 实施（§23 / D60）**：任务组里可逐成员覆盖会话策略，`fresh`/`sticky` 由 enable 时固化的**分组生效值**派生（§23.6）——「开发组里 Dev 单任务、联调组里 Dev 常驻」可直接配置，不再需要 P2。
- **attempts 语义 = 当前尝试轮次（1 起，与实现同口径）**：任一 gate 判 fail → 回 `failTo` 阶段重做、attempts+1。单回退环流水线（全部 gate 回同一个 work 段）下「每任务每阶段尝试次数 ≈ 轮数」——每轮每个阶段恰派发一次，`maxAttempts` 同时封顶了 work 段与 gate 段的尝试数；这是刻意取舍（多条 `failTo` 的多环形态不再严格等价，每阶段独立计数留 P2）。
- 词汇表全小写蛇形（与 `member_status`/`not_started`/`scratch_dir` 同风格）：`status: queued|active|passed|failed|cancelled`；`stage_status: pending|running|passed|failed|error|aborted`；`pipeline_status: running|paused`；`kind: work|gate`；阶段会话策略 `fresh|sticky`（派生自角色快照 lifecycle，非存储字段）；判定值 `pass|fail`。DB 列 snake_case；工具/REST 的 JSON 字段 camelCase（与现有代码 `memberStatus`/`scratchDir`/`dispatchCount` 同口径）。
- `idx_room_tasks_one_active` 部分唯一索引在 DB 层强制「一房最多一个 active 任务」的队列不变式。

### 22.3 流水线状态机（设计约定）

```
（一）任务级 room_tasks.status

  queued ──队首激活 / 上一任务 passed──▶ active ──末段通过（gate 判定 pass / work 段 completed）──▶ passed（→ 激活下一条）
    │                                       │
    │ skip（control）                       │ gate 判定 fail 且 attempts≥max（耗尽）
    ▼                                       ▼
  cancelled（teardown＝在途任务先收尾到此，随后整表删除，§22.7）   failed ──retry──▶ active（回首 work 段，attempts=1）

（二）阶段级 room_tasks.stage_status（active 任务的当前阶段；收口先写阶段级、再走任务级转移）

  pending ──dispatchStage（fresh＝startActivation 新会话 / sticky＝复用同会话）──▶ running ──subagent/end 收口──▶ 收口分支①–⑥（先落 stage_status，再决定去向）

  ① work 段 stopReason=completed（无判定，视同通过）→ stage_status=passed：非末段 → 下一阶段置 pending（回 dispatchStage）；末段 → 任务 passed（图一）
  ② gate 判定 pass → stage_status=passed：非末段 → 下一阶段置 pending（回 dispatchStage）；末段 → 任务 passed（图一）
  ③ gate 判定 fail → stage_status=failed：attempts<max → failTo 阶段置 pending（attempts+1，失败结论进重派简报；回 dispatchStage）
                                    attempts≥max → 任务 failed（图一）+ 队列 paused
  ④ stopReason=error/max-tokens/refusal → stage_status=error + 队列 paused
  ⑤ stopReason=aborted → stage_status=aborted + 队列 paused
  ⑥ gate 判定标记缺失/无法解析 → stage_status=error + 队列 paused
  ⑦ control retry（stage_status∈{error,aborted}）→ 当前阶段置 pending（attempts 不变；派发与闸门副作用见 §22.7 动作表）
  ⑧ control retry（running 卡死，D53）→ interrupt + markMemberEnded 止住旧行后重派全新子会话（迟到 end 事件被 stage_child 守卫忽略）

pipeline_status: running ⇄ paused（pause/resume 控制；③耗尽/④/⑤/⑥ 自动落 paused；skip/retry 隐含置回 running——§22.7 动作表末列；
                 paused 期间结算照常记账——台账必须保真，只是不再派发）
```

- 队列激活：create 时首任务置 active（stage=首 work 段、pending）；此后每条任务 passed 的同一结算事务里激活下一条。
- **sticky 阶段的结算与派发语义（D57）**：stopReason=completed 时 resident 成员行回 idle（member-status 既有行为，§8.2），任务/阶段的推进判定照常收口——sticky 与 fresh 在状态机里**无差别**，差别只在派发通道；`stage_child` 对 sticky 阶段复用派发不覆盖（回执返回同一 childId），结算事务把它置 NULL、NULL 期间迟到 end 按「不匹配」忽略（下次复用写回同一 childId）——守卫结果与「恒为同一 childId」等价；sticky 阶段的 **error 族**（error/max-tokens/refusal → 成员行 error，仍可复用，§19.1 resident 矩阵）retry 走复用分支——在**原会话**追加重试指令，不是新会话；**aborted**（用户中断）→ 成员行按 member-status 既有行为置 ended（§8.2，两种生命周期同口径）→ retry 重派**自然开新会话**（粘滞会话随中断失效，与 rebuild 效果重合）——想保住粘滞会话用 `pause`（不打断在跑阶段）而不是停止按钮。sticky 会话换新的常规入口是 `rebuild`（§22.7 / D58）。
- **收口先写阶段级再写任务级**：①/②/③ 的通过/判定值先落 `stage_status`（→passed / →failed），任务级转移随后才发生——若转移是换段（前进/回退），新段以 pending 起步、旧段值随段切换被覆盖；只有任务到终态（末段通过 / 耗尽 fail）时该值才作为冻结值保留；④/⑤/⑥由 stopReason/解析结果直接置值（不经判定）。
- 终态冻结：任务到 passed/failed/cancelled 后 `stage`/`stage_status` 保留最后值（passed 任务=末段判定值；failed 任务=失败判定所在段的 `failed`——UI「败在哪个阶段」即读它；cancelled 冻结收尾时的值），不再被任何事件改写（stage_child 守卫 + status 前置校验）。
- teardown 收尾口径（与 §22.7 动作表同口径）：在途（非终态）任务先收尾为 `cancelled`，随后 `room_tasks` 整表删除（`room_messages` 播报历史保留）——图一 cancelled 落点即此语义，不存在第二种落点。

### 22.4 群聊上下文的处理（核心小节：回答用户疑问）

**现状（已核实）**：`renderMemberCharter`（charter.ts:102）的注入 = 身份/职责/名册/临时目录/任务/补充上下文——**群聊历史从不注入成员**（现状即如此，§2 原则 8 的刻意设计）；`teamagents_room_context`（tools.ts:294，limit ≤200）只有 Lead 可用；`room_messages` 是 append-only 投影，Lead 上下文压缩只追加 compaction 事件、群记录不损（§5.5）。

**M12 的回答（D50，设计约定）**：群聊历史**不注入成员、也不注入任务简报**。推进依赖两份持久数据：**DB 台账**（`room_tasks` 任务行）+ **scratch 档案**（结论全文文件）。群聊投影降级为**播报层**——阶段流转落 system 消息、成员最终回复照常以 kind=member 进群（用户可见），但**不回灌**任何成员。用户问的「主 Agent 按任务轮次重新派发新子 Agent，群聊上下文怎么处理」——答案是：**不用处理**。群聊上下文与成员上下文本来就互不可见（现状），M12 显式固化这条边界：轮次间的信息传递不走群聊，走 Host 组装的结构化交接包。

每阶段注入构成与**行数预算**（设计约定数字）：

| 注入段 | 来源 | 预算 |
|---|---|---|
| 成员章程固定段（身份/职责/名册/交接规则） | `renderMemberCharter` 既有段 | 固定（名册行数 = 房间成员数） |
| 临时目录段 | §19.2 既有段 | 2 行 |
| 任务简报（taskLabel + task） | 任务行 title/detail + 本阶段要求 | 标题 1 行；detail ≤ 30 行且 ≤ 4000 字符（create 校验） |
| 判定协议段（仅 gate 阶段） | Host 拼装 | 3 行 |
| 上游交接包（context） | `room_tasks.handoff` + `artifacts` | 结论摘要 ≤ 40 行（超出截断 + 标注档案路径）；产物路径 ≤ 20 行 |

→ 单个成员单阶段的注入 ≈ 章程固定段 + ≤ 100 行级别，**与群聊消息总量完全解耦**：队列跑 50 个任务、群里积累几百条播报，第 151 次派发的简报仍然同规模。这正是「fresh 角色每阶段全新子会话 + 有界注入」对「复用一个 agent 上下文过长」的完整替代；sticky 角色按设计保留同一会话（用户自担，D57），其每轮注入同样只有简报 + 交接包（不灌群聊历史），膨胀速率远低于「什么都喂」的自由模式，劣化时的正解是 rebuild（D58）。

**结论全文去向**：结算时 Host 把 `lastAssistantMessage` 全文归档到 `<scratch_dir>/pipeline/<task_id>/<dispatch_no>-<round>-<stage>.md`（含判定标记与产物清单，命名用单调 `dispatch_no` 保证永不撞名）；`room_tasks.handoff` 只存截断摘要（≤40 行）、`handoff_path` 存档案绝对路径，简报摘要截断处标注「全文见 <档案路径>」。`scratch_dir` 不可用（NULL，§19.2 降级口径）→ 摘要照存 DB、全文丢弃 + system 警告（同 D32「降级不阻塞」风格）。

**Lead 侧上下文**：auto 模式下 Lead 无需转发任何信息（Host 驱动流转）；Lead 照收原生结算通知（宿主行为，不可关）——Lead 章程声明「流水线自动推进中的成员结算通知是播报，无需处理」；Lead 上下文被压缩后用 `teamagents_pipeline_status` 台账恢复现场（与 §6.1 room_context 补偿通道同哲学）。用户在群里问进度 → Lead 查 status 工具作答。

### 22.5 阶段派发与判定协议（设计约定）

**dispatchStage（唯一派发函数）**：复用 `deliverToMember`（dispatch.ts:324，已核实）收口；`MemberDelivery` 本就同时携带拉起正文（`spawnTaskLabel`/`spawnTask`/`spawnContext`）与复用正文（`promptText`）两个字段，正好承载两条路径（D57）：

- **fresh 路径**（task 角色每次派发；resident 角色首次拉起）：首 prompt = **成员章程 + 简报**（现状）——`spawnTaskLabel` = `流水线任务 #<seq>「<title>」· <stage> 阶段（第 <round> 轮）`；`spawnTask` = 任务正文（title + detail + 本阶段要求段；gate 阶段含判定协议要求）；`spawnContext` = 上游交接包（结论摘要 + 产物路径 + 重做原因）。
- **sticky 复用路径**（resident 角色非首次派发，走 `subagents.prompt` 追加进同一子会话）：`promptText` = **紧凑续派 prompt**——`renderChatHead`（charter.ts:24）正文头（与普通派发一致，成员视角无差别）+ 任务简报（taskLabel + title/detail + 本阶段要求段）+ 上游交接包；**gate 阶段的判定协议段必须在续派 prompt 里重复声明**（续派不走章程，末行标记约定不在该会话的既有上下文里）；续派不含章程（身份/职责/名册已在会话内），行数预算 ≈ 简报 + 交接包（≤ 90 行级别，比首 prompt 更小）。
- `appendBubble` = lead 定向气泡（两条路径共用），meta 扩展 `{ to_role, task_id, stage, round, dispatch_no }`（与既有 `artifacts` 合并同键，§19.3 口径）。

派发与落库同事务（沿 dispatch.ts 既有模式）：任务行 `stage_status=running`、`dispatch_no+1`；fresh 路径 `stage_child=新 childId` + 成员行 `recordDispatchSpawn`；sticky 复用路径 `stage_child` 保持同一 childId + 成员行 `recordDispatchReuse`（两函数均为 rooms.ts 既有落库口径，`dispatch_count` 计入，D24 口径不变）。

**判定协议（gate 阶段）**：

- gate 成员的**最终回复末行**必须精确写标记：`PIPELINE_VERDICT: pass` 或 `PIPELINE_VERDICT: fail`（判定依据的正文在标记行之前自由展开：评审发现/测试结果/证据，带 文件:行号；**Host 不做语义判定，只认标记**）。
- 解析规则：取结算 `lastAssistantMessage` 的**最后一个非空行**，匹配 `^PIPELINE_VERDICT\s*:\s*(pass|fail)$`（忽略首尾空白与大小写）。end payload 携带 `lastAssistantMessage?`（§7.1 已核实；现状态机只读 `id`/`stopReason`，M12 扩展消费面）。
- **解析不出来（无标记/形态异常/`lastAssistantMessage` 缺失）→ `stage_status=error` + 队列暂停 + system 播报**（D47：不默认通过、不默认失败、不猜）。理由：默认通过会把未判定的工作放行到下游；默认失败会把合格工作打回重做白烧 token；暂停 + `pipeline_control retry` 重跑该阶段是唯一既安全又可恢复的缺省。
- work 阶段无判定：`stopReason=completed` 即阶段完成（末段为 work 时任务直接 passed）。

**产物累积**：结算时从成员最终回复识别产物路径，去重并入 `room_tasks.artifacts`（上限 20，超出截断 + 播报提示）——① scratch 目录前缀路径：复用 `extractArtifacts`（artifacts.ts:125，D34 口径）；② **整行路径识别**（新，设计约定）：先过 `stripCodeSpans`（代码块/行内代码内不识别，与 @ 解析同边界），再逐行剥离可选的 `- `/`* ` 列表前缀与首尾空白，整行匹配 Windows 盘符/UNC/POSIX 绝对路径或 `.teamagents/<roomId>/` 相对前缀——比自由 token 识别严格得多（成员被章程要求「收尾列出产物路径，每行一个」），确定性可测。仓库内代码改动路径靠 ② 进台账，下游 gate 从简报里读到路径后自行打开文件。

**简报组装示例**（fresh 路径：review 阶段第 2 轮的完整首 prompt 尾部，前半是既有成员章程；sticky 续派 prompt = 下例去掉章程、保留正文头与全部简报段）：

```
[流水线任务 #3「实现登录接口」· review 阶段（第 2 轮）]
任务：实现登录接口
详情：<room_tasks.detail 原文>
[本阶段要求]
你是本阶段门禁：对照任务详情与上游产物审查；正文逐条给出发现（带 文件:行号）；
回复最后一行必须精确写判定标记：PIPELINE_VERDICT: pass 或 PIPELINE_VERDICT: fail
[补充上下文]
[上游交接] dev 阶段（第 2 轮）结论摘要（截断，全文见 <scratch>/pipeline/task-…/4-2-dev.md）：
<room_tasks.handoff 截断文本（≤40 行）>
产物路径：
- D:\mltrunk\...\LoginView.cs
[重做原因] 上一轮 review 判定不通过（第 1 轮）：<上一轮 gate 结论摘要 ≤10 行>
```

### 22.6 自动推进挂点与时序（含挂起恢复/并发/卡死）

```mermaid
sequenceDiagram
  autonumber
  participant SUB as 宿主 subagents 服务
  participant HOST as Host 半根监听器（host.ts:409）
  participant MS as member-status（既有，不动）
  participant PIPE as pipeline 状态机（新增）
  participant AG as agents 服务

  SUB->>HOST: subagent/end {id, stopReason, lastAssistantMessage?}
  HOST->>MS: applySubagentEnd（成员行收口，§8.2 既有行为不动）
  HOST->>MS: （task 成员 completed → ended 退场；resident 成员 completed → idle，均先于下一阶段派发）
  HOST->>PIPE: pipelineOnSettlement(info)
  PIPE->>PIPE: stage_child 匹配（不匹配 → 迟到/无关事件，忽略）
  PIPE->>PIPE: 判定解析 + 台账推进（单事务：任务行 + system 播报；档案文件另落盘）
  alt auto_advance 且 pipeline_status=running 且有 pending 阶段
    PIPE->>AG: agents.get(roomId)
    alt 拿到 live Lead
      PIPE->>SUB: deliverToMember（fresh＝startActivation 新会话 / sticky＝prompt 复用；同事务记 stage_child）
    else Lead 不在线
      Note over PIPE: 只推进台账、派发挂起（stage 留 pending）
      Note over HOST: agent/created → attachAgentIfRoom（lead-scope.ts:111）后 pipelineKick 补派
    end
  end
```

- **挂点链（已核实）**：`subagent/end` 根监听（host.ts:409）喂 `applySubagentEnd`（member-status.ts:84）；`subagent/start` 根监听（host.ts:402）喂 `applySubagentStart`；`agent/created`（startup/resume/clear/compact 全触发）经 `attachAgentIfRoom`（lead-scope.ts:111）重挂章程。M12 在这三条**既有链**上各加一步（end→settlement 之后推进状态机；start 与 attach→`pipelineKick`），不新增宿主事件面——自动推进的天然挂点就是这条链。kick 幂等：仅在有 pending 阶段且无在飞派发时才动作；start 事件本身不释放容量，但作为「宿主子代理机制活跃」的兜底信号多试一次派发无害（与本节「派发失败映射」的 kick 事件源口径一致：subagent/start|end + agent/created）。
- **Lead 不在线**：`startActivation` 的 parent 必须是精确 live Lead Agent（宿主 UNAUTHORIZED，§17 局限 11 已核实同因）→ 此时**只推进台账、不派发**（stage 留 pending，状态机零损失）；恢复挂点 = `agent/created` → `attachAgentIfRoom` 成功后 `pipelineKick(roomId)`（pending 阶段 + running + auto → 派发）。**首个阶段**的派发发生在 `pipeline_create` 工具调用内（parent = `exec.agent`，调用者即 live Lead，无窗口）。
- **迟到/重复事件守卫**：结算匹配键 = `room_tasks.stage_child`；不匹配（成员被重拉/ad-hoc 复用/旧 child 迟到 end）→ pipeline 忽略该事件（成员行状态机照常收口，互不干扰）；幂等：终态任务再收同 child 事件零动作。派发时 `stage_child` 覆盖为新 childId。
- **派发失败映射（设计约定）**：`subagent-limit`（容量满）→ stage 回 pending + system 播报，**等下一个 subagent/start|end 或 agent/created 事件 kick**（容量释放必然伴随 end 事件，天然自愈；不用定时器——插件重启丢定时器，事件驱动天然覆盖）；其余 DispatchError（model-config / agent-preset / name-conflict / model-preflight / subagent-failed）→ `stage_status=error` + 队列暂停（人工修复后 retry——配置类错误重试无意义）。派发为异步 fire-and-forget（监听器绝不阻塞/抛错，host.ts 既有纪律），promise 挂 catch 按上表落库播报。
- **并发竞争矩阵（设计约定）**：

| 竞争情形 | 处理 |
|---|---|
| 容量被其它在跑成员占满（ACTIVATION_LIMIT_REACHED） | stage 回 pending + 事件 kick（§19.5 已核实：容量=并发 activation，空闲不占槽；占槽者结束即释放并触发 kick） |
| 用户 @ 流水线在跑阶段的成员 | 保持既有 IM 语义（同 run 追加，§9.2）；章程引导「先完成本阶段并按协议收尾，再答复用户」；若最终回复因此缺判定标记 → 按解析失败暂停（安全兜底） |
| 用户 @ 粘滞（sticky）在跑成员 | 现状 IM 语义不变（同 run 追加，§9.2）——sticky 会话本就按轮次承载多次派发，用户 @ 与阶段续派 prompt 同队列车，无额外污染面 |
| Lead 对同一角色 ad-hoc dispatch 与 pipeline 派发重叠 | 名册行 running → `deliverToMember` 复用分支走 prompt 追加（task 与 sticky 角色同理）：阶段简报混入无关 run、判定可能缺失 → 暂停兜底；逃生口 retry/rebuild（下条） |
| 同一房间两条流水线 | 不存在：一房一流水线（D44，partial unique 不变式同族），create 重复 → 三段式先 teardown |
| pipeline 与共享任务板/官方 Agent Teams | 互不相干（room_tasks 是插件私有台账，不上共享板） |

- **卡死逃生口（D53 → D58 泛化）**：插件重启丢 `subagent/end`（§17 局限 10 已核实现状）时任务/成员卡 running。两个 control 动作都容忍 running 态、解卡机制同源（`interrupt` + `markMemberEnded`（rooms.ts:606 同口径，带 child 守卫）止住旧行）：`retry` 止住后重派（task 角色重派即全新子会话；sticky 角色行已置 ended → 重派同样新开会话——**解卡场景下 retry 与 rebuild 效果重合**）；`rebuild` 是显式「换新会话」动作（§22.7 / D58，另覆盖非卡死态的 sticky 会话劣化）。旧 run 的迟到 end 事件被新 `stage_child` 守卫忽略。名册自动对账已于 M14 接线（`teamagents_reconcile` + 派发前自动，§24.4）；人工逃生口保留用于对账不可用（child 缺失/列举失败）的场景。

### 22.7 失败策略与队列控制（设计约定）

| 结算/派发情形 | 状态机动作 | 队列 | 人工动作 |
|---|---|---|---|
| gate verdict=fail 且 attempts < max | 回 failTo 阶段 pending、attempts+1，失败结论进重派简报 | 继续（auto 派发） | — |
| gate verdict=fail 且 attempts ≥ max（耗尽） | 任务 failed | **暂停** | skip（跳下一条）或 retry（重开任务） |
| stopReason=error / max-tokens / refusal | stage=error | **暂停** | retry（不耗 attempts） |
| stopReason=aborted（用户中断成员） | stage=aborted | **暂停** | retry / skip |
| 判定标记缺失/无法解析 | stage=error | **暂停** | retry 重跑该阶段，或读档案人工裁决 |
| 派发 subagent-limit（容量满） | stage 回 pending | 继续（事件 kick） | resume 也可手动 kick |
| 派发其余 DispatchError | stage=error | **暂停** | 修复配置后 retry |

- `maxAttempts` 缺省 **3**（可声明 1–5）：门禁判定有模型严格度噪声，一次 fail 常是沟通问题而非实现问题；3 轮（首做 + 2 次重做）是「自动收敛」与「token 成本」的平衡点（D49）。
- 耗尽默认**暂停不跳过**：后续任务可能建立在失败任务的产物上（用户场景「一次按顺序开发完成」隐含顺序依赖）；显式 `skip` 才继续。`onExhausted` 可配策略（自动跳过）范围外（§22.12）。
- error 族**不自动重试**：error 可能是配置问题（模型路由/preset 坏）——自动重试重复烧钱并掩盖根因；refusal/max-tokens 同理（max-tokens 是任务过大/输出失控的信号）。error 类 retry **不消耗 attempts**（重做预算只算 verdict 驱动的回退，两个计数语义分离）。

`teamagents_pipeline_control` 动作表（D54；末列＝各动作对 `pipeline_status` 的副作用——判定缺失/error 族/aborted/耗尽全部自动落 paused，失败恢复场景下除 pause/teardown 外的动作都发生在 paused 态，不显式声明副作用则重派路径不闭合）：

| action | 语义 | 前置 | pipeline_status 副作用 |
|---|---|---|---|
| pause | pipeline_status=paused（在跑阶段不打断、结算照记账） | 任意时刻 | → paused |
| resume | 置 running + kick（派 pending 阶段） | paused | → running（只恢复闸门，不改任何任务行） |
| skip | 任务 → cancelled（active 时先按 D53 止住在跑阶段）；队列继续下一条 | taskId；任务非 passed 且非 cancelled（已终态 → 三段式拒绝） | → running + kick 下一条首阶段（auto 模式；跳过即恢复：失败暂停的来源正是被跳过的任务） |
| retry | error 族 → 重派当前阶段（attempts 不变；fresh＝新会话、**sticky＝原会话追加重试指令**，D57）；aborted → 成员行已置 ended（member-status 既有，§8.2）→ 重派自然新会话（粘滞随中断失效）；failed → 重开任务（回首 work 段，attempts=1）；running 卡死 → interrupt+markMemberEnded 后重派（D53，解卡场景与 rebuild 效果重合） | taskId；任务非 queued（尚未开始 → 三段式拒绝，等激活或用 skip） | → running + kick 重派目标（auto 模式；与 resume 分工：retry＝修复任务行并连带恢复闸门，resume＝只恢复闸门） |
| rebuild | 目标任务的当前 **sticky 阶段换新会话**：interrupt（如在跑）+ markMemberEnded + 原阶段重派**全新子会话**（attempts 不变、简报复拼、重装成员章程 + 当前 preset 技能面，D58）；当前阶段为 fresh → 三段式（一次性角色每派本就是新会话，用 retry） | taskId | → running + kick 重派目标（同 retry 口径） |
| advance | manual 模式驱动键：派发当前 pending 阶段（auto_advance=false 时用） | running 且有 pending 阶段 | 不变（paused 下调用 → 三段式提示先 resume） |
| teardown | 在途任务先收尾为 cancelled，随后删 `rooms.pipeline` 与全部任务行（播报历史保留在 room_messages） | confirm:true；有 running 阶段 → 三段式（先暂停等结算或 skip） | 定义随行删除，闸门不复存在；回执 `pipelineStatus` 保留 `running` 哨兵值（无业务意义，仅为客户端字段形状稳定） |

- **skip/retry 隐含置回 running 的理由**：若 retry 只重派不置 running，重派阶段的结算会被派发闸门（§22.6 mermaid 的「pipeline_status=running」条件）挡住——retry 退化成「每步手动」的隐式 manual 模式，与 D49「人工修复后 retry 恢复自动收敛」相悖；顺序流水线里失败暂停的唯一来源就是被 skip/retry 的目标任务，连带恢复是唯一自洽解读（此处显式声明而非隐含）。
- **实现前置比初稿更严（口径对齐）**：skip 拒绝已 `cancelled` 的任务、retry 拒绝仍 `queued` 的任务（无意义动作给三段式而不是静默成功）；`advance` 在 paused 下三段式提示先 resume。create 与 control 的回执可带可选诊断键 `dispatched:false` + `dispatchReason`（取值集合见 §22.8）。
- **manual 模式（autoAdvance=false）下的二次触发**：skip/retry/rebuild 置 running 后**不自动派发**——重派目标与 skip 激活的下一条都停在 pending，由 Lead 的下一次 `advance` 派出（上表「kick」仅在 auto 模式发生）。口径一句话：**置 running 恢复的是派发闸门，auto_advance 决定派发是否自动发生**。
- **rebuild 与 retry 的分工（D58）**：retry＝恢复推进（sticky 走复用分支、沿用原会话），rebuild＝换新会话（fresh charter 重装；preset/技能面在拉起时装配、对后续 preset 更新不感知，**只有新会话才拿到当前约束**——这是 rebuild 独立存在的理由，也是长任务里 sticky 会话上下文劣化/压缩后的正解）。解卡（running 卡死）场景两者效果重合（都经 interrupt + markMemberEnded，行置 ended 后重派必然新会话）。
- **流水线外通用面（D58，同批做）**：任意房间的常驻成员「重建」＝interrupt（如在跑）+ markMemberEnded，**零新状态机**——行置 ended 后，下一次派发/@ 自然走 §19.1 resident 分支的 ended → startActivation 新会话（复用既有投递矩阵）。入口：REST `POST /teamagents/sessions/:sessionId/rebuild`（body `{ roleId }`）+ 成员栏「重建」按钮（停止按钮旁，§22.9）。**路由选择理由**：与 interrupt（`POST …/interrupt { roleId }`）同构的动作路由——同寻址风格、同 body 形状、同错误族三段式，不引入 `members/:role` 子资源层级；**不并入 interrupt 路由**——interrupt 的契约是「停止在跑成员」（对 idle/error 成员是幂等 no-op），rebuild 的契约是「无论当前状态都强制置 ended 使下次派发新开」，两者合并会让前置校验与三段式文案互相纠缠。
- **上下文压缩播报（自动建议，D58）**：插件已能看到成员子会话的压缩事件（§5.5 投影管线——成员压缩本就落 system 消息）：**常驻（resident）成员**的压缩播报在**同一行**追加建议句「；建议 rebuild 换新会话以重装章程与技能面」（system 气泡是居中 pill、无 `white-space:pre-wrap`，不另起一行、也不重复「上下文已压缩」；Lead 与 task 成员保持既有文案）；**自动 rebuild（压缩即换会话）放 P2**（§22.12）——压缩后成员仍可正常工作，自动换会话会打断进行中的多轮上下文，交给人拍板。

**房间级动作 `reset_team`（D59，修订轮 3，独立于 pipeline_control）**：Lead 主动的「阶段边界」操作——用户口径「连续开发任务……由主Agent根据任务流程进行重建，重建就是将那些单轮角色Agent从调度管理中清理掉，之后@的是新的角色Agent」。

- **语义**：对全部 **task 生命周期成员**清理调度簿记（单事务）：running 成员先 `interrupt` + `markMemberEnded`（同 D53 机制，落 system 播报「已中断」）；随后 `child_session_id` / `child_name` 置 NULL、`member_status → not_started`、`dispatch_count → 0`。**resident 成员一律不动**（与 D57 粘滞语义对齐：常驻从头到尾保留）。角色名册快照、`room_messages` 历史、scratch 产物目录都不动。**迟到 end 事件无竞态**：清理后 `room_members.child_session_id` 为 NULL，member-status 按 child 反查未命中、既有幂等直接忽略（member-status.ts:49-59 反查路径，已核实）；若流水线尚存任务行（paused 未 teardown 的非典型路径），被中断的当前阶段成员其 end 事件仍会命中任务行 `stage_child`、按 §22.3 ⑤ 收口为 aborted——台账如实，retry 重派即新会话。
- **`dispatch_count` 归零的口径**（D59）：用户口径「从调度管理中清理掉」＝计数也归零（重置后的「任务次数」从下一批重新起算）；备选口径「保留累计计数」**已否决**（A3，§22.15；实现是同一 UPDATE 去掉一列，无结构差异）。
- **与 pipeline 互斥**：`pipeline_status=running` 时三段式拒绝（流水线拥有阶段角色的派发状态；先 pause/teardown）。**典型用法**：一条流水线跑完 → `teardown` → `reset_team` → 贴下一批任务清单建新流水线——「由主Agent根据任务流程进行」的阶段边界节奏。
- **收尾播报**（system）：「团队已重置：N 个一次性成员已清理（M 个在跑已中断），@成员 将拉起全新子代理」。回执计数口径：`cleared` = 房间内**全部** task 成员数（含本就 `not_started` 的；幂等重复 reset 仍计全部，不因「本次未改动」而降为 0），`interrupted` = 本次实际中断的在跑成员数。
- **事实澄清（帮读者理解 delta）**：task 成员 ended 后再派发**本来就开新子会话**（§19.1 已核实投递矩阵）；reset_team 的增量＝阶段边界的**显式簿记清理**——名册回「已重置（还未激活）」（not_started + joined_at 保留）、`dispatch_count` 归零、清扫残留 idle/error/running 态、`child_name` 置 NULL；清理后 @成员 拉起的是全新子代理（新 childId、重装章程与当前 preset）。**注意（v1.10.5 修订）**：`child_name` 置 NULL **不会**让 slug 撞名域「收敛」——宿主 subagent catalog 是持久的，清空名册只会让 slug 从基础名重来并撞上历史名；撞名域改由 `listDescendants` 预置（§28 / D77）。
- **触发面**：Lead 工具 `teamagents_reset_team`（when: isRoomLead，主入口——「由主Agent根据任务流程进行」）+ REST `POST /teamagents/sessions/:sessionId/reset-team`（UI 按钮后端）+ 群聊页签/成员栏「重置团队」按钮（带确认弹层，沿用 useOverlayFocus 纪律，§22.9）。无 confirm 参数（破坏面有界：仅调度簿记，会话日志/名册/产物全保留；UI 按钮的确认弹层是人侧护栏）。
- **不进 pipeline_control 动作表的分工理由**：pipeline_control 的动作都以 taskId 定位、语义是「流水线任务的推进控制」；reset_team 是房间级动作、无任务定位、作用于成员簿记——粒度与语义不同，并入会让「taskId 可选」的契约含糊。独立工具/REST 与 interrupt / rebuild 同构（动作路由风格）。

**rebuild / reset_team / skip·retry 分工对照表**（三者互补，各自前置见 §22.7 动作表与本块）：

| 动作 | 粒度 / 目标 | 机制 | 定位参数 | 适用场景 |
|---|---|---|---|---|
| skip / retry（pipeline_control） | 单个流水线任务 | 任务行状态修复 + 连带恢复闸门（I1 口径） | taskId | 流水线任务恢复推进 |
| rebuild（pipeline_control + REST） | 单个 sticky 阶段 / 单个常驻成员 | interrupt + markMemberEnded + 重派**全新子会话**（重装章程 + 当前 preset） | taskId（流水线）/ roleId（REST） | 定点换新会话：上下文劣化、压缩损失、preset 更新（D58） |
| reset_team（独立工具 + REST） | 房间级批量：**全部 task 成员** | interrupt（如在跑）+ 簿记清理（child NULL / not_started / 计数 0），resident 不动 | 无（房间本身） | 阶段边界：整批一次性成员退场重置，@成员 即全新子代理（D59） |

### 22.8 工具与 REST 契约（设计约定）

工具（全部 `when: isRoomLead`，execute 第一步校验调用者、三段式自愈、返回 `jsonSafe`——§10 同纪律）：

| 工具 | 签名 | 说明 |
|---|---|---|
| `teamagents_pipeline_create` | `{ stages: [{id, role, kind, failTo?}], tasks: [{title, detail?}], autoAdvance?, maxAttempts? }` | 声明流水线 + 批量建任务；校验见下；首任务即时激活，auto 模式首个阶段在工具调用内派发（parent=exec.agent）；**manual 模式（autoAdvance=false）不派发首段**，由 Lead 的 `advance` 逐段驱动 |
| `teamagents_pipeline_status` | `{}` | 台账：定义摘要 + pipeline_status + 任务表（seq/title/stage/stageStatus/attempts/status/产物计数）+ active 任务 handoff 摘要（≤10 行） |
| `teamagents_pipeline_control` | `{ action: pause\|resume\|skip\|retry\|rebuild\|advance\|teardown, taskId?, confirm? }` | 队列控制（§22.7 表；rebuild＝sticky 阶段换新会话，D58） |
| `teamagents_reset_team` | `{}` | 团队重置：清理全部一次性（task）成员的调度簿记，@成员 即全新子代理（D59，房间级、不进 control 动作表）；pipeline running 时三段式拒绝 |

- **`dispatched` / `dispatchReason`（create 与 control 回执的可选诊断键）**：`dispatched:false` 时 `dispatchReason` 取值集合 = `manual-mode`（manual 模式不派发）/ `lead-offline`（Lead 不在册：台账已推进、派发挂起等 kick）/ `subagent-limit`（容量满：阶段回 pending 等事件 kick）/ `inflight`（已有在飞派发）/ `paused`（闸门暂停）/ `task-not-pending`（目标阶段不在 pending）/ `task-changed`（派发窗口内任务被取消或推进：子会话已拉起但不计入台账，属正常并发回收）/ `db-unavailable`（库不可用）。

- **create 校验矩阵**（全三段式）：stages 1–6 段；`id` 匹配 `^[a-z][a-z0-9_]{0,15}$` 且段内唯一；`role` ∈ 名册快照（大小写不敏感）——**不校验生命周期**（task/resident 均合法，会话策略由快照 lifecycle 决定，D57）；首段 kind=work；`failTo`（若有）指向已声明 work 段；tasks 1–50 条；title 非空 ≤80 字符；detail ≤4000 字符且 ≤30 行；autoAdvance 布尔缺省 true；maxAttempts 整数 1–5 缺省 3。
- 校验失败文案示例（三段式）：

```
名册里没有阶段角色「CodeReviewer」。
把 stages[].role 改成名册里的角色名（不区分大小写）；teamagents_roster 可查看名册。注意角色的会话策略由其生命周期决定：task＝每阶段新会话、resident＝粘滞复用——推送/部署类建议 resident，开发/评审/测试类建议 task。
请求未被处理，流水线未创建。
```

```
开发流水线正在自动推进（pipeline_status=running），不能重置团队。
先 teamagents_pipeline_control({action:'pause'}) 暂停并等当前阶段结算，或 {action:'teardown'} 拆除流水线后重试；典型节奏是流水线跑完 → teardown → reset_team → 贴下一批任务清单。
请求未被处理，团队簿记未改动。
```

- **与既有工具的关系**：`teamagents_dispatch` 在流水线房间照常可用（ad-hoc 派发，互不拦截，竞争后果见 §22.6 表）；`roster`/`room_context`/`post`/`mention` 不变；派发气泡 meta 扩展 `{task_id, stage, round, dispatch_no}`。**Lead 章程追加段**（`pipeline` 非 NULL 才渲染，renderLeadCharter（charter.ts:52）扩展）：「本房间已声明开发流水线（N 阶段 / M 任务，自动推进 开/关）：自动推进中的成员结算通知是播报，无需你转发或派发；用户问进度用 teamagents_pipeline_status；暂停/跳过/重试/重建用 teamagents_pipeline_control（sticky 阶段上下文劣化时用 rebuild 换新会话）。」
- **REST**（§13.2 追加**四**路由，错误口径与 enable/interrupt 同三段式）：

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/teamagents/sessions/:sessionId/pipeline` | 两态：未声明 `{enabled:false}`；已声明 → 定义 + pipeline_status + 任务表（群聊页签 2s 轮询数据源） |
| POST | `/teamagents/sessions/:sessionId/pipeline/control` | `{action, taskId?, confirm?}`（UI 控制按钮入口） |
| POST | `/teamagents/sessions/:sessionId/rebuild` | `{roleId}`：常驻成员重建（流水线外通用面，D58；动作路由与 interrupt 同构，理由见 §22.7） |
| POST | `/teamagents/sessions/:sessionId/reset-team` | 团队重置：清理全部 task 成员簿记（D59；UI「重置团队」按钮后端，pipeline running 时三段式拒绝） |

创建/teardown 仅走 Lead 工具（REST 创建流水线 P2）——创建的自然入口是用户在聊天里贴任务列表、Lead 组装声明，REST 面只服务展示与控制。流水线外成员重建只给 REST + 成员栏按钮（Agent 工具面留 P2：Lead 需要时用户点按钮，或流水线房间走 control rebuild）。

### 22.9 Client UI（M12 必须 vs P2）

- **进度条**（M12 必须）：群聊页签消息流上方固定条——`任务 3/12 · 实现 login · dev ✓ review ● test ○ push ◆ · 第 2/3 轮`；阶段点按 stages 序渲染，**形状区分会话策略（D57）**：fresh 段（task 角色）○（未到）/●（进行）/✓（完成）、sticky 段（resident 角色）◇（未到）/◆（进行）/✓（完成），sticky 阶段点 `title` 提示「粘滞：常驻角色，全程同一会话」；failed/error/aborted 态在条下加一行红色摘要（handoff 首行截 80 字符）。数据源 = 页签选中时与 state 同拍 2s 拉 `GET /pipeline`（页签未选中不拉——进度条仅在页签内渲染，轮询节奏对齐 §8.4）。
- **控制按钮**（M12 必须）：进度条右侧 暂停/继续、跳过（带确认弹层——取消该任务）、重试（failed/error/aborted 态出现）、**重建**（当前阶段为 sticky 时出现，D58——换新会话）→ POST control；失败行内三段式提示（与成员栏停止按钮同交互口径）。
- **播报消息**（M12 必须）：阶段流转 system 文案族（表见 §22.6/§22.7 场景对应），`meta` 带 `{pipeline: {taskId, seq, stage, round}}` → 客户端在 system 气泡旁渲染小徽标 chip「任务 3 · review」（meta 通道既有）；成员最终回复照常 kind=member 气泡（含判定标记行，用户直接看到 verdict）。文案示例：「流水线 · 任务 3「实现登录」：review 阶段判定不通过，回退 dev 重做（第 2 轮 / 上限 3 轮）」「流水线 · 任务 3「实现登录」：test 阶段回复未包含判定标记（PIPELINE_VERDICT），队列已暂停；重跑该阶段用 pipeline_control retry」「发布员 上下文已压缩，建议 rebuild」。
- **pipeline 派发不落「已入群」**（M12 必须，D55）：`deliverToMember` 每次 spawn 都落「已入群」（dispatch.ts:403-413，M8 现状）——50 任务队列下是刷屏；`MemberDelivery` 增加可选 quiet 标志，pipeline 派发传 true（「阶段开始」播报已含成员名）。成员退场 system（「已完成任务并退场」，member-status 既有）与阶段判定播报并存属不同层语义，合并降噪 P2。
- **member-bar 除新增「重建」按钮外不动**：阶段成员 running 时照常显示「工作中」（member_status 驱动，免费获得）；修订轮 2 在停止按钮旁加「重建」（仅常驻成员行显示，D58 流水线外通用面）→ POST `/teamagents/sessions/:id/rebuild`，交互与停止按钮同口径（失败行内三段式）。
- **「重置团队」按钮**（M12 必须，D59 修订轮 3）：群聊页签进度条控制区/成员栏头部，带确认弹层（文案说明只清一次性成员簿记、常驻成员与历史不动；沿用 useOverlayFocus 纪律）→ POST `/teamagents/sessions/:id/reset-team`；pipeline running 时按服务端三段式文案行内提示。
- **P2**：任务全览浮层（点进度条展开 ≤50 条列表）、阶段时间线视图、进度条常驻「对话」页签、`teamagents_room_context` 行带 pipeline meta、流式阶段进度、流水线外成员重建的 Agent 工具面。

### 22.10 旧房间兼容与 D31 翻转边界（D43 / D56）

- v7 迁移只追加（MIGRATIONS push，db.ts:126 惯例）：新表 + rooms 两列；既有房间 `pipeline=NULL`、`pipeline_status='running'`（该值仅在 pipeline 非 NULL 时有意义，读路径以前者为前提）。**无回填、旧库零损失**；PRAGMA user_version 6→7。
- **v8（M13 / D60，§23.2）**：只追加 `team_members.lifecycle TEXT NOT NULL DEFAULT ''`；无回填、不写数据行、历史 7 段迁移未改，旧分组成员按 `''`（未覆盖）读 → 行为与升级前完全一致（快照取角色默认）；`PRAGMA user_version` 7→8。对 M12 流水线的影响只有一个方向：**新开房间**的阶段 `fresh/sticky` 跟随 enable 时的分组生效值（§23.6）；已开启房间按既有快照、零变化。
- **D31 翻转的精确范围**：原裁决「Host 不做自动转投，一次性成员完成后由 Lead 决定下游并 dispatch」（§19.4）。M12 翻转为——**仅当房间声明了流水线**：该房间内流水线阶段的结算由 Host 判定并自动派发下一阶段（或按失败策略暂停）；**未声明流水线的房间**（含全部既有房间）维持 D31 原语义一字不变：Lead 决定下游、Host 不转投。翻转不改变结算通知本身（Lead 照收原生通知）与派发矩阵（`deliverToMember` 不动，只是多一个调用方）。
- 非 pipeline 房间的**流水线行为**零变化（进单测断言）：无 room_tasks 行、流水线工具对非声明房间三段式拒绝、章程无流水线段、D31 原语义路径回归全绿。rebuild 与 reset_team（REST 路由 + 按钮）是**独立通用能力**，对全部房间（含未声明流水线）可用——属新增功能面而非既有行为路径的变化，D56 的「零行为变化」断言按此口径收窄为「零流水线行为变化」。

### 22.11 容量与边界

- 顺序流水线**同一时刻最多 1 个在跑阶段**（单 active 任务 × 单 running stage）：默认 `maxActiveSubagents=8`（§19.5 已核实：容量池=并发 activation、空闲成员不占槽）下流水线恒占 ≤1 槽；与用户 @常驻成员、Lead 原生 subagent、其它房间并存——占满时 pipeline 等事件 kick（§22.6），不抢占、无重试风暴。
- 名册人数与阶段角色数无关（同一角色可出现在多个阶段——每阶段独立子会话，slug 复用既有撞名重试）；队列上限 50 任务 × 6 阶段（create 校验）；`meta`/`artifacts`/`handoff` 全部有界（≤20 路径 / ≤40 行）。sticky 成员 idle 期间不占容量槽（§19.5 已核实口径）——push/deploy 类常驻角色全程粘滞不挤占并发预算，只有它正在执行的那一段占 1 槽。
- 台账查询复杂度：status 工具与 REST 走 `(room_id, status, seq)` 索引扫描 + handoff 摘要截断（不搬全文）；播报量：50 任务 × 3 阶段 ≈ 数百条投影进 room_messages（无 GC，§17 局限 16 叠加，§22.13 记录）。

### 22.12 范围外（M12 不做，P2/P3）

- 并行多任务（多 active 任务并发）、任务依赖 DAG、动态插队/重排/追加任务（teardown 后重建是唯一逃生口）
- 每阶段独立尝试计数（多 failTo 环的精确口径）、`onExhausted` 可配策略（耗尽自动跳过下一条）
- 自动修复循环深度策略（自动插入 fix 段）、判定标记的多语言/JSON 形态
- **自动 rebuild**（成员压缩即自动换会话，D58——只播报建议不自动执行）。原「per-group 生命周期覆盖」已于 v1.7.0 实施，移出范围外（§23 / D60）。
- REST 创建流水线、跨房间共享队列、任务板同步官方 Agent Teams（§16 既有范围外）、流水线外成员重建的 Agent 工具面
- 成员间自由协商/群聊历史注入成员（那是 §2 原则 8 与 §22.4 的刻意边界，永不开放）
- 名册自动对账（`listDescendants` 接线）——**已由 M14 实施（§24.4 / D63）**，此处仅留历史记录
- **`room_tasks` 外键与 disable 清理**：DDL 无 FK，`disableRoom` 不删 `room_tasks`（当前不可达：disable 仅未锁定房间、流水线只能在锁定后创建；若将来放开 REST 建流水线/解锁 disable，须在 disable 补 `deleteRoomTasks`，否则残留 active 行会把同 session 重建卡成 `active-task-exists`；§17 局限 23）
- **`stage_child` 索引**：`locateTaskByStageChild` 每次 `subagent/end` 全表扫；台账 ≤50 行/房，暂不加 `(room_id, stage_child)` 索引（§17 局限 25）
- **`SubagentDepthError` 与容量满解耦**：当前共用 `subagent-limit` 处理，持久性深度错误会保持 pending、无限等事件 kick 且每事件重复播报「容量已满」；后续在 dispatch 层细分 code（§17 局限 29）
- **派发纪元（dispatch epoch）校验**：某次 `startActivation` 仍处于 await 时，rebuild/retry 提交后该在飞派发仍会把任务行写回 running + 旧 child（in-flight 胜出；同步段无窗口、await 段有）；根治要给派发加纪元号并在写回前校验
- **档案同步写与 settle 定位查询的规模优化**：`writeFileSync` 在 `subagent/end` 监听器链内（KB 级可接受）；每个宿主子代理 end 都做一次 `room_tasks` 反查（零匹配即返回），规模上来后可先用成员表短路（§17 局限 30）
- **多 failTo 环在 scratch 降级时的精确轮次**：有档案时按文件名反解精确；降级时退化为 attempts 且不附重做原因（并入上方「每阶段独立尝试计数」条，§17 局限 24）

### 22.13 已知风险与开放问题（修订轮 3 起含拍板口径标注）

1. **判定协议依从性**：模型不写末行标记 → 暂停（D47）。缓解：章程 + 简报双处声明协议、retry 重跑；真机验收需专门量一次依从率。开放项已拍板（A2，§22.15）：一律暂停，不自动按 fail；「连续 2 次缺失自动 fail」已否决、保留 P2 可配。
2. **auto 模式下 Lead 结算通知噪音**：每阶段一条原生通知进 Lead inbox（宿主行为不可关），50 任务 ≈ 150 条。缓解：章程声明免处理 + 宿主压缩 + 台账恢复；开放：自动推进房间的 settlement 静默（无宿主 API，短期不可能）。
3. **maxAttempts=3 的缺省值**：已拍板缺省 **3**（A1，§22.15）；2 可按流水线声明覆盖（用户可改配置，非缺省）。
4. **同角色 ad-hoc 派发与 pipeline 重叠**的 run 混流（§22.6 竞争表）——暂停兜底 + retry；根治要 per-stage 子代理名隔离（P2）。
5. **局限 10 已由 M14 活性对账缓解**：插件重启丢 end → 任务行与成员行可能卡 running；D53 的人工逃生口（retry/rebuild）保留，M14 追加自动对账（§24.4 / D63）；对账不可用的边界见 §17 局限 41。
6. **档案文件与台账一致性**：档案写失败降级只留摘要（D32 风格）——评审确认可接受。
7. **播报量**：长队列下数百条 system 投影 + 每阶段 4–5 条消息（退场/判定/成员回复/lead 气泡/阶段开始）——可接受但记录在案；「已入群」已按 D55 静默。
8. **sticky 成员长跑的上下文膨胀**（D57 修订轮 2 新增）：常驻角色全程同一会话，多轮任务后上下文增长、宿主压缩摘要损失细节、preset/技能面更新不感知。缓解：§5.5 压缩播报 + 同行建议句（§22.7）、rebuild 显式换新会话（D58）；要不要按轮数自动提示 rebuild 留开放。
9. **sticky gate 的偏见累积**（D57 修订轮 2 新增）：常驻评审/测试角色跨任务累积立场与上下文（对同一开发者产出先入为主、严格度漂移）。用户自担（配置时名册/分组的 lifecycle 标记可见，门禁角色建议 task）；**v1.7.0 起可在分组里逐成员覆盖会话策略**（同角色在不同分组不同策略，§23 / D60），同一房间内仍由该房间的快照决定。
10. **`ctx.agents.get` 作为 parent 的「Lead 空闲但在册」行为未经真机验证**（O7）：与既有 enable/attach/mention（§17 局限 11）同口径，宿主源码本机为 asar 未展开、无法静态证实；真机点验「关闭 Lead 会话再重开 → pending 阶段是否被 `agent/created` kick 自动续跑」（§22.14）。
11. **`lead-offline` / `inflight` 时工具回 `{ok:true}` 而实际未派发**（O9）：瞬态自愈（下次事件 kick），但用户侧无信号；用 `teamagents_pipeline_status` 自证，真机确认可接受。
12. **在飞派发与 rebuild/retry 的竞争**（原 T2 O6 残留）：`startActivation` await 期间提交的控制动作会被该在飞派发写回覆盖（in-flight 胜出）；同步段无窗口、await 段有，兜底靠再次 retry/rebuild；派发纪元校验记 P2（§22.12）。

### 22.14 验收标准（M12 实施验收口径；实测数字与残留见 §22.16，风格对齐 §19.6/§20.6/§21.3）

- **单测矩阵**（vitest 内存库、不真拉 Agent，§14 纪律）：
  - 状态机全分支：队首激活、末段 pass → 任务 passed → 激活下一条、fail 回退（failTo 缺省与显式）、耗尽 → failed+暂停、error/max-tokens/refusal → 暂停、aborted → 暂停、判定缺失 → 暂停、pause/resume/skip/retry/rebuild/advance/teardown 全动作、迟到 end（stage_child 不匹配）忽略、重复 end 幂等、终态冻结、**sticky 阶段结算**（completed → 成员行回 idle、任务推进照常，D57）。
  - 判定协议解析：pass/fail 标记、大小写/空白容差、末行后空行、无标记、`lastAssistantMessage` 缺失、多行正文截断（40 行）、产物整行路径识别（`- ` 前缀/代码块内不识别/超 20 截断/去重保序）。
  - 失败策略边界：attempts 计数与重置、retry 不耗 attempts、failTo 指向校验、teardown confirm 前置。
  - **I1 闸门副作用回归（修复轮 1 的缺口收口）**：skip/retry/rebuild 成功后 `pipeline_status=running` 断言；manual 模式（autoAdvance=false）下三者后**不自动派发**（pending 保持，`advance` 才派）；retry 重派阶段的结算照常自动推进（修复前会被派发闸门卡住的回归用例）；paused 下调用 `advance` → 三段式提示先 resume。
  - **sticky 派发矩阵（D57）**：resident 首拉起（startActivation + 静默入群）/idle 复用（recordDispatchReuse、`stage_child` 保持同一 childId）/error 复用/aborted 后 retry（成员行已置 ended → 重派新会话，粘滞随中断失效）/续派 prompt 组装（含 gate 判定协议段与正文头、不含章程）/mixed 流水线全链（task+resident 混编，含一次 gate fail 回退与 sticky 复用续跑，对照 §22.1 走查示例）。
  - **rebuild（D58）**：pipeline rebuild（sticky 阶段换新 childId、attempts 不变、简报复拼、重装章程；副作用置 running + kick；fresh 阶段 → 三段式拒绝）；流水线外 REST rebuild（idle/error/running 各态 → interrupt（如在跑）+ 行置 ended，下次派发走 startActivation 新会话）；旧 run 迟到 end 事件被新 `stage_child` 守卫忽略。
  - **reset_team（D59）**：五态清理矩阵（not_started 幂等 / ended / idle / error / running+interrupt——running 先 interrupt+markMemberEnded+「已中断」播报再清理）；**resident 成员行不动**断言；`child_session_id`/`child_name` 置 NULL、`member_status=not_started`、**`dispatch_count` 归零**；迟到 end 事件被 member-status child 反查未命中忽略（含「paused 流水线任务行 stage_child 仍收口 aborted」的非典型路径）；`pipeline_status=running` 三段式拒绝；清理后 @成员 / dispatch 派发 childId 为新值（slug 从宿主 catalog 的已用名之后继续，§28 / D77——**不再**期望「重置后回到基础名」）；收尾播报文案与计数（N 清理 / M 中断）。
  - 挂起恢复：Lead 缺席（agents.get 缺席）→ 只推进台账；agent/created → kick 补派；auto_advance=false 的 advance；首阶段 create 工具内派发（exec.agent 作 parent）。
  - 并发竞争：容量满（假 startActivation 抛 ACTIVATION_LIMIT_REACHED）→ pending + 事件 kick；@ 在跑成员（fresh 与 sticky 两条复用路径）判定容错；ad-hoc dispatch 重叠。
  - 迁移：v6→v7 升级、新库全量、非 pipeline 房间零流水线行为变化断言、partial unique index（一房一 active）冲突拒绝。
  - 工具契约：create 校验矩阵（角色不在名册/无 work 段/failTo 指向 gate/任务超限/超长 detail；**生命周期不校验**——resident 角色合法断言）、status 输出形状、control 动作矩阵（含 rebuild）、quiet 派发（无「已入群」）。
  - 简报组装：行数预算（detail 30 行/4000 字符、handoff 40 行、产物 20 行）、档案路径拼接、scratch 缺失降级、续派 prompt 与首 prompt 的段差集断言。
  - UI 渲染：进度条 fresh/sticky 阶段点（○/◇ 未到、●/◆ 进行、✓ 完成）与 sticky title 提示、重建按钮（仅常驻成员行/仅 sticky 当前阶段出现）、压缩播报同行建议句文案（单行、不重复「上下文已压缩」）。
- **真机清单**：**用本机真实 `~/.dsh/teamagents/teamagents.db` 跑一次 v6→v7 迁移并核对 `state.db.version=7`、旧房间 `pipeline` 全 NULL 且群聊记录不丢**；三任务 × 三阶段队列含一次 fail 回退与一次 error 暂停全程跑通；mixed 流水线（task+resident 混编）对照 §22.1 走查跑一遍；暂停/恢复/跳过/重试/重建按钮；常驻成员触发压缩 → 播报同行建议句 → rebuild → 新会话（preset/技能面重装）；**teardown → reset_team → 新一批任务清单重建流水线的完整阶段边界节奏**（reset_team REST 旁证：running 拒绝 / 收尾播报 / 清理后 @ 拉起新 childId）；**Lead 离线（关闭会话重开）→ pending 阶段被 `agent/created` kick 自动续跑**（O7）；**长队列（≥10 任务）观察「已入群」静默是否生效、播报量是否可接受**；容量竞争（@ 多个常驻成员跑满时流水线排队不抢）；REST 旁证（pipeline GET/POST + rebuild + reset-team）；`npm run check` 绿。
- **用户实机点验清单**：新建会话选混合分组（task 开发/review/测试 + resident 推送/部署）→ 群里贴任务列表让 Lead 建 pipeline → 观察进度条阶段点形状（fresh ○●✓ / sticky ◇◆✓）/播报/成员回复里的判定标记 → push/deploy 只拉起一次、后续轮次复用（对照走查示例）→ 中途暂停再继续 → 跳过一条 → 全队列完成后逐任务读 scratch 档案 → 点一次成员栏「重建」确认常驻成员换新会话 → 让 Lead 跑完 teardown + reset_team 再贴下一批任务（确认一次性成员全部回「未入群」、@ 后是全新子代理、常驻成员仍在）→ 期间 @ 在跑成员观察判定容错（预期：最终回复含判定标记则照常推进，否则暂停提示 retry）。

### 22.15 实施裁决记录（Lead 拍板 2026-12-03；实施与最终验收归用户）

用户授权（原话）：「待拍板的你先决定吧，记录下，按照你想法设计，然后进入开发环节，全部开发测试完成后你给我列一下，全部完成之后我看一下再决定吧」。下表逐条记录拍板项与备选（备选不删，标注处置）。**总口径 A7**：D43–D59 全部条目视为「Lead 已拍板、进入实施」，最终验收由用户确认——§18 各行与相关小节的批复状态措辞已按此口径替换。

| # | 拍板项 | 裁决（生效口径） | 理由 | 备选处置 |
|---|---|---|---|---|
| A1 | maxAttempts 缺省值 | **3**（1–5 可声明，§22.7/D49） | 门禁判定有模型严格度噪声，一次 fail 常是沟通问题；首做 + 2 次重做是「自动收敛」与「token 成本」的平衡点 | 备选 2：**用户可改配置，非缺省**（按流水线声明覆盖） |
| A2 | 判定标记缺失的缺省 | **一律 stage=error + 队列暂停 + 人工 retry**，不自动按 fail（§22.5/D47） | 默认 fail 会把合格工作打回重做白烧 token；暂停是唯一双向安全缺省；retry 成本可控 | 备选「连续 2 次缺失自动按 fail」：**已否决**，保留 P2 可配项（§22.12） |
| A3 | reset_team 后 dispatch_count | **归零**（§22.7/D59） | 用户口径「从调度管理中清理掉」＝计数也归零；重置后「任务次数」从下一批重新起算，与「@ 的是新的角色 Agent」心智一致 | 备选「保留累计计数」：**已否决**（实现是同一 UPDATE 去掉一列，验收时若反悔可低成本切换） |
| A4 | reset_team 遇 pipeline running | **三段式拒绝**（先 pause/teardown），不自动暂停（§22.7/D59） | 流水线拥有阶段角色的派发状态；自动暂停会让「重置」隐式改变推进语义，违反 I1 显式闸门口径 | 备选「自动暂停后执行」：**已否决** |
| A5 | rebuild 触发方式 | **只手动触发**（control rebuild / REST+UI 按钮）；压缩自动建议播报保留（§22.7/D58） | 压缩后成员仍可正常工作，自动换会话会打断进行中的多轮上下文；人拍板成本可控 | 自动 rebuild（压缩即换会话）：明确 **P2**（§22.12） |
| A6 | sticky 阶段允许 gate | **允许**（用户自担偏见/上下文累积）；文档建议 gate 优先用 task 角色，不强制（§22.2/D57） | 用户场景明确要混合；名册 lifecycle 标记可见可自查；强制会挡住「常驻测试员」类合法用法 | 备选「create 校验拒绝 resident gate」：**已否决**（违背 D57 混合持久化的用户意图） |
| A7 | 全部裁决的状态 | **D43–D59 视为「Lead 已拍板（2026-12-03）、进入实施」**，行文统一为「Lead 已拍板（2026-12-03），最终验收由用户确认」 | 用户授权「按照你想法设计，然后进入开发环节，全部完成之后我看一下再决定」——拍板前置、验收后置 | §22 章首状态行与 §15 行已在实施合入时一并更新为「已实施（v1.6.0）」（§22.16） |
| A8 | 修订轮 2 遗留 N1/N2 | **纳入本轮顺手改掉，不留到实施**：N1＝§22.3 图二补 work 段 completed 落点（新分支①「无判定视同通过」＋全分支重编号①–⑧）；N2＝§22.14 补 I1 闸门副作用回归断言组（置 running / manual 不自动派发 / retry 后结算自动推进 / paused 下 advance 三段式） | 文档语义缺口在实施前闭环，避免实现者按旧图/旧断言编码 | — |

### 22.16 实施偏差与已知债务（v1.6.0 收口）

**状态**：M12 已实施并发布 v1.6.0（2026-12-03）。代码经 T1–T4 四轮独立只读审查 + 整分支总审（总裁决 SHIP_WITH_MINOR：0 Critical / 0 必修 Important），收尾修复轮后门禁自测 **56 文件 / 1266 例全绿**，`npm run check` 四门绿（typecheck / vitest / check:plugin / check:docs）。本节记录「实现与设计稿有差异」的口径、测试/UI 残留与已知债务——**文档不写得比代码乐观**。

**一、实现与设计稿的差异（代码已定，文档按此对齐）**

1. **manual 模式 create 不派发首段**：`autoAdvance=false` 时首任务只激活为 active/pending，由 Lead 的 `advance` 逐段驱动；设计稿「首个阶段在工具调用内派发」仅对 auto 成立（§22.8）。
2. **`reset_team.cleared` 计全部 task 成员**：回执 `cleared` = 房间内全部 task 成员数（含本就 `not_started` 的；幂等重复 reset 仍计全部），`interrupted` = 本次实际中断在跑成员数（§22.7）。
3. **`rebuild` 对 `not_started` 成员返回 `memberStatus:'not_started'`**：其余（idle/error/ended）返回 `'ended'`——如实反映清理前状态，比设计示例的固定 `"ended"` 更精确（§22.7）。
4. **teardown 回执 `pipelineStatus` 是 `running` 哨兵**：定义已随行删除、该值无业务意义，只为客户端字段形状稳定（§22.7 动作表）。
5. **skip/retry 前置比动作表初稿更严**：skip 拒绝已 `cancelled` 的任务、retry 拒绝仍 `queued` 的任务（无意义动作给三段式，不静默成功）（§22.7）。
6. **`dispatchReason` 实际取值集合**：`manual-mode` / `lead-offline` / `subagent-limit` / `inflight` / `paused` / `task-not-pending` / `task-changed` / `db-unavailable`；其中 `task-changed` 表示派发窗口内任务被取消/推进（子会话已拉起但不计入台账），已补进工具 schema 描述（§22.8）。
7. **压缩播报建议句是「同行追加」而非「追加一行」**（R1-N1）：system 气泡是居中 pill、`.ta-bubble-system` 无 `white-space:pre-wrap`，`\n` 会塌成空格且会让「上下文已压缩」在同句重复——实现为在同一行以「；」追加「建议 rebuild 换新会话以重装章程与技能面」，不重复完整后缀（§5.5 / §22.7 / D58；`tests/teamagents/project.test.ts` 三态断言锁死「无换行、不重复」）。
8. **交接简报抬头按「是否真为上一轮」三重判定**：实现区分「重做原因 / 同段重跑 / 紧邻上一段」，非紧邻时如实标注来源阶段并降级文案，而非固定写「上一轮（第 N 轮）」（§22.5 的简报示例为示意，非逐字契约）。
9. **sticky 阶段 `stage_child` 结算后置 NULL**：复用派发不覆盖、回执返回同一 childId，NULL 期间迟到事件按「不匹配」忽略——与设计「恒为同一 childId」行为等价（§22.3）。
10. **`attempts` 统一为「当前尝试轮次（1 起）」**：首派 1、每回退一轮 +1；`maxAttempts` 同时封顶 work 段与 gate 段的尝试数（§22.2）。
11. **`changed` 的成员差异有两条路径口径（M13 / D61）**：`members` 补丁按**有序**逐位比较（仅重排也报 `members`）；`roleIds` 补丁按**集合**比较，重排由 `roleIds` 自身表达、成员增删或覆盖变化才补报 `members`。这是刻意的路径区分（否则 roleIds 重排会重复报两次），M12 既有 `changed` 用例全部继续通过（§23.4）。

**二、测试与 UI 残留（非阻塞，不影响发版）**

- **启动扫描 kick 分支无直测**（M9）：`host.ts` 启动时对已 live 房间 Lead 的 `pipelineKick` 无断言（§22.14 真机清单覆盖该路径）。
- **Client 容器级异步交互无组件级直测**（M12）：`confirm → POST → onChanged → 3s 提示清理`、busy 连点等容器串联未直测；`runPipelineAction` / `runResetTeamAction` 服务层本身有测。
- **进度条 stale 只有 `title` + 透明度**（M7）：2s 轮询闪断时用户可能只看到「变淡」，没有可见文案。

**三、已知债务落点索引（逐项都有落点，无悬空项）**

| 债务 | 落点 |
|---|---|
| 无 FK / `disableRoom` 不清理任务行 | §17 局限 23、§22.12 |
| 多 failTo 环在 scratch 降级时的轮次口径退化 | §17 局限 24、§22.12 |
| `stage_child` 无索引（≤50 行/房） | §17 局限 25、§22.12 |
| 插件重启丢 end 时成员/阶段卡 running | M12 人工逃生口（retry/rebuild）；**M14 起自动对账兜底**（`teamagents_reconcile` + 派发前自动，§24.4 / D63）；极端组合（child 缺失/列举不可用）仍需人工（§17 局限 41） |
| 压缩建议 rebuild 仅播报、不自动执行 | §17 局限 27、§22.12 |
| `ctx.agents.get` live 假设待真机确认（O7） | §17 局限 28、§22.13.10、§22.14 |
| `SubagentDepthError` 与容量满共用 `subagent-limit`（O5） | §17 局限 29、§22.12 |
| 档案同步写 / settle 定位查询的规模开销（O11/O8） | §17 局限 30、§22.12 |
| 在飞派发胜出（原 T2 O6） | §22.13.12、§22.12 |

**四、真机点验项（用户侧，属最终验收）**

按 §22.14 真机清单执行，重点四条：

1. 用**本机真实 `~/.dsh/teamagents/teamagents.db`** 跑一次 v6→v7 迁移，核对 `state.db.version=7`、旧房间 `rooms.pipeline` 全 NULL、群聊记录零丢失。
2. **Lead 关闭会话再重开**：有 pending 阶段时观察是否被 `agent/created` kick 自动续跑（O7；静态无法证实的宿主行为）。
3. **常驻成员触发压缩** → 群聊 system 播报含「建议 rebuild」同行句 → 点 rebuild → 确认换新子会话、章程与当前 preset/技能面重装。
4. **长队列（≥10 任务）**：观察「已入群」静默是否生效、播报量是否可接受（不刷屏）、进度条在 2s 轮询下不闪断。

## 23. 分组级成员生命周期 override（v1.7.0 / M13，已实施）

> **v1.14 起已整体移除**：`team_members.lifecycle` 列（迁移 v13）与 `members` 写路径、三态选择器、
> `lifecycle/lifecycleOverride` 视图字段全部删除；角色会话策略改由流程节点上的 `keepSession` 表达（§34.4）。
> 本节保留为历史设计与决策记录（D60–D61）。

> 用户需求原话：「我希望的是在分组中选择角色是否是单任务（就是一轮任务做完，下一轮任务重建新Agent）」。M13 已实施并发布 v1.7.0（2026-12-03），代码经 T1/T1b/T1c（Host 半）+ T2/T2b（Client 半）多轮独立审查与整分支总审（总裁决 SHIP_WITH_MINOR，0 Critical；F1/F2/F3/F4/F5 已在收尾轮全部修掉），门禁 **60 文件 / 1347 例全绿**。裁决 D60（override 语义与两条写路径）、D61（`changed` 的 `members` 口径）见 §18；本章记录**实施口径**，最终验收由用户确认。

### 23.1 动机

角色库的 `roles.lifecycle` 是**全局默认**（§19.1，D29），但同一个角色在不同场景里职责不同：Dev 在「开发流水线组」里应当**单任务**（每轮任务新开会话、上下文干净，避免长跑劣化），在「联调/答疑组」里却应当**常驻**（全程带上下文对话）。M12 已把流水线的 fresh/sticky 会话策略挂在角色生命周期上（§22.2 / D57），当时明确把「同一角色在不同分组不同策略」记为 P2——本需求（M13）把它做掉：**把策略选择下沉到分组成员维度**，角色库只提供默认值。

### 23.2 数据模型（迁移 v8）

```sql
-- v8（M13 / D60）：分组级成员生命周期覆盖。只追加，不改历史迁移。
-- team_members.lifecycle：''（缺省）= 未覆盖，跟随角色库 roles.lifecycle；'task' / 'resident' =
-- 本分组对这个成员的覆盖。生效值 = lifecycle || roles.lifecycle。旧库升级后既有成员由 DEFAULT
-- 回填空串——未覆盖，行为与升级前完全一致（分组快照取角色默认）。
ALTER TABLE team_members ADD COLUMN lifecycle TEXT NOT NULL DEFAULT '';
```

- `MIGRATIONS.length` 7→8；`PRAGMA user_version` 7→8；历史 7 段迁移一字未改。旧库升级**不写任何数据行**，`lifecycle` 由 `DEFAULT ''` 回填（不是 NULL、不是覆盖值）；`PRAGMA integrity_check` 在真实库副本上验证 ok、各表计数不变。
- **三态**：`LifecycleOverride = '' | 'task' | 'resident'`。`''` = 未覆盖（跟随角色库）；`task` = 本分组覆盖为单任务；`resident` = 本分组覆盖为常驻。
- **生效值**：`lifecycle = lifecycleOverride || roles.lifecycle`（空串回落角色默认）。`TeamRoleEntry` 同时给两个投影：`lifecycle`（生效值，喂快照/流水线/名册）与 `lifecycleOverride`（覆盖值，喂配置页回填与 `changed` 比较）：

  ```ts
  export type RoleLifecycle = 'resident' | 'task';
  export type LifecycleOverride = '' | RoleLifecycle; // '' = 未覆盖
  export interface TeamRoleEntry {
    roleId: string;
    name: string; description: string; color: string; sort: number;
    lifecycle: RoleLifecycle;              // 生效值 = lifecycleOverride || role.lifecycle
    lifecycleOverride: LifecycleOverride;  // '' = 跟随角色库
  }
  ```

- **脏值归一**：`team_members.lifecycle` 只认 `resident`/`task`，其它值（历史脏数据/NULL，实际不可达）一律按 `''`（未覆盖）读回；角色库 `roles.lifecycle` 未知值退回缺省 `resident`——两条读路径都不崩（`db.ts` `toLifecycleOverride` / `toLifecycle`）。
- **同一角色在不同分组可并存相反策略**：`team_members` 主键 `(team_id, role_id)` 结构性保证；改 A 组的覆盖不改角色库、不影响 B 组。角色被删除时其 `team_members` 行级联删除（覆盖随之消失）。

### 23.3 语义与生效

| 覆盖值 | 生效值 | 语义 | 子会话复用 | 流水线阶段（§23.6） |
|---|---|---|---|---|
| `''`（缺省 / 跟随角色） | 角色库 `roles.lifecycle` | 不覆盖，完全跟随角色默认 | 按角色默认 | 按角色默认 |
| `task` | `task` | **单任务**：每轮任务完成后重建新 Agent（派发即新开子会话、完成即退场；上下文不跨任务） | 每次投递 `startActivation` 新会话（§19.1 投递矩阵 task 分支） | **fresh**（每阶段新会话） |
| `resident` | `resident` | **常驻**：全程复用同一会话，跨任务保留上下文 | 首拉起后 `subagents.prompt` 复用同一 `child_session_id` | **sticky**（全程同一会话，含 rebuild 换新） |

- 覆盖只表示「本分组对这个成员的策略」；**角色本身与其它分组不受影响**。角色库改 `lifecycle` 后，未覆盖的成员在下次读取/下次 enable 时跟随新默认（配置页「跟随角色（当前：…）」实时显示），已开启房间仍按 enable 快照（§23.5）。
- 名册/房间状态/流水线读的都是**生效值**（`TeamRoleEntry.lifecycle` / 成员快照 `lifecycle`），没有第二套派生逻辑。

### 23.4 两条写路径与 `changed`（D60 / D61）

任务组成员输入**二选一**（同时给 → `FieldValidationError`，REST 400 / 工具三段式，field=`members`）：

1. **`members: [{ roleId, lifecycle? }]`（新入口，显式全量）**：数组顺序即成员顺序；`lifecycle` 省略或 `''` = **清空该成员覆盖**（不是保留！）；`task`/`resident` = 设覆盖。出现即**全量替换**成员清单与覆盖——未列出的成员连同覆盖一起移除。校验：`roleId` 非空、数组内去重保序、`lifecycle` 只认三态、`members: null` = 清空成员。这是 Client 配置页唯一的写形状。
2. **`roleIds: string[]`（旧入口，纯选择/排序）**：只表达「选哪些角色、什么顺序」，**保留分组既有覆盖**（按 roleId 从旧行沿用；被移除角色的覆盖随之丢弃）；经它**新增**的成员覆盖恒为 `''`（跟随角色）。兼容旧脚本/旧 Client，也是 rev-t1 F1 的裁决口径——旧入口不得静默清空已有覆盖。
3. **两者都不出现（只改 name/description）**：成员清单与覆盖全保留（`updateTeam` 按当前名册 + `lifecycleOverride` 原样回写）。

`changed` 口径矩阵（任务组 `update`；`changedFields` + `memberRowDiff`）：

| 请求 | 覆盖结果 | `changed` |
|---|---|---|
| `PUT { members: [B, A] }`（覆盖值不变、仅重排） | 顺序落库（`sort` 变） | `['members']`（有序逐位比较——M13 总审 F1 修复后的口径） |
| `PUT { members: [与库中相同] }` | 不变 | `[]`（真的没变） |
| `PUT { members: [{A, lifecycle:''}] }`（显式清空） | A 覆盖清空、回落角色默认 | `['members']` |
| `PUT { members: [{A, lifecycle:'task'}] }`（改覆盖） | A 覆盖生效 | `['members']` |
| `PUT { roleIds: [B, A] }`（重排） | 覆盖随 roleId 保留、顺序变 | `['roleIds']`（重排已由 roleIds 表达，不重复报 members） |
| `PUT { roleIds: [A] }`（移除 B） | A 覆盖保留、B 连覆盖丢弃 | `['roleIds', 'members']`（成员集合变了才补报） |
| `PUT { name }`（仅改名） | 顺序与覆盖全保留 | `['name']` |

- 空数组**严格** = 无实际改动（工具 output schema 文案同步，总审 F2）；`members` 与 `roleIds` 可同现于 `roleIds` 路径移除角色的场景（前者表示成员行/覆盖集合变了，后者表示成员清单变了）。
- create 没有既有覆盖：`roleIds` 归一成「全部 `''`」的 members（与升级前行为一致）。

### 23.5 enable 快照固化生效值（D3）

- **按分组开启（`{ teamId }`）**：`enableRoom` 读 `getTeam()` 名册（已带生效值）建 `roleId → entry.lifecycle` 映射，落 `room_members.snapshot.lifecycle` 时用**生效值**（`team_members.lifecycle` 覆盖 ?? 角色库默认）。快照 JSON 结构与键序未变（`lifecycle` 值仍只有 `resident`/`task`，不是覆盖值）。
- **手选角色开启（`{ roleIds }`）**：不传分组映射（`lifecycleByRole = null`）→ `snapshotOfRole(role)` 取角色默认，与升级前逐字节一致。
- **D3 快照语义**：改分组覆盖**只影响此后开启的房间**；已开启房间按 enable 时的快照继续运行（名册、成员栏、流水线全部读快照）。disable 整房删除 → 重开必须重新 enable → 按当时生效值重新快照，无「旧覆盖残留」路径。
- 停用角色（`enabled=false`）开启时跳过、覆盖不会让停用成员复活（既有语义不变）。旧快照缺 `lifecycle` 字段回填 `resident`，旧房间语义零变化。

### 23.6 对 M12 流水线的影响（本次需求的核心链路）

- M12 的 fresh/sticky **不是**运行时再查角色库，而是读 `DispatchRoom.members[].lifecycle`（来自 `room_members.snapshot`，`pipeline-api.ts` `lifecycleOf` / `stageViews`：`fresh = lifecycle !== 'resident'`）。因此**分组覆盖在 enable 时已经固化进成员快照 → 直接决定该房间每个阶段的 fresh/sticky**，流水线与派发/重建/reset 同源，无需任何额外接线。
- 效果：同一角色在两个分组分别覆盖成 `task` / `resident` → 两个房间的同一阶段分别得到 fresh / sticky；名册里查不到阶段角色时 `fresh` 降级 `true`（既有容错）。
- **端到端测试（总审 F5，已补）**：`tests/teamagents/pipeline-api.test.ts` 用真数据层 + 假 subagents 造 A/B 两房间（Dev 默认 resident、Reviewer 默认 task，在 A/B 组相反覆盖），`createPipelineForRoom` 后断言 `GET /pipeline` 投影的 `stages[].fresh` 完全翻转（A `[Dev:true, Reviewer:false]`、B `[Dev:false, Reviewer:true]`）——若 `fresh` 读角色库默认，A 会是 `[false,true]`，用例直接证伪；另一例断言 enable 后改角色库默认不改变既有房间 `fresh`（D3 快照）。「同一角色两组相反覆盖各自 enable」另有 `db-team-lifecycle.test.ts` 用例直测 `getRoomState` 名册。
- 已开启房间不受后续改覆盖影响（D3）：改完覆盖要新建会话/重开房间才生效。

### 23.7 Client UI（配置页 → 任务组 → 成员行「会话策略」）

- **三态选择器**：每个已选成员行第二行（换行）一个原生 `<select>`，固定顺序 **跟随角色（`''`，缺省）/ 单任务（`task`）/ 常驻（`resident`）**；下方副标题：跟随态「跟随角色（当前：常驻|单任务）」（取角色库实时值、弱化文字色）、单任务「每轮任务完成后重建新 Agent」、常驻「全程复用同一会话」。
- **两种徽标分工（避免同屏矛盾）**：覆盖态（`task`/`resident`）给「已覆盖」徽标（title「已覆盖角色库默认（单任务）」）；跟随态且角色默认是 task 时给**弱化**「角色默认：单任务」徽标（虚线 + 次要色，`data-source="role-default"`）——不再用「一次性」强措辞，避免「一次性」与「常驻」同时出现在一行。
- **添加成员候选**：`QA（角色默认：单任务）`——候选下拉预判角色库默认，添加后覆盖值重置 `''`（去重、空 id no-op）。
- **可访问性**：`aria-label="{name} 的会话策略，当前{生效值}"`（覆盖后会随生效值变化）。
- **排序/移除**：覆盖以 roleId 键控，上移/下移只动成员顺序、覆盖跟随角色；移除成员连带删其覆盖键；脏检查只比较当前成员（残留覆盖键不会把表单永久标脏）。
- **列表卡片**：色点 title「名字 · 生效策略」+ 有覆盖时一行「N 名成员覆盖会话策略」（只计 enable 会编入的启用成员）。
- **写形状**：`POST/PUT /teamagents/teams` 的 body 为 `{ name, description, members: [{ roleId, lifecycle }] }`（**只发 members**，不发 roleIds）；读 `GET /teams` 的成员条目取 `lifecycleOverride`，缺失/`null`/脏值归一 `''`、`lifecycle` 缺失/非法归一 `resident`（旧后端/旧数据不崩）。

### 23.8 兼容性、已知边界与验收

**兼容性**：迁移 v8 只追加、旧库零损失（§22.10）；旧分组成员 `''` → 生效值 = 角色默认，行为与升级前一致；旧房间快照语义不变。写契约是 `members`-only（Client 不回落 `roleIds`），Client 与 Host 必须**同期升级**（v1.7.0 同版本发布）；反向（旧 Client → 新 Host 发 `roleIds`）因「保留既有覆盖」而安全。

**已接受债务**（逐项落 §17 局限 31–39）：Client 无真实 DOM 事件派发测试（元素树接线 + handler 直调夹住最后一跳）、Client 读字段缺失降级、真实库升级面依赖合成 v7 seed、Client/Host 双份三态归一与 `LifecycleOverride` 类型单源位置、hero 浮层不显示逐人策略、`roleIds` 入口的覆盖语义迁移提示。

**验收（已完成）**：

- 单测（`npm run check` 四门绿；`tests/teamagents` **60 文件 / 1347 例全绿**）：v7→v8 升级（临时文件 + 手工 apply 前 7 段 + 真实 v7 数据 seed、重开幂等）；三态往返与 `members ''` 显式清空；`roleIds` 路径按 roleId 保留/丢弃覆盖、仅改名保留；两组相反覆盖各自 enable 快照相反；覆盖 → enable → 流水线 `fresh` 端到端；工具/REST 契约与 `changed` 矩阵；三态选择器渲染/aria/徽标互斥/候选默认/卡片计数/payload。
- 静态面：typecheck、build（产物 `index.js` / `client.js`）、`check:plugin`、`check:docs`。

**真机点验待用户（GUI 无法自动化）**：

1. 真实库迁移 v8：`GET /teamagents/state` 的 `state.db.version=8`，旧角色/分组/房间数据零丢失（本机库若仍为空，先造 2 角色 + 2 分组）。
2. 同一角色放进两个分组、分别设为相反策略（单任务 / 常驻）→ 各自新建会话开房 → 成员栏徽标/名册 lifecycle 相反；建流水线看阶段 `fresh`/`sticky`（进度条 ○●✓ vs ◇◆✓）是否跟随分组策略。
3. 改分组覆盖后**已开启房间不变**、新开房间生效；旧分组打开编辑不保存 → 保存后 `changed=[]` 且覆盖不变。
4. 配置页成员行三态切换、徽标（已覆盖 / 角色默认）、读屏 aria；hero 选组卡片计数与配置页口径一致。

## 24. 与宿主 Agent Teams 的关系与 M14 借鉴落地（v1.8.0 / M14，已实施）

### 24.1 结论：不依赖宿主 Team 模式

**TeamAgents 与宿主「智能体团队协作」（`@deepseek-ai/dsh-agent-team` + `@deepseek-ai/dsh-tool-agent-team`）是两个并列插件，无依赖关系；开启 TeamAgents 不需要开启宿主 Team 模式，反之亦然。**

| 事实 | 依据 |
|---|---|
| Host 半 hard inject 只有 `webServer, tools, agents, subagents`，**没有 `agentTeams`** | host.ts:82 |
| 全仓源码对 `ctx.agentTeams` 零调用（两处注释只为把章程插在宿主 `TEAM_POLICY` 段位序号处，稳定 system 前缀） | lead-scope.ts:58、tools.ts:4 |
| 宿主 Team 模式真正门控的只有两样：4 个 `team_task_*` 工具 + 一段 `team:policy` system prompt，均在 `dsh-tool-agent-team` 用 `when: isEnabled` 实现 | dsh-tool-agent-team/README.zh.md §策略与工具 |
| `subagent` / `subagent_fork` / `send_message` / `list_agents` / `wait_agent` 属 subagent 工具包，「始终可用」，与 Team 模式无关；成员生命周期、容量、拆除也由 subagent 运行时负责（Team「不拥有 Agent」） | dsh-agent-team/README.zh.md §等待与中断/§Dispose、dsh-tool-agent-team/README.zh.md §何时选择 |
| TeamAgents 成员 = subagents 服务里的真子会话：拉起走 `startActivation`、复用走 `prompt`，与 Team 模式无关 | dispatch.ts:324 投递矩阵 |

**开启后的副作用（不阻塞，只是成本）**：房间 Lead 与**每个成员**每请求多 4 个任务 schema + 一段固定 policy 文本（约 1k tokens）；房间内出现两套任务板（`room_tasks` 与 `team_task_*`），插件 UI 不展示后者。**建议房间会话不开**；已全局 `defaultEnabled: true` 也不影响功能正确性。

### 24.2 借鉴取舍（搬 / 不搬）

| 宿主能力 | 宿主做法 | 本插件决定 |
|---|---|---|
| 成员活性发现 | `subagents.listDescendants(rootSessionId)`：`activity: running\|inactive`，按父目录前序，缺失的 Session 直接省略，坏分支只给诊断 | **搬**（§24.4，D63）：解掉「漏 end 事件 → 卡 running 只能人工 retry」这条债务 |
| 任务板上限 | `maxTasks: 256`（未删除任务数）：上限是校验过的部署值，耗尽报类型化错误，**不复用 id** | **搬**（§24.5，D64）：每房 200 行，超限拒绝并给处置建议，不自动删用户数据 |
| writeScopes 重叠提示 | 任务可携带工作区相对写域；两个 in-progress 任务重叠**只警告、绝不阻止** | **搬**（§24.6，D65）：`teamagents_dispatch` 可选参数，与其它 running 成员比较，警告附在工具结果 |
| 归属修订 CAS | 每次任务修改必须带 `expectedRevision`，过期报 `TEAM_TASK_STALE_REVISION` | **不搬**（D68）：流水线是 Host 单写者 + inflight 窗口，成员不写 `room_tasks`，CAS 无对手方；**触发条件已记录** |
| 树收尾 | `drainDescendants(parents)`：关闭准入并停止整棵树，直到根离开注册表 | **不搬**（D67）：本插件不拥有根会话生命周期；`disableRoom` 只删未锁定房间（此时不可能有活跃成员）且会话继续可用，drain 的「关闭准入直到根离开」会误伤该会话后续的正常 subagent 使用 |
| 会话日志当唯一真源 | Lead 日志持有任务事实，浏览器视图是纯投影 | **不搬**：本插件需跨会话持久（角色库/任务组/配置页），SQLite 才是真源（§12） |
| DAG 依赖就绪 | 任务声明 `blockedBy`，依赖全完成才可 claim | **不搬**：流水线是线性阶段图 + gate（§22.3），DAG 是另一个产品形态 |
| 成员通信 | 标准 `send_message` + 收件箱 | **不搬**：本插件有统一投递矩阵（`deliverToMember`）与「群里看得见」的产品约束（§9.4） |
| `team:policy` 文本 | 一段固定协调策略，KV-cache 稳定的 system 段 | **不搬**：成员章程已更细（职责/名册/交接规则/一次性语义/临时目录，§7.1） |

### 24.3 M14 范围（三件，v1.8.0）

1. **活性对账**（D63，§24.4）：新增 `teamagents_reconcile` 工具 + 派发复用前的自动对账。
2. **任务板容量上限 + 结算降级显式化**（D64/D66，§24.5/§24.7）。
3. **writeScopes 建议性重叠提示**（D65，§24.6）。

### 24.4 活性对账的语义（D63）

**证据口径（保守，只认强证据）**：一次 `listDescendants(roomSessionId)`，取 `kind:'child'` 行的 `activity`。

- 成员行 `member_status='running'` 且 child 在列表里 `activity='inactive'` → **确定已结束**，按「未知结束原因」收口：`task` 生命周期 → `ended`，`resident` → `idle`；播报一条 system「<名> 已失联（对账纠正）：按结束处理」。
- child **不在列表里**（宿主明确「缺失的 Session 被省略」）→ **不作为证据**，状态不动（避免误杀：目录不可达/宿主版本差异都会造成缺失）。
- 列举抛错/服务缺失 → 整体 `unavailable`，**零写入**，工具结果如实回报。
- 成员行不是 `running` → 不动作（幂等；对账可重复调用）。

**流水线阶段同样对账**：`room_tasks` 有 active 行且 `stage_status='running'` 且 `stage_child` 命中 `inactive` → **只置 `pipeline_status='paused'`** 并播报「<阶段> 的子会话已不在运行（对账纠正），流水线已暂停」，**绝不猜 verdict**（对齐 D47 不猜原则）；`attempts` 不变，用户用 retry / rebuild / skip 继续。

**触发点**：

| 触发 | 位置 | 说明 |
|---|---|---|
| 自动（复用判定前） | `deliverToMember` 的「复用 vs 重拉」判定前，目标成员行 `running` 时 | 一次对账后重新读行；对账不可用则沿用旧矩阵（行为与 v1.7.0 一致） |
| 自动（重派拦截前） | `dispatchToMember` 的 `member-running` 拦截前（与上一行**共用同一助手**，不复制判定） | 对账后按**新行**继续派发（绝不「判定用新行、投递用旧行」）；仍 running / 不可用 / 重读失败 → 抛与 v1.7.0 **逐字相同**的三段式（文案、code、rosterState 均不改） |
| 手动 | 工具 `teamagents_reconcile`（when: isRoomLead，房间级、带三态计数） | Lead 怀疑卡死时主动对账；也覆盖「流水线阶段卡 running」 |

**成本**：每次触发 ≤1 次 `listDescendants`（读会话目录、不加载/不恢复 Agent），带 5s 超时；无定时器（不引入新轮询节奏）。

### 24.5 任务板容量上限（D64）

> **v1.14 起已移除**：`room_tasks` 表与 `ROOM_TASK_LIMIT` 随流水线一并删除（§22 顶部说明）。

- `ROOM_TASK_LIMIT = 200`（`pipeline-tasks.ts` 常量，**计数 = `room_tasks` 全部行**，含 passed/failed/cancelled 终态；沿用宿主的「上限是部署值、明确失败」口径）。
- **可达性说明（rev-t2 / I2 裁决）**：按当前约束（单次 `pipeline_create` ≤50 条 × 一房一流水线 × `teardown` 同事务删全部行）正常流程的峰值是 **50 行**，200 的上限**结构性不可达**。保留它作为**防御性护栏**（未来放开「REST 建流水线」「多流水线」「批量上限」时立刻生效，且开销只有一次 `COUNT`），验收用**合成状态**（测试内 direct INSERT 到 200 行）而不是真机复现；不要为了「让它可达」而放宽任何既有约束（§17 局限 40）。
- `pipeline_create` 超限 → 三段式拒绝（错在哪：当前 N 行 + 本次 M 条 / 上限 200 行；正确姿势：先 `teardown` 清历史或换新会话；当前状态：流水线未创建、任务板行数保持原样（不自动裁剪））。**不自动裁剪**——用户数据不静默删除。
- `pipeline_status`（及工具结果）暴露 `taskCount` / `taskLimit`。

### 24.6 writeScopes 建议性重叠提示（D65）

- **只警告不阻止**（对齐宿主「advisory, not a lock」与本插件「引导而非约束」）。
- 入参：`teamagents_dispatch({ role, task, context?, writeScopes? })`，`writeScopes` 为工作区相对路径数组，≤20 条、每条 ≤200 字符（常量与工具 schema 单源，`scopes.ts` 导出、`tools.ts` 插值）。**规范化按路径等价归一**：去首尾空白 → `\`→`/` → 合并重复 `/` → 切段丢弃空段与 `.` 段（`a/./b` → `a/b`、`.//src` → `src`）→ 任一段为 `..` 则**拒绝** → 拼回 → 空结果拒绝（`./`、`.`）→ **拒绝**绝对路径（`/` 开头或盘符如 `C:` 开头）→ 去重。空数组/省略 = 不参与比较（但仍会把成员行声明覆盖为 `[]`）。
- **所有投递通道都刷新该列**（`deliverToMember` 是无条件写入）：Lead 工具 / 流水线阶段派发 / 用户 @ 路由 / 成员 mention，未声明一律覆盖 `[]`；`reset_team` 的簿记清理同时清空该列（避免重拉后旧声明复活）。
- 比较：只与**其它** `member_status='running'` 的成员比较；重叠 = 相等，或一方是另一方以 `/` 为边界的目录前缀（`src` vs `src/a.ts` 算重叠）。同一成员自身的多次派发不告警（同一会话内顺序推进）。
- 输出：重叠时在 `teamagents_dispatch` 结果里附一行建议性提示（列对方成员与重叠路径），**不写群消息**（避免刷屏）；不阻塞派发。
- 存储：`room_members.write_scopes`（迁移 v9，JSON 数组，缺省 `[]`），每次派发覆盖为本次声明；写入与成员行落库**同事务**（拉起/复用都写；省略 = 覆盖 `[]`）；只读 running 行 → 无需清理路径。
- `teamagents_roster` 出参顺带带出 running 成员的 `writeScopes`（Lead 视角可见当前声明，不额外加工具/REST）；流水线阶段派发不带 `writeScopes`（阶段写域不在本期契约内，会覆盖成 `[]`）。
- 判定细节（已知边界，§17 局限 42）：字面路径前缀、**不做大小写折叠**（`Src` 与 `src` 视为不同），只提示不保证约束力。

### 24.7 结算降级显式化（D66）

M12 已有「归档落盘失败 → `handoff_path` 置 NULL」的降级，但没有对外信号。M14 对外显式化（不加状态机、不加列）：

- `pipeline_status.tasks[]` 增加 `degraded: boolean` + `degradedReason?: 'handoff-archive-failed'`：当该任务 `handoff` 非空而 `handoff_path` 为 NULL（= 有结论但档案没落盘）或本轮结算显式清过路径时置真。
- `teamagents_pipeline_status` 工具结果末尾附一行提示：结论只在群聊可见、档案缺失，需要全文时看群消息。**不改变「先读再重试」的语义**（对齐宿主「持久性不明时重读」）。

### 24.8 数据模型（迁移 v9）

```sql
ALTER TABLE room_members ADD COLUMN write_scopes TEXT NOT NULL DEFAULT '[]';
```

只追加、无回填、旧库零损失；旧房间成员行 `'[]'` = 不参与重叠比较（行为与 v1.7.0 一致）。

### 24.9 契约变更（v1.8.0）

| 面 | 变更 |
|---|---|
| 工具 | 11 → **12**：新增 `teamagents_reconcile`（when: isRoomLead）；`teamagents_dispatch` 新增可选 `writeScopes` 与可选输出键 `writeScopeNotice`；`teamagents_roster` 出参新增 running 成员的 `writeScopes`；`teamagents_pipeline_status` 结果新增 `taskCount`/`taskLimit`/`tasks[].degraded`/`tasks[].degradedReason`/`degradedHint` |
| REST | **无新增路由**（对账走 Lead 工具；UI 按钮属 P2）；但 `GET /teamagents/sessions/:id/pipeline` 的 payload 随工具同源新增 `taskCount`/`taskLimit`/`tasks[].degraded`/`degradedReason`（旧 Client 缺字段归一到「不降级」） |
| REST | **无新增路由**（对账走 Lead 工具；UI 按钮属 P2） |
| Client | 流水线进度条对 `degraded` 任务给一行降级提示（i18n 两语）；新字段缺失按缺省归一（旧 Host 不崩，沿用 M5 分级降级口径） |

### 24.10 不搬清单与理由

见 §24.2 的「不搬」行；裁决记 D67（drainDescendants）、D68（CAS revision，含未来触发条件：**一旦让成员自己认领/回写 `room_tasks` 就必须补 CAS**）。

### 24.11 验收标准（M14）

- 单测：对账证据矩阵（inactive 命中 / 缺失不动作 / 列举抛错零写入 / 非 running 幂等 / resident→idle、task→ended 与播报文案 / 阶段对账只 pause 不猜 verdict / 复用判定前自动对账生效）；容量上限（199→通过、200→三段式拒绝、终态行计数、status 暴露字段）；writeScopes（规范化矩阵、绝对路径与 `..` 拒绝、跨成员重叠 vs 同成员不告警、非 running 不比较、结果附提示不阻塞、v8→v9 升级幂等）；降级显式化（handoff 有值 + path NULL → degraded 真）。
- 静态面：typecheck、teamagents 全量测试、build（index.js / client.js）、`check:plugin`、`check:docs`、全仓 `npm run check`。
- 兼容：v1.7.0 → v1.8.0 迁移只加一列；未声明流水线房间行为零变化；旧客户端连新 Host 不崩（新字段可缺省）。
- 真机点验（用户）：真实库 v9 迁移；`teamagents_reconcile` 在「杀掉子会话/重启插件」后能把卡住成员/阶段纠正过来；一次四角色并行 dispatch 带重叠 `writeScopes` 看到建议性提示。**优先验证宿主 activity 时序**（rev-t1 M8）：一次性成员「刚拉起即被重派」、宿主 turn 之间是否瞬时 `inactive`——若出现「刚拉起就被判失联」，按 §17 局限 41 加启动宽限期（M14 刻意没加，防误杀优先）。**容量上限不做真机点验**（正常流程峰值 50 行、结构性不可达，见 §24.5 可达性说明 / §17 局限 40；由合成状态单测覆盖）。

## 25. 角色与任务组的复制（M15 / v1.9.0，已实施）

### 25.1 动机与形态

用户需求原话：「按一个角色Agent复制编辑和群组复制编辑的功能，方便快速复制修改」。

- **角色复制**：以既有角色为模板，**除 `id` / `name` / 创建时间外逐字段原样复制**（`description` / `prompt` / `provider` / `model` / `reasoningEffort` / `color` / `avatar` / `sort` / `enabled` / `lifecycle` / `agentPreset`）。
- **分组复制**：以既有分组为模板，复制 `description` + **成员顺序与逐成员会话策略覆盖**（`members[].lifecycle`）；`name` 默认加后缀。
- **不做**：不改任何分组/房间的引用关系、不复制运行时簿记（`room_members` / `room_tasks` / 群消息 / 临时目录）、不改已开启房间（快照语义 D3 不动，复制体对既有房间零影响）。

### 25.2 命名

| 实体 | 规则 | 依据 |
|---|---|---|
| 角色 | 角色名**不允许任何空白**（@ 解析按空白切段）→ 后缀用连字符：`<原名>-副本`；被占用（**NOCASE**）→ `-副本2`、`-副本3`… | validation.ts:96-114、roles.name NOCASE UNIQUE |
| 分组 | 分组名允许空白与重名；复制仍走 `-副本` 递增，**占用判定同为 NOCASE**（与角色一致，避免 Client 预填名与 Host 自动名在「仅大小写不同」时分叉） | 避免两张难以区分的卡片；显式重名仍允许（见下） |
| 显式 `name` | 角色：按既有校验（禁空白/非空），NOCASE 占用 → 三段式拒绝（`roles.name` 本就唯一）。分组：按既有校验（仅非空，**允许空白与重名**）——与 `create`/`update` 口径一致，**不拒绝同名**（同样是为了避免「create 能建、duplicate 报冲突」的不一致）；自动名路径已用 `-副本` 递增避免无意识重名。两侧都**不静默改名** | 角色唯一性由 DB 约束（roles.name NOCASE UNIQUE）强制；分组按既有 create/update 口径（同名允许，D69 补充裁决） |

### 25.3 触发面（三面同源，不新增第二条写路径）

| 面 | 形态 | 行为 |
|---|---|---|
| REST | `POST /teamagents/roles/duplicate`（`{sourceId, name?}`）、`POST /teamagents/teams/duplicate`（`{sourceId, name?}`） | **立即创建**；单事务（角色 1 行；分组 1 行 + N 成员行）；`sourceId` 不存在 → 404 三段式 |
| 工具 | `teamagents_role` / `teamagents_team` 增 `action: 'duplicate'`（`{action, id, name?}`） | 立即创建；错误与 REST 共用服务层同一实现（不经过 HTTP 自调用，沿用 M7 纪律） |
| Client | 角色卡 / 分组卡各一个「复制」按钮 | **打开新建表单并预填源实体全部字段**（名字预填下一个可用后缀名），**保存才创建**；表单标题改为「复制角色 / 复制分组」；取消零副作用；改过的复制草稿直接切到另一个复制/新建会**静默丢弃**（沿用既有「新建→新建」口径，不弹确认） |

**为什么两侧不一样**：人侧最怕误点产生脏行 → 预填表单（取消无副作用）；Agent 侧没有表单 → 立即创建。两者落点仍是同一个 create 服务，不新增写路径。

### 25.4 数据与兼容

**无新表、无迁移**（M15 只增内容；版本仍 bump 到 1.9.0 因为产物变化）。复制体是普通新实体：编辑/删除/入组/开房与既有语义完全一致；`disabled` 角色与成员照原样复制（enable 时按既有规则跳过 disabled 成员）。

### 25.5 验收标准（M15）

- 单测：角色逐字段复制矩阵（含空串 / `0` / `disabled` / 绑定 preset）；名字递增 1→2→3 次且**占用判定 NOCASE（角色/分组一致，含 Host 与 Client 的交叉一致性用例）**；角色显式 `name` 冲突拒绝、分组显式同名允许（D69 补充裁决）；`sourceId` 不存在 404；分组复制成员顺序 + 覆盖值 + 空分组 + **disabled 成员照原样复制**；**复制不改引用**（源分组、已开启房间名册快照零变化）；REST 与工具同源（同错误码/文案）；Client 预填（字段映射、按钮存在、标题、**保存走 create 而非 update**、取消零副作用）。
- 静态面：typecheck / 全量测试 / build / `check:plugin` / `check:docs`。
- 真机点验（用户）：配置页点「复制」→ 改名字与提示词 → 保存 → 列表出现新角色；复制分组 → 改成员策略 → 开房验证顺序与策略跟随。

### 24.12 实施偏差、审查裁决与残余债务（v1.8.0 收口）

**审查链**：三个任务各 1 轮任务级独立审查 + 各自修复轮（M14-1 两轮、M14-2 三轮、M14-3 两轮）→ 整分支总审 1 轮（P0 1 条 / P1 4 条 / 债务 12 条）。

**总审 P0（已修）**：宿主 `ctx.subagents` 是 Cordis traceable service proxy，把方法**解构**成局部函数再调用会丢 `this`（宿主实现读 `this.ctx`）→ 生产 `TypeError` 被 catch 成 `unavailable`，活性对账**静默失效**；修复 = 保留服务对象、方法调用，并把测试假件改成**依赖 `this` 的对象方法**（改回解构 23/37 必红）。**连带修 4 处同模式既有缺陷**（M14 之前就存在）：成员 @Lead 原生通道（`mention.ts`）、流水线 retry/rebuild 解卡与 `reset_team` 中断（`pipeline-api.ts` 三处）、REST rebuild —— 生产上都会 `TypeError` 伪装成「通道不可用」。

**Lead 轮内裁决**：①容量上限结构性不可达 → 保留作防御 + 合成状态验收（§24.5 / 局限 40）；②四通道刷新 `write_scopes` → 改代码贴合契约（`deliverToMember` 无条件 `?? []`）；③`ok` 语义改为 `status==='ok'`（`unavailable` → false）；④`pipeline_status` 输出 schema 用 **`oneOf` 两个互斥分支**（未声明 `{enabled:false}` / 已声明完整形状）——M12 契约为未声明房间保留最小 payload，静态 `required` 无法表达「仅 enabled 时恒在」，而宿主校验器支持 `oneOf` 且禁止同节点混用 `type`；恒存在键（`taskCount`/`taskLimit`/`tasks[].degraded`）已进对应分支的 `required`。

**残余债务（均可接受，逐条有风险与触发条件）**：

| # | 债务 | 风险 / 触发条件 |
|---|---|---|
| D1 | `member-running` 三段式的 `rosterState` 用对账前房间快照 | 错误文案里其它成员状态可能过期（群里播报已落真值，下次 roster 自愈）；为保 v1.7.0 逐字文案的取舍 |
| D2 | 真忙成员被重派时先等一次列举（≤5s 超时） | 失败路径从「立即拒绝」变「毫秒级~5s」；超时即回退旧矩阵、无写入 |
| D3 | 「坏 id」用例仅分支覆盖 | 防御分支回归可能漏测，不影响正常路径 |
| D4 | `tool-schema-conformance` 覆盖 4/12 工具 | 其余既有工具输出 schema 漂移无守门；M14 触及的 4 个已覆盖 |
| D5 | 无「生产 runtime 形态」集成测试 | 本次 P0 正是该类缺口；假件已硬化，但宿主 proxy 行为仍靠静态核对 |
| D6 | 重叠判定字面前缀、不做大小写折叠 | `Src` vs `src` 假阴性；只提示不阻止（局限 42） |
| D7 | 宿主 `activity` 时序未真机确认 | 刚拉起瞬时 `inactive` 可能误判失联；M14 刻意不加宽限期（局限 41 / §24.11） |
| D8 | `ROOM_TASK_LIMIT=200` 结构性不可达 | 仅合成状态单测；放开 REST 建流水线/多流水线后立即生效（局限 40） |
| D9 | `writeScopes` 仅建议性 | 不约束写入；流水线阶段派发会清成 `[]`（局限 42） |
| D10 | 「重启丢 end + 宿主也查不到 child」仍可能卡 running | 极端组合无证据、状态不动，兜底仍手动 retry/rebuild（局限 41） |
| D11 | 降级提示文案较长 | 注意力成本；已去掉「不需要按失败重试」的误导措辞 |

## 26. 分组级团队约定（`teams.prompt`）（M16 / v1.10.0，待实施）

### 26.1 动机

用户问题原话：「是不是缺少了群组默认提示词（比如多Agent开发过程中每轮的角色职责，还是说在角色Agent的描述中体现）」。

**现状（M15 及以前）**：注入层次是「角色 `description` → 名册一行；角色 `prompt` → 仅该成员被派发时的首条 prompt；Lead 章程 → 房间开启时的系统提示段；流水线阶段简报 → 该阶段」；而**分组 `description` 是纯元数据，不进任何上下文**。因此「整条流程的公共约定」（每轮流程、交接规矩、产物落点、术语与门禁口径）**没有统一注入点**——只能逐个角色重复写，改流程要改 N 个角色，且必然漂移。

**M16** 补这个缺口：分组级一段可选的**团队约定**，开房时快照进房间，注入 Lead 与**每个成员**的章程。

### 26.2 数据与快照

- 迁移 **v10**（只追加）：`ALTER TABLE teams ADD COLUMN prompt TEXT NOT NULL DEFAULT ''` + `ALTER TABLE rooms ADD COLUMN team_prompt TEXT NOT NULL DEFAULT ''`。
- **enable 快照**（D3 语义）：按 `teamId` 开启 → `rooms.team_prompt = teams.prompt`；手选 `roleIds` 开启 → `''`。
- 改分组 `prompt` **不影响已开启房间**（要生效需重开房间）；旧库 `''` 无回填。
- `duplicateTeam`（M15）**一并复制** `prompt`。

### 26.3 注入面

| 位置 | 行为 |
|---|---|
| Lead 章程 | `team_prompt` 非空时追加一段「团队约定（分组级 · Host 注入）」+ 正文；空则**一字不加**（旧房间/旧分组零变化） |
| 成员章程 | 同一段（放在「职责章程」之后、「工作方式」之前）；空则零变化 |
| 流水线阶段简报 | **不重复注入**（成员章程已含，避免每阶段重复占 token） |
| 分组 `description` | 维持元数据语义，**仍不进上下文** |

上限 **4000 字符**（配置端校验：**按 `trim()` 后长度**计，落库也取 `trim` 后文本；超限三段式拒绝）；换行按原文保留。Client 的**字符计数与校验同为 `trim` 口径**（首尾空白不计数、内部换行照常计）——避免「计数显示超限却不报错」的误导（M16 rev F1 裁决）。

### 26.4 契约变更

| 面 | 变更 |
|---|---|
| REST | `POST/PUT /teamagents/teams` body 新增 `prompt?`（`null`/省略语义按既有字段口径：create 缺省 `''`，update 省略 = 不改、`null` = 置空）；`GET /teamagents/teams` 返回 `prompt` 全文（配置页要回填） |
| 工具 | `teamagents_team` 的 create/update 参数新增 `prompt`（input/output schema 同步声明；单体返回带 `prompt`）；**`list` 默认不返回全文**，只给 `hasPrompt: boolean`，需要全文时传 `includePrompt: true`（照抄 `teamagents_role` 既有先例，避免 6 分组 × 4000 字符的固定上下文开销）；`changed` 矩阵新增 `prompt` |
| Client | 分组表单新增「团队约定（可选）」多行文本框（字符计数、上限 4000）；分组卡片给出「含团队约定」提示；i18n 中英两语 |

**不进**：房间快照不进 Client 房间视图（`GET /sessions/:id` 不带 `team_prompt`，避免无谓 payload）；成员/Lead 都不新增工具。

### 26.5 兼容性

旧库 v9→v10 只加两列、无回填；旧分组 `prompt=''` → 章程、工具、Client 全部零变化；旧 Client 连新 Host：缺字段归一 `''`（不发 `prompt` 即不改）；新 Client 连旧 Host：字段被忽略（不报错，但保存不会写入——与既有字段口径一致）。

### 26.6 验收标准（M16）

- 单测：v9→v10 迁移幂等与无回填；enable 快照（分组→房间、手选→`''`、改分组不影响已开房间）；Lead 章程与成员章程在「有约定 / 无约定」两态逐段断言（无约定时字符串**完全一致**）；4000 边界与超限三段式；REST/工具 round-trip 与 `changed` 含 `prompt`；`duplicateTeam` 复制约定；旧数据缺字段归一不崩。
- 静态面：typecheck / 全量测试 / build / `check:plugin` / `check:docs`。
- 真机点验（用户）：配置页给「DSH插件开发组」写一段团队约定 → 开房 → Lead 与成员都看到；改分组约定后已开房间不变；空约定时行为与升级前一致。

## 27. v1.10.3 / v1.10.4 显示修复：空气泡、滚动、折叠与左右归属（M17–M20，已实施）

三处都来自 2026-12-05 对真实房间 `session-ce2537c3…` 的复盘（224 条群消息里 166 条正文为空；群聊页签「每次都要自己从上往下翻」且成员栏跟着一起滚；长报告把消息流淹没）；v1.10.4 又按「最多 3 行」收紧了折叠。只改投影与展示层，不动既有表结构、不删任何历史行。

### 27.1 空正文不投影（D73）

- **现象**：房间 224 条消息里 166 条 `content=''`（Lead 55/49、成员 160/117；`代码审查` 40 条里 38 条空）——群里是一墙只有署名的空气泡。
- **根因**：`assistant/message` 是每个模型 step 一条；工具密集回合、以及「Lead 用 `teamagents_post` 发言」的形态下，绝大多数 step 只有 `reasoning` + `tool-call`，没有 `text`。投影器只守了 `content` 非数组，抽出的空串照样落库（`project.ts:223-259`）。`user/message` 分支同样只守了非数组（M3-1 加固 ①），空数组 / 纯空白 / 只有图片块的用户事件也会落空行——本次两侧一起补。
- **修法**：`textOfMessageContent()` 结果 `trim() === ''` → `{action:'skipped'}`；同样的守卫对称加到 user / agent-message 三处（空 user 消息还会误锁房间）。**不删数据、不加迁移**：老库已有的空行由展示层过滤（`chat-view` 的 `visibleMessages`）与读取层过滤（`roomContext` 的空白集合判定、`rosterSummary` 的 lastMessage 跳过空行）兜住。`roomContext` 的 SQL 必须用 `trim(content, ' ' || char(9) || char(10) || char(13))`——SQLite 的 `trim(X)` 只去空格，旧投影可能写 `'\n'`/`'\t'`，只写 `trim(content)` 会与 JS 侧口径不一致（M17 审查 A1）。
- **取舍（图片/文件消息）**：`message-text.ts` 本就丢弃 image/file 块（设计 §17 v1 范围外），因此空正文守卫不会丢可见内容；但「只发图片」的用户消息现在**不落行、也不锁房**（`isRoomLocked` 只看 `kind='user'` 行）——群里零痕迹，这是「空正文 = 不是发言」的推论，记录为已知取舍（若要留占位可后续落一条 `[图片]` system，但会与「不落空气泡」冲突）。
- **为什么不在 `listRoomMessages` 过滤**：轮询游标 `lastSeq` 必须按原始 `MAX(seq)` 前进，若在列表查询里过滤，游标会卡在空行前反复重取；老房间首屏可能被空行占掉一部分 `MESSAGES_PAGE_LIMIT` 名额，需要多翻一页（一次性代价）。
- **为什么不合并同回合文本**：先去掉「不是发言的 step」；同回合多段文本仍各自成气泡（IM 语义，与宿主按 step 组织一致），合并留给 P2。
- **测试**：`project.test.ts` 6 例（Lead / 成员 assistant 只含 reasoning+tool、空白 text、空 user content 且不锁房/不动活跃时间、agent-message 只剩 relay 前缀两条）；`rooms.test.ts` 两处读路径过滤（含 `'\n\t '` 纯空白）；`chat-render.test.ts` 老数据过滤与空态。

### 27.2 群聊页签接管自身滚动（D74）

- **现象**：不自动贴底（每次手动从上往下翻）；聊天区和右侧成员栏一起滚。
- **根因**：`conversation.view` 默认渲染在宿主 `.scrollBody`（`overflow-y:auto`）里，活跃期 `.viewArea` 是 `flex:1 0 auto; min-height:auto`——视图高度随内容长，滚动发生在宿主而不是 `.ta-chat-list`。于是 ① `element.scrollTop = scrollHeight` 作用在不可滚动的元素上，永远无效；② 成员栏与消息流同属一个滚动区，一起滚。
- **宿主契约**：视图根节点声明 `data-conversation-composer-overlay` 后，`ConversationRoot.module.css` 把 `.viewArea` 切成 `flex:1 1 0; min-height:0; overflow:hidden`、输入区改为绝对定位浮层；视图必须自己滚动并让出 `--dsh-composer-height`。宿主两个官方视图 `TrajectoryView` / `StatsView` 用的是同一个属性。
- **修法**：`.ta-chat` 加该属性；`.ta-chat-list` 容器有界（真正可滚）；贴底 effect 改 `useLayoutEffect`（首帧前贴底，不闪）；切房间在 layout 阶段复位跟随并直接贴新房间底部；列表与成员栏各自 `padding-bottom: calc(var(--dsh-composer-height, 152px) + …)` 让开浮层输入区。
- **兼容性**：依赖宿主支持 `data-conversation-composer-overlay`（当前 DSH 版本；`TrajectoryView`/`StatsView` 同款）。旧宿主会忽略该属性、退回「宿主滚动」的旧行为，而我们自己的 152px 底距照旧生效 → 底部多留白；功能不坏但观感退化，因此最低宿主版本按当前 DSH 记（README 安装说明）。
- **测试**：`chat-render.test.ts` 断言根节点带该属性 + 样式护栏（两条 `padding-bottom` 规则真实存在）；滚动判定矩阵仍由 `chat-scroll.test.ts` 覆盖（纯逻辑未变）。真机点验：切到群聊页签应直接落底；有新消息时贴底跟随；上翻后出「有新消息 ↓」且不被抢滚动；成员栏与消息流各自滚动。

### 27.3 长消息折叠：最多 3 行（M18/M20 / D75）

- **需求**：v1.10.3 用户原话「聊天内容过长应该折叠显示一部分，增加展开功能，点击展开，再点击折叠」；v1.10.4 收紧为「聊天框按照最多三行显示，多的折叠吧」。
- **修法**：非 system 气泡的正文容器加 `.ta-bubble-clamp` 夹到 `max-height:4.5em`（`line-height:1.5` × 3 行）；**是否真的超出用真实渲染高度判定**——折叠态在 layout effect + `ResizeObserver` 里测 `scrollHeight - clientHeight > 1`，只有溢出才加 `.ta-bubble-faded`（底部 14px 渐隐）并渲染「展开全文 / 收起」按钮（`aria-expanded`、`data-collapsed`）。展开态去掉夹高类、保留按钮；状态是气泡本地 `useState`：轮询刷新不折叠已展开的消息，切页签重新挂载才复位。
- **为什么从字符阈值改成测量**：3 行是视觉口径，窗口宽度、代码块行高都会改变实际折行；字符/行数阈值（v1.10.3 的 600 字符 / 16 行）会误判。首帧仍用 `isLikelyLongContent`（>120 字符或 >3 行）预渲染按钮，挂载后测量在一帧内校正（layout effect 在绘制前跑，按钮与渐隐不会闪）。
- **代价**：每条非 system 气泡挂一个 `ResizeObserver`（只在挂载期间存在）。房间量级数百条气泡，回调只做一次高度比较，可接受；换来的是窗口缩放后按钮显隐自动正确。
- **测试**：`isLikelyLongContent` 边界（等值不折、+1 折、行数边界、末尾换行）；长/短/system/user 四类静态渲染（长短消息都带夹高类，只有长消息有渐隐与按钮）；样式护栏（`4.5em` 夹高 + `.ta-bubble-faded` 渐隐 + 按钮样式）。点击展开/收起的交互仍需真机点验（仓库无 jsdom）。

### 27.4 用户与 Lead 同侧、成员对侧（M19 / D76）

- **需求**：用户原话「我发的消息和leader在右侧显示，其它的成员在左侧显示」。
- **修法**：气泡行归属改为 `isRightSide = kind === 'user' || kind === 'lead'` → 行加 `ta-bubble-row-self`（`flex-direction:row-reverse`），member 保持左侧；system 居中不变。Lead 仍渲染 Lead 徽标：`row-reverse` 下 author 节点（DOM 里在气泡前）排到主轴起点，即**徽标在气泡右侧**、气泡在其左——与 IM「自己这侧头像在最右」一致；用户不署名。右对齐 Lead 气泡的尾巴换到右下角（`.ta-bubble-row-self .ta-bubble-lead`），与 user 气泡同口径。
- **测试**：`chat-render.test.ts` 更新 lead 断言（原「左侧」改为「右侧 + row-self」）并新增 M19「用户/Lead 在右、成员在左」；静态渲染可直接查 `ta-bubble-row-self`；样式护栏断言 `row-self` 是 `align-self:flex-end` + `row-reverse`、右对齐 Lead 尾巴在右下。

## 28. v1.10.5 派发撞名修复：撞名域以宿主 catalog 为准（M21 / D77）

- **现象**：真实房间 `session-ce2537c3…` 的 Lead 用 `teamagents_dispatch` 派发「代码开发」反复失败：`成员 代码开发 的子代理名反复撞名（Lead 会话已有多名同名子代理）`；`reset_team` 之后仍复现（2026-12-06 01:07 的工具结果）。
- **取证**：宿主 `subagent/catalog` 事件（v3）是**持久目录**——子代理结束不移除。该 Lead 会话里已有 `member-1…member-8`（6 个中文角色名经 slug 归一后都落到 `member-N` 同一个命名空间），另有 Lead 原生子代理 `dev-m12c-fix` / `test-m12-eval` / `rev-m12c-fix`。而 `reset_team` 把 `room_members.child_name` 全部置 NULL，插件重新从 `member-1` 分配 → 每次 `startActivation` 都 `DUPLICATE_AGENT_NAME`，5 次重试（基础名 + `-2…-5`）全部撞在历史名上 → 硬失败。
- **根因**：撞名域只取 `room_members.child_name`（每个成员只保留**最新**一个，且 reset 会清空），而真正的已用名在宿主 catalog（含已退场的一次性成员与 Lead 原生子代理）。D59 里「`child_name` 置 NULL 使 slug 撞名重试域收敛」的假设不成立。
- **修法**：拉起前调用 `subagents.listDescendants(room.sessionId)`，把 `kind:'child'` 行的 `name` 全部并入 `taken`（与名册 `child_name` 合并），再分配 slug；目录不可用（旧宿主 / 缺 `sessionQuery` / 取消 / 列举异常）→ 退回名册口径，不把列举失败升级成派发失败；`-2/-3` 有界重试保留作兜底。
- **测试**：`dispatch.test.ts` 3 例——catalog 预置（`dev…dev-5` → 一次性分配 `dev-6`，不靠重试）、`diagnostic`/无名行忽略、列举失败回退基础名。**真实房间点验**：重置后首次派发应直接拿到 `member-9`（而不是撞 5 次后失败）。
- **兼容性**：`listDescendants` 是可选方法；旧宿主/测试假件缺失时行为与 v1.10.4 一字不差（仍有重试耗尽风险），但当前 DSH 版本均提供。

## 29. v1.10.6 气泡作者行顶对齐（M22 / D78）

- **需求**：用户原话「角色名和头像应该和聊天气泡上对齐，而不是下对齐」。
- **原因**：气泡行 `.ta-bubble-row` 用 `align-items:flex-end`，作者列 `.ta-bubble-author` 再用 `padding-bottom:6px` 抬底——多行气泡时头像/名字贴在**最后一行**旁边。
- **修法**：行对齐改 `align-items:flex-start`；作者列改 `padding-top:7px`（与气泡 7px 内边距同值，头像/徽标顶边落在正文第一行上沿）；左右两侧（`row-reverse`）共用同一套规则，Lead 徽标/成员头像都顶对齐。
- **测试**：`chat-render.test.ts` 样式护栏断言 `.ta-bubble-row` 含 `align-items:flex-start`、`.ta-bubble-author` 含 `padding-top:7px` 且不再有 `padding-bottom`。

## 30. v1.10.7 成员栏状态词汇：未激活 / 空闲中 / 工作中 / 已重置（M23 / D79）

- **需求**：用户原话「成员列表中要显示他们的状态：未激活、空闲中、工作中、已重置（还未激活）几种状态」。
- **现状**：状态机五态（`not_started/running/idle/ended/error`）在成员栏显示「未入群 / 执行任务中 / 空闲 / 已结束 / 出错」；`reset_team` 把成员清回 `not_started` 后，与「从未激活」无法区分。
- **修法**：`GET /teamagents/sessions/:id` 的 roster 行新增**展示态** `statusKind`（六态：`not_started` / `reset` / `running` / `idle` / `ended` / `error`）——`not_started` 且 `joined_at` 非空 → `reset`（reset_team 清理过、尚未重新拉起），其余原样透出；底层 `memberStatus` 不变，派发/停止/重建仍按它判定。Client 只消费 `statusKind`（旧 Host 缺字段回退 `memberStatus`），徽标文案改为：**未激活 / 已重置（还未激活）/ 空闲中 / 工作中 / 已结束 / 出错**；成员卡片、@浮层同口径；折叠栏「N 名成员工作中」。
- **边界**：`joined_at` 是「曾经入群」的证据，`reset_team` 保留它；重新拉起后 `member_status=running`，展示态自然离开 `reset`。disable/re-enable 重建名册时 `joined_at` 归 NULL → 回到「未激活」。
- **测试**：`rooms.test.ts`（statusKind 推导 + 契约键）、`room-logic.test.ts`（六态白名单 / 旧 Host 回退）、`member-bar.test.ts`（六个标签 + `data-status=reset`）、mention/chat-render 文案同步。

## 31. v1.11.0 会话策略归位：角色库去掉生命周期，单任务改为「本轮任务内常驻」（M24 / D80）

> **v1.14 起已整体移除**：会话策略（常驻/单任务）不再存在；本章保留为历史决策记录。

- **需求**：用户原话「去掉一次性角色的设计，保留群组中的会话策略设置」+「单任务的意思是在单个任务中一直存在直到任务结束，不是用一次就一定结束这个子Agent」+「一个长会话中会有多个任务（比如我提供一个任务开发清单），每一轮算一个任务」。
- **问题一（配置面错位）**：M8 把 `lifecycle` 放在**角色库**（`roles.lifecycle`），M13 又在分组加了逐成员覆盖，于是同一个语义有两处入口、两套默认值，配置者要记「角色默认 + 分组覆盖」两层推导。角色是人格与职责（谁、怎么干活），「这一轮要不要重建会话」是编队决策，不该挂在角色上。
- **问题二（运行语义错位）**：原 `task` 是**一次派发一个会话**——`deliverToMember` 只允许 running 复用，`subagent/end(completed)` 直接置 `ended` 并播报「已完成任务并退场」。真实使用里一轮任务往往要派同一个成员多次（开发 → 审出问题 → 回来修 → 再验），第二次派发就拿不到上下文，与「单任务」的字面意思相反。

### 31.1 契约变更（角色库）

- `Role` / `roleView()` / `readRoleInput` / `readRolePatch` / `RoleDraft` / `RoleFormValues` 全部去掉 `lifecycle`；角色表单删掉生命周期 radio 组，角色卡片删掉「一次性」徽标，`hero` 手选列表去掉该徽标。
- 迁移 **v11**：`ALTER TABLE roles DROP COLUMN lifecycle;`（只追加：v4 的加列文本保持原样不动）。旧库升级后角色行不带该列，读写路径不再引用它；`MIGRATIONS.length === 11`、新库 `user_version === 11`。
- 角色输入里出现 `lifecycle` 不报错（`pickFields` 过滤未知字段，保持「多传字段不惩罚」的既有口径），只是不生效。
- `duplicateRole` 不再搬运 lifecycle；`duplicateTeam` 仍逐成员复制覆盖值。

### 31.2 契约变更（分组会话策略）

- `team_members.lifecycle` 成为**唯一**设置位置，三态不变：`''` = 未覆盖（按常驻生效）/ `'task'` = 单任务 / `'resident'` = 常驻；生效值 = `lifecycleOverride || 'resident'`。
- 手选角色开启房间（`roleIds`）没有分组策略可继承 → 全员 `resident`；要用单任务成员必须按任务组开启。
- Client 成员行下拉由三态收敛为**两态**（常驻 / 单任务，常驻在前），旧数据 `''` 回显为常驻、保存后写成显式 `'resident'`；删掉「跟随角色 / 角色默认 / 已覆盖」三套派生展示与对应 i18n 键。

### 31.3 运行语义（单任务 = 本轮任务内常驻）

- **投递矩阵合并**：`deliverToMember` 的复用条件对两种策略统一为 `childSessionId !== null && memberStatus ∉ {not_started, ended}`。命中走 `subagents.prompt`（`mode:'prompt'`），否则 `startActivation`（`mode:'spawn'`）。两种策略的差别**只剩退场时机**。
- **完成不再退场**：`applySubagentEnd(completed)` 一律回 `idle`；播报按策略区分——单任务「已完成本轮这一步（会话保留到本轮结束）」，常驻「已完成当前任务」。`aborted` → `ended`、错误族 → `error` 不变。
- **对账不再替用户裁决**：`markMemberInactive` 一律置 `idle`（对账不是用户动作，不能替用户结束一轮）。
- **退场只由「本轮结束」触发**：
  - 流水线：本轮**成功结束**（任务 `passed`）时 `retireTaskMembers()` 收尾——本房间内 lifecycle=`task` 且状态为 `idle` / `error` 的成员置 `ended`，`running` / `not_started` / `ended` 跳过（不中断在跑），并播报 `流水线 · 本轮任务结束：<名单> 已退场（下一轮重新拉起）`（无可收尾成员则不播报），随后才播报下一条任务的「开始」；常驻成员不动。
  - **失败（`failed` / 重做耗尽）不收了**：失败是「暂停等人工裁决」，`retry` 重开的是**同一条任务**，成员会话继续复用（§31.4）；用户用 `skip` 放弃该条或 `teardown` 拆除流水线时，同样按「本轮结束」收尾。
  - 普通群聊由 Lead 调 `teamagents_reset_team`（语义即「结束本轮」）：收尾全部单任务成员并清簿记，播报改为「本轮结束：N 个单任务成员已收尾（M 个在跑已中断），下一轮 @/派发将拉起全新子代理」。
- **rebuild 解禁**：单任务成员的会话在本轮内同样复用，`POST /teamagents/sessions/:id/members/:roleId/rebuild`、`teamagents_pipeline_control({action:'rebuild'})` 与成员栏「重建」按钮对两种策略都可用（删除 `member-is-task` / `rebuild-fresh-stage` 两个 400 分支）。
- **阶段图形由成员行派生**：`GET` 的 `stages[].fresh` = 该角色下一次派发是否会新开会话（`childSessionId === null || status ∈ {not_started, ended}`），不再由角色 lifecycle 派生——同一任务内先 ○ 后 ◇ 是真实状态。
- **章程与文案**：名册行尾标「（单任务）」；单任务成员章程句改为「本轮任务内会一直复用本会话（可被反复派发，上下文保留）；本轮任务结束时退场，下一轮重新拉起」；Lead 章程临时目录段同步；compaction 完成提示对所有成员都给「建议 rebuild」；状态标签 `未激活 / 工作中 / 空闲 / 已退场 / 已结束 / 出错`。

### 31.4 兼容与边界

- 已开启房间不受影响：生命周期来自 `room_members.snapshot`（enable 快照，D3），迁移只删 `roles.lifecycle`。
- 旧分组里 `''` 覆盖语义从「跟随角色」变成「缺省常驻」——对曾经被角色库标成 task 的角色，行为会从「每次新会话」变为「常驻」，这正是本次要的收口（用户已确认单任务只在分组里设置）。
- 单任务成员在一个任务里最多一条子会话；任务失败重试（retry）属同一任务，继续复用；换任务（成功结算 / skip / teardown / reset_team）才换会话。
- **已知边界**：收尾时若该成员正 `running`（流水线房间允许 ad-hoc 派发），不替用户中断——它可能在做本轮外的临时工作。这一行会保持 `running` 到自然结束，回 `idle` 后由**下一轮结束时的收尾**统一处理（本轮内可能被短暂复用一次，属可接受泄漏，不建议为此引入新状态）。
- **终态守卫**：`ended` 是终态——同一 child 迟到 / 排队的 `subagent/start` 或任何 `subagent/end`（completed / aborted / error 族）都不会把它翻回 `running` / `idle` / `error`。否则「error + child」会被投递矩阵判为可复用，让 rebuild / 退场静默失效（v1.11.0 审查 F1/F2）。

### 31.5 验收标准（M24）

- 迁移：v10 库升到 v11 后 `roles` 无 `lifecycle` 列、其余数据不丢；新库 `user_version=11`、迁移记录 [1..11]。
- 角色：`POST/PUT /teamagents/roles` 不带 lifecycle 也能建/改；带 lifecycle 被忽略；工具角色视图无该键；表单/卡片无生命周期 UI。
- 分组：`GET /teamagents/teams` 成员行给 `lifecycle`（生效值）+ `lifecycleOverride`（覆盖值）；`''` 生效为常驻；两种策略都出现在成员行下拉。
- 运行：单任务成员第二次派发（idle）走 `prompt` 复用同一 child；`subagent/end(completed)` 后为 `idle`；`reset_team` 后为 `not_started` 且播报新文案；流水线任务 `passed` / `skip` / `teardown` 后 task 成员为 `ended` 且播报本轮结束行（`failed` 不收尾，留给 retry）；`ended` 不因迟到事件回退；常驻成员全程不动。
- 回归：`npm run check` 四门通过；v1.10.7 的显示修复（气泡、滚动、折叠、状态词汇）逐条仍绿。



## 32. v1.12.0 气泡时间戳：当天只给时间、跨日给日期（M25 / D81）

- **需求**：用户原话「我希望在群聊气泡后面加上日期时间（如果是的当天不加日志，使用 24 小时制即可）」。
- **口径**：`formatBubbleTime(ts, now)`（`ui/time.ts`，纯函数）——
  - 与 `now` **同一本地日历日** → `HH:mm`（当天不加日期）；
  - 跨日（含跨年）→ `YYYY-MM-DD HH:mm`（月日补零、年份四位）；
  - `ts` 解析不出来（脏行 / 旧数据）→ `''`，调用方**不渲染**时间元素（不显示假时间、不留空行）；
  - **24 小时制**，小时分钟补零；时区取运行环境本地（浏览器即用户时区）。
- **落点**：`MessageBubble` 的气泡尾部（正文 / 展开按钮 / meta chip / 产物 chip 之后），
  `<time class="ta-bubble-time" dateTime={ts}>`——语义标签供读屏，`dateTime` 保留原始 ISO 串；
  折叠不影响它（时间在 `.ta-bubble-clamp` 之外，展开/收起都可见）。
- **不显示的地方**：`system` 播报（居中灰字，不是气泡）；时间解析失败的气泡。
- **样式**：`.ta-bubble-time{display:block;margin-top:4px;font-size:10px;line-height:1.2;
  color:label-secondary;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;
  user-select:none}`；用户气泡（主色填充）用 `opacity:.75` 反色弱化。`tabular-nums` 是为了
  轮询重渲染时数字不跳宽。
- **边界**：「当天」按**本地日历日**判定（不是 24 小时窗口）——昨天 23:59 在今天 00:30 看来带日期；
  跨年同理（`2025-12-31 23:59`）。不显示秒；不做相对时间（「3 分钟前」）——群聊要的是可回溯的绝对时间。
- **测试**：`bubble-time.test.ts`（当天/跨日/跨午夜/跨年/24 小时制/非法输入/缺省 now 共 6 例）+
  `chat-render.test.ts`「气泡时间戳」5 例（三种气泡都有、system 没有、非法 ts 不渲染、样式护栏）。

## 34. v1.14 普通任务组 / 流程任务组（D85–D89；设计 M27 · 实施 M28）

> **状态（2026-12-09）**：设计、UX（[`flow-ux.md`](./flow-ux.md)，含 [`ux/`](./ux/) 渲染图）与开发案
> （[`flow-dev-plan.md`](./flow-dev-plan.md)）均已确认；实现按开发案 §14 的 M28-1..7 推进。
>
> 本节取代 v1.13.0 的「循环 + 方案审阅门」过渡实现（原 §33 已并入本节）。
> **v1.14 是破坏性重构**（用户已确认：停掉所有开发中会话、删除用过该功能的会话）：
> `teams.flow_template`、`team_members.lifecycle`、`rooms.flow_decl|loop_state|loop_task|plan_review` 与
> `teamagents_loop` / `teamagents_plan_approve` / `teamagents_pipeline_*` 全部**删除，不留兼容层**。

### 34.1 需求（用户原话拆解）

- **两种模式，编辑与执行都不同**：`普通任务组` 与 `流程任务组`，**不能互相转化**。
- **角色不再有「常驻 / 单任务」设置**。
- **普通任务组**：编辑 = 角色 + 提示词（团队约定）表单；执行 = Lead 自由派发，无节点/分支/闸门。
- **流程任务组**：编辑 = **流程图**（画布）；执行 = 图驱动。
  - 节点内编辑「当前步骤必须的角色」（**可以不选角色**，例如判断节点由 Lead 判断选择分支）。
  - 每个角色声明「退出当前阶段是否保留会话」。
  - 每个节点有出口；出口分支控制节点流向。
- **流程组房间顶部必须显示节点执行状态**（八态 + 节点轨道）。
- 用户已拍板：多角色节点**并行**执行；节点有**默认出口**（无条件，无分支/分支不匹配时使用）；
  回边**不做次数限制**；旧流水线不做兼容，直接删除。

### 34.2 概念模型

| 概念 | 说明 |
|---|---|
| **普通任务组** | `kind='plain'`：角色阵容（有序）+ 团队约定；无图、无闸门；会话全复用 |
| **流程任务组** | `kind='flow'`：一张流程图 + 组名/描述/团队约定；**成员 = 图中节点绑定角色去重**（按首次出现顺序） |
| **节点** | `start` / `end` / `agent` / `decision` |
| **agent 节点** | 绑 1..N 个角色，**并行**派发；每个角色带 `keepSession`（退出本节点是否保留会话） |
| **decision 节点** | 不绑角色；进入即暂停，由 Lead 选分支 |
| **出口边** | 每个非 end 节点至少一条；同一节点的 `branchKey` 唯一；**一条分支只能连一个目标节点**；必须有且仅有一条**默认出口** |
| **运行 Run** | 房间级：当前任务、当前节点、已走路径、循环计数（仅展示）、待选分支 |

### 34.3 数据模型（迁移 v13，破坏性）

```sql
ALTER TABLE teams ADD COLUMN kind TEXT NOT NULL DEFAULT 'plain';   -- plain | flow
ALTER TABLE teams ADD COLUMN graph TEXT NOT NULL DEFAULT '';       -- flow 组：{nodes, edges} JSON；plain 恒 ''
ALTER TABLE teams DROP COLUMN flow_template;

ALTER TABLE team_members DROP COLUMN lifecycle;                    -- 会话策略彻底移除

ALTER TABLE rooms ADD COLUMN flow_graph TEXT NOT NULL DEFAULT '';  -- 开房快照（flow 组整图）
ALTER TABLE rooms ADD COLUMN flow_run TEXT NOT NULL DEFAULT '';    -- 运行状态 JSON；'' = 未开始
ALTER TABLE rooms DROP COLUMN flow_decl;
ALTER TABLE rooms DROP COLUMN loop_state;
ALTER TABLE rooms DROP COLUMN loop_task;
ALTER TABLE rooms DROP COLUMN plan_review;

DROP TABLE IF EXISTS room_tasks;                                   -- 流水线台账退役
ALTER TABLE rooms DROP COLUMN pipeline;
ALTER TABLE rooms DROP COLUMN pipeline_status;
```

- **成员推导**：flow 组保存图时，Host 按节点 `roles` 首次出现顺序重写 `team_members`；enable / 名册快照 / 章程沿用既有链路。
- **无独立 flows 表**（组 = 图）；复用靠「复制任务组」。
- **不做兼容**：旧的 loop/pipeline 数据直接丢弃；旧房间 `flow_graph=''`、`flow_run=''` → 按普通任务组行为运行。
- 迁移只追加到 `MIGRATIONS` 末尾；不重写历史迁移文本。

### 34.4 图结构（JSON 契约）

```ts
interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

interface FlowNode {
  id: string;                          // n1 / n2 …（图内唯一）
  type: 'start' | 'end' | 'agent' | 'decision';
  title: string;                       // 节点名（状态条 / 播报 / 简报）
  prompt: string;                      // 提示词（必填；进入节点时注入 Lead 与成员）
  roles: FlowNodeRole[];               // agent 必填 ≥1；decision/start/end 必须为空
  position: { x: number; y: number };  // 画布坐标（纯展示）
}

interface FlowNodeRole {
  name: string;                        // 角色名（存在、启用、非空、节点内不重复）
  keepSession: boolean;                // 退出本节点后是否保留该角色会话
}

interface FlowEdge {
  id: string;                          // e1 / e2 …
  from: string;
  to: string;
  branchKey: string;                   // 同源唯一；默认出口固定为 'default'
  label?: string;                      // 短展示文案（缺省用 branchKey）
  description?: string;                // 分支说明：一句自然语言「什么情况走这条」；多出口节点的非默认边必填
  isDefault?: boolean;                 // 每个有出口的节点恰好一条 true
}
```

> **分支条件 = 一段话，不是一个字段值**：每条出口的 `description` 用自然语言写清「走到这里的条件」；
> 运行到节点结束时由 **Lead（AI）** 读「节点提示词 + 成员产出 + 各出口说明」调用 `decide` 决定走哪条。
> 不是表达式、不做条件求值器（D87 已改）。

**校验规则（保存时三段式拒绝；UI 实时提示）**

1. **节点类型与连接**：恰好一个 `start`、至少一个 `end`；`start` **只有出口、没有入口、且恰有 1 条出口**；`end` **只有入口、没有出口**；**其它节点必须同时有入口和出口**。
2. **入口**：任意节点可有**多条入边**（多个节点可汇入同一节点），不限制。
3. **出口**：每个非 `end` 节点**至少一条出边**；`start` 与 `agent` **恰 1 条**（多出口只能是 `decision` 判断节点的能力，UI 不给 `start` / `agent` 加出口的入口）；**一条分支（`branchKey`）只能连一个节点**（同源内唯一）；（不同源可以同名，例如每个节点都有 `pass`）。
4. **默认出口**：每个非 `end` 节点**有且仅有一条** `isDefault: true` 的边；`branchKey='default'`，用于「Lead 没给有效分支 / 判断不出走哪条」的兜底。
5. **提示词**：`agent` 与 `decision` 节点的 `prompt` 必填（≥1 字，≤2000）；`start`/`end` 的 `prompt` 必须为空。
6. **分支说明**：节点有 **>1 条出边**时，其**非默认边**的 `description` 必填（≤200），否则 Lead 无从判断；单出口节点可不写。
7. **角色**：`agent` 节点 `roles` 非空；`decision`/`start`/`end` 的 `roles` 必须为空；角色名存在且处于启用态、节点内不重复。
8. **可达性**：`start` 可达所有节点；所有节点可达某个 `end`。
9. **回边/环**：**不做次数限制**（允许回边与自环）；只要求图仍满足 1–8（回边是普通边，**不设 `loopBack` 字段**——「重试 N 次」由运行态 `visitCounts[nodeId]` 推导展示，**不拦执行**）。
10. **规模**：节点 ≤ 40、边 ≤ 80；超出 400。

> 说明：`start`/`end` 是「特殊节点」，不允许绑定角色；按用户口径（2026-12-11 两次修订）：
> **`start` 恰有 1 条出口**，**`agent` 也恰有 1 条出口**（两者都不允许动态加出口），
> 多出口只属 `decision` 判断节点；默认边规则同样适用（§34.4-4）。要分叉就在 `agent` 后面接一个判断节点。

### 34.5 运行语义（流程任务组）

房间状态：`flow_run`（JSON，字段以开发案 §2.5 为准）= `{ task, status, nodeId, nodeStartedAt, startedAt, endedAt, endReason, tasks, pending, settled, failed, visitCounts, visitOrder, loopCount, branchKeys, branch }`。
`pending` 是**并行结算的真正依据**（节点内所有角色 roleId 的待结算集合）。

1. **开始**：Lead `teamagents_flow_run({action:'start', task})` → 校验流程组、无进行中 run、图有效 → 进入 `start` 节点的后继（`start` 只有出口，多条出边时按默认边推进）。**Lead 是房间主 Agent 本身**；v1.15.3 起其章程会明确要求收到执行任务第一步先 `start`，并在每步注入流程运行态（§40）。
2. **agent 节点（并行）**：Host 把任务**同时**派发给节点绑定的所有角色（复用 `deliverToMember`）；节点在**全部角色结算后**完成（结算 = subagent/end；派发失败也算结算并记入 `failed`，否则节点会卡死）。
   **提示词注入**：进入节点时把 `prompt` 拼进每个角色的派发任务（"本步要求 + 出口说明"），并作为 `teamagents_flow_run({action:'status'})` 的 `nodePrompt` 返回给 Lead——Lead 每次都从工具回执里拿到这一步要什么、有哪些出口、每条的说明。
3. **分支判定（由 Lead 判断，不是表达式）**：
   1. 节点只有 **1 条出边** → 自动前进（不需要 Lead 操作）。
   2. 有 **>1 条出边** → 全部角色结算后进入 `waiting_branch`；Lead 读「节点提示词 + 成员产出（`outputs`）+ 各出口 `description`」后调
      `teamagents_flow_run({action:'decide', branch, reason?})` 决定走哪条。
   3. Lead 传入未知/空 key，或 `branch:'default'` → 走**默认出口**（回执里 note 一句，不报错）。
   4. 不存在 `FLOW_BRANCH` 约定：成员在回复里表达意见即可，最终选择权在 Lead。
4. **decision 节点**：不派发角色；进入即 `waiting_branch`，system 播报「等待 Lead 选择分支：pass / fail / default（附说明）」；Lead `decide` 后推进。
5. **离开节点**：对所有 `keepSession=false` 的角色执行重置（interrupt 如在跑 → 清 child/状态/计数）；`true` 的保留供后续节点复用；未绑定本节点的角色不动。
6. **结束**：到 `end` → `status='ended'`、`endReason='end-node'`，播报「任务 X 流程结束（经过 N 个节点）」；**run 记录保留**（供状态条显示「已结束 · 经过 N 个节点」与折叠），直到房间 disable 或下一次 `start` 覆盖。Lead 验收后再 start 下一个任务。
7. **终止**：Lead `action:'stop'` → `status='ended'`、`endReason='stopped'`；按当前节点同样处理不保留角色的重置（`pending` 中即使 `keepSession=true` 也一并中断重置）。
8. **手动派发闸门**：流程组房间里 `teamagents_dispatch` 只允许派当前节点绑定的角色；其它角色三段式拒绝（`flow-locked`）。普通任务组无闸门；流程未开始/已结束/坏图时放行。
9. **用户 @成员**：不拦，system 记一行「用户 @ 绕过了流程节点」。

### 34.6 工具与 REST 契约

**配置面**
- `teamagents_team`：`kind`（plain/flow）；flow 组收 `graph`（§34.4 JSON）；plain 组传 `graph` → 400。
- 保存 flow 组：Host 推导成员并重写 `team_members`；角色不存在/停用 → 400。
- **不新增** `teamagents_flow`；复用 `teamagents_team action:'duplicate'`。
- REST：`GET/POST /teamagents/teams`、`PUT/DELETE /teams/:id` 增 `kind`/`graph`。

**运行面**
- `teamagents_flow_run`：`action: status|start|decide|stop`；`start` 需 `task`；`decide` 需 `branch`。
- REST：`GET /teamagents/sessions/:id/flow-run`；`POST …/flow-run`（start/decide/stop）。
- `GET /teamagents/sessions/:id` 的 `flow` 字段（顶部状态条唯一数据源）：
  `{kind, groupName, graphOk, nodeId, nodeTitle, nodeIndex, nodeCount, nodeStatus, nodePrompt, roles:[{name,keepSession,memberStatus}], branches:[{key,label,description,isDefault}], outputs:[{roleName,content,ts}], loopCount, pending, startedAt}`。
- `flow` 字段在普通任务组房间为 `{kind:'plain'}`。

**退役（直接删除）**：`teamagents_loop`、`teamagents_plan_approve`、`teamagents_pipeline_create|status|control`、`teamagents_reset_team`、`teamagents_reconcile` 中的流水线段、`room_tasks`、`rooms.pipeline*`、`rooms.loop*`、`rooms.plan_review`、`rooms.flow_decl`、`teams.flow_template`、`team_members.lifecycle`。相关 Client 组件（`pipeline-bar`、`pipeline-logic`、loop UI）一并删除。

### 34.7 普通任务组语义

- 编辑：角色阵容 + 团队约定；无会话策略、无图、无节点。
- 执行：Lead 自由派发；无闸门；角色会话全部复用。
- 房间不渲染流程状态条；群聊/成员栏/派发/停止/重建行为与旧版一致（除已删的 pipeline/loop 能力）。

### 34.8 交互案（摘要）

完整交互见 [`flow-ux.md`](./flow-ux.md)：

- 配置页「分组」分成两区块：**普通任务组** / **流程任务组**，各自列表与新建入口；无类型切换。
- 普通任务组 = 简单表单（名称/描述/约定/角色列表）。
- 流程任务组 = 整页画布编辑器（节点库 + 画布 + 右侧属性面板；组信息在右面板顶部折叠区）；成员由节点推导、只读展示。
- 连线两条等价路径：**拖节点右边缘的出口端口**（主）与**节点面板「＋ 添加出口」**（键盘/读屏可达）；目标实时绿/红反馈原因，落空白或 `Esc` 取消；选中边可拖端点**重连**（只改目标不新增边）。
  - **出口端口竖排（v1.14.2）**：每个出口一枚端口、按边顺序自节点竖直中线对称排布（间距 16px），末尾多一枚虚线「＋ 添加出口」端口；**从已有出口端口拖出 = 重连该分支**，从末尾虚线端口拖出 = 新增出口；边的起笔点落在各自端口上。
- 分支条件是**一段自然语言说明**：节点写「提示词」（这一步要什么、产出什么），每条出口写「分支说明」（什么情况走这条）；节点结算后由 Lead 读这三方后 `decide`，出边只有 1 条时自动前进；默认出口是判断不出时的兜底。边面板即时校验同源唯一、默认出口单选互斥、多出口节点的非默认边必须写说明；`双击边`就地改文案。
- 房间顶部 = **节点执行状态条**（八态 / 节点轨道 / 分支 chips / 结束折叠 / 坏图降级）；普通任务组不渲染。
- **画布右键菜单（v1.14.4）**：右键节点/边/空白 → 删除 / 复制 / 粘贴 / 添加节点（二级菜单四类）；复制走编辑器内剪贴板（只带选区内部的边），粘贴以落点为整组中心、id 重生成、跨出去的连线不恢复；添加节点与节点库同一入口。

### 34.9 已拍板

1. `agent` 多角色 **并行**（全部结算后节点完成）。
2. 分支由 **Lead 判断**：节点提示词 + 每个出口的分支说明 + 成员产出 → `decide`；出边 =1 自动前进；未知/空 key → **默认出口**（不暂停）。
3. 回边**不做次数限制**；不设 `loopBack` 字段，「重试 N 次」由 `visitCounts` 推导展示，不拦执行。
4. 旧 pipeline/loop **直接删除，不做兼容**（用户将停掉并删除相关会话）。
5. 两种模式**不能互相转化**；复用只能复制。

### 34.10 验收标准（M28）

- **迁移**：v13 后 teams 有 `kind/graph`、无 `flow_template`；team_members 无 `lifecycle`；rooms 有 `flow_graph/flow_run`、无 loop/pipeline 列；`room_tasks` 表不存在。
- **普通任务组**：表单只存角色 + 约定；房间无状态条、无闸门、派发与会话复用符合 §34.7。
- **流程任务组**：画布编辑、6+2 条校验（§34.4）三段式、成员由节点推导落库、保存失败不丢画布。
- **运行**：start 进入；进入节点时把 `prompt` 注入角色派发与 status 回执；agent 节点并行派发、全部结算才完成；出边 >1 → `waiting_branch` 等 Lead `decide`（未知 key 走默认），出边 =1 自动前进；decision 等 Lead；`keepSession` 退出重置/保留；end 收尾；手动派发闸门；无限回边。
- **顶部状态条**：八态、轨道符号、角色保留标、分支 chips、结束折叠、坏图降级、普通任务组不渲染。
- **配色与主题**：颜色**只消费 DSH token**（`--dsw-alias-*` / `--dsw-static-*`），不自定义色板、不写 hex 字面量；亮色（默认）与暗色（`body[data-ds-dark-theme]`）两套主题下均通过对比度与视觉验收（渲染图 `ux/*-light.png` 为亮色对照）。主按钮用 `--dsw-alias-brand-primary`（亮=黑底白字、暗=白底黑字），主题蓝只用于强调（选中、默认边、当前步骤）。
- **回归**：typecheck / 全量测试 / 构建产物 / 文档检查四门通过。

### 34.11 实施拆分

详见 [`flow-dev-plan.md`](./flow-dev-plan.md)（含文件级改动清单、契约、迁移、测试矩阵与里程碑）。

### 34.12 实施口径回写（M28 落地差异）

> M28-1..M28-7 实际实现与本节的差异汇总；**均以实现为准**，本节只记录「读文档会读错」的点（§34.1–§34.11 正文不回改）。

1. **`FlowNodeRole` 用 `roleId`**（不是 §34.4 写的 `name`）：图存角色库 id，改名不影响图。节点/边 id 是 `n_<n>` / `e_<n>`（图内唯一、非 uuid，见开发案 §2.1）。
2. **迁移语句顺序以开发案 §2.3 为准**（`rooms.flow_graph/flow_run` 先加后删旧列；`DROP TABLE room_tasks` 在最后）。§34.3 的 SQL 只表达语义。
3. **「模式不能互转」的判定基准是库里 `teams.kind` 原始列**：坏图 flow 组在读取路径降级为 `kind:'plain'`，但团队视图保留 `storedKind:'flow'` + `graphError`；修复只能 `update {kind:'flow', graph}`（不能改成 plain）。
4. **`member_status` 新增持久化第六值 `reset`**（`clearMemberSession` 写入）。D59 的「→ not_started」改为 `reset`；`reset_team` 仍清 `dispatch_count` / `child_name` / `write_scopes`。
5. **`/rebuild` 与成员栏「重建」随 pipeline 一并退役**；`reset_team` 的 UI 入口改为成员栏「重置团队」（v1.14 补回，`POST /sessions/:id/reset-team`）。
6. **`teamagents_flow_run` 的运行态失败走回执**：`{ok:false, error:{code,summary,hint,state}}`（不抛）；只有参数姿势错误（未知 action 等）才抛。`branch-unknown` 在错误码枚举里但**永不产出**（未知/空分支 → 默认出口 + `note`）。
7. **`decide` / `stop` 只要求图可解析**，不跑 `validateFlowGraph`（图在运行中变坏仍能推进/收尾）；`start` 才要求校验通过。
8. **`decide` 分支匹配只有「精确 key → 精确 label」两级**，**无大小写宽容**（`Pass` 不等于 `pass`，落默认出口 + note）。
9. **`stop` 只重置 `pending` 角色**：`waiting_branch` 停止时，已结算的 `keepSession=false` 角色在离开节点时已重置，不再二次处理；未绑定的角色不动。
10. **`waiting_dispatch` 与 `done` 不作为持久态出现**（同一事务内被 `running` / 下一节点覆盖）；状态条的这两个态由客户端视图模型支持并单测覆盖。
11. **派发闸门在 §34.5-8 五段之外还有一段防御**：图合法但 `run.nodeId` 不在图里 → 放行 + 专用播报（与「图坏了」的文案区分）。
12. **用户 `@` 的 system note 文案**：`用户直呼（流程锁定中）：…`；`MemberDelivery.channel` 必填（`user` / `member` / `internal`），闸门与 note 靠它区分通道。
13. **`subagents.interrupt` 是 fire-and-return**：`interrupt-unavailable` 只能在工具层**预检**，`interrupt-failed` 只覆盖同步抛错；引擎在中断失败时落 system 播报但仍按重置推进（簿记优先）。
14. **团队列表行新增** `kind` / `storedKind` / `graphError` / `nodeCount` / `edgeCount` / `usedByRooms` / `memberCount`（**不含 graph**）；`GET /teams/:id` 是唯一带 graph 的读路径（编辑器数据源）。
15. **复制双路径**：plain = 预填表单（保存才创建，D70）；flow = `POST /teams/duplicate` 立即创建（图深拷贝 + 节点/边 id 重生 + 名册推导）。
16. **表单限制口径**：名称 ≤60、身份描述 ≤200 是**客户端**约束（Host 只挡空名）；团队约定 4000 两端同口径。
17. **编辑器装载失败仍进入**空画布 + 顶部 banner + 保存禁用（取代 §7.1 的「编辑态失败则不进入」）。create 保存成功后切 edit（后续 PUT 同一 id，不重复 POST）。
18. **属性面板草稿在切换选中 / 所有 mutation 入口 / 保存前 flush** 落图并计入 dirty（不是「失焦才写回」）。
19. **画布位置夹取是「节点整体不出世界层」**：`x ∈ 0..3832`、`y ∈ 0..2936`（world 4000×3000 减节点 168×64，见 §8.7 的 0..4000/0..3000）；重连只拖目标端，不改源。
20. **§9.1 轨道优先级定为**：`ended → ! → 当前卡住态(⏸) → 当前 retrying(↺n) → 回边(↺n) → 当前(◉/✓) → 已访问 ✓ → ○`（回边优先于当前态，与 06 稿一致）。`retrying` 由引擎派生：存储态仍 `running`，`visitCounts[nodeId] > 1` → 视图 `retrying`。
21. **轨道横向滚动阈值 `>8`**（flow-ux §5.1 的「12 个」作废）；分支 chip hover 显示「显示文案：分支说明」，空说明回落通用 hint。
22. **状态条文案**：`idle` 步号位用「尚未开始」（pill 才是「未开始」）；`ended` 的 pill 用「已结束」、步号位放全文（「已结束 · 经过 N 个节点」/「已结束（手动停止）」）；`done` / `ended` 的点渲染 `✓`。`paused` 的 tooltip 用 `pauseReason`（本轮新增字段）。
23. **新增类名**：`.ta-flow-toolbar-status`（编辑器状态字，避免与状态条 `.ta-flow-status` 冲突）、`.ta-flow-dot` / `.ta-flow-tag` / `.ta-flow-step-*` / `.ta-flow-role*` / `.ta-flow-branches` / `.ta-flow-live` / `.ta-flow-bar-*` / `.ta-flow-folded-btn` 等；`.ta-memberbar-reset*` 也在 `/* == flow-ui == */` 段内。
24. **`flow_run` 的 `pauseReason`、`failedNodes` 是 M28-7 补的字段**（§34.5 原表与开发案 §2.5 未列）：`pauseReason` 让 paused tooltip 有数据；`failedNodes` 让跨节点的 `!` 标得出来（`failed` 是角色 id 且每次进节点清空）。
25. **测试现状**：`npm test` = 132 files / 2420 tests（M28-7 收口时）；本轮新增核心测试文件 `flow-migration` / `flow-validation` / `flow-validation-parity` / `flow-derive` / `flow-graph-ops` / `flow-layout` / `flow-engine` / `flow-rest` / `flow-tools` / `flow-team-rest` / `flow-editor-render` / `flow-style-guard` / `flow-status-render` / `groups-view-render`。
26. **client 入口第二参是 DSH 的 Config Proxy（v1.14.8 修复）**：DSH 0.3.0 起 `apply(ctx, config)` 的 config 由 `@deepseek-ai/dsh-client-modules` 的 synced-config 机制下发（`src/client/synced-config.ts:77-87`），是一个**任意字符串键都返回 `SyncedConfigReference`（`{get,getSnapshot,subscribe}`）的 Proxy**，不存在「未配置 = undefined」。入口因此改为 `apply(ctx, _config?)`：**一律不读 config 的任何字段**；测试注入拆到独立出口 `applyWithDeps(ctx, deps?)`（`ApplyDeps`）。旧写法 `deps?.tracker ?? …` 会把 ref 当 tracker，`ref.getSnapshot()` 返回 undefined → `undefined.enabled` → TypeError → 整个 client 条目同步失败（插件页「本页面的插件未能完成同步」）。
27. **REST 基址在桌面壳必须同源（v1.14.9 修复）**：0.3.0 桌面壳的文档源是 `dsh-app://app/`，桌面主进程的 `protocol.handle('dsh-app')` 只静态服务 `/`、`/index.html`、`/assets/*`、`/favicon.svg`、`/manifest.webmanifest`，**其余路径转发给 Host 并补 `cookie: <hostCookie>`**（`forwardWebRequest`，剥 `origin`/`sec-fetch-site`）。所以 `ta-fetch.ts:resolveEndpoint` 改为**同源优先**：`protocol !== 'file:'` 一律 `new URL(relative, document.baseURI)`，只有 `file:` 老壳才读 `__DSH_TRANSPORT__.streamBaseUrl`。旧口径（非 http(s) 就拼绝对源）在 0.3.0 下是跨源直连 → Host 403 且无 ACAO → 浏览器按 CORS 失败 → `TaHttpError(0)`「连不上 TeamAgents 路由」。

## 35. 气泡 Markdown 渲染（M28-0，2026-12-09）

> 独立于 §34 的流程任务组：不改数据、不改契约，只把**气泡正文的渲染**从「最小四件」扩到「报告常用」。
> 视觉稿 [`ux/09-bubble-markdown.png`](./ux/09-bubble-markdown.png)，实现规格见
> [`flow-dev-plan.md` §18](./flow-dev-plan.md)。

### 35.1 现状与问题

现在 `ui/markdown.ts` 只支持：围栏代码块、行内 `code`、`**bold**`、`[text](url)`、裸链接、文件路径。
成员回报里高频出现的 **`##` 标题、GFM 表格、列表、引用、分隔线** 全部按原文显示，长报告在气泡里
变成一堵 `|` 与 `##` 的墙（证据：`ux/09-bubble-markdown.png` 左侧）。

关键事实：**渲染是纯客户端行为**，历史消息不需要迁移——升级后刷新即按新规则显示（含旧会话）。

### 35.2 范围

| 语法 | 渲染 | 备注 |
|---|---|---|
| `#`~`######` 标题 | `<div role="heading" aria-level="N" class="ta-md-h">` | 1–3 级有字号差；4–6 级同 3 级、弱化色（气泡里不需要 6 级层次） |
| GFM 表格 | `.ta-md-table-wrap > table.ta-md-table` | 必须有分隔行 `\|:--\|`；支持 `:--` / `:--:` / `--:` 对齐；首行为表头；横向滚动 |
| `-` / `*` / `+` / `1.` 列表 | `<ul>/<ol>` + `<li>` | 按缩进（2 空格一层）最多 2 层；不渲染任务列表勾选框 |
| `>` 引用 | `<blockquote class="ta-md-quote">` | 左侧 3px 竖条 |
| `---` / `***` / `___` | `<hr class="ta-md-hr">` | 行内 3 个以上 |
| `*x*` / `_x_` / `~~x~~` | `<em>` / `<del>` | 与 `**bold**` 共存（先解析 `**`） |
| 已有：围栏代码 / 行内代码 / 链接 / 路径 / @ | 不变 | 新块内的文本仍走同一套行内解析 |

**不做**：图片（`![]()`）、原始 HTML（含 `<br>`）、脚注、数学公式、表格合并单元格、任务列表勾选交互、
超过 2 层的列表嵌套、表格内换行（`<br>`）与代码块。

### 35.3 安全与降级

- **不引入 `dangerouslySetInnerHTML`**：解析成结构化块/段，渲染成 React 元素；文本天然转义。
- 链接仍只放行 `http(s)`（`safeHref` 白名单）；表格单元格 / 列表项 / 标题里的链接同样过白名单。
- 表格列数不设上限，但首行决定列数；后续行列数不齐时**按首行补齐**（缺列渲染空 `<td>`）或截断——
  取「补齐」，避免右移错位。
- 未闭合围栏、只有分隔行没有表头、`>` 后空行等畸形输入一律**降级为普通段落**，不抛错。

### 35.4 样式

- 新增 `.ta-md-h` `.ta-md-table-wrap` `.ta-md-table` `.ta-md-th` `.ta-md-td` `.ta-md-ul` `.ta-md-ol`
  `.ta-md-li` `.ta-md-quote` `.ta-md-hr` `.ta-md-em` `.ta-md-del`。
- 颜色只用 DSH token（§34.10「配色与主题」）：表头底 `color-mix(label-primary 5%)`、斑马行 3%、边框
  `--dsw-alias-border-l1/l2`、引用竖条 `--dsw-alias-border-l3`；亮/暗两套主题共用同一份规则。
- 用户气泡（主色填充）里的行内代码/表格文字需要反差处理：沿用既有 `.ta-bubble-user .ta-md-*` 的
  覆盖写法（参考 `.ta-md-code` / `.ta-md-link` 现有做法）。

### 35.5 与折叠 / 滚动的交互

- 长消息折叠（`-webkit-line-clamp:3`）不变：表格按真实高度参与测量，展开后正常显示。
- 表格横向滚动容器 `overflow-x:auto`，**不**撑宽气泡（`max-width:100%` + `min-width:0`）。
- 折叠态里表格可能只剩表头 —— 可接受（展开即可），不为表格做特殊裁剪。

### 35.6 验收

1. 用 `ux/09-bubble-markdown.png` 右侧那段内容（标题 + 表格 + 引用 + 列表 + 分隔线 + 行内代码）渲染无原始 `#`/`|`/`-` 泄漏。
2. 旧会话（如 `session-1462693b…` seq 539）刷新后同一气泡按新规则显示，无需迁移、无需重新派发。
3. 表格超宽时气泡内横向滚动，气泡本身不横向溢出。
4. 亮/暗两套主题下表格表头、斑马行、引用条都可辨。
5. `npm run check` 四门通过。

### 35.7 实施口径回写（M28-0 落地差异）

> M28-0 实现与 §35 / 开发案 §18 的差异；**以实现为准**（§35.1–§35.6 正文不回改）。

1. **表格分隔行按 GFM 口径**：每列 **≥1 个连字符**（`|:-:|` 合法），不是开发案 §18.4 的 `{3,}`；`| --- |`、`| :-- |`、`| --: |` 都成表。
2. **表头列数 ≥ 分隔行列数**才成表：分隔行的列多于表头 → 整段按**普通段落**渲染（不猜列、不右移错位）。表头比分隔行多出的列，对齐缺省 `left`（「缺列左补齐」）。
3. **`para` 元素是 `<p class="ta-md-para">`**（不是 §18.5 表里的 `<div>`）——段内换行仍靠 `white-space: pre-wrap`。
4. **空引用丢弃**：`>` 后全是空白的引用块不产块、不渲染空 `<blockquote>`。
5. **换行归一**：CRLF 与裸 CR 一律先归一为 `\n` 再分块（`text.replace(/\r\n?/g, '\n')`）。
6. **§18.7-1 的「右侧内容」是拼合体**：左栏原文 + 右侧补的 quote / hr（同一段 Markdown），验收时按整段渲染，不按截图位置拆两段。

## 36. 角色分工的判据：按证据密度拆分与交接物裁剪（2026-12-14）

> 只定判据、不改实现：本节回答「什么时候该把一个工作拆给专门角色、什么时候该留在同一个
> agent 里」，以及「拆分到底买到了什么」。结论进 D90。

### 36.1 问题：两个方向都会翻车

拆分不是免费的，两种失败形态都真实存在：

- **拆得太粗**：一个 agent 装全量材料（全部文档 + 全部 diff + 群史），无关材料稀释注意力，
  关键材料落在中段被忽略；
- **拆得太细**：每个 agent 都要重建一次上下文（读章程 + 任务清单 + diff），固定开销吃掉收益，
  小任务上净亏。

需要一个**可判定**的判据，而不是「感觉该拆了」。

### 36.2 目标不是「短」，是信噪比

长上下文损害输出的主因是**无关材料的密度**与**关键材料的位置**，不是 token 数本身
（「Lost in the Middle」类评测：同样长度、材料全相关时退化小得多）。所以设计目标应表述为：

> **每一步只装它需要的材料**；「上下文短」只是这条的代理指标。

插件里已经有三处按这个直觉落地，只是此前没写成原则：

| 落点 | 做法 | 原理 |
|---|---|---|
| `teamagents_dispatch` 的 task 上限 8000 字符（`tools.ts:395`） | 超长材料落成文件，task 里给路径 | 用引用代替搬运 |
| Lead 章程「上下文被压缩后先调 `teamagents_room_context`」（`charter.ts:103-106`） | 承认压缩有损，给外部记忆通道 | 共享状态放库，上下文靠取 |
| 代码阅读角色章程「结论紧凑，关键片段每段 ≤15 行」 | 控制交接带宽 | 交接只有窄通道 |

### 36.3 拆分的收益与四项成本

**收益**：每步材料窄 → 注意力集中；职责单一 → 输出可判定（这是拆分唯一真正的收益来源）。

**成本**（必须计入，否则「拆分 = 免费」是错觉）：

1. **交接带宽 = 只有最终回复**：成员中间推理不进群，下游要细节只能回读文件；
2. **编排者通胀**：拆分让成员的上下文变小、让 Lead 的变大（N 份汇报 + 群消息 + 判断）——
   Lead 章程专门给 `room_context` / `roster` 就是因为这个；
3. **并行重复读**：同一节点的 N 个角色各读一遍同批材料，token 成本线性上涨；
4. **小任务亏本**：一件事 10 分钟能做完，拆成 5 个角色，每个角色 5 分钟重建上下文。

### 36.4 判据：按「证据密度」拆分

| 特征 | 值得拆给专门角色 | 不该拆（留在同一个 agent） |
|---|---|---|
| 读 / 写比 | 读多写少 | 需要边读边改、边改边判 |
| 输出形态 | 可判定（`路径:行号` / 通过 / 必改项 / 命令结果） | 一段连贯判断（设计、汇总、取舍） |
| 需求边界 | 与他人的信息需求边界清晰 | 需要来回商量、需要全局视野 |
| 典型工作 | 取证、审查、测试 | 设计主笔、方案细化、最终汇总 |

一句话判据：**输入能不能压成一页、输出能不能被判定？** 两者都成立 → 交给专门角色；
任一为否 → 留在同一个 agent 里。

### 36.5 独立 ≠ 精简：交接物必须裁剪

拆分只做到**上下文隔离**，不自动带来**上下文精简**。反例就是团队约定里那句
「同节点角色互相看不到当场产出，各自以仓库当前状态为准」——结果是 N 个 agent 各装一份
全量材料：**隔离了，但没有变薄**。

精简靠上游把交接物裁成「下游要做决定所需的最小集 + 可回查的指针」：

- **正面样本**：`docs/dev/doc-evidence.md` 只装文档影响面（改动前 → 改动后、受影响章节、
  必改项、未核实项），不搬全部 diff；
- **指针要求**：每条结论带 `路径:行号` 或 commit sha，让下游在冲突时能自己回读，
  而不是把全文复制一遍；
- **反模式**：交接物写「详见 git diff」/「参考上面的讨论」——等于把重建上下文的工作原样退给下游。

### 36.6 两种协作模型：跨节点 = 同步等待，同节点 @ = 异步投递

| 通道 | 语义 | 能等到答复吗 |
|---|---|---|
| 同节点内 `teamagents_mention` @ 对方 | 异步投递：对方在跑 → 下一步收到；对方空闲 → 起新轮 | **不能**——调用方发完即结束（一轮内没有阻塞等待） |
| 节点切换（绑定成员全部回报 → 结算 → 单出边自动推进） | 同步等待 | **能**——但交接物必须落盘 |

所以：**拆节点买到的是「等待」，不是「精简」**；精简靠 36.5。两件事常被混为一谈，
是流程设计里最常见的误判。

### 36.7 怎么验证（别只靠论证）

- 指标：**下游返工率**（下游需要重读文件的比例）、每轮 token 与墙钟、门禁一次通过率、
  Lead 上下文峰值；
- 对照：同一目标跑「单 Agent」与「流水线」两版，比门禁通过率与返工次数；
- 判定：若返工率不降、token 明显上升 → 该合并节点或裁剪交接物，而不是继续加角色。

### 36.8 配置一个分组时的自检

1. 这个角色要读的材料能一页说清吗？能 → 交给它，交接物按 36.5 裁剪。
2. 两个角色之间是「等成品」还是「顺手通知」？等 → 分节点；通知 → 同节点 @。
3. 本轮改动面很小（< 3 个文件、无对外契约变化）？→ 合并步骤，别让角色空转。
4. Lead 每轮要收几份汇报？> 5 份且都很长 → 要求每份只给「结论 + 文件路径 + 是否通过」。

## 37. 流程结构编辑接口：`teamagents_flow`（v1.15.0）

> 只加接口、不改存储：图仍存 `teams.graph`，写路径仍是 `updateTeam` + 同一套 12 条校验；
> `teamagents_flow` = 「读当前图 → 纯函数变换 → 校验 → 整图写回」的糖。结论进 D91。

### 37.1 问题：让模型产出数据结构

现状 AI 只能整图 JSON 写 flow 组（`teamagents_team` 的 `graph` 参数），四个代价：

1. 错一个字段整图作废，错误定位差；
2. 每改一处都要重发全图，token 随图线性增长；
3. 节点/边 id 与坐标要模型自己编——那是 Host 的职责；
4. 没有中间反馈，只能写完再读回来发现问题。

对齐 §36.2：模型该输出**意图**（加一个节点、连一条边），Host 维护**结构**（id、默认出口、
坐标、校验）。

### 37.2 接口

| action | 必填 | 语义 |
|---|---|---|
| `create` | `name` | 建 flow 组，**不传图**：Host 建 `start → end` 的最小合法图，后续用 op 长出来 |
| `get` | `teamId` | 紧凑摘要：节点（id/type/title/角色名/出口键）、边（from→to/键/是否默认/说明）、推导名册、`issues`；默认不给提示词全文，`includePrompt:true` 才给 |
| `add-node` | `teamId`、`type`、`title`；`agent` 必带 `roleIds` | 插到 `after` 指定节点之后（缺省 = 末个 agent 之后）：把 `after→原目标` 拆成 `after→new→原目标`，**图始终合法**；Host 分配 `n*` 式 id 与坐标 |
| `update-node` | `teamId`、`nodeId` | 改 `title` / `prompt` / `roleIds`；**type 不可变**（换类型 = 删 + 加，避免角色与边半改） |
| `remove-node` | `teamId`、`nodeId` | 删节点并**拼接**（入边接到出边）；`start` / `end` 拒绝 |
| `add-edge` | `teamId`、`from`、`to` | 源节点还没有默认边时新边自动成为默认；否则非默认边必须带 `description` |
| `update-edge` | `teamId`、`edgeId` | 改 `branchKey` / `label` / `description`；`isDefault:true` = **原子转移默认**（同时清掉原默认） |
| `remove-edge` | `teamId`、`edgeId` | 会破坏「非 end 恰 1 条默认出口」时拒绝并给下一步 |
| `layout` | `teamId` | 重算全部坐标并写回 |
| `validate` | `teamId` 或 `graph` | **只跑校验不写**（`updated_at` 不变） |

返回契约（每次 op 同一形状，AI 不需要再 `get`）：

```
{ ok, changed, action, node?, edge?, issues, graph: { nodes, edges, members } }
```

### 37.3 三个语义

1. **写进去的图永远合法**：op 以「变换后仍过 12 条校验」为前提设计（拼接、默认出口转移、
   非默认边必须带说明）；校验不过 → 不写、三段式返回。所以**不需要草稿态、不需要迁移、
   不需要放宽校验**——`teams.graph` 保持「存下来就是可运行的」。
2. **id 与坐标归 Host**：节点 `n*`、边 `e*` 单调生成且**不复用**（删掉的号不回收，避免悬空引用）；
   坐标由布局算；画布拖拽仍走既有整图 `PUT`（人的手动调整优先）。
3. **每次返回自带 digest**：`graph` 是紧凑摘要——对齐 §36.2「只装相关材料」。

### 37.4 自动布局（复用画布那一份，不另写）

- **不新增布局实现**：直接复用画布既有的 `ui/flow-logic.ts:autoLayout`（M28 起就在用的纯函数），
  常量 `LAYOUT_X0/Y0 = 40/40`、列宽 260、行高 110 → `x = 40 + 260×depth`、`y = 40 + 110×层内序`；
- 语义：从 `start` BFS 最短层（**回边不参与分层**），未访问节点追加到 `maxDepth+1` 列，
  列内顺序 = `nodes` 数组顺序；同图两次布局逐字段相同（已有确定性测试）；
- **只在结构变更时重排**（create / add-node / remove-node / `layout`），改提示词或分支说明**不动**
  画布上用户拖好的坐标；
- 画布「自动布局」按钮与 Host 的 `layout` action 走同一函数 —— 两端不会出现两套坐标。

### 37.5 与整图 `PUT` 的关系

两条写路径、**同一服务层**（D25 纪律：工具直连 `db.ts`，不经 HTTP 自调用）：

```
op(意图) → 读当前图 → 纯函数变换(flow-ops.ts) → validateFlowGraph → updateTeam(整图)  ← 同一事务
```

- 画布 / 复制 / 导入继续走整图 `PUT`；
- **parity 测试**：同一张图「经 op 序列构建」与「直接整图 PUT」产出同一份序列化字符串。

### 37.6 边界

| 情形 | 处理 |
|---|---|
| 删 `start` / 删最后一个 `end` | 拒绝（三段式） |
| 删唯一默认边 / 拼接后 `end` 不可达 | 拒绝，`hint` 给「先 `add-edge` 或 `update-edge` 改默认」 |
| 节点 `prompt` 超 2000、分支说明超 200、节点/边超规模 | 按既有校验拒绝，`hint` 给压缩建议 |
| 并发（AI 与画布同时改） | 现状整图 PUT 是 last-write-wins，保持；要 CAS 再加 `expectedUpdatedAt`（D68 记的触发条件在此出现） |
| 节点 `type` 想改 | 不支持（删 + 加），避免半改状态 |

### 37.7 验收

1. 从 `create` 起用 `add-node` / `add-edge` 建出与「开发循环工作流」同构的图（8 节点 8 边）；
2. 每个 op 返回 `issues: []`，`changed` / `node.id` / `edge.id` 齐全；
3. `layout` 确定性：同图两次坐标相同；回边不影响分层；
4. `validate` 零写入：调用前后 `teams.updated_at` 不变；
5. parity：op 序列 ≡ 整图 PUT；
6. `npm run check` 四门通过。

## 38. AI 说明书：`teamagents_guide`（按需取，不进上下文）

> 结论进 D92。原则一句话：**说明书正文不能预注入**，工具 description 只做目录指针。

### 38.1 原则

把配置手册塞进工具 description 或团队约定，会挤占每一步的上下文（违反 §36.2），而且随字段
演进必然过时。正确做法：**目录常驻（很小）、正文按 topic 现取**（渐进披露，与宿主 Skill 的
加载方式同思路）。

### 38.2 接口

| action | 参数 | 返回 |
|---|---|---|
| `list` | — | 章节清单：`id` + 一句话 + 何时用（约 7 行） |
| `get` | `topic`（必填）、`section?` | 该章全文；给 `section` 时按**关键字过滤**：只返回含该关键字的段落（首段恒保留；未命中回整章并注明） |

无写操作；`when = !isRoomMemberSession`（与配置工具同口径：普通会话与房间 Lead 可用，
成员子代理不可见）。

### 38.3 章节（随 `index.js` 内联的数据，不读文件、不发网络、不新增路由）

| topic | 内容 | 何时用 |
|---|---|---|
| `overview` | 插件是什么、两种任务组、配置面一览（role / team / flow / guide 四个工具的分工） | 第一次配置前 |
| `roles` | 角色字段语义、命名规则（无空白、不区分大小写唯一）、preset / model / color / avatar | 建角色前 |
| `teams-plain` | 普通组怎么配：`roleIds` 顺序、团队约定写法 | 建普通组 |
| `teams-flow` | 流程图语义：节点类型、12 条校验、默认出口、分支说明、`keepSession` | 理解图怎么才合法 |
| `flow-ops` | `teamagents_flow` 每个 action 的用法与示例（含「建一条环形流程」的完整 op 序列） | 用接口画图时 |
| `prompts` | 怎么写角色提示词与团队约定：§36 判据、交接物裁剪、证据密度 | 写文案时 |
| `troubleshooting` | 三段式错误怎么读；12 条 issue code 的处置表 | 报错时 |

每章 ≤ 3000 字符（测试断言）；`section` 是「只取关心段落」的省上下文开关，不是分页。

### 38.4 防漂移（CI 拦，不靠人记）

一致性测试断言：

1. 说明书提到的每个 `teamagents_flow` action 都在实现枚举里（反向：每个 action 在 `flow-ops` 章出现）；
2. 每个 `FlowIssueCode` 都在 `troubleshooting` 出现；
3. 说明书提到的每个配置字段名都在 `validation.ts` / `config-tools.ts` 的字段表里；
4. `list` 的章节 id 与 `get` 可接受的 id 集合完全一致（不多不少）。

### 38.5 与工具 description 的分工

`teamagents_guide` 的 description ≤ 400 字符：一句定位 + `list`/`get` 用法 + 「配置前先取
`overview`」；**不复述字段与规则**（那在正文里）。其余三个工具的 description 末尾各加一行
「字段与规则见 `teamagents_guide`」。

### 38.6 错误里带 topic

三段式错误的 `hint` 末尾，在与某章对应时附：

```
参考：teamagents_guide {action:"get", topic:"flow-ops"}
```

只在该错误确实有对应章节时给（不硬塞），避免形成噪声。

## 39. 配置入口：在创造模式新建配置会话（v1.15.2 / D93）

> 只加一个 UI 入口：不动工具注册、不动 preset、不写 profile。结论进 D93。

### 39.1 动机

`teamagents_guide` / `role` / `team` / `flow` 是「配 TeamAgents」用的。它们不必出现在每个会话里——
与其全局注入（或在 preset 里做 deny 限制），不如给一个**显式入口**：只有点了按钮才进入配置场景。

### 39.2 交互

配置页页头右侧（统计行左侧）一枚「新建配置会话」按钮：

```
uiWorkspace.startSession(undefined, { agentPreset: 'cordis', prompt, whenDraftExists: 'replace' })
```

- `agentPreset: 'cordis'` = DSH 内置的**创造模式**（UI 文案 `presetCordisName`）；
- `workspaceId` 传 `undefined` → 用当前工作区（`startSession` 内部回退到最近工作区）；
- `whenDraftExists: 'replace'` → 旧草稿不会被拼接到新提示词后面；
- 结果：新开一个空白会话、**导航过去**、输入框已预填提示词（用户按发送）。

### 39.3 提示词

四段固定结构（纯函数 `ui/config-session.ts:buildConfigSessionPrompt`）：

1. **快照**：角色数 · 分组数 · 流程组（名称 + 节点数）——让 AI 不必先 `list` 一遍；
2. **取说明书**：`teamagents_guide {action:"list"}` → `overview`，按需再取 `roles` / `teams-*` / `flow-ops`；
3. **先问再改**：不猜改动范围；
4. **只用工具改**：`teamagents_role` / `teamagents_team` / `teamagents_flow`（流程组禁止手写整图 JSON）；
5. **汇报**：改了什么、影响哪些分组、怎么用（新开会话选哪个分组；已开启房间需重开）；
6. 末尾声明「快照来自打开会话时刻，以实际 list 为准」。

### 39.4 降级

`uiWorkspace` 服务缺失、`startSession` 不存在、调用抛错 → 一律返回 `'unsupported'`（绝不抛给按钮）：
改为**复制提示词**到剪贴板 + 3 秒内联提示（`page.newSessionCopied` / `page.newSessionCopyFailed`）。

### 39.5 边界

| 情形 | 处理 |
|---|---|
| 数据未就绪（loading/failed/unavailable） | 按钮禁用（`disabled = phase !== 'ready'`，快照必须有数据） |
| 整页流程编辑器打开 | 不渲染按钮（页头保留但避免上下文混用） |
| 是否自动发送 | **不自动发送**：只预填，由用户按发送（避免按钮误触直接消耗一轮） |
| i18n | 中英各 4 条（按钮 / tooltip / 两个兜底提示） |

### 39.6 验收

1. 点击后新会话 preset 为 `cordis`，输入框带完整提示词，光标停在输入框；
2. 改一个角色/分组后重新点击，提示词里的计数与流程列表随之变化；
3. 模拟无 `startSession` 的宿主 → 按钮提示「已复制」，剪贴板拿到同一份提示词；
4. `npm run check` 四门通过。

## 40. 流程任务组的 Lead 注入：编排协议 + 动态流程运行态（v1.15.3 / D94）

> 口径：本节与全篇说的 **Lead 就是房间会话的主 Agent 本身**，不是额外角色/成员；8 个角色（示例里）都是被派发的成员。
> 问题：2026-12-15 `session-129c5377-bbe0-47d5-8221-cafad8b97b03` 中，主 Agent 以「派发协议是引导不是约束」为据
> 决定自己读仓库实现，流程 `flow_run` 始终为空、8 名成员全未激活（16 步 / 58 次工具调用，0 次 TeamAgents 调用）。结论进 D94。

### 40.1 根因

1. 流程组的「开始」只能由 Lead 调 `teamagents_flow_run({action:'start', task})` 触发；idle 态 UI 没有开始按钮（§34.8）。
2. Lead 章程（§6.1）只有普通组的通用派发协议「收到用户任务先判断自己答还是派成员」+ 结尾「派发协议是引导不是约束」；
   团队约定只是自然语言描述循环阶段，没有点名 `teamagents_flow_run` 与 `start`；
3. 成员在 dispatch 时有「流程位置」段（§6.5），Lead 没有；流程未开始时 `flow_run=null` 派发闸门放行，绕过流程无阻力。

### 40.2 修复（纯注入面，不改流程引擎 / UI / 数据 / 工具注册面）

| 注入面 | 触发条件 | 内容 |
|---|---|---|
| 静态 `teamagents:lead-charter`（§6.1） | 房间开启时 `flow_graph != ''` | 用「流程任务组 · 编排协议」替代通用派发协议：流程由你启动（收到执行任务先 `teamagents_flow_run({action:'start', task})`）；启动后 Host 自动并行派发节点角色，Lead 只做等待/status/decide；运行中不得自己实现或用原生 subagent/`teamagents_dispatch` 绕过；纯对话可直接答；结尾把「引导不是约束」明确为流程组不适用 |
| 动态 `teamagents:lead-flow`（新段，`order=TEAM_POLICY+1`） | 同一条件；`text` 是 provider | 每次装配 system prompt 读 `flowSnapshot`：未开始 → 明确要求先 start；运行中 → 当前节点 i/N、标题、状态、本轮任务、暂停原因与「等成员结算」；`waiting_branch` → 出口列表 + `decide`；已结束 → 下一轮再 start；坏图 → 先 `teamagents_flow validate` 修图 |
| 成员「流程位置」段 | 不变（§6.5） | 不变 |

- **为什么用 `systemPrompt.section` 的 text provider**：DSH `PromptSection.text` 支持 `string | ((ctx) => string)`（核实 `dsh-system-prompt/src/index.ts:66-80`，每次 `assemble` 求值）；Lead 章程只在 `agent/created` 渲染一次，流程 start / 节点推进后需要重读；provider 比在 pre-step 里改消息更干净，也不产生群聊投影。
- 动态段独立于静态章程：流程状态变化只产生该小段的新 system 提示，不会把整份章程重复注入会话。
- 普通组 / 旧房间零变化：`flow` 参数缺省时 `renderLeadCharter` 与升级前逐字一致（`team-prompt-host` 字符串级守门继续过）；`teamagents:lead-flow` 只在 `flowGraph !== ''` 的房间挂。
- 运行态读失败（DB 暂时不可用）返回一句「先 `teamagents_flow_run status`」的兜底，绝不让 system prompt 装配抛错。
- 不改：流程引擎、`flow_run` 契约、UI（idle 仍无开始按钮）、工具注册面、数据模型。

### 40.3 验收

1. 流程组房间开启后（run 为空），Lead 系统提示含「流程由你启动」+ 动态段「流程状态：未开始」+ `start` 指令；普通组文案逐字不变；
2. `startFlow` 后 provider 立即给出「当前节点：第 2/N 步 · 标题（执行中）」与「等成员结算」；结算进入 `waiting_branch` 后给出出口与 `decide`；`stopFlow` 后给出「已结束（手动停止）」；
3. 坏图（`graphOk=false`）时静态与动态段都提示先修图再 start；
4. 挂载/卸载：`teamagents:lead-flow` 与章程、pre-step 同一 disposer；`npm run check` 四门通过。

（§40 按 2026-12-15 用户拍板「其它的按照 A 修复」实施 v1.15.3。）

## 41. 节点轨道：已执行节点状态与执行次数（v1.15.4 / D95）

> 2026-12-15 用户反馈（附截图：流程刚启动，轨道里「开始」仍是 ○；并要求重复执行要能看到次数）：
> 「已经执行的节点要改一下状态，执行次数大于1也要显示执行次数」。

### 41.1 现状与问题

- 引擎 `startFlow` 直接进入 `start` 的后继（`enterNode(next)`），start 节点从不被进入 → `visitCounts` 里永远没有它 → 轨道里「开始」在流程启动后仍是 `○`。
- 非当前且 `visitCounts > 1` 的节点原画成 `↺n`（回边重试）——节点其实已执行完，符号却像仍在重试；且 `ended`、等待分支/暂停、失败等分支把 `count` 清零，重复执行的次数在这些状态下消失。

### 41.2 修复（纯展示；不改流程引擎 / 数据 / 推进）

| 点 | 新语义 |
|---|---|
| 开始节点 | `RoomFlowView` 增加可选 `startNodeId`（Host `flowSnapshot` 填图里 start 节点 id）；流程已启动（`startedAt !== null`）且该节点是 start 时轨道按已执行 `✓` 展示；旧快照缺字段保持 `○`，不臆造 |
| 已执行节点 | 非当前节点只要访问过就显示 `✓`（含访问 >1 的节点，不再画成 `↺`）；`↺` 只留给当前节点第二圈重跑（`retrying` 或 `running` + visits > 1） |
| 执行次数 | `visitCounts > 1` 的节点在轨道标题后始终显示 `×N`（已完成 / 已结束 / 等待分支 / 暂停 / 失败 / 当前重试都保留），tooltip 同步「已完成 ×N」 |
| 未变 | 未执行 `○`、当前 `◉` / `⏸`、失败 `!`；`ended.visits` 仍只数 `visitCounts > 0` 的轨道节点（不含合成 ✓ 的 start） |

### 41.3 验收

1. 流程启动后（start 不在 `visitCounts`）轨道开始节点变 `✓`；idle 仍 `○`；旧快照缺 `startNodeId` 不崩、保持原样；
2. 访问次数 > 1 的非当前节点显示 `✓×N`（不再 `↺`）；当前第二圈重试仍 `↺N`；已结束 / 等待分支 / 失败也保留 `×N`；
3. 状态条既有渲染断言更新通过；`npm run check` 四门通过。

## 42. 节点轨道：结束态失败标记与 startNodeId 客户端透传（v1.15.5 / D96）

> 2026-12-16 用户反馈（流程已结束/手动停止截图：开始节点仍 ○；② 开发节点失败却显示 ✓）：
> 「还有顶部的流程节点状态也不对」。

### 42.1 根因

- v1.15.4 在 Host `flowSnapshot` 增加了 `startNodeId`，但 Client 的 `parseRoomFlowView`（room-logic.ts）按白名单重建 flow 视图，没有透传该字段 → 轨道拿到 `undefined`，开始节点仍按旧行为 ○；原有测试直接喂视图对象，没有经过解析器。
- `trackOf` 先判断 `status === 'ended'` 再判断 `failedNodes`，所以手动停止/结束后历史失败节点被 `✓` 覆盖（截图中 `② 开发` 失败却显示 ✓）。

### 42.2 修复（纯展示层）

| 点 | 新语义 |
|---|---|
| startNodeId 透传 | `parseRoomFlowView` 读取并保留可选 `startNodeId`；缺失/非字符串归一 null；旧 Host 缺字段不整包降级 |
| 结束态失败标记 | `trackOf` 中 `failedNodes` → `!` 优先于 `ended`；已结束/手动停止的已访问未失败节点仍 `✓`、未访问 `○`，`!` 保留 `×N` |
| 未变 | 流程引擎、`flow_run` 存储、`ended.visits`、`×N` 计数口径；开始节点仍只做轨道合成（不进 `visitCounts`） |

### 42.3 验收

1. 经 `parseRoomFlowView` 后（真实 Client 数据路径）流程已启动的开始节点为 ✓，idle 仍 ○，旧 Host 缺 startNodeId 不崩；
2. 已结束 + failedNodes 的失败节点显示 `!`，不会因 ended 变成 ✓；
3. 目标测试与 `npm run check` 通过。

## 43. 流程失败暂停、失败原因/配置预检与并发上限（v1.16.0 / D97–D99）

> 依据：`flow-optimization-dev-plan.md`（v1.16.0 = W1 + W2 + W3）与 2026-12-16 真实运行
> `session-d7b9ba88…` 的复盘：成员失败被静默跳过、重启对账不结算 pending、5 角色同节点
> 并发触发 429、角色 `agentPreset` 失效且改角色库不回溯已开房间。

### 43.1 W1：失败暂停、retry 与重启对账（D97）

- **数据**：`FlowRun` 只做 JSON 可选字段增补——`queued?: string[]`、`pauseKind?: 'member-failure' |
  'lost-members' | 'graph' | null`、`failures?: {nodeId, roleId, roleName, kind: 'dispatch' | 'member' |
  'lost', message, ts}[]`；旧 run 缺省读成 `[] / null / []`，无 SQLite 迁移。`RoomFlowView` 不新增失败明细字段。
- **失败结算**：`ok=true` 才进 `settled`；`ok=false` 只进 `failed`、`failures` 与 `failedNodes`。`pending`
  空且 `failed` 非空时不再 `completeNode`，而是 `paused` + `pauseKind` + `pauseReason`（含角色名与最强可得的
  错误摘要），并落一条 system 播报；`queued` 保留给 retry。结构问题继续走 `pauseKind='graph'`。
- **retry**：`teamagents_flow_run` 新增 `action:'retry'`（REST `/flow-run` 同步支持）；仅 `status='paused'` 且
  `pauseKind` 为 `member-failure` / `lost-members`、同时有 failed 或 queued 时可用。只重派当前节点**未成功**
  的角色（失败 + 排队；已成功角色不重派），不新建 run、不增加 `visitCounts` / 不改 `visitOrder` / `nodeStartedAt`；
  清空失败详情与暂停字段、从 `failedNodes` 去掉当前节点，按并发规则重新派发；返回 `flowSnapshot`。结构暂停、
  旧 run（无 pauseKind）或无失败目标 → `FlowError('retry-unavailable')` 三段式，需 stop 后重新 start。
- **队列**：`pending` 只表示已派发且未结算；同一节点最多同时派发 `maxParallel` 个，其余进 `queued`；成功结算后
  按角色声明顺序补位；任一角色失败后不再从 queue 派发，等 `pending` 里的在跑成员结算完后暂停。`stopFlow` 清空
  `pending` / `queued`；`paused` / `ended` 的迟到结算继续幂等忽略。对比：`startFlow` 仍可在 ended 后重新开始
  （覆盖旧 run）。
- **对账**：`flow_run.pending` 中成员已 `ended` / 失联（含本次从 `running` 纠正为 `idle` 的角色；`not_started` 视为
  派发链可能在飞，保守跳过）调用 `onMemberSettled(ok=false, kind='lost', reason='对账：成员失联/已结束')`，不再
  当成功推进；回执保留 `settledFlowMembers`（兼容字段、正常恒 0）并新增 `failedFlowMembers`，notice 明确写
  「流程已暂停，可 `teamagents_flow_run({action:"retry"})`」。仍有在跑成员时先记录失败，它们结算后按 W1 暂停。
- **Lead 提示**：`LeadFlowView.retryable` 由 `pauseKind` 计算；动态运行态在可重试暂停时提示先修根因再用 retry，
  结构暂停/旧 run 仍提示 stop 后 start；`pauseReason` 原样注入。`fireDispatches` 的同步抛错与异步 reject 把
  `error.message` 交给失败结算。

### 43.2 W2：失败原因可见、preset/快照预检与配置护栏（D98）

- **失败原因链路**：派发错误文本进入 `failures` 与 `pauseReason`；宿主 `settleFlowMember` 失败时传
  `reason`（至少 `stopReason=<completed|aborted|error|max-tokens|refusal|unknown>`，宿主 end payload 若带错误
  文本则附上）与 `kind='member'`。无错误文本时不伪造具体原因，使用保守占位。
- **开房快照预检**（新 `src/flow-advice.ts`，只读 best-effort）：比较名册快照 `agentPreset` vs 角色库当前
  `agent_preset`、流程快照 vs 团队当前图（键排序稳定比较）；不一致时给出可读 warning，说明「已开房间使用开房
  快照；修改角色/团队不影响本房间，需要新开房间（disable 再 enable 重建）」。宿主暴露 `agentPresets` 清单时
  对名册快照里的 preset 做存在/可部署性检查并给修复建议；服务缺失或读取失败跳过存在性检查，**不阻塞** enable /
  start。`flow_run start/status/retry` 与 REST `flow-run`/enable 在 warning 非空时回执顶层带 `warnings`；不自动
  改快照或共享配置。
- **配置护栏**：Lead 流程章程新增硬规则——流程故障 / 角色配置错误时停止并报告、请求用户决定，不要为修流程
  自动修改共享角色、分组或流程图配置；动态段同步提示。`guide-data` 的 `teams-flow` / `flow-ops` /
  `troubleshooting` 补快照不回溯、失败后 retry 与 `maxParallel` 说明。
- **实测事实**：清空全局角色 preset 后已开房间名册快照仍是旧 `role-doc-reader`；改团队 `n_cleanup` 提示词后
  房间 `flow_graph` 仍是旧图。验收与文档不得假设「改角色/改流程立即生效」。

### 43.3 W3：节点并发上限与派发队列（D99）

- **图字段**：`FlowNode.maxParallel?: number`（1..20 的整数，缺省 2）。`isFlowNodeShape` 形状层、
  `readFlowGraphObject` 精确三段式拒绝、Host `validateFlowGraph` 新增 `max-parallel-invalid` 校验码、Client
  `validateGraph` 镜像同步（parity 测试覆盖）；`teamagents_flow` 的 add-node / update-node 透传并在 digest、
  nodeView 保留。编辑器 UI 字段编辑留待后续版本，YAML/API 手写仍可用。
- **调度**：引擎按 `maxParallel` 初始化 `pending`/`queued`；成功结算按声明顺序补位，失败后不补位；retry 把
  failed + queued 按角色声明顺序重新入队；旧房间/旧 run 缺少字段按缺省 2 / 已全部派发兼容。
- **429**：v1.16 不做按错误文本的自动重试退避；统一按成员失败暂停，限流恢复后由 Lead/用户 retry。

### 43.4 验收与兼容

1. 成员失败不再让节点进入 `waiting_branch` 或静默推进；`pauseReason` 在 Lead 注入、`flow_run status`、状态条
   tooltip 与群 system 播报同源；`retry` 只重派失败/未完成角色且不增加 `visitCounts`/不重复结算已成功角色；
2. 重启/对账对 ended/失联 pending 成员记 `failedFlowMembers` 并进入失败暂停，notice 明确可 retry；
3. 5 角色节点默认同时最多 2 个 running；失败后队列不再派发；`stop` 清空队列；
4. 旧 run（无 `queued`/`pauseKind`/`failures`）与旧房间（无 `maxParallel`）读取不崩、不改 schema；普通任务组
   行为不变；
5. `npm run check` 四门通过。

## 18. 评审决策点（结论记录；D1–D13 = 2026-12-01 v2 评审，D14–D24 = 实现期决策 / v1.0.0 定稿，D25–D28 = M7 配置管理 / v1.1.x，D29–D34 = M8 一次性成员 / v1.2.0，D35–D38 = M9 角色 Preset / v1.3.0，D39–D42 = M10 数据根 / M11 头像 / v1.4–v1.5，D43–D59 = M12 开发流水线 / v1.6.0 已实施，其中 D57/D58 为修订轮 2、D59 为修订轮 3 按用户反馈新增，D60–D61 = M13 分组级成员会话策略 / v1.7.0 已实施，D62–D68 = M14 宿主能力对齐 / v1.8.0，D69–D70 = M15 复制 / v1.9.0，D71–D72 = M16 团队约定 / v1.10.0，D73–D76 = M17–M20 显示修复、长消息折叠与左右归属 / v1.10.3 已实施、D75 于 v1.10.4 修订，D77 = M21 派发撞名修复 / v1.10.5 已实施，D78 = M22 气泡作者行顶对齐 / v1.10.6 已实施，D79 = M23 成员栏状态词汇 / v1.10.7 已实施，D80 = M24 会话策略归位与单任务语义修正 / v1.11.0 已实施，D81 = M25 气泡时间戳 / v1.12.0 已实施，D82–D84 = M26 房间流程设置 / v1.13.0 已实施（v1.14 起由 M27 取代），D85–D89 = M27 分组二分与流程图驱动 / v1.14.0 已实施，D90 = 角色分工判据 / 2026-12-14 文档定稿，D91–D92 = 流程结构编辑接口与 AI 说明书 / v1.15.0 已实施，D93 = 配置会话入口 / 2026-12-15 已实施，D94 = 流程组 Lead 章程注入 / v1.15.3 已实施，D95 = 节点轨道已执行状态与执行次数 / v1.15.4 已实施，D96 = 节点轨道结束态失败标记与 startNodeId 客户端透传 / v1.15.5 已实施，D97–D99 = 流程失败暂停与 retry、失败原因/配置预检、节点并发上限 / v1.16.0 已实施）

| # | 决策 | 结论 |
|---|---|---|
| D1 | ~~Lead 会话侧栏可见~~ | **v2 后议题消失**：房间=普通会话，天然在侧栏；独立页面仅配置 |
| D2 | @成员消息 Lead 是否知情 | **不抄送**（用户已确认）；Lead 用 room_context 按需拉 |
| D3 | 建群角色配置 | **快照**（enable 时） |
| D4 | 推送方式 | **轮询 2s/6s**（SSE P2） |
| D5 | 命名 | `teamagents` / `@teamagents/dsh-plugin` / `teamagents_*` / `ta-` |
| D6 | @Lead 显式点名 | **含**（用户 @ 与成员 mention 均可） |
| D7 | 里程碑节奏 | **M1→M6 连续推进**（用户已确认） |
| D8 | 预置数据 | **空库起步**（用户已确认） |
| D9 | 成员列表位置 | **群聊页签内右侧栏**（用户需求「右侧」按此解释；备选右栏全局页签 P2，见局限 8） |
| D10 | @语义 | 严格 IM 路由：@成员→成员；@Lead/无@→Lead；@所有人→全体成员（不含 Lead）；手打 @ 同路由（用户需求 §1/§9.2 落地） |
| D11 | 开启窗口 | 仅**新建会话**（空白）入口；首条用户消息后名册锁定（用户需求「仅新建会话」） |
| D12 | 文件链接 | v1 点击复制路径；宿主文档预览 P2（客户端暂无通用文件打开 API） |
| D13 | 成员实例创建时机 | **首次使用时（惰性）**：enable 只落名册；首次派发/@ 才拉起，首 prompt=章程+任务一次调用入群开工。理由：容量池默认 8 且常驻即占槽、未用角色零开销、@=拉人进群。备选「入群即全员激活」任务组可选项 P2 |
| D14 | 剔除消息的群聊投影 | **由 pre-step 路由层自落** kind=user 投影行（`meta.mentions` 同口径、`source` 空不参与去重键）——被 reject 的用户消息永远不会产生 `user/message` 事件（C1） |
| D15 | pre-step reject 判定 | 剔除被 @ 用户消息后，`kept` 里除 `runtime-context` 外**还有任何消息就 enter**（同批 claim 的 settlement/agent-message 必须留给 Lead）；只剩上下文段才 `{kind:'reject'}` |
| D16 | stopReason → 成员状态映射 | `completed`→idle+system；`aborted`（=设计稿里的 interrupted，宿主词表无 "interrupted"）→ended 无消息；`error`/`max-tokens`/`refusal`/未知→error+system（带结束原因标签） |
| D17 | `meta.to_role` 口径 | 统一用**角色名**（不用 roleId）——dispatch 定向气泡与成员子会话 lead 兜底投影同口径，群聊「→ @名」不出现 uuid 字样 |
| D18 | 角色 `enabled` 语义 | **真生效**：hero 手选/任务组成员候选只列启用角色，按分组开启跳过停用角色；手选含停用 → `role-disabled`，全停用 → `team-no-enabled-members`（均 400 三段式）；已开启房间按快照不受影响 |
| D19 | 文件链接识别口径 | v1 点击**复制路径** + toast（D12）；URL 优先、代码块/行内代码内不识别、相对路径末段须带已知扩展名或尾 `/`；接宿主文档预览 P2 |
| D20 | 浮层焦点管理 | 四个浮层（删除确认 / @选择 / hero 选组 / 成员卡片）共用一个 `useOverlayFocus`：打开移焦、Tab 围栏、Esc 关闭（busy 不响应）、关闭焦点回归；`addEventListener('keydown')` 全仓只有这一处实现 |
| D21 | 粗体 @ 边界 | 显示与路由**严格同边界**：`**@名**` 不路由（token 是 `**@名**` 不以 @ 开头）→ 也不高亮；原始 brief 的「粗体内也高亮」前提已证伪 |
| D22 | 名册容错 | 单条坏名册行按条跳过、未知/缺失 `memberStatus` 映射 `error`，不拖垮整包 state（否则页签/@按钮永不注册）；`roster` 非数组仍整包失败 |
| D23 | 停止的乐观 ended | 只在轮询未对齐的窗口内投影 ended；对齐轮由 `pruneSettledEnded` 剪掉，重新拉起后如实显示 running（I1 复审结论） |
| D24 | `dispatch_count` 语义 | = Lead 派发 + 用户 @ + 成员 @ 三条通道总投递次数（字段名沿用，注释与 roster 展示按此口径；不为此开迁移） |
| D25 | 配置管理用工具而非 HTTP 自调用 | 配置 CRUD 做成 Agent 工具（`teamagents_role` / `teamagents_team`），直接复用 `db.ts` 服务层（内部走 `validation.ts`），与 REST 完全同口径；**不经 HTTP 自调用**——避免端口/鉴权/序列化绕圈，也避免插件自调自身路由形成循环依赖（§10.1、§13.2） |
| D26 | 配置工具对房间成员不可见 + execute 二次兜底 | `when = !isRoomMemberSession`（普通会话、房间 Lead 可见；叶子工人不该改全局配置）；库不可用时按「不是成员」→ 可见（不静默隐藏）。`execute` 开头再查一次调用者：闭合「子代理刚拉起、`child_session_id` 尚未落库」的窗口（`dispatch.ts:338` await startActivation 后才 `:358` 写库），命中即三段式拒绝且不读写配置 |
| D27 | delete 需 confirm + 返回级联分组名 | `delete` 必须显式 `confirm: true`，缺省在**任何写操作之前**拒绝并在 state 段列受影响对象；删角色回执带 `removedFromTeams`（任务组**名**——内部 id 对用户/模型都不好读），删分组不影响角色库 |
| D28 | 配置工具返回信息补强（1.1.1） | 新会话端到端测试暴露三处「要再查一次才能确认」的低效：①角色视图带 `teams`（所在任务组名，`team_members JOIN teams` 单次查询，`list` 不做 N+1）；②`update` 带 `changed`（只比较补丁里出现的字段、值相同不计，空数组＝无实际改动；`roleIds` 有序比较）；③`delete` 回执带被删对象 `{ id, name }`（保留 `ok` / `deleted` 兼容，`removedFromTeams` 仍只给名字）。理由：删除回执只有 `removedFromTeams` 时无法确认删的是哪个角色，Agent 只能二次 list；对称信息减少往返 |
| D29 | 角色生命周期字段 | `roles.lifecycle: 'resident' \| 'task'`（缺省 `resident`，迁移 v4 回填）；enable 时进成员快照；REST 与 `teamagents_role` 工具同步读写。`task` = 一次性任务成员（§19.1） |
| D30 | 一次性成员的投递语义 | 每次投递新开子会话（上下文不跨任务）；`running` 时 dispatch 拒绝、用户 @ 排入当前 run；完成 → `ended`（退场）且可再次投递；error 也按新子会话重派。**不复用同一 child 跨任务** |
| D31 | 交接由 Lead 编排 | 用户拍板：Host **不做**自动转投（不实现 `handoff` 配置/链式派发）。一次性成员完成经原生 settlement 通知 Lead，由 Lead 决定下游并 `teamagents_dispatch`，产物路径写进 `context`。**M12 对声明流水线的房间部分翻转本裁决（§22.10 / D43；v1.6.0 已实施），未声明流水线的房间维持原语义** |
| D32 | 会话临时目录 | `<会话 cwd>/.teamagents/<roomSessionId>/`，enable 时创建并幂等补齐；写 `.gitignore`（内容 `*`）防污染用户仓库；创建失败降级（`scratch_dir=NULL` + system 警告，不阻塞开启）；**不自动清理**（用户文件） |
| D33 | 容量口径修正 | 宿主容量池 = **并发 activation**，空闲成员不占槽（§19.5 源码依据）；修正 §7.3 / 局限 3 / 局限 13 与 dispatch 报错文案；M8 用「顺序派发 ≥9 个角色」实测验收 |
| D34 | 产物识别口径 | 只认本会话临时目录下的路径（绝对前缀 / `.teamagents/<roomId>/` 相对前缀），代码块内不识别，去重保序进 `meta.artifacts`；不做「任意路径都算产物」的猜测 |
| D35 | 角色技能走 Agent Preset 作用域 | 角色专属技能与工具集做成 **Agent Preset**，角色只存 `agentPreset` 引用；不在 `~/.dsh/skills` / 项目 `.dsh/skills` 放角色技能（那是全局根，人人可见）。依据：skill 注册表 host+per-scope 分层，preset 挂载的 `skill-filesystem` 只进该 preset 层（§20.1） |
| D36 | `roles.agent_preset` 语义 | 迁移 v5，默认 `''`；空 = 继承 Lead 组合（现状）。保存只校验格式，**存在性在派发时校验**（三段式），因为 preset 由 DSH 启动装载、可能晚于角色创建 |
| D37 | 技能包本地投放 | 技能 = 标准 `SKILL.md` 目录；技能根放 `~/.dsh/role-skills/<role>/`；preset 声明进 profile `cordis.patch.yml`（从 `standard` 精简复制 + `customSkillDirs` + `tool-skill` + 角色所需工具）。**新增/修改 preset 需重启 DSH**，TeamAgents 侧热重载即可 |
| D38 | 预设列表降级 | `GET /teamagents/presets` 经 `ctx.get('agentPresets')` 可选读取；服务缺失/读取失败 → `available:false` + 中文 reason，配置页只保留「继承 Lead 的组合」与**当前绑定项**（避免保存时静默重置绑定）并提示，**不阻塞**其它字段编辑 |
| D39 | 插件数据迁入 DSH 数据根 | 数据目录从 ~/.teamagents/ 改为 <DSH_HOME>/teamagents/（默认 ~/.dsh/teamagents/，与 sessions/、skills/ 等并列）；旧库在新库缺失时用 VACUUM INTO 复制迁移、旧文件保留；不用 DSH storage domain（自定义关系 schema + 自有迁移，domain 是记录型 KV 不匹配）；TEAMAGENTS_HOME 仍最优先（§12） |
| D40 | 角色头像形态 | 内置**单色卡通人头 SVG 线稿**（`constants.ROLE_AVATARS` 8 个 id：`short/long/bun/curly/cap/glasses/beard/headset`）+ 角色 `color` token 染色（`data-color` → 主题色族变量 + `color-mix` 背景）；不引入图片文件/静态资源路由，随 client bundle 内联发布（§21.1） |
| D41 | 头像存储与自动值 | 迁移 v6 `roles.avatar TEXT NOT NULL DEFAULT ''`；空串 = 按角色名稳定散列自动选头像（老角色免回填）；非空必须是 allowlist id；enable 进快照、旧快照回填 ''（§21.2） |
| D42 | 头像展示面 | 角色卡 / 表单（选择 + 染色预览）/ 成员栏 / 群聊成员气泡作者行 / 成员卡片 / @选择浮层 / hero 手选列表七处统一用 `RoleAvatar`；颜色仍只有现有 6 个 token（§21.1） |
| D43 | M12 范围与 D31 翻转边界 | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认**：开发流水线做成房间级 opt-in（`rooms.pipeline` 声明才启用）；仅流水线房间翻转 D31（Host 判定结算并自动派发下一阶段），未声明房间（含全部既有房间）维持「Lead 决定下游、Host 不转投」一字不变（§22.10） |
| D44 | 流水线数据模型 | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认**：迁移 v7 新表 `room_tasks`（seq/title/detail/stage/stage_status/stage_child/attempts/dispatch_no/status/artifacts/handoff/handoff_path + partial unique 一房一 active）+ `rooms.pipeline`（定义 JSON）与 `rooms.pipeline_status`（running\|paused）两列；流水线定义存 rooms JSON 列而非独立表（单房单流水线 1:1；多流水线/版本化范围外）（§22.2） |
| D45 | 阶段模型 | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认**：通用 stages 数组（`{id, role, kind: work\|gate, failTo?}`），不固定三段；首段必须 work；failTo 缺省 = 第一个 work 段且必须指向 work 段（防 gate 环）；1–6 段、任务 1–50 条（§22.2） |
| D46 | 阶段角色引用范围（修订轮 2 放开） | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认（初版曾约束 task-only，修订轮 2 按用户反馈放开）**：stages[].role 可以是名册快照中**任意角色**——create 只校验「在名册（大小写不敏感）」，**不再校验生命周期**；会话策略由快照 lifecycle 派生（见 D57）：task＝fresh 每派新会话、resident＝sticky 粘滞复用。推送/部署类角色配置 resident、开发/评审/测试类配置 task 即得用户要的混合形态（§22.2） |
| D47 | 通过/失败判定协议 | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认**：gate 成员最终回复**末行**精确写 `PIPELINE_VERDICT: pass\|fail`（大小写/空白容差）；Host 只认标记不做语义判定；**解析不出来 = stage=error + 队列暂停**（不默认通过、不默认失败、不猜），retry 重跑该阶段（§22.5） |
| D48 | 驱动模式 | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认**：autoAdvance 双模式缺省 true（用户场景「一次按顺序开发完成」= auto）；false = settlement 只记账不派发，Lead 用 control advance 触发**同一个** dispatchStage（简报组装单一路径，无第二套派发）（§22.1/§22.7） |
| D49 | 失败策略 | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认**：gate fail → 回 failTo 重做（失败结论进重派简报、attempts+1）；maxAttempts 缺省 3（1–5 可声明）；耗尽 → 任务 failed + **队列暂停**（不自动跳过，显式 skip 才继续）；error/max-tokens/refusal → 暂停等人（不自动重试）；aborted → 暂停；error 族 retry 不耗 attempts、**sticky 阶段 retry 走原会话复用**（D57）；skip/retry/rebuild 隐含置回 running（manual 模式下不自动派发、仍由 advance 逐次触发——§22.7 副作用列） |
| D50 | 群聊上下文的处理 | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认**：群聊历史**不注入成员、也不注入任务简报**（现状即如此，M12 显式固化）；每阶段注入 = 成员章程 + 任务简报（detail ≤30 行 4000 字符）+ 上游交接包（结论摘要 ≤40 行 + 产物 ≤20 行）；结论全文 Host 归档 scratch 档案（handoff_path），摘要进 room_tasks.handoff；群聊投影降级为播报层（system 流转消息），不回灌任何成员（§22.4） |
| D51 | 自动推进挂点 | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认**：subagent/end 根监听（host.ts:409）在 applySubagentEnd 之后追加 pipelineOnSettlement（stage_child 匹配 + 判定 + 台账事务）；派发复用 deliverToMember（dispatch.ts:324）收口；Lead 不在线 → 只推进台账、派发挂起，agent/created → attachAgentIfRoom（lead-scope.ts:111）后 pipelineKick 恢复；首阶段派发在 create 工具内（parent=exec.agent）（§22.6） |
| D52 | 并发与容量 | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认**：顺序流水线同时最多 1 个在跑阶段（≤1 容量槽，§19.5 口径）；容量满（subagent-limit）→ stage 回 pending + 事件驱动 kick（无定时器——容量释放必伴随 end 事件，插件重启也由 agent/created kick 覆盖）；用户 @ 在跑成员保持 IM 语义（同 run 追加），判定容错靠章程引导 + 解析失败暂停兜底（§22.6/§22.11） |
| D53 | 卡死逃生口（修订轮 2 由 rebuild 泛化） | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认**：插件重启丢 end 事件（§17 局限 10）时任务/成员卡 running——retry 与 rebuild 都容忍 running 态、解卡机制同源（interrupt + markMemberEnded（rooms.ts:606 同口径）止住旧行后重派：task 角色即全新子会话，sticky 角色行已置 ended → 重派同样新会话，解卡场景两动作效果重合，D58）；旧 run 的迟到 end 事件被新 stage_child 守卫忽略（§22.6/§22.7） |
| D54 | 工具与 REST 契约 | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认**：四工具 `teamagents_pipeline_create` / `_status` / `_control`（when: isRoomLead；三段式 + jsonSafe 同 §10 纪律；control 动作 pause/resume/skip/retry/**rebuild**/advance/teardown）+ `teamagents_reset_team`（房间级团队重置，D59）；派发气泡 meta 扩展 task_id/stage/round/dispatch_no；REST = `GET /teamagents/sessions/:id/pipeline` + `POST …/pipeline/control` + `POST /teamagents/sessions/:id/rebuild`（通用重建，D58）+ `POST /teamagents/sessions/:id/reset-team`（团队重置，D59）；创建/teardown 仅走 Lead 工具（REST 创建 P2）（§22.8） |
| D55 | 播报与 UI | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认**：M12 必须 = 群聊页签进度条（任务序/阶段点/轮次/失败摘要；**阶段点区分 fresh/sticky：○/●/✓ 与 ◇/◆/✓，D57**）+ 控制按钮（暂停/继续/跳过/重试/重建）+ 阶段流转 system 播报（meta.pipeline 徽标）+ pipeline 派发不落「已入群」（deliverToMember 加 quiet 标志防长队列刷屏）；member-bar 除新增「重建」按钮（停止按钮旁，D58）外不动；任务全览/时间线/进度条常驻对话页签 P2（§22.9） |
| D56 | 旧房间兼容 | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认**：v7 只追加（新表 + rooms 两列）、无回填、旧库零损失；非 pipeline 房间**零流水线行为变化**（无 room_tasks 行、章程无流水线段、D31 原语义路径回归）进单测断言；rebuild 与 reset_team 是全房间通用新增功能面（路由 + 按钮），不计入变化断言（§22.10） |
| D57 | 混合持久化：阶段会话策略按角色生命周期 | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认（修订轮 2，用户反馈「推送、部署这类角色从头到尾不重开，开发、review、测试这类角色每一轮都重开」）**：task 角色＝fresh（每派 `startActivation` 新会话）；resident 角色＝sticky（首拉起后全程 `subagents.prompt` 复用同一子会话，结算回 idle、推进判定照常）；fresh 首 prompt＝成员章程 + 简报（现状），sticky 续派＝紧凑 prompt（正文头 + 简报 + 交接包 + 阶段要求；**gate 判定协议段必须重复声明**——不走章程）；`stage_child` 对 sticky 阶段复用派发不覆盖（回执返回同一 childId），结算后置 NULL（见 §22.3）；sticky 的 error 族 retry 走原会话复用，aborted 后成员行已置 ended（member-status 既有）→ retry 自然换新会话（粘滞随中断失效），常规换新入口是 rebuild（D58）；resident gate 偏见/上下文累积用户自担（名册 lifecycle 可见），**per-group 覆盖已于 v1.7.0 实施（§23 / D60，同角色在不同分组可不同策略）**（§22.2/§22.3/§22.5/§22.1 走查示例） |
| D58 | rebuild：sticky 会话重建（含流水线外通用面） | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认（修订轮 2）**：动机＝粘滞成员长跑上下文劣化/宿主压缩损失细节 + preset/技能面在拉起时装配、只有新会话才拿到当前约束。control 动作 `rebuild`＝目标任务当前 sticky 阶段换新会话（interrupt（如在跑）+ markMemberEnded + 原阶段重派**全新子会话**：attempts 不变、简报复拼、重装章程 + 当前 preset 技能面）；pipeline_status 副作用同 retry（置 running + kick）；与 retry 分工＝retry 恢复推进（sticky 走复用）、rebuild 换新会话；fresh 阶段调用三段式拒绝。流水线外通用面＝REST `POST /teamagents/sessions/:id/rebuild`（`{roleId}`，与 interrupt 同构动作路由——契约不同不并入）+ 成员栏重建按钮，零新状态机（行置 ended → 下次派发自然新会话，复用 §19.1 矩阵）；回执 `memberStatus` 对 `not_started` 成员如实返回 `'not_started'`，其余（idle/error/ended）返回 `'ended'`；成员压缩播报在同一行追加「建议 rebuild 换新会话以重装章程与技能面」，自动 rebuild P2（§22.7） |
| D59 | reset_team：团队重置（阶段边界簿记清理） | **Lead 已拍板（2026-12-03）、已实施 v1.6.0，最终验收由用户确认（修订轮 3，用户反馈「连续开发任务，需要给插件一个重置团队的功能，由主Agent根据任务流程进行重建，重建就是将那些单轮角色Agent从调度管理中清理掉，之后@的是新的角色Agent」）**：房间级阶段边界操作——对**全部 task 生命周期成员**清理调度簿记（单事务：running 先 interrupt + markMemberEnded（同 D53，播报「已中断」）；随后 `child_session_id`/`child_name` 置 NULL、`member_status → not_started`、**`dispatch_count` 归零**——用户口径「从调度管理中清理掉」＝计数归零，备选口径「保留累计计数」已否决（A3，§22.15））；**resident 成员一律不动**（D57 粘滞对齐）；名册快照/room_messages/scratch 不动；迟到 end 事件因 child 反查未命中被 member-status 幂等忽略（无竞态）。触发面＝`teamagents_reset_team` 工具（when: isRoomLead，主入口）+ REST `POST …/reset-team` + UI 按钮（确认弹层）；`pipeline_status=running` 三段式拒绝（先 pause/teardown；典型节奏＝流水线跑完 → teardown → reset_team → 下一批任务清单）；**不进 pipeline_control**（房间级、无任务定位，粒度/语义不同，§22.7 分工对照表）；task 成员 ended 后再派本就开新会话（§19.1），reset_team 的增量＝显式簿记清理（名册回「未入群」、计数归零、清扫残留态；**v1.10.5 修订**：`child_name` 置 NULL 不再用于 slug 收敛——撞名域改由宿主 catalog 预置，见 §28 / D77）（§22.7） |
| D60 | 分组级成员会话策略 override | **Lead 已拍板（2026-12-03）、已实施 v1.7.0，最终验收由用户确认（用户需求原话：「我希望的是在分组中选择角色是否是单任务（就是一轮任务做完，下一轮任务重建新Agent）」）**：`team_members.lifecycle`（迁移 v8）三态 `''` = 跟随角色库 / `task` = 单任务（每轮任务完成后重建新 Agent）/ `resident` = 常驻（全程复用同一会话）；**生效值 = 覆盖 ?? 角色默认**；enable 按 `teamId` 取**生效值**固化进成员快照（手选 `roleIds` 取角色默认，D3 快照语义 → 已开启房间不受后续改覆盖影响）；同一角色在不同分组可相反（主键 `(team_id, role_id)`）；两条写路径二选一——`members` 显式全量（`''` = 清空该成员覆盖）、`roleIds` 纯选择/排序且**保留既有覆盖**（被移除角色的覆盖随之丢弃；rev-t1 F1 裁决口径）；`teamagents_team` 与 REST `/teams` 共用服务层同口径（D25）；Client 配置页成员行三态选择器 + 「已覆盖」/「角色默认」徽标；Client 只发 `members` 且与 Host 同期发版（O3，§17 局限 31）（§23） |
| D61 | `changed` 新增 `members` 口径 | **Lead 已拍板（2026-12-03）、已实施 v1.7.0，最终验收由用户确认**：任务组 `update` 的 `changed` 除 `name` / `description` / `roleIds` 外可含 `members`——`members` 补丁按**有序**逐位比较（仅重排顺序也报，因为成员 `sort` 真变了；对应总审 F1）；`roleIds` 补丁按**集合**比较（重排由 `roleIds` 字段自身表达、不重复补报；成员增删或覆盖值变化才补报 `members`）；空数组严格 = 无实际改动；工具 output schema 文案同步（总审 F2）（§10.1 / §23.4） |
| D62 | 与宿主 Agent Teams 的关系 | **Lead 已拍板（2026-12-03）、已实施 v1.8.0，最终验收由用户确认**：两插件并列、无依赖——本插件 Host 半只 inject `webServer, tools, agents, subagents`，源码对 `ctx.agentTeams` 零调用；宿主 Team 模式只门控 4 个 `team_task_*` 工具与 `team:policy` 段，subagent 工具族始终可用。**开启 TeamAgents 不需要开启宿主 Team 模式**；开启的代价是房间每个成员每请求多 4 schema + 固定 policy 文本、并存两套任务板，故文档建议房间内不开（功能不受影响）。依据与取舍表进 §24.1/§24.2 |
| D63 | 活性对账（搬宿主的成员发现） | **Lead 已拍板（2026-12-03）、已实施 v1.8.0，最终验收由用户确认**：用 `subagents.listDescendants(roomSessionId)` 做**唯一活性兜底**，解掉「漏 `subagent/end` → 成员/阶段卡 running 只能人工 retry」（§17 局限 10/22）。证据口径**只认 `activity='inactive'`**：命中 → member 行按未知结束原因收口（task→ended / resident→idle）+ system 播报；child 缺失（宿主省略）与列举抛错**一律不动状态**（缺目录是弱证据，防误杀）；非 running 行不动作（幂等）。流水线阶段命中 → **只置 `pipeline_status='paused'`** 并播报，**绝不猜 verdict**（对齐 D47），attempts 不变，用户 retry/rebuild/skip 继续。触发点＝①派发复用判定前（目标 running 时自动）②重派 `member-running` 拦截前（同一助手）③工具 `teamagents_reconcile`（房间级）。≤1 次 listDescendants/触发、5s 超时、无定时器；服务缺失或抛错 → `unavailable` 零写入；**宿主服务方法必须作为方法调用**（Cordis traceable proxy，解构丢 `this` 会让生产静默失效——M14 rev-final P0，已在 `reconcile.ts` 与 4 处同类调用点统一）。（§24.4） |
| D64 | 任务板容量上限 | **Lead 已拍板（2026-12-03）、已实施 v1.8.0，最终验收由用户确认**：`ROOM_TASK_LIMIT = 200`，计数 = `room_tasks` 全部行（含终态），`pipeline_create` 超限三段式拒绝并给处置建议（teardown 清历史 / 换新会话）；**不自动裁剪**（用户数据不静默删除）；`pipeline_status` 暴露 `taskCount`/`taskLimit`。沿用宿主「上限是校验过的部署值、耗尽明确失败、不复用 id」口径；用常量不用插件 Config（本插件无 Cordis Config 面，§24.5） |
| D65 | writeScopes 建议性重叠提示 | **Lead 已拍板（2026-12-03）、已实施 v1.8.0，最终验收由用户确认**：`teamagents_dispatch` 新增可选 `writeScopes`（工作区相对路径，≤20 条 × ≤200 字符；规范化后**拒绝**绝对路径与 `..` 段）；只与**其它 running 成员**比较，重叠 = 相等或以 `/` 为边界的目录前缀；重叠时在**工具结果**附一行建议性提示（不写群消息、不阻塞派发）；存 `room_members.write_scopes`（迁移 v9）。对齐宿主「advisory, not a lock」与本插件「引导而非约束」；同一成员自身多次派发不告警（§24.6） |
| D66 | 结算降级显式化 | **Lead 已拍板（2026-12-03）、已实施 v1.8.0，最终验收由用户确认**：M12 的「档案落盘失败 → `handoff_path` 置 NULL」降级对外显式化——`pipeline_status.tasks[]` 增 `degraded`/`degradedReason`（`handoff-archive-failed`），工具结果附一行提示；**不加状态机、不加列**，不改变「先读再重试」语义（对齐宿主「持久性不明时重读」）（§24.7） |
| D67 | 不搬 `drainDescendants` | **Lead 已拍板（2026-12-03）、已实施 v1.8.0，最终验收由用户确认**：宿主 `drainDescendants` 语义是「关闭准入并停止整棵树，直到根离开注册表」，而本插件**不拥有根会话生命周期**——`disableRoom` 只删未锁定房间（此时不可能有活跃成员）且该会话继续可用，drain 会误伤它后续正常的 subagent 使用；房间内收尾仍走 interrupt + markMemberEnded（D53/D58/D59）。若将来插件接管会话归档/删除，再评估（§24.2/§24.10） |
| D68 | 不搬 CAS revision（记录触发条件） | **Lead 已拍板（2026-12-03）、已实施 v1.8.0，最终验收由用户确认**：宿主每次任务修改带 `expectedRevision`。本插件流水线是 **Host 单写者 + inflight 窗口**，成员不写 `room_tasks`，CAS 无对手方，v1.8.0 不做；**触发条件**：一旦让成员自己认领/回写 `room_tasks`（协作式任务板形态），必须补 CAS，否则并发覆盖不可检测（§24.2） |
| D69 | 角色 / 任务组的复制语义 | **Lead 已拍板（2026-12-03）、已实施 v1.9.0，最终验收由用户确认（用户需求原话「按一个角色Agent复制编辑和群组复制编辑的功能，方便快速复制修改」）**：**faithful copy**——角色除 `id`/`name`/创建时间外逐字段复制（含 provider/model/reasoningEffort/color/avatar/sort/enabled/lifecycle/agentPreset）；分组复制 `description` + 成员顺序 + 逐成员 `lifecycle` 覆盖。**不改任何既有引用**（分组/房间名册快照零变化，D3）。名字省略时 `<原名>-副本`，被占用则 `-副本2/-副本3`（角色名禁空白 → 后缀用连字符，validation.ts:96-114；分组名虽允许重名但同样递增，避免同名卡片分不清）；显式 `name`：角色重名 → 三段式拒绝（`roles.name` NOCASE UNIQUE）、分组重名 → **允许**（与 create 对齐，D69 补充裁决）；两侧都**不静默改名**。无新表、无迁移（§25.1/§25.2） |
| D70 | 复制的触发面（三面同源） | **Lead 已拍板（2026-12-03）、已实施 v1.9.0，最终验收由用户确认**：REST `POST /teamagents/roles/duplicate` / `/teams/duplicate`（`{sourceId, name?}`，**立即创建**，单事务）+ 工具 `teamagents_role`/`teamagents_team` 的 `action: 'duplicate'`（立即创建，与 REST 共用服务层实现，不经 HTTP 自调用，M7 纪律）+ Client 角色卡/分组卡「复制」按钮（**预填新建表单、保存才创建**，取消零副作用）。刻意不对称的理由：人侧误点不该产生脏行，Agent 侧没有表单；两者落点仍是同一 create 服务，不新增写路径（§25.3） |
| D71 | 分组级团队约定 `teams.prompt` | **Lead 已拍板（2026-12-03）、M16 待实施、最终验收由用户确认（用户反馈「是不是缺少了群组默认提示词」）**：迁移 v10 加 `teams.prompt`（≤4000 字符，缺省 `''`）+ `rooms.team_prompt`（enable 快照，D3）；注入 Lead 章程与**每个成员**章程各一段；空串 = **零注入**（旧房间/旧分组章程一字不变）；改分组不影响已开启房间；`duplicateTeam` 一并复制；分组 `description` 维持纯元数据语义（仍不入上下文）。REST/工具 `prompt` 字段 + `changed` 矩阵同步，Client 分组表单多行文本框 + 「含团队约定」提示（§26） |
| D72 | 团队约定的注入位置与边界 | **Lead 已拍板（2026-12-03）、M16 待实施、最终验收由用户确认**：只拼接进**章程文本**（Lead 章程在派发协议前、成员章程在职责章程后），**不**新增独立 system 段位——章程本身是快照文本、已按 room 渲染，另开段位只会让 system 前缀随分组变化而丢缓存；**不**在流水线阶段简报里重复注入（成员章程已含，每阶段重复占 token）；**不**进 `GET /sessions/:id` 房间视图（避免无谓 payload），成员/Lead 也不新增工具（§26.3） |
| D73 | 空正文 assistant step 要不要投影 | **2026-12-05 复盘后拍板、v1.10.3 已实施**：不投影——`textOfMessageContent()` 为空（`trim() === ''`）的 `assistant/message` 一律 `skipped`；同一守卫对称加到 user / agent-message 三处。理由：只有 `reasoning` + `tool-call` 的 step 在群里没有可渲染正文，落库就是空气泡，并污染 `room_context` 与 `roster.lastMessage`。**不删历史数据、不加迁移**；老空行由展示层与读取层过滤兜住（§27.1） |
| D74 | 群聊页签的滚动归属 | **2026-12-05 复盘后拍板、v1.10.3 已实施**：视图根节点声明 `data-conversation-composer-overlay`，由视图自己拥有滚动区（`ConversationRoot.module.css` 据此把 `.viewArea` 切成有界裁剪盒、输入区变浮层；与 TrajectoryView / StatsView 同契约）；贴底用 layout effect，切房间在 layout 阶段复位；消息流与成员栏各自滚动并让出 `--dsh-composer-height`。不自己算 `100dvh`、不依赖宿主 `.scrollBody`（§27.2） |
| D75 | 长消息折叠的阈值与状态 | **2026-12-05 用户反馈后拍板、v1.10.3 已实施；v1.10.4 按用户「聊天框按照最多三行显示」修订**：非 system 气泡正文夹到 **3 行**（`max-height:4.5em`，1.5 行高 × 3），**是否超出按真实渲染高度测量**（layout effect + ResizeObserver 的 `scrollHeight - clientHeight`），只有溢出才渐隐并显示「展开全文 / 收起」；状态是气泡本地 `useState`，轮询不重置、切页签重新挂载复位。**v1.10.3 原方案（>600 字符或 >16 行阈值 + 300px 夹高）已废弃**——3 行是视觉口径，字符阈值会随窗口宽度误判；首帧用 `isLikelyLongContent`（>120 字符或 >3 行）预渲染按钮，测量后校正。system 播报不折叠（§27.3） |
| D76 | 群聊气泡的左右归属 | **2026-12-05 用户反馈后拍板、v1.10.3 已实施（用户原话「我发的消息和leader在右侧显示，其它的成员在左侧显示」）**：`user` 与 `lead` 同属右侧（`ta-bubble-row-self` + `flex-direction:row-reverse`），`member` 左侧，`system` 居中；Lead 保留徽标、用户不署名，右对齐 Lead 气泡尾巴换到右下角。**不**把 Lead 并成用户样式（两者必须可区分：用户主色填充、Lead 常规气泡 + 徽标）（§27.4） |
| D77 | 子代理名撞名域 | **2026-12-06 真实房间故障后拍板、v1.10.5 已实施**：拉起前以 `subagents.listDescendants(room.sessionId)` 返回的全部 `kind:'child'` 名 ∪ 名册 `child_name` 作为 taken，再分配 slug；目录不可用回退名册口径（不阻塞派发），`-2/-3` 有界重试保留兜底。**不再依赖 `reset_team` 清空 `child_name` 来「收敛重试域」**——宿主 subagent catalog 持久、结束不移除，清空名册只会让 slug 从基础名重来并撞上历史名（真实故障：`member-1…member-8` 已存在，重置后 5 次重试全部撞名，§28） |
| D78 | 气泡作者行对齐 | **2026-12-06 用户反馈后拍板、v1.10.6 已实施（用户原话「角色名和头像应该和聊天气泡上对齐，而不是下对齐」）**：`.ta-bubble-row` 由 `align-items:flex-end` 改 `flex-start`，`.ta-bubble-author` 由 `padding-bottom:6px` 改 `padding-top:7px`（与气泡内边距同值，头像/徽标顶边落在正文第一行上沿）；左右两侧共用一套规则（§29） |
| D79 | 成员栏状态词汇与 reset 区分 | **2026-12-06 用户反馈后拍板、v1.10.7 已实施（用户原话「成员列表中要显示他们的状态：未激活、空闲中、工作中、已重置（还未激活）几种状态」）**：REST roster 行加展示态 `statusKind`（六态），`not_started` + `joined_at` 非空 → `reset`；底层 `memberStatus` 与派发/停止判定不变，只换徽标文案（未激活 / 已重置（还未激活）/ 空闲中 / 工作中 / 已结束 / 出错），成员卡片与 @浮层同口径（§30） |
| D80 | 会话策略归位 + 单任务语义 | **2026-12-07 用户拍板、v1.11.0 已实施（用户原话「去掉一次性角色的设计，保留群组中的会话策略设置」「单任务的意思是在单个任务中一直存在直到任务结束，不是用一次就一定结束这个子Agent」「一个长会话中会有多个任务，每一轮算一个任务」）**：① 角色库删 `lifecycle`（迁移 v11 `DROP COLUMN`），会话策略只在 `team_members.lifecycle`；② 投递矩阵对两种策略合并为同一复用条件，`completed` 一律回 `idle`，`task` 的退场只由「本轮结束」触发（流水线本轮成功结束 / skip / teardown 收尾；失败不收了、留给 retry 复用，`reset_team` 为通用出口）；③ `rebuild` 对单任务成员解禁；④ 流水线 `stages[].fresh` 改由成员行派生。理由：角色是人格，重建时机是编队决策；「一次派发一个会话」会让开发-审查-返修这类同轮多派丢失上下文（§31） |
| D81 | 气泡时间戳的显示口径 | **2026-12-08 用户拍板、v1.12.0 已实施（用户原话「我希望在群聊气泡后面加上日期时间（如果是的当天不加日志，使用 24 小时制即可）」）**：气泡尾部加 `<time class="ta-bubble-time">`——**当天只给 `HH:mm`**（按本地日历日判定，不是 24 小时窗口），**跨日给 `YYYY-MM-DD HH:mm`**，24 小时制、补零、不显示秒；`system` 播报不显示；`ts` 解析失败不渲染（不显示假时间）。实现为纯函数 `ui/time.ts:formatBubbleTime`（可注入 `now` 直测），样式靠右、等宽数字、用户气泡反色弱化（§32） |
| D82 | 流程 = 循环，只焊边界不焊顺序 | **2026-12-08 用户拍板、待实施（M26）**：房间流程只声明「流程角色集合 + 进入循环前是否需要方案审阅」，**不声明阶段顺序**。循环内 Lead 自由派发（谁先谁后、回退给谁由 Lead 按问题决定），角色只报问题不自动跳转；插件只强制「未进循环不能派流程角色、循环内只能派集合内角色、出循环必须重置」。理由：用户明确「循环中的单个任务流程不用焊死，每个角色负责各自的分工，如果有问题提出问题给 leader，leader 根据问题派发指定的角色处理」（§33.2 / §33.4） |
| D83 | 循环 = 一个任务，出循环重置 | **2026-12-08 用户拍板、待实施（M26）**：`loop_start` 进入循环（拉起流程角色、记录任务），`loop_end(done|failed)` 退出并把流程角色全部重置（interrupt 在跑 → ended → 清 child/name/状态/计数，复用 `resetTeam` 单成员逻辑），下一个任务重新拉起全新会话。用户口径「这些角色是在单个循环内存在，离开循环则重置」；一次只允许一个循环，active 时再 start 直接 400（§33.4） |
| D84 | 方案审阅门与批准权 | **2026-12-08 用户拍板、待实施（M26）**：`requireReview` 时 `loop_start` 必须有**未消费**的批准记录；批准只能由「任务规划」用 `teamagents_plan_approve` 写入（工具内按子会话反查角色，Lead 不能代写），记录含方案路径与任务清单，按任务逐个消费，清单耗尽需重新审阅。用户「方案通过」是任务规划 approve 的输入；插件只判「有没有合法批准」，不判方案质量（§33.5） |
| D85 | 两种模式，编辑与执行分离 | **2026-12-09 用户拍板、UX 已确认、待实施（M28）**：`普通任务组`（`kind=plain`，编辑=角色+提示词表单；执行=Lead 自由派发、无闸门、会话全复用）与 `流程任务组`（`kind=flow`，编辑=流程图；执行=图驱动）。**不做同一表单里的类型切换**：配置页两个列表、两个新建入口；两种模式不互相转换（只能新建/复制）。角色不再有「常驻/单任务」设置（§34.1 / §34.7 / §34.8） |
| D86 | 流程任务组 = 图本身，成员由节点推导 | **2026-12-09 用户拍板、UX 已确认、待实施（M28）**：流程任务组不再引用独立「流程库」——`teams.graph` 就是那张图；保存时 Host 按节点 `roles` 首次出现顺序**推导并重写** `team_members`，名册/快照/章程沿用既有链路。`agent` 节点必须绑 1..N 个角色并逐个声明 `keepSession`（退出本节点是否保留会话）；`decision` 不绑角色、由 Lead 运行时选分支；`start`/`end` 无角色（§34.2 / §34.3 / §34.4） |
| D87 | 分支与推进规则 | **2026-12-09 用户拍板、UX 已确认、待实施（M28）**：分支条件**不是表达式、不做求值器**，而是一段话——每个节点有 `prompt`（提示词），每条出口有 `description`（分支说明）。进入节点时工具把提示词注入角色派发任务与 `teamagents_flow_run status` 回执；节点全部结算后若出边 >1 进入 `waiting_branch`，**由 Lead（AI）读提示词 + 成员产出 + 出口说明后调 `decide` 推进**；出边 =1 自动前进；未知/空 key 走默认出口。`decision` 节点不派发角色，进入即等 `decide`。每个非 end 节点恰有一条默认出口。手动 `teamagents_dispatch` 只允许当前节点角色（`flow-locked`）；普通任务组无闸门（§34.4 / §34.5） |
| D88 | 数据模型与校验 | **2026-12-09 用户拍板、UX 已确认、待实施（M28）**：迁移 v13（破坏性）——`teams.kind/graph`、删 `flow_template` 与 `team_members.lifecycle`；`rooms.flow_graph/flow_run`、删 loop/pipeline 列与 `room_tasks` 表；**直接重构不做兼容**（用户会删除用过旧功能的会话）。图校验：唯一 start/end、start 只有出口、end 只有入口、其它节点必有入口与出口、入边可多条、同源 branchKey 唯一且一条分支只连一个节点、每个非 end 节点恰好一条默认出口、agent 必有角色、可达性；**回边与环不做次数限制**（无 `loopBack` 字段，重试次数由运行态 `visitCounts` 展示）。规模 ≤40 节点 / 80 边（§34.3 / §34.4） |
| D89 | 顶部节点执行状态条与退役面 | **2026-12-09 用户拍板、UX 已确认、待实施（M28）**：流程任务组房间顶部**必交付**节点执行状态条——流程名、节点 i/N 与标题、绑定角色（保留/重置标）、八态状态（未开始/等待派发/执行中/等待分支/已完成/重试中/已暂停/已结束）、节点轨道（○◉✓↺!⏸）、等待分支 chips、结束折叠、坏图降级；固定条只读（唯一写操作是确认后的结束流程）。普通任务组不渲染。v1.13.0 的 `teamagents_loop`/`teamagents_plan_approve` 随迁移退役；`teamagents_pipeline_*` 标为兼容保留、不再演进（§34.8-D / §34.6） |
| D90 | 角色分工的判据：按证据密度拆分，独立 ≠ 精简 | **2026-12-14 用户拍板、文档定稿（用户原话「我希望的是上下文精简干净，一个Agent能够处理专一的事情，这样防止上下文过长导致的注意力问题」；本轮只回写判据，不改实现）**：① 目标从「上下文短」校正为「每步只装相关材料（信噪比）」——主因是无关材料密度与关键材料位置，不是 token 数；② 判据 = **输入能否压成一页 + 输出能否被判定**，两者成立才交给专门角色（取证/审查/测试适合拆，设计主笔/方案细化/汇总不适合）；③ 拆分四项成本必须计入：交接只有最终回复、编排者通胀、并行重复读、小任务重建开销；④ **独立 ≠ 精简**——隔离上下文不自动减少材料，精简靠上游裁剪交接物（`docs/dev/doc-evidence.md` 为正面样本：只装文档影响面 + `路径:行号` 指针），「详见 git diff」是反模式；⑤ 协作模型二分：**跨节点 = 同步等待**（结算才推进），**同节点 @ = 异步投递**（发完即结束、拿不到答复），因此拆节点买到的是「等待」而非「精简」；⑥ 验证指标：下游返工率 / 每轮 token 与墙钟 / 门禁一次通过率 / Lead 上下文峰值，用「单 Agent vs 流水线」对照实验判定，返工率不降且 token 明显上升即应合并节点（§36） |
| D91 | 流程组提供结构化编辑接口，而不是让 AI 产出整图 JSON | **2026-12-14 用户拍板（用户原话「流程组应该提供创建、查询接口，而不是直接提供json结构。可以调用自动布局接口，可以检查」）、设计定稿、v1.15.0 待实施**：新增 `teamagents_flow`（`create` / `get` / `add-node` / `update-node` / `remove-node` / `add-edge` / `update-edge` / `remove-edge` / `layout` / `validate`）。三条硬语义：① **写进去的图永远合法**——op 以「变换后仍过 12 条校验」为前提（拼接插删、默认出口原子转移、多出口非默认边必须带说明），失败不写，因此**不加草稿态、不加迁移、不放宽校验**；② **id 与坐标归 Host**——`n*`/`e*` 单调不复用，坐标由 `flow-layout.ts` 纯函数算（BFS 定层、回边不参与、确定性），画布拖拽仍走整图 PUT；③ **每次返回自带紧凑 digest**（对齐 D90 信噪比原则），AI 无需再 `get`。实现为「读图 → 纯函数变换 → 校验 → `updateTeam` 整图写回」的糖：零新写路径、零迁移，与画布/复制/导入 parity 测试钉死同一序列化。`create` 不传图（Host 建 `start→end` 最小合法图）；`validate` 只读（`updated_at` 不变）；节点 `type` 不可变；删 `start`/最后一个 `end` 拒绝；并发保持 last-write-wins（CAS 触发条件见 D68）（§37） |
| D92 | AI 说明书按需获取，不预注入上下文 | **2026-12-14 用户拍板（用户原话「还要有给AI的说明书，让AI知道借口干嘛的，如何使用，并且不是直接注入到上下文，而是让AI通过接口去获取」）、设计定稿、v1.15.0 待实施**：新增 `teamagents_guide`（`list` 给章节目录、`get {topic, section?}` 给正文），`when = !isRoomMemberSession`（普通会话与房间 Lead 可用，成员子代理不可见，与配置工具同口径）。七章：`overview` / `roles` / `teams-plain` / `teams-flow` / `flow-ops` / `prompts` / `troubleshooting`；每章 ≤3000 字符、超长用 `section` 切片。正文作为数据随 `index.js` 内联（不读文件、不发网络、不新增路由）。工具 description ≤400 字符只做指针，其余三个配置工具 description 末尾加一行「字段与规则见 `teamagents_guide`」；三段式错误在确有对应章节时附 `参考：teamagents_guide {action:"get", topic:"…"}`。**防漂移靠 CI**：op/action 枚举、`FlowIssueCode` 全集、字段名、章节 id 双向一致性测试（代码新增而说明书漏写即挂）（§38） |
| D93 | 配置入口：配置页「新建配置会话」按钮（创造模式 + 预填提示词） | **2026-12-15 用户拍板（用户原话「新建配置会话，直接跳到新会话并预填好提示词，当前配置快照」）、已实施 v1.15.2**：配置页页头右侧按钮 → Client 调 `uiWorkspace.startSession(undefined, { agentPreset: 'cordis', prompt, whenDraftExists: 'replace' })`——在**创造模式**（DSH 内置 `cordis` 预设）开空白会话、导航过去、输入框预填提示词；**不自动发送**。提示词 = 当前快照（角色数 · 分组数 · 流程组名称+节点数）+ 四步做法（先 `teamagents_guide` 取 overview → 先问需求 → 只用 `teamagents_role`/`teamagents_team`/`teamagents_flow` 改 → 汇报改动与用法）+ 「以实际 list 为准」。`uiWorkspace`/`startSession` 缺失或抛错 → 返回 `unsupported`，退化成**复制提示词** + 3 秒内联提示。**不改工具注册面、不改 preset、不写 profile**——用显式入口替代「全局注入 vs preset deny」之争（§39） |
| D94 | 流程组 Lead 必须被明确要求启动，并持续看到流程状态 | **2026-12-15 用户拍板（用户原话「房间的leader就是主Agent啊，为啥会有一个额外Leader的角色，其它的按照A修复」）、已实施 v1.15.3**：先澄清口径——**Lead 就是房间会话的主 Agent 本身，不是额外角色/成员**，原 8 个角色都是成员。修复（纯注入面）：① 流程组 Lead 静态章程改用「流程任务组 · 编排协议」——收到执行任务先 `teamagents_flow_run({action:'start', task})`，启动后等成员结算/status/decide，运行中不得自己实现或用 subagent/`teamagents_dispatch` 绕过；② 新挂动态段 `teamagents:lead-flow`（`text` 为 provider，每次装配读 `flowSnapshot`）——未开始/运行中当前节点/等待分支出口/已结束/坏图分别给出下一步；③ 普通组逐字不变、流程引擎与 UI 不改。根因与验收见 §40 |
| D95 | 节点轨道：已执行节点状态与执行次数 | **2026-12-15 用户反馈、已实施 v1.15.4**：① 开始节点在流程启动后按已执行 `✓` 展示（`RoomFlowView` 增可选 `startNodeId`；引擎仍不进入 start、`ended.visits` 不变）；② 非当前节点访问次数 > 1 不再画 `↺`，统一 `✓`（`↺` 只留给当前节点第二圈重跑）；③ `visitCounts > 1` 在已完成/已结束/等待分支/暂停/失败/当前重试的所有状态都显示 `×N`（tooltip 同步）。纯展示层修改，旧快照缺 `startNodeId` 按旧行为（§41） |

| D96 | 节点轨道：结束态失败标记与 startNodeId 客户端透传 | **2026-12-16 用户反馈、已实施 v1.15.5**：① `parseRoomFlowView` 透传可选 `startNodeId`（缺失/非字符串 → null；旧 Host 缺字段不降级），修复 v1.15.4 只在 Host 视图加字段、客户端白名单解析器丢字段导致「开始」仍 ○；② `trackOf` 中 `failedNodes` 的 `!` 优先于 `ended`，已结束/手动停止后的历史失败节点不被 `✓` 覆盖（仍带 `×N`）；③ 补解析器透传与「已结束 + failedNodes」回归测试。纯展示层，不改引擎/存储（§42） |
| D97 | 流程失败暂停、retry 与重启对账 | **2026-12-17 用户「开始实施吧」确认按开发案推荐默认、已实施 v1.16.0（W1）**：`FlowRun` 增可选 `queued` / `pauseKind` / `failures`（无迁移）；成员失败不再自动推进，等当前 pending 结算后 `paused` + `pauseKind=member-failure|lost-members` + `pauseReason`（角色名+错误摘要），结构暂停 `pauseKind=graph`；新增 `flow_run retry`（工具 + REST），只重派当前节点未成功角色、不新建 run/不增加 `visitCounts`，旧 run 与结构暂停 `retry-unavailable`；`stop` 清 `queued`。对账把 pending 中 ended/失联成员按失败处理（`kind='lost'`）而非成功推进，回执保留 `settledFlowMembers`（兼容恒 0）+ 新增 `failedFlowMembers`，notice 提示可 retry；Lead 动态运行态按 `retryable` 区分 retry / stop→start（§43.1） |
| D98 | 失败原因可见、preset/快照预检与配置护栏 | **2026-12-17 用户确认、已实施 v1.16.0（W2）**：派发同步抛错/异步 reject 的错误文本与宿主失败结算的 `reason`（至少 `stopReason=...`，有错误文本再附）进入 `FlowRun.failures`/`pauseReason`，无错误文本用保守占位不伪造；新增只读 `roomConfigWarnings`（`src/flow-advice.ts`）比较名册快照 `agentPreset` vs 角色库、流程快照 vs 团队当前图，并在宿主提供 `agentPresets` 清单时校验名册 preset 存在/可部署——`flow_run start/status/retry` 与 REST `flow-run`/enable 的 `warnings` 只提示不阻塞、绝不自动改快照；Lead 流程静态章程加硬规则「故障/配置错误停止报告、请求用户决定、不自动改共享角色/分组/流程图」，动态段同步；guide/README/flow-ux 说明快照不回溯、失败后 retry（§43.2） |
| D99 | 节点并发上限与派发队列 | **2026-12-17 用户确认、已实施 v1.16.0（W3）**：`FlowNode.maxParallel?: number`（1..20 整数，缺省 2）；形状校验、`readFlowGraphObject` 精确三段式、Host `validateFlowGraph` 新增 `max-parallel-invalid`、Client `validateGraph` 镜像 parity；`teamagents_flow` 的 add-node/update-node 透传并在 digest 保留（编辑器字段 UI 后补）。引擎 `pending` 只放已派发角色，超出并发进 `queued`，成功结算按声明顺序补位，失败后不补位、等 pending 结算后失败暂停；retry 重排 failed+queued；旧 run/旧房间缺字段按缺省 2/已全部派发兼容；429 不做自动退避，统一失败暂停后人工 retry（§43.3） |
