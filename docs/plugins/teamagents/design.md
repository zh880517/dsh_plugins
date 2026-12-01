# TeamAgents — 角色化多 Agent 群聊协作插件 · 设计文档（评审稿 v2）

日期：2026-12-01（v2：按用户交互修订重写——房间=开启功能的普通会话；独立页面仅配置；群聊/成员列表/@按钮挂会话页槽位）
状态：已实施 M1（插件骨架 + 角色/预分组 CRUD + 独立配置页）；M2–M6 演进中
适用范围：`plugins/teamagents/`（规划中）
图示：关键流程用 Mermaid 内嵌（GitHub / VS Code 直接渲染）。

> 本文档已从 `docs/dev/` 评审稿迁入正式位置，随实现演进：里程碑落地后更新状态行与 §15 对应行。
> 「源码依据」标注的 `dsh-*` 路径均指本机 DSH 安装包 `…\app.asar\dsh\node_modules\@deepseek-ai\` 内的源文件。

---

## 1. 定位

一个 **DeepSeek Harness（DSH）插件**：把「一个复杂任务的普通会话」升级成「一个 IM 群聊」。

- **角色（Role）**：用户预先定义的 Agent 人格——身份描述 + 职责提示词 + 默认模型/推理强度。设计、开发、评审、测试……角色即提示词。
- **预分组（Team）**：预先编好的角色阵容。
- **开启（Enable）**：在**新建会话**的入口选一个预分组，该会话即成为 TeamAgents 房间——主 Agent（Lead）就是这个会话本身，群成员是 Lead 派生出的**真实子代理会话**（宿主 `subagents` 服务、`spawn` provider）。
- 用户在**原生输入框**发任务（可 @成员 定向），Lead 拆解并派发；成员独立上下文干活、产出回群；**@成员** 的消息只有被 @的角色处理。

**核心价值：上下文隔离的团队协作，全部交互长在宿主既有 UI 上（零新窗口、零自定义发送通路）。**

UI 形态（五个挂点，全部宿主槽位）：

| 挂点 | 槽位 | 内容 |
|---|---|---|
| 独立页面（纯配置） | `sidebar.panellist` 图标 + `main` keyed 面板 | 角色管理、预分组管理 |
| 新建会话入口 | `conversation.hero.options`（新建会话行右侧选项区） | 「角色群组」选择按钮：选了分组才会话开启本功能 |
| 群聊页签 | `conversation.view`（会话页顶部页签，条件注册） | IM 群聊视图：各角色输出、@高亮、文件链接 |
| 成员列表 | 群聊页签内右侧栏 | 每个成员的状态（空闲 / 执行任务中 / 已结束） |
| @按钮 | `conversation.composer.dock`（输入框下方条目区） | 弹成员列表，选一/多/所有人，插入 `@名 ` 到输入框 |

三点边界：

1. **插件不自建 Agent 运行时、不自建消息通路**。房间 = 真实 DSH 会话、成员 = 真实子代理、发送 = 原生 composer。插件做且只做三件事：**组装**（enable 时挂提示词+工具）、**路由**（@消息 pre-step 转投）、**投影**（多会话日志 → 群聊页签）。
2. 只支持 DSH。
3. 消息流是**派生投影**不是事实源（§2 原则 2）。

## 2. 设计原则

1. **房间即会话** — TeamAgents 房间就是一个普通 DSH 会话（开启功能后）。工具调用、权限沙盒、上下文压缩、fork/恢复、侧栏列表、原生输入框全部照旧；插件只增加页签、成员栏、@路由与群聊投影。普通会话与房间之间只差一个「是否 enable」。
2. **会话日志是唯一事实源** — 群消息流是插件对多份会话日志的**派生投影**，SQLite 消息表是**可重建的缓存**。
3. **派发是引导，不是约束** — Lead 章程引导它按「群主」行事；原生 `subagent`/`send_message` 能力保留（aiworkflow「引导视角」同哲学）。投影层对原生通路做兜底映射（§8.3），Lead 偶尔绕开专用工具时群聊视图不残缺。
4. **@即路由，严格 IM 语义** — 消息里 `@成员` → 只有该成员处理；`@Lead` 或无 @ → Lead 处理；`@所有人` → 全体成员（不含 Lead）。手打的 @ 与按钮插入的 @ 同等路由（都靠文本解析）。
5. **角色配置确定性注入** — 成员的提示词、模型、强度由 Host 从角色快照直接组装进 `startActivation`，不经 Lead 转述。
6. **报错自愈** — 三段式（错在哪 + 正确姿势 + 当前状态）。
7. **降噪投影** — 工具调用、reasoning、settlement 通知不进群消息流；群里只有：用户发言、Lead 发言、成员发言、少量系统事件。
8. **成员间协作走「结构化 @」而非自由直连** — 原生 `send_message` 只允许父↔直接子；成员间交互由插件 Host 中转：`teamagents_mention` 工具 + 统一投递通道（§9.4）。任意同级自由消息（非 @ 形态）仍 P3。

## 3. 架构总览

插件分 Host / Client 两半，跑在 DSH 进程里：

| 半边 | 职责 |
|---|---|
| Host | `node:sqlite`（`~/.teamagents/teamagents.db`：角色/预分组/房间/消息缓存）；enable 服务（挂章程+工具）；@路由（pre-step 过滤+转投）；派发/投递服务；Lead/成员 Agent 工具；REST 路由 |
| Client | 配置页（角色/预分组管理）、新建会话的分组选择、群聊页签（IM 视图+成员栏）、@按钮（成员选择插入输入框） |

没有独立服务、端口、token 或 MCP 端点。Host 半只在 DSH 提供 `webServer`、`tools`、`agents`、`subagents` 服务时激活；数据目录 `~/.teamagents/`，测试用 `TEAMAGENTS_HOME` 重定向。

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
    HOST["Host 半 index.js<br/>enable.ts · route.ts(pre-step) · dispatch.ts<br/>project.ts · tools.ts · db.ts"]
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
| `color` | string | 头像/气泡色（主题 token 索引） |
| `sort` / `enabled` | number / bool | 排序与停用 |

### 4.2 预分组 Team（同 v1）

`teams(id, name, description)` + `team_members(team_id, role_id, sort)`。纯编排引用；enable 时对组内角色做快照。

### 4.3 房间 Room 与成员实例

| 表 | 关键列 |
|---|---|
| `rooms` | `id`（**= sessionId**）, `team_id?`, `team_name?`（快照）, `status: active\|archived`, `enabled_at`, `last_activity` |
| `room_members` | `room_id`, `role_id`, `snapshot`（json：name/description/prompt/provider/model/reasoningEffort/color **enable 时快照**）, `child_session_id?`, `child_name?`（子代理 catalog 名 slug，§7.1）, `member_status: not_started\|running\|idle\|ended\|error`, `joined_at`, `last_active_at`, `dispatch_count` |
| `room_messages` | 见 §4.4 |

- **快照语义**：enable 即复制角色配置；此后角色库编辑不影响该房间（群内人格稳定）。房间内「同步最新角色配置」P2。
- **锁定规则**：enable 后、**首条用户消息前**，用户可在新建会话入口改选/取消分组（重新快照）；首条用户消息后名册锁定。
- **归档**：跟随原生会话归档（侧栏列表语义天然一致）；插件不自建 archive API；`status` 仅作记录。孤儿房间清理（对应会话已删除）P2 扫尾。

`member_status` 状态机（同 v1）：

```
not_started ──dispatch/@──▶ running ──turn/end──▶ idle ──dispatch/@──▶ running
     │                        │                                    │
     │                        └──interrupt──▶ ended                 └──interrupt──▶ ended
     └──（房间归档）──▶ ended          error：拉起或执行失败（可重试→running）
```

插件重启后成员回 `idle` 再按名册对账校正（`subagents.listDescendants(roomId)`，§4.3 名册对账同 v1：catalog 前序遍历不加载 Agent；Lead 原生工具拉的「未编入名册子代理」显示只读行，收编 P2）。

### 4.4 群消息（投影缓存，同 v1）

`room_messages(room_id, seq, kind: user|lead|member|system, author_role_id?, author_name, content, ts, source_session?, source_seq?, meta?)`；去重键 `(source_session, source_seq)`。`meta.to_role`（定向标记）、`meta.mentions`（@解析结果）、`meta.task` 等。

## 5. 房间生命周期

### 5.1 开启（新建会话入口选分组）

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant HERO as 新建会话行（conversation.hero.options）
  participant H as Host 半 enable.ts
  participant A as agents 服务
  participant DB as SQLite

  U->>HERO: 新建会话（宿主原生，空白会话已建、Agent 已 live）
  U->>HERO: 点「角色群组」→ 选预分组（或手选角色）
  HERO->>H: POST /teamagents/sessions/:id/enable { teamId | roleIds }
  H->>DB: 校验（会话无用户消息=仍空白、未开启过）；生成房间行（id=sessionId）+ room_members 快照
  H->>A: attachLeadScope(agent)：agent.ctx.systemPrompt.section（章程+名册）
  Note over H: 全局 agent/created 监听器负责 resume/重启后的重挂（同函数，§6.2）
  H->>DB: system 消息「群聊已开启，共 N 名成员」
  H-->>HERO: { ok, room } → 前端刷新：群聊页签出现、@按钮出现、hero 显示已选分组 chip
  Note over U: 首条用户消息发出前可改选/取消（disable → 删房间行 + dispose 章程）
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
       （{...decision, messages: 保留列表}，practices.md 官方改写姿势）
    4. 保留列表为空 → reject 该 step（Lead 本回合不跑模型调用）
→ 投影层把该用户消息收进群聊页签（kind=user，meta.mentions=解析结果）
```

- `agent/pre-step` 是宿主官方的「拒绝 step / 改写进入 step 的消息」瀑布（Event 目录原文；practices.md:16 要求 spread decision 保 `startsRequestSeries` 等字段）。
- **不过滤**的消息类型：settlement 通知（`source.kind='subagent-settled'`）、成员→Lead 的 agent-message、无 @ 的普通用户消息——这些是 Lead 该处理的。
- 派发投递失败（拉起报错等）：消息仍留在日志与群聊投影，落 system 错误消息；**不**回退给 Lead（保持隔离，用户看到错误可重试或 @Lead）。
- **实现期验证项（风险点）**：`PreStepDecision` 精确形态、reject 后被剔除消息的 inbox 消费语义（防重复投递：Host 以 messageId 记忆已路由消息，幂等）；M4 验收含此边界测试。

### 5.3 Lead 派发（工具通路，同 v1）

Lead 章程引导它判断「自己答 / 派成员」；`teamagents_dispatch({role, task, context?})` → 未入群拉起（startActivation，parent=exec.agent）/ idle 复用（subagents.prompt）/ running 自愈拒绝 → 群里落 lead 定向气泡（meta.to_role）→ 工具即回执。成员完成 → 原生 settlement 通知 Lead 继续编排。

### 5.4 恢复（同 v1，绑定会话）

- Lead 不在线（宿主重启/休眠）：原生路径 resume（用户从侧栏打开会话即触发宿主 resume）→ `agent/created` → 插件监听重挂章程/工具。
- 成员子会话：`@`/派发时按需处理；名册对账发现失效 → 重拉（新 childId，旧会话留历史）。
- 插件重启后：重放对齐（v1 只对齐 Lead 会话，§8.3）。

### 5.5 上下文压缩（compact / clear）

- **重挂**：压缩/清空后宿主以 `SessionStartSource='compact'|'clear'` 重 announce → `agent/created` → 章程与 pre-step 监听按 §6.1 幂等重挂（工具走 `when` 每 step 解析，天然不受影响；系统提示词每次请求重新装配，不进日志，压缩不丢章程）。
- **投影不受损**：DSH 会话日志 **append-only**（fork/replay 从日志派生，practices.md 原则 1）；压缩不是删日志，而是**追加** `compaction/start|summary|end` 等事件并以 surface replace 操作标记旧区间（`surfaceOp: {op:'replace', startSeq, endSeq}`，dsh-session/src/types.ts:470-486）。已投影消息的 `(source_session, source_seq)` 去重键依然有效；重放对齐仍能读到原始事件。
- **投影规则**：`compaction/*` 事件与带 replace `surfaceOp` 的表面事件**不作为群消息**（跳过），另落一条 `system` 消息「Lead 上下文已压缩（群聊记录不受影响）」；成员子会话压缩同理（已进群的消息不动，成员自身上下文摘要是宿主原生行为）。
- **Lead 记忆补偿**：压缩后 Lead 对历史派发/成员结果的记忆被摘要——`teamagents_room_context`（群聊投影 = 比 Lead 上下文更持久的外部记忆）与 `teamagents_roster` 是恢复通道；章程明写「上下文被压缩后，先调 room_context 恢复现场再继续编排」。
- **已知行为（接受，不修）**：压缩摘要由宿主对整个表面生成，可能把 @成员 消息的转述卷进 Lead 摘要——@ 是注意力管理不是保密（同 aiworkflow「Agent 看得到全图是次要问题」哲学）；接受弱泄漏，换取宿主原生压缩零改动。
- **实现期验证项**：压缩 summary 事件的 source/表面形态（确保不被投影成用户/系统消息；M3 投影测试喂 compaction 事件序列断言零污染）。

## 6. 主 Agent（Lead）组装

### 6.1 attachLeadScope（enable 即时挂载 + agent/created 兜底）

同一个函数两条触发路径：

```ts
function attachLeadScope(agent, room): () => void {
  const disposeSection = agent.ctx.effect(() =>
    agent.ctx.systemPrompt.section({
      name: 'teamagents:lead-charter',
      order: agent.ctx.systemPrompt.getSectionOrder(/* persona 槽位 */),
      text: renderLeadCharter(room, membersSnapshot),
    }));
  const disposePreStep = agent.ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next();                       // 不拥有决策时原样放行
    return rewriteForMentions(agent, decision, payload); // §5.2 路由+过滤
  });
  return () => { disposeSection(); disposePreStep(); };
}
```

- **enable 时**：`ctx.agents.get(sessionId)` 拿 live agent 直接挂载（新建会话的 Agent 必 live）。
- **agent/created 时**：按 `agent.id ∈ rooms` 过滤重挂。触发源覆盖 `SessionStartSource` 全集（`'startup'|'resume'|'clear'|'compact'`，runtime-types.ts:152）——宿主重启、会话休眠后打开、**上下文压缩/清空后重 announce** 都走这里。`attachLeadScope` 对同一 sessionId **幂等**（先 dispose 旧注册再挂新，防 agent 重建后旧 disposer 悬挂）。插件自身 effect 按 roomId 持有 disposer 双保险（practices.md:19）。
- **disable 时**（空白期取消分组）：调 disposer + 删房间行。
- 段落在 agent scope 注册（per-agent shadow 全局段，dsh-system-prompt/src/index.ts:414-422）；不用 `complete:true`，宿主身份/工具/运行时上下文段全保留。

Lead 章程要点（同 v1：名册 + 派发协议 + room_context/roster 补偿通道 + **「上下文被压缩后，先调 room_context 恢复现场再继续编排」** + 「你仍有全部原生能力」）。

### 6.2 工具挂载（全局注册 + `when`）

`ctx.tools.register(def, { when: ({agent}) => isRoomLead(agent.id) })`（Lead 4 件）与 `when: isRoomMember(agent.id)`（mention 1 件，§10）。`when` 每 step 准备阶段解析——enable/disable 即时生效（对照 dsh-tool-agent-team 的 `when: isEnabled` 先例）；isRoomLead/isRoomMember 集合由房间表派生、enable/disable 时刷新。

### 6.3 名册时效（同 v1）

章程只放静态身份；动态状态靠 `teamagents_roster` 拉取。

## 7. 成员子代理：拉起、投递（同 v1，源码依据不变）

### 7.1 拉起（惰性：首次派发 / 首次 @ 时才创建，D13）

**成员实例惰性创建**：enable 只落名册快照（全员 `not_started`，成员栏显示「未入群」灰点）；子代理在**首次被派发或首次被 @** 时才 `startActivation`——首个 prompt = 成员章程 + 任务/消息（一次模型调用完成入群+开工，无空转确认回合）。拉起时落 system 消息「<角色名> 已入群」。理由：① 容量池默认 8 且常驻成员计入（进房全员拉起会把容量吃满、连 Lead 原生 subagent 都没了余量）；② 未用到的角色零会话零调用；③ @自动拉起即 IM「拉人进群」语义。备选「入群即全员激活」做成预分组可选项（P2，需容量校验提示）。

`ctx.subagents.startActivation({ provider:'spawn', label: 角色描述, name: childName(slug), prompt:[成员章程+任务], parent: leadAgent, signal, delivery:'parent', agentOptions: 角色快照 })` → `{childId, name, messageId?, result, dispose}`。

- slug 规则：`^[a-z][a-z0-9-]{0,31}$` 且 ≠ `lead`（dsh-subagent/src/names.ts:67-112）；角色名小写化/非法字符转 `-`；空或撞名 → `member-<n>` / `<slug>-2`。群内显示名永远用角色快照 name。
- 模型预检 `llm.resolveCallConfig`；改路由未指 effort 会清父 effort 继承（child-agent.ts:116-117）。
- 深度 = Lead+1；宿主默认 `maxDepth=1` → 成员不再委派（叶子工人）。
- `subagent/catalog` 事件持久化成员关系进 Lead 会话日志。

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

`interrupt(childId, {kind:'user'})`；类型化错误自愈；限值（宿主默认，类型化错误）：`maxActiveSubagents=8`（容量池按子树 root 共享，超限 `ACTIVATION_LIMIT_REACHED`）、`maxDepth=1`（超深 `SubagentDepthError`）。设计含义：**已拉起成员常驻即计入容量池（无论 idle/running）**——一个房间「先后用过且仍在线的不同成员数」≤8（默认）；超过时 dispatch/@ 拉起自愈拒绝并提示。大房间两条路：DSH 设置页调高 `maxActiveSubagents`，或 P2 空闲驱逐（`dispose` 释放槽位 + 同 `childId` 冷恢复重拉）。名册人数本身不设上限。

## 8. 通知与消息投影

### 8.1 双通路通知（同 v1）

原生 settlement（Lead 空闲 queue 唤醒 / 运行中 steer；`subagent-settled` source）驱动 Lead 编排；插件监听 `subagent/start|end` + `session/event` 做状态机与投影。Lead 不在线时通知按宿主语义丢弃（局限 §17）。

### 8.2 成员状态追踪（同 v1）

`subagent/start|end`（root-scoped，全树可见）→ childSessionId 反查 → 状态机 + system 消息；`subagent/end` 的 stopReason 决定 idle/error 文案。

### 8.3 消息投影（会话日志 → 群聊页签）

| 来源会话 | 事件（type + source 过滤） | 投影动作 |
|---|---|---|
| Lead | `user/message`，`source.kind ∈ {user, user-rpc, retry-rpc}` | **投影** kind=user（@文本解析出 meta.mentions；v2：消息在日志里，无需乐观写入） |
| Lead | `user/message`，`source.kind = 'subagent-settled'` | 跳过（成员产出已投影，降噪去重） |
| Lead | `user/message`，`source.kind = 'agent-message'`（senderSessionId=成员） | 兜底映射 kind=member（成员原生 send_message 给 Lead；mention 工具 @Lead 路径也走这里，§9.4，投影时剥 relay 前缀） |
| Lead | `assistant/message` | kind=lead |
| Lead | `tool/call` / `tool/result` 等 | 跳过 |
| 成员子会话 | `user/message`，`source.kind = 'agent-message'`（sender=Lead） | 兜底映射 kind=lead，meta.to_role |
| 成员子会话 | 其余 `user/message`（初始 prompt、@注入、派发注入） | 跳过（dispatch 落 lead 气泡、@消息由 Lead 日志投影，均已覆盖） |
| 成员子会话 | `assistant/message` | kind=member（author=角色快照） |
| 任一 | `turn/end`（error 等） | 成员置 error，system 消息 |
| 任一 | `compaction/*`、带 replace `surfaceOp` 的表面事件 | 跳过（§5.5；仅落一条 system 压缩提示） |
| 任一 | `agent/assistant-stream` | v1 仅置「正在输入」状态位（P2 流式） |

去重键 `(source_session, source_seq)`；重放对齐同 v1（Lead 会话最小对齐，成员全量 P2）。

投影取数口的投递语义已源码核实（dsh-session/src/index.ts:66-79, 858-871, 972-985）：`session/event` 对每次 append（单条/批量/插件记录）**统一发布、无事件种类过滤**；唯二边界——构造期种子事件不发布、agent 作用域 listener 按会话归属过滤（插件根 ctx 监听不受此限）。**M3 首任务实测**：插件 ctx 监听是否收到全部会话（含成员子会话）的事件；若否，回退方案 = 注册 `sessionProjections` 投影（apply 仅对 watched 会话折叠、其余返回同引用零开销，`onChanged` 通知 Host 捕获）。

### 8.4 流式（P2，同 v1）

轮询：群聊页签打开 2s / 关闭但会话开着 6s（页签状态+房间状态）/ 隐藏暂停；SSE 无先例留 P2。

## 9. @机制（v2：文本解析 + pre-step 路由）

### 9.1 输入侧（@按钮，`conversation.composer.dock`）

- composer 卡片下方注册 @按钮（dock 槽位原文语义「Ambient entries below the composer card」）。**props 已源码核实**（slots.ts:395-402 声明合并 + input.ts:258-293）：session 级槽统一携带 `sessionId` / `useInput`（`InputState.draft`）/ `inputActions`（`InputActions`）——@按钮用 `captureInsertion()` + `insertText(text, span)` 在**光标处**插入 `@<名> ` token（优于 `setDraft` 整体替换：保留既有引用 chips 与光标位置；`setDraft` 会清除 chips）。无 input.left 兜底需要。
- 点击弹出成员选择浮层：复选列表（单选/多选/**所有人**/Lead）。
- **相位说明**（InputBar.tsx:596-599 + ConversationContent.tsx:147-148 实证）：composer.dock 只在**非 hero 相位**（会话已有内容/运行）渲染；空白（hero）阶段没有 @按钮——此阶段手打 `@名` 同样有效（路由按文本解析，与按钮无关）；首条消息发出后 @按钮、群聊页签、成员栏一并出现。
- 仅房间会话显示 @按钮（when: 该会话已 enable）。

### 9.2 路由侧（pre-step 过滤 + 转投，§5.2）

- **解析规则**：`@` 后取到下一个空白字符为 token；token 匹配（不区分大小写）room_members 名册 / `所有人`|`all`（全体成员，不含 Lead）/ `Lead`。角色名禁空白（§4.1 校验）保证可解析。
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
| 成员 → @Lead | mention 工具 → 原生 `sendMessage` | Lead 收 agent-message relay | member→Lead 定向气泡 |
| 成员完成 → Lead | 原生 settlement（不拦） | Lead inbox 通知 | 不投影（降噪） |

## 10. Agent 工具契约（全局注册 + `when` 条件可见）

**Lead 可见**（`when: isRoomLead`）：

| 工具 | 签名 | 说明 |
|---|---|---|
| `teamagents_dispatch` | `{ role, task, context? }` | 派发/追加任务给成员（拉起或复用） |
| `teamagents_post` | `{ content }` | Lead 群内发言（进度/澄清/汇总/收尾） |
| `teamagents_roster` | `{}` | 名册 + 状态 + 每人最近消息摘要 |
| `teamagents_room_context` | `{ limit? }` | 最近 N 条群消息（Lead 被 @路由排除时的补偿通道） |

**成员可见**（`when: isRoomMember`）：

| 工具 | 签名 | 说明 |
|---|---|---|
| `teamagents_mention` | `{ role, content }` | @另一成员（或 @Lead）交接；Host 中转（§9.3） |

所有工具第一步校验调用者身份（exec.agent.id ∈ 对应集合），否则三段式自愈；返回过 `jsonSafe`；描述短句化，纪律由章程下发。

## 11. Client UI（v2 全重写）

### 11.1 独立配置页（`sidebar.panellist` + `main` key `teamagents`）

仅两个视图（页内左导航）：**角色** / **预分组**。

- 角色：卡片列表 + 新建/编辑表单（名称（禁空白校验）、身份描述、职责提示词多行、模型与强度下拉 `GET /teamagents/models`、颜色 token 色板）；删除确认（提示：仅影响此后开启的会话）。
- 预分组：名称 + 角色拖拽排序 + 描述。
- 首页空库起步（D8：无预置数据）；无房间列表（房间=会话，侧栏原生）。

### 11.2 新建会话入口（`conversation.hero.options`）

- 新建会话行右侧选项区注册「角色群组」按钮（dsh 槽位语义：workspace/preset 控件之后的紧凑选项；仅会话存在时渲染——新建会话即满足）。
- 点击弹预分组选择浮层（`GET /teamagents/teams`，含手选角色入口）；选中 → `POST /teamagents/sessions/:id/enable` → hero 显示「已启用：\<分组名>」chip（首条用户消息前可改选/取消；之后锁定）。props 已核实：hero.options 携带全套 session props（含 sessionId，slot-catalog.ts:1216-1236）。**hero 区只在空白相位渲染**（ConversationMainPanel.tsx:32-35：未选会话或完全空白时 hero；一旦有内容/运行/首次提问即消失）——「首条用户消息后锁定」与 hero 自然消失对齐，锁定后无需额外 UI 隐藏。
- 该会话成为房间：群聊页签与 @按钮出现。

### 11.3 群聊页签（`conversation.view`，条件注册）

- **条件注册**：当前会话已 enable（sync 模式——会话切换/enable 动作/6s 状态轮询驱动 `GET /teamagents/sessions/:id`，注册/注销页签；aiworkflow 运行图页签同款动态注册范式，client.tsx:56-96）。props 已核实：渲染 props 带 `sessionId`（+ owner props `inspectCall/openView` 等，本插件不用）；注册项 `id/order/label`（label 走 locale）。**conversation.view 区在会话空白时不渲染**（DefaultConversationViews.tsx:32-43 实证）——enable 发生在 hero 相位，首条消息发出后页签/成员栏/@按钮同批出现。
- 布局：左主区消息流 + 右侧成员栏（可折叠）。
- **消息流**（IM 气泡，按 author 分组）：
  - `user` 右侧主色；`member` 左侧带角色色边；`lead` 左侧带 Lead 标识；`system` 居中灰字；`meta.to_role` 渲染「→ @名」标记
  - **@处理**：`@token` 高亮着色；点击 @名 → 成员卡片浮层（状态/描述/模型）
  - **文件链接**：正文中的路径类 token（含扩展名或路径分隔符的相对/绝对路径）渲染为可点击链接；v1 点击**复制路径**并 toast 提示；接宿主右栏文档预览（sidebar-right 资源协议）留 P2（客户端无通用文件打开 API，实现期再验证）
  - Markdown 渲染（代码块等宽，对齐宿主会话页行为）
- **成员栏**（右侧）：每行 `色点 + 角色名 + 状态徽标（未入群/空闲/执行任务中/已结束/出错）+ 模型徽标 + 停止按钮（未入群/空闲态隐藏）`；行点击 → 插入 `@名 ` 到输入框（快捷 @；@未入群成员即拉起入群，§7.1）；名册对账出的「未编入名册子代理」只读行；Lead 置顶行（状态=会话运行态）。
- 输入：无独立 composer——用**原生输入框**（页签切换时 composer 常驻，正好形成完整 IM 体验）。

### 11.4 @按钮（`conversation.composer.dock`）

输入框卡片下方条目：@图标按钮 → 成员选择浮层（复选：单/多/所有人/Lead，含状态显示）→ `captureInsertion`+`insertText` 在光标处插入 `@<名> ` 序列（保留引用 chips）。仅房间会话且非 hero 相位显示；props 已核实齐备（§9.1），无兜底需要。

### 11.5 工程纪律（同 v1）

React 单实例/禁 jsx-runtime；不 require `@deepseek-ai/dsh-client-*`；`--dsw-alias-*` token；styles.tsx 单文件；locale en/zh(+zh-CN/zh-Hans)；endpoint 抄 stock-push 三协议版。

## 12. 存储（同 v1）

`~/.teamagents/teamagents.db`；自建 MIGRATIONS（v1 全量+只追加；高版本拒启）；NodeSqliteDb 适配（SAVEPOINT 前缀 `ta_sp_`）；单连接 WAL；懒打开+诊断；`TEAMAGENTS_HOME` 测试重定向；不用 shared 层。

## 13. DSH 插件接入

### 13.1 包与激活（同 v1）

`@teamagents/dsh-plugin` 0.1.0；`dsh.bundle.patch` + `dsh.client{platform:'web', immediately:true, inject:['@deepseek-ai/dsh-client-ui-conversation']}`；Host `inject = ['webServer','tools','agents','subagents']`（`llm`/`sessionController` 经 `ctx.get` 可选）；命名前缀 `teamagents`/`ta-` 贯穿。

### 13.2 REST 路由一览（v2：按会话寻址，去掉消息 POST 与房间 CRUD）

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/teamagents/state` | 诊断（available 等）+ 计数 |
| GET | `/teamagents/sessions/:sessionId` | 房间状态（enabled/名册/成员状态；未开启 → `{enabled:false}`；页签 sync 与成员栏数据源） |
| POST | `/teamagents/sessions/:sessionId/enable` | `{ teamId \| roleIds }` 开启（仅空白会话） |
| POST | `/teamagents/sessions/:sessionId/disable` | 取消（仅首条用户消息前） |
| GET | `/teamagents/sessions/:sessionId/messages?after=` | 增量消息（群聊页签轮询） |
| POST | `/teamagents/sessions/:sessionId/interrupt` | `{ roleId }` 停止成员 |
| GET/POST/PUT/DELETE | `/teamagents/roles[/:id]` | 角色 CRUD |
| GET/POST/PUT/DELETE | `/teamagents/teams[/:id]` | 预分组 CRUD |
| GET | `/teamagents/models` | 模型/强度目录（llm 可选） |

### 13.3 装载顺序

```mermaid
sequenceDiagram
  participant DSH as DSH 宿主
  participant H as Host 半 index.js
  participant C as Client 半 client.js

  DSH->>H: 激活（inject: webServer, tools, agents, subagents）
  H->>DSH: webServer.register({kind:'prefix', path:'/teamagents'})
  H->>DSH: tools.register × 5（Lead 4 件 + mention，when 条件）
  H->>DSH: ctx.on('agent/created' | 'session/event' |<br/>'subagent/start' | 'subagent/end')
  DSH->>C: 装载 client bundle（inject: slots, locale）
  C->>DSH: sidebar.panellist+main（配置页）、hero.options（分组选择）、<br/>conversation.view（群聊页签，条件注册）、composer.dock（@按钮）
```

## 14. 验证方式（同 v1，补充）

- vitest：内存库；房间状态机、**@解析器**（token 切分/所有人/大小写/手打）、**pre-step 过滤决策**（假 decision/messages 断言改写与 reject 分支、投递幂等）、**压缩边界**（喂 `compaction/start|summary|end` + replace `surfaceOp` 事件序列，断言群消息零污染、system 提示落库、去重键不失效，§5.5）、投影折叠矩阵、工具契约、host 路由（fake ctx）。不真拉 Agent。
- typecheck/build/layering。
- 实机：`install-profile.ps1 -Plugin teamagents` → 新建会话选分组 → 原生输入框发任务 + @ → 观察 dispatch/成员产出/群聊页签/成员栏状态；UX review 子代理（verification.md 流程）。
- 门禁：`git add` 后 `npm run check`；首版先 `release:plugin -- --only teamagents` 刷市场索引。

## 15. 里程碑（v2 调整）

| 里程碑 | 内容 | 出口标准 |
|---|---|---|
| M1 ✅ 已完成 | 插件骨架 + 角色/预分组 CRUD + 独立配置页 | 测试绿；配置页实机可用 |
| M2 | 新建会话分组选择（hero）+ enable/disable + 章程/工具挂载 + 群聊页签条件注册 + 用户/Lead 消息投影（原生发送）+ 轮询 | 房间会话与 Lead 群聊闭环（无成员） |
| M3 | dispatch 工具 + 成员拉起 + 成员消息投影 + settlement + 成员栏 + 状态机 | 完整协作闭环 |
| M4 | @按钮 + pre-step 路由（解析/过滤/转投/幂等/防重入）+ 成员间 mention + interrupt | @定向闭环（用户/成员双向）；pre-step 边界测试过 |
| M5 | 打磨：@高亮、文件链接、快捷 @、UX review 修复 | UX review 通过 |
| M6 | 门禁全绿 + release + 本机安装验证 + 文档定稿 | `npm run check` 绿；市场条目就位 |

## 16. v1 范围外（v2 更新）

- SSE / 逐 token 流式（P2）
- 成员间任意自由消息（非结构化 @；P3）
- 房间内共享任务板（接官方 Agent Teams，P2）
- 项目目录共享角色库；消息缓存全量重建；房间 fork
- 附件/图片消息（v1 纯文本）
- 文件链接接宿主文档预览（v1 复制路径；P2）
- 已有会话（非空白）开启功能（UI 仅新建会话入口；API 层面留能力）
- 孤儿房间清理扫尾、成员收编、长驻成员容量回收（P2）

## 17. 已知局限（v2 更新）

1. **Lead 编排质量取决于模型自觉**（同 v1）。
2. **settlement 投递窗口**：Lead 不在线时通知丢弃（同 v1）。
3. **并发容量 8 / 深度 1**：子树容量池默认 8 且**已拉起成员常驻即占槽（无论空闲）**——房间「先后用过且仍在线的不同成员数」上限即此值，超限拉起自愈提示（§7.3）；maxDepth 默认 1，成员不能再委派（叶子工人；均可在 DSH 设置调高）。
4. **投影完整性窗口**：重放对齐 v1 只覆盖 Lead 会话（同 v1）。
5. **轮询延迟** 2s（同 v1）。
6. **角色快照固化**（同 v1）。
7. **pre-step 过滤语义风险**：`PreStepDecision` 形态与 reject 后消息消费语义需实现期验证（M4 边界测试兜底，Host 以 messageId 幂等防重投）。
8. **@解析按空白切段**：角色名含空白无法被 @（配置端校验拦截）；名字以特殊字符结尾等极端形态在解析测试矩阵覆盖。
9. **成员栏只在群聊页签内**：看普通「对话」页签时看不到成员状态（P2 可加右栏全局页签版）。
10. **压缩摘要的弱泄漏**：宿主压缩摘要可能转述 @成员 消息进 Lead 上下文（注意力管理而非保密，§5.5 接受）。

## 18. 评审决策点（结论记录，2026-12-01 v2）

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
| D9 | 成员列表位置 | **群聊页签内右侧栏**（用户需求「右侧」按此解释；备选右栏全局页签 P2，见局限 9） |
| D10 | @语义 | 严格 IM 路由：@成员→成员；@Lead/无@→Lead；@所有人→全体成员（不含 Lead）；手打 @ 同路由（用户需求 §1/§9.2 落地） |
| D11 | 开启窗口 | 仅**新建会话**（空白）入口；首条用户消息后名册锁定（用户需求「仅新建会话」） |
| D12 | 文件链接 | v1 点击复制路径；宿主文档预览 P2（客户端暂无通用文件打开 API） |
| D13 | 成员实例创建时机 | **首次使用时（惰性）**：enable 只落名册；首次派发/@ 才拉起，首 prompt=章程+任务一次调用入群开工。理由：容量池默认 8 且常驻即占槽、未用角色零开销、@=拉人进群。备选「入群即全员激活」预分组可选项 P2 |
