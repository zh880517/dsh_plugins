# TeamAgents v1.14 开发案（M28 · 普通任务组 / 流程任务组）

> **状态**：设计（[§34](./design.md#L1662)）、UX（[flow-ux.md](./flow-ux.md)）、渲染图（[ux/](./ux/)）**均已确认**。
> 本文件是**可直接交给另一个会话执行**的实现规格：每一屏、每个控件、每条数据与错误都有确定口径；
> 文中「已定」= 不再讨论，「实现自由度」集中在 §17。
>
> 目标版本 **1.14.0**；**破坏性重构**：用户已确认会停掉所有开发中会话、删除用过旧 loop/pipeline 的会话，
> 因此**不做兼容层**，旧表/旧列/旧工具/旧组件直接删除。

## 0. 交付口径（已确认）

| # | 口径 | 落点 |
|---|---|---|
| 1 | 分组二分：`普通任务组(plain)` / `流程任务组(flow)`，**两种模式不能互相转化** | §2、§7 |
| 2 | 角色不再有「常驻 / 单任务」；会话保留只在**流程节点角色**上按 `keepSession` 配置 | §2.1、§8.10 |
| 3 | 流程组 = 一张图；成员由节点角色推导，**没有独立流程库** | §2.4 |
| 4 | 并行派发；节点内角色全部结算后节点才完成 | §4.3–4.4 |
| 5 | 每个非 `end` 节点**恰有 1 条默认出口**；分支判定优先级 `decide > 角色标记 > 默认` | §4.5、§8.9 |
| 6 | 回边/环**不限次数**；`loopCount` 只展示 | §4.8 |
| 7 | 房间顶部**节点执行状态条**必交付（八态 + 轨道 + 分支 chips + 结束折叠 + 坏图降级） | §9 |
| 8 | 破坏性 v13：删 loop / pipeline / lifecycle，无兼容层 | §2.3、§12 |
| 9 | 画布**手写**（SVG 边 + Pointer Events），不引入画布库 | §8.20 |

**验收锚点**：`ux/01..06` 六张渲染图（[flow-ux.md §9](./flow-ux.md)），§15 给出逐图清单。

## 1. 范围

做：

1. `teams.kind` 二分 + `teams.graph`；`teamagents_team` 支持 `kind/graph`。
2. 删除 `team_members.lifecycle`、角色/成员的会话策略 UI 与逻辑。
3. 流程编辑器：整页画布（节点/角色/保留开关/分支/默认出口/校验/撤销/自动布局）。
4. 运行引擎 `src/flow.ts`：并行派发、分支推进、keepSession 重置、无限回边、手动派发闸门、结束/停止/坏图。
5. 房间顶部状态条与房间降级。
6. 删除 loop / pipeline 的全部 Host、Client、测试与文档段。

不做：流程库、模式转化、分支条件表达式、多人协同、运行时改图、正交路由美化、画布虚拟化。

## 2. 数据模型

### 2.1 类型（`src/db.ts`，Host/Client 共享同一份定义）

```ts
export type TeamKind = 'plain' | 'flow';

export interface FlowNodeRole {
  roleId: string;        // 角色库 id（不存名字：改名不影响图）
  keepSession: boolean;  // 离开本节点后是否保留该角色会话（默认 false = 重置）
}

export type FlowNodeType = 'start' | 'end' | 'agent' | 'decision';

export interface FlowNode {
  id: string;            // 'n_<uuid8>'，图内唯一，创建后不变
  type: FlowNodeType;
  title: string;         // 展示名（默认「开始 / 结束 / Agent 节点 / 判断节点」）
  prompt: string;        // 提示词（必填；进入节点时注入角色任务 + status 回执）
  roles: FlowNodeRole[]; // agent 必填 ≥1；decision/start/end 恒 []
  position: { x: number; y: number }; // 画布世界坐标（左上角，px）
}

export interface FlowEdge {
  id: string;            // 'e_<uuid8>'
  from: string;          // 源节点 id
  to: string;            // 目标节点 id
  branchKey: string;     // 同源唯一；默认出口固定 'default'
  label?: string;        // 画布/状态条短文案（空 = 显示 branchKey）
  description?: string;  // 分支说明（自然语言：什么情况走这条；多出口节点的非默认边必填）
  isDefault?: boolean;   // 每个非 end 节点恒恰一条 true
}

export interface FlowGraph { nodes: FlowNode[]; edges: FlowEdge[]; }
```

`Team`：

```ts
export interface Team {
  id: string; name: string; description: string; prompt: string;
  kind: TeamKind;          // 缺省 plain
  graph: FlowGraph | null; // flow 恒非 null；plain 恒 null
  roles: TeamRoleEntry[];  // plain：手选顺序；flow：由 graph 推导（只读）
}
```

- `TeamRoleEntry` 删除 `lifecycle / lifecycleOverride` 与其类型 `RoleLifecycle / LifecycleOverride`。
- `RoomMemberSnapshot.lifecycle` **保留字段但不再读写**（旧 room_members.snapshot JSON 里可能残留，读路径忽略）。

### 2.2 图不变量 I1–I11（编辑器必须始终维持；校验器逐条兜底）

| 代号 | 不变量 |
|---|---|
| I1 | 恰好 1 个 `start`；`end` ≥1 |
| I2 | `start` 无入边；`end` 无出边 |
| I3 | 每个非 `end` 节点 ≥1 条出边，且**恰有 1 条** `isDefault=true`；`start` 与 `agent` **恰 1 条**出边（多出口只属判断节点 `decision`） |
| I4 | 每个非 `start` 节点（含 `end`）≥1 条入边 |
| I5 | 同一源节点内 `branchKey` 唯一；默认边 `branchKey` 恒为 `'default'` |
| I6 | 一条边唯一确定源→目标；同源同分支不得有两条边；**同源不同分支可指向同一目标** |
| I7 | 无自连（`from !== to`） |
| I8 | `agent.roles` ≥1 且角色存在/启用；`decision/start/end.roles === []` |
| I9 | `agent`/`decision` 的 `prompt` 非空（≤2000）；`start`/`end` 的 `prompt` 必须为空 |
| I10 | 节点出边 >1 时，其**非默认边**的 `description` 非空（≤200）；出边 =1 时可不写 |
| I11 | 规模：节点 ≤ 40、边 ≤ 80；`start` 可达所有节点，所有节点可达某个 `end` |

> 环与回边不受限（I8 之外的图论限制一概没有）；`position` 不参与校验。

### 2.3 迁移 v13（`MIGRATIONS` 追加，只追加不改历史）

```sql
-- v13（M28 / D85–D89）：普通任务组 / 流程任务组二分；删除 loop 与 pipeline。
ALTER TABLE teams ADD COLUMN kind TEXT NOT NULL DEFAULT 'plain';
ALTER TABLE teams ADD COLUMN graph TEXT NOT NULL DEFAULT '';
ALTER TABLE teams DROP COLUMN flow_template;

ALTER TABLE team_members DROP COLUMN lifecycle;

ALTER TABLE rooms ADD COLUMN flow_graph TEXT NOT NULL DEFAULT '';
ALTER TABLE rooms ADD COLUMN flow_run TEXT NOT NULL DEFAULT '';
ALTER TABLE rooms DROP COLUMN flow_decl;
ALTER TABLE rooms DROP COLUMN loop_state;
ALTER TABLE rooms DROP COLUMN loop_task;
ALTER TABLE rooms DROP COLUMN plan_review;
ALTER TABLE rooms DROP COLUMN pipeline;
ALTER TABLE rooms DROP COLUMN pipeline_status;

DROP TABLE IF EXISTS room_tasks;
```

- `MIGRATIONS.length = 13`；新库 `user_version = 13`；`ta_migrations` 记录 `[1..13]`。
- `teams.graph` 存 `FlowGraph` JSON（flow 组）或 `''`（plain 组）；解析失败按 `null` + 该组降级为 plain（不炸库）。
- 旧房间：`flow_graph=''`、`flow_run=''` → 行为等同普通任务组（不渲染状态条、无闸门）。
- **DROP COLUMN 前置**：`rooms.pipeline/pipeline_status`、`teams.flow_template`、`team_members.lifecycle` 均无索引/触发器依赖；`room_tasks` 直接 DROP TABLE。内存库跑一遍验证。

### 2.4 成员推导

```ts
deriveMembersFromGraph(graph): string[]  // roleId[]，按 nodes 顺序、roles 顺序首次出现去重
```

- 保存 flow 组时：先 `validateFlowGraph`，再按推导结果**重写** `team_members`（顺序即名册顺序，`lifecycle` 列已删）。
- 角色被删除/停用：该组保存时报 400（I8）；已开房间不受影响（快照）。
- 复制组：`graph` 深拷贝 + 新 id（节点/边 id 重新生成），`team_members` 按推导重建。

### 2.5 房间运行态（`rooms.flow_run`，JSON）

```ts
export interface FlowRun {
  version: 1;
  task: string;                 // start 的任务描述
  status: NodeStatus;           // 八态（§9.2），存下来保证重启后一致
  nodeId: string | null;        // 当前节点；ended 时为 end 节点 id
  nodeStartedAt: string | null; // 进入当前节点的时间（计时用）
  startedAt: string;            // run 开始时间
  endedAt: string | null;
  endReason: 'end-node' | 'stopped' | 'broken-graph' | null;
  tasks: Record<string, string>; // 节点 id → 进入时给角色派发的任务（含分支键提示）
  pending: string[];            // 当前节点未结算的 roleId
  settled: string[];            // 已结算 roleId
  failed: string[];             // 结算但出错的 roleId
  visitCounts: Record<string, number>; // 节点 id → 进入次数（回边/重试展示）
  visitOrder: string[];         // 进入顺序（轨道与「经过 N 个节点」用）
  loopCount: number;            // 走回边次数（只展示，不限制）
  branchKeys: string[] | null;  // waiting_branch 时可选项（null = 无需选择）
  branch: string | null;        // 最近一次选择/推断出的分支键
}
```

> 状态条所需的 `i/N` = `graph.nodes` 里 `nodeId` 的下标 + 1（**是图中序号，不是进度百分比**）；`N = nodes.length`。

## 3. 图校验

### 3.1 两端同口径

- **Host 权威**：`validateFlowGraph(graph, rolesById)` 纯函数，返回 `FlowIssue[]`；`readTeamInput/readTeamPatch` 在写入前调用，非空 → 400（三段式）。
- **Client 预检**：`ui/flow-logic.ts` 用**同一套规则**实现 `validateGraph(graph, roleIds)`（不 import Host，纯逻辑镜像），用于「校验」按钮与保存前拦截；文案由共享 i18n 键渲染。
- 一致性由测试护栏：`tests/teamagents/flow-validation-parity.test.ts` 用同一批 fixture 跑两端，断言 issue code 序列相同。

### 3.2 规则表（10 条）

`FlowIssue = { code, nodeId?, edgeId?, summary, hint, state }`（`state` = 当前图状态串，如 `当前 8 节点 · 10 边 · 缺少默认出口 1 处`）。

| # | code | 判定 | summary（示例） | hint |
|---|---|---|---|---|
| 1 | `start-count` | start 数 ≠ 1 | 流程必须有且只有一个开始节点（当前 2 个） | 删掉多余的开始节点，或把它的类型改成 Agent/判断节点 |
| 2 | `start-inlet` | start 有入边 | 开始节点不能有入边 | 删掉指向「开始」的连线；分支只能指向 Agent/判断/结束节点 |
| 3 | `end-outlet` | end 有出边 | 结束节点不能有出边 | 删掉从「结束」出发的连线 |
| 3.5 | `start-outlet` | start 出边 >1 | 开始节点只能有 1 条出口（当前 N 条） | 删掉多余的连线；要按分支走，请把分支挂到判断节点上 |
| 3.6 | `agent-outlet` | agent 出边 >1 | Agent 节点只能有 1 条出口（当前 N 条） | 删掉多余的连线；要按条件走分支，请在它后面加一个判断节点，由判断节点分叉 |
| 4 | `no-outlet` | 非 end 且出边 0 | 节点「X」缺少出口 | 给它加一条出边，并把其中一条设为默认出口 |
| 5 | `no-inlet` | 非 start 且入边 0 | 节点「X」没有入口 | 从上游节点连一条边进来 |
| 6 | `branch-duplicate` | 同源 branchKey 重复 | 节点「X」的分支键「pass」重复（2 条） | 改成 fail / rework 等唯一键 |
| 7 | `default-count` | 非 end 且默认边数 ≠ 1 | 节点「X」缺少默认出口 / 有 2 条默认出口 | 把其中一条边的「默认出口」勾上（其余取消） |
| 8 | `role-empty` / `role-invalid` | agent 角色为空 / 角色不存在或停用 | 节点「X」没有绑定角色 / 角色「Y」不存在或已停用 | 在右侧属性面板添加角色 / 换一个启用的角色 |
| 9 | `role-forbidden` | decision/start/end 带角色 | 判断节点不能绑定角色 | 清空该节点的角色（判断由 Lead 选择分支） |
| 10 | `unreachable` / `dead-end` / `too-large` / `self-loop` | 可达性 / 规模 / 自连 | 节点「X」从开始节点不可达 / 无法到达结束节点 / 流程过大（41 节点 > 40）/ 节点「X」不能连到自己 | 补一条入边/出边 / 拆成多个流程任务组 / 选择其它目标 |
| 11 | `prompt-empty` / `prompt-forbidden` | agent/decision 节点没有提示词 / start/end 不该有提示词 | 节点「X」缺少提示词（进入时没有内容注入） / 开始/结束节点不需要提示词 | 在右侧属性面板写清这一步要做什么、产出什么 / 清空提示词 |
| 12 | `branch-desc-missing` | 多出口节点的非默认边没有分支说明 | 节点「X」的分支「pass」缺少说明 | 写一句「什么情况走这条」，Lead 才能判断 |

- 排序：按 `code` 表顺序，再按 `nodes` 顺序；Banner 只展示前 5 条 + 「还有 N 条」。
- 边 id 定位：`branch-duplicate` 附带两条 `edgeId`，banner 条目点击可定位到第一条。

### 3.3 展示

- 画布：`data-invalid` 节点红框 + 左上 `!`（同 mockup 04）；问题边红色描边。
- banner：标题「流程还有 N 处不合法」，每条 `summary / hint / state` 三段一行；点击条目 → 选中对象 + `fitView(对象)`。
- 保存被拦截时 banner 常驻 + 工具条右侧红字「校验未通过 · 保存已阻止」。

## 4. 运行引擎（`src/flow.ts` 新建）

### 4.1 导出

```ts
export interface FlowDeps { db: SqlWriter; now(): string; dispatch?(...): void; interrupt?(...): void; }
export function readFlowState(db, roomId): FlowRun | null;
export function startFlow(deps, input: { roomId: string; task: string }): FlowSnapshot;
export function decideFlow(deps, input: { roomId: string; branch: string }): FlowSnapshot;
export function stopFlow(deps, input: { roomId: string }): FlowSnapshot;
export function onMemberSettled(deps, input: { roomId: string; roleId: string; ok: boolean }): void;
export function flowSnapshot(db, roomId): FlowSnapshot;  // 只读视图（§6.4）
export function flowDispatchGate(db, roomId, roleId): { allowed: true } | { allowed: false; reason: 'flow-locked'; ... };
```

**纯逻辑与存储分离**：分支解析、下一节点、状态推导写成纯函数（`resolveBranch / nextNode / deriveStatus`），存储只做读改写事务；这样单测不碰 DB 也能覆盖全部规则。

### 4.2 状态机

| 事件 | 当前态 | 迁移 | 副作用 |
|---|---|---|---|
| `start(task)` | 无 run / `ended` | `waiting_dispatch` 或 `waiting_branch` | 建 `FlowRun`；`visitOrder=[nodeId]`；落 system 播报「进入第 1 步 · X」 |
| 进入 `decision` 节点 | `waiting_dispatch` | `waiting_branch`（不派发） | `branchKeys` = 出边 key；播报可选分支 |
| 节点角色全部拉起 | `waiting_dispatch` | `running` | 记录 `pending`（roleId 列表） |
| 部分结算 | `running` | `running` | `pending` 移除该 roleId；`failed` 记录失败 |
| 全部结算且可解析分支 | `running` | 下一节点 `waiting_dispatch` | 按 §4.5 选边；离开节点的 `keepSession=false` 角色重置；`visitCounts++` |
| 全部结算但边不可解析（坏图） | `running` | `paused`（`endReason` 空） | 播报「流程不可用」；不再推进 |
| 分支键未命中且无默认边 | — | `paused` | 同上（正常图不会发生：I3 保证有默认边） |
| `decide(key)` | `waiting_branch` | 下一节点 | 未知 key → 走默认边 + 回执 note |
| 到 `end` 节点 | 任意进行中 | `ended`（`end-node`） | `endedAt`；播报「流程结束 · 经过 N 个节点」 |
| `stop` | 任意进行中 | `ended`（`stopped`） | 中断 `pending` 角色并重置（不保留） |
| 图快照缺失/校验失败 | 读取时 | 只读降级 | `graphOk=false`，闸门放行（§5），状态条「流程不可用」 |
| 重复事件（结算/decide） | 非对应态 | 忽略（幂等） | 不抛错、不重复推进 |

> **ended 是终态**：要再跑必须 `start`（会覆盖旧 run）；`ended` 状态**保留**在 `flow_run` 里（供状态条显示「经过 N 个节点」与折叠），直到房间 disable 或新 start。

### 4.3 进入节点与并行派发

1. 写 `nodeId / nodeStartedAt / status / pending=roles.map(roleId) / settled=[] / failed=[]`。
2. `tasks[nodeId]` 生成派发任务文本：**节点 `prompt`（提示词）** + 节点标题 + 「本步有 N 条出口：pass=fail…（附各自 `description` 分支说明）；完成后如实汇报，走哪条由 Lead 判断」。
   同时把 `prompt` 与出口说明写进 `flow_run.tasks[nodeId]`，并由 `flowSnapshot` 以 `nodePrompt` / `branches[].description` 返回给 Lead。
3. **并行**：对每个角色调用既有派发路径（`dispatch.ts` 的 spawn/resume 逻辑），不等待返回；派发期间状态 `waiting_dispatch` → 全部只手后 `running`。
4. 任一角色派发失败（spawn 抛错）→ 计入 `failed`，并从 `pending` 移除（否则节点永远卡死）；全部失败也走结算。

### 4.4 结算

- 成员子会话 `subagent/end`（既有事件折叠路径）里调用 `onMemberSettled`：
  - `pending` 不含该 roleId → 忽略（旧节点迟到事件）。
  - 移除并记录 `settled/failed`；`pending` 空 → 节点完成。
- 节点完成 → 解析分支（§4.5）→ 重置未保留角色（§4.6）→ 进入下一节点。
- `failed` 非空只影响展示（轨道 `!`），**不阻塞推进**：由 Lead 读状态决定 stop。

### 4.5 分支推进（Lead 判断，不是表达式）

**核心口径（2026-12-09 用户澄清）**：分支条件就是「一段话」——节点 `prompt` + 每条出口的 `description`，
由 Lead（AI）读完之后调接口选；**没有 FLOW_BRANCH 约定、没有条件求值器、没有表达式语法**。

| 情况 | 行为 |
|---|---|
| 节点出边 = 1 | 全部角色结算后**自动前进**（不需要 Lead 操作，状态条闪一下 `done`） |
| 节点出边 > 1 | 全部结算 → `waiting_branch`；`branches` 带回 key/label/description/isDefault；system 播报「等待 Lead 选择分支：…」 |
| Lead `decide(branch, reason?)` | 命中 key（或 label）→ 走该边；`reason` 落 system 播报，便于回溯判断依据 |
| key 未知 / 空 / `'default'` | 走**默认出口** + 回执 `note`（不报错、不暂停） |
| `decision` 节点 | 不派发角色，进入即 `waiting_branch`（同上一条 decide 流程） |
| 坏图 / 缺默认边 | `paused` + 「流程不可用」 |

**Lead 拿到什么（工具注入面）**：

```ts
// teamagents_flow_run({ action: 'status' }) 的 flow 里
nodePrompt: string;                     // 当前节点提示词（原始文本）
branches: Array<{ key; label; description?; isDefault }>;
outputs: Array<{ roleName; content; ts }>; // 本节点内每个角色最后一条产出（截断 2000 字）
```

- 进入节点时 `flow_run.nodeId` 一变，Lead 下次 `status` 即拿到新提示词；派发后成员在任务文本里也看到同一段提示词。
- `outputs` 只给「本节点开始后」的消息，按角色取最后一条，避免 Lead 翻整段群聊。
- 没有定时器、没有超时兜底：`waiting_branch` 会一直等 Lead（状态条显示 ⏸），由 Lead 的章程/工具回执驱动它去 decide。

### 4.6 keepSession 重置/保留

- 离开节点时，对该节点 `roles` 逐个处理：
  - `keepSession=true`：保留 `room_members.child_session_id`，下次派发走 resume。
  - `keepSession=false`：调用 `interruptMember`（若在跑）+ 新增 `clearMemberSession(db, roomId, roleId)` 把 `child_session_id = NULL`、`member_status='reset'`（沿用既有「已重置（还未激活）」文案），下次派发重新 spawn。
- `stop`：所有 `pending` 角色（含 keepSession=true）一律中断 + 重置，因为 run 已结束。

### 4.7 幂等与并发

- 所有写入走 `db.transaction()`；`flow_run` 读改写在同一事务内完成。
- `start` 在已有进行中 run（非 ended）时 → 400 `run-active`。
- `decide` 在非 `waiting_branch` → 400 `run-not-waiting`（Lead 误调时三段式提示当前态）。
- 成员结算事件与 `start/stop` 竞争：以 `pending` 是否包含该 roleId 为准，天然幂等。

## 5. 派发闸门（`src/dispatch.ts`）

```ts
if (room.flow_graph === '' ) → 放行（普通组）
else if (graph 解析失败 || validate 失败) → 放行 + 播报一次「流程不可用，按普通组继续」
else if (run === null || run.status === 'ended') → 放行（流程未开始/已结束，Lead 可自由派发）
else if (run.nodeId != null && node.roles 含 roleId) → 放行
else → 拒绝 flow-locked
```

拒绝体（三段式，既有 `DispatchError` 结构）：

```
summary: 流程锁定：当前节点「代码开发」只派发 代码开发/代码审查
hint:    等本节点结算，或让 Lead 用 teamagents_flow_run decide/stop 推进流程；要自由派发先结束流程
state:   当前第 5/8 步 · 代码开发 · 执行中；房间：常规任务开发组（流程任务组）
```

- 用户 `@` 直呼（`mention.ts` 的 user 直发路径）**不受闸门限制**，但落一条 system note「用户直呼（流程锁定中）」。
- `deliverToMember` 内部投递（如补发、重试）不受限。

## 6. 工具与 REST 契约

### 6.1 `teamagents_team`（配置面）

输入新增：

```ts
kind?: 'plain' | 'flow';    // 缺省 plain；update 省略 = 不改
graph?: FlowGraph | null;   // 仅 flow；flow 组不允许 null/空图 → 400
```

输出（team 视图）：

```ts
kind: 'plain' | 'flow';
hasGraph: boolean;
usedByRooms: number;        // COUNT(rooms WHERE team_id=? AND status='active')
graph?: FlowGraph;          // 仅 includeGraph:true 或写回执
```

- `list` 默认不含 `graph`（省上下文）；`includeGraph:true` 才给全图。
- `changed` 参与比较：`kind`、`graph`（结构比较，见 config-tools 的 compare 函数扩展）。
- `duplicate`：flow 组深拷贝 graph 并重生 id。

### 6.2 `teamagents_flow_run`（运行面，新）

```ts
// 输入
{ action: 'status' }
{ action: 'start', task: string }        // 1..500 字
{ action: 'decide', branch: string, reason?: string }  // branch：key 或 label；reason 落播报（≤200）
{ action: 'stop' }

// 输出
{ ok: true; action: ...; flow: FlowSnapshot; note?: string }
{ ok: false; error: { code, summary, hint, state } }
```

`FlowSnapshot` 见 §6.4（与房间视图同一结构，工具侧少 `graphError` 细节即可，建议同构）。

错误码：`room-not-enabled`、`not-flow-room`、`graph-invalid`、`run-active`、`run-idle`、`task-required`、`run-not-waiting`、`branch-unknown`（**note 不报错**）、`interrupt-unavailable`、`interrupt-failed`。

### 6.3 REST

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/teamagents/teams/:id` | 单个组：**既有路由补 `graph`**（flow 组）——编辑器打开时用 |
| POST | `/teamagents/teams` | 建组（`{name, description, prompt, kind, graph?, roleIds?}`） |
| PUT | `/teamagents/teams/:id` | 改组（同上；flow 组必须带 `graph`） |
| GET | `/teamagents/sessions/:id/flow-run` | `{ flow: FlowSnapshot }` |
| POST | `/teamagents/sessions/:id/flow-run` | `{action:'start',task} | {action:'decide',branch} | {action:'stop'}` → `{ flow, note? }` |
| GET | `/teamagents/sessions/:id` | 既有房间状态，`flow` 换成 §6.4 结构 |

**删除**：`/sessions/:id/pipeline`、`/sessions/:id/pipeline/control`、`/sessions/:id/rebuild`（pipeline 重建），以及工具 `teamagents_pipeline_create/status/control`、`teamagents_loop`、`teamagents_plan_approve`。
**保留**：`teamagents_reset_team`（成员全量重置本身与本功能无关，只删掉它的 pipeline 分支与文案）。

REST 与工具的分工（**已定**）：

- `GET /teamagents/teams`（列表）：返回 `kind / usedByRooms / memberCount`，**不含 graph**（卡片够用）。
- `GET /teamagents/teams/:id`（详情）：flow 组返回完整 `graph`（编辑器唯一图数据源）。
- `teamagents_team` 工具：`list` 只给 `kind/hasGraph/usedByRooms`；`includeGraph:true` 才给图（省 Agent 上下文）。

### 6.4 房间 `flow` 视图（Host → Client）

```ts
export type NodeStatus =
  | 'idle' | 'waiting_dispatch' | 'running' | 'waiting_branch'
  | 'done' | 'retrying' | 'paused' | 'ended';

export type RoomFlowView =
  | { kind: 'plain' }
  | {
      kind: 'flow';
      groupName: string;
      graphOk: boolean;
      graphError: string | null;     // graphOk=false 时的原因摘要
      nodeId: string | null;
      nodeTitle: string | null;
      nodeIndex: number;             // 1-based；nodeId=null → 0
      nodeCount: number;
      nodeStatus: NodeStatus;
      nodeStartedAt: string | null;  // 计时（执行中/重试中）
      startedAt: string | null;
      endedAt: string | null;
      endReason: 'end-node' | 'stopped' | 'broken-graph' | null;
      nodePrompt: string;            // 当前节点提示词
      roles: Array<{ roleId: string; name: string; keepSession: boolean; memberStatus: string }>;
      branches: Array<{ key: string; label: string | null; description: string | null; isDefault: boolean }>;
      outputs: Array<{ roleName: string; content: string; ts: string }>; // 本节点内各角色最后一条产出
      nodeOrder: Array<{ id: string; title: string }>;   // 轨道渲染顺序（= graph.nodes 顺序）
      startNodeId: string | null;    // v1.15.4：图里 start 节点 id（轨道标已执行；旧 Host 可缺）
      visitCounts: Record<string, number>;
      loopCount: number;
      pending: boolean;              // = nodeStatus==='waiting_branch'
      task: string;
    };
```

- 服务端**每次读取时**用快照图跑一遍轻量校验得到 `graphOk`（≤40 节点，成本可忽略）；不再单独存状态。
- `kind` 判定：`rooms.flow_graph !== ''` → flow，否则 plain。

### 6.5 章程（`src/charter.ts`）

成员章程新增「流程位置」段（仅 flow 房间且有 run 时）：

```
## 流程位置
当前节点：第 5/8 步 · 代码开发（执行中）
本步提示词：<node.prompt 原文>
本节点角色：代码开发（保留会话）、代码审查（离开即重置）
出口：pass → 代码审查（默认，「测试通过且无 Critical」） · fail → 代码开发（「仍有 Critical」）
说明：完成本步后如实汇报即可；走哪条由 Lead 读提示词与你们的产出决定。
```

删除 pipeline 段（阶段/任务/审阅）。

### 6.6 对账（`src/reconcile.ts`）

- 删除 pipeline stage 对账；保留成员对账（`child_session_id` 一致性）。
- 新增：flow 房间 `flow_run.pending` 里已 `ended` 的成员 → 视为已结算（防成员被外部中断后节点卡死）；只在 reconcile 工具被调用时执行。

## 7. Client：配置页与普通任务组

### 7.1 配置页视图状态机（`ui/config-page.tsx`）

```ts
type View = 'roles' | 'groups';                       // 原 'teams' 改名 'groups'
type EditorState = { mode: 'create' } | { mode: 'edit'; teamId: string } | null;
```

- `viewDirty` 扩为 `{ roles, groups }`；编辑器打开时**整页替换** `.ta-layout`（保留页头，隐藏左侧导航），符合 mockup 03 的整页画布。
- 打开编辑器：`GET /teams/:id`（flow 组带 graph）→ loading 骨架 → 就绪；失败 → 空画布 + 顶部 ErrorBanner（不覆盖已编辑内容：创建态没有内容，编辑态失败则不进入）。
- 返回：编辑器有未保存修改 → `ConfirmDialog`（沿用 `form.discard.*` 键）；否则直接回列表。
- 新建流程任务组：不请求接口，直接进空图编辑器（`start` 节点自动放一个在中心，符合「空态：拖入开始节点」的反面——**已定：新建即自动带一个 start 节点**，空态文案只用于删光后的场景）。

### 7.2 分组视图两区块（`ui/teams-view.tsx` 重构为 `groups-view.tsx`）

```
<GroupsView>
  <section data-kind="plain">
    <h3>普通任务组</h3> <button>＋ 新建普通任务组</button>
    {plainTeams.map(卡片)}
    空态：还没有普通任务组。新建一个，配置角色与团队约定即可开房。+ 新建按钮
  </section>
  <section data-kind="flow">
    <h3>流程任务组</h3> <button>＋ 新建流程任务组</button>
    {flowTeams.map(卡片)}   // 徽标：N 节点 · M 分支；被 N 个房间使用（快照运行）
    空态：还没有流程任务组。新建一个，用流程图编排每一步的角色与分支。
  </section>
</GroupsView>
```

- 无类型切换控件；两区块各自 `新建`。
- 卡片操作：plain → 编辑 / 复制 / 删除；flow → 编辑流程图 / 复制 / 删除。
- 删除确认复用现有 `ConfirmDialog`；flow 组被房间使用时文案追加「（有 N 个房间正在使用它的快照）」。

### 7.3 普通任务组表单（`TeamForm` 精简）

| 字段 | 控件 | 校验 | 备注 |
|---|---|---|---|
| 名称 | 单行 | 非空、≤60 | 必填星号 |
| 身份描述 | 单行 | ≤200 | 可选 |
| 团队约定 | 多行 6 行 | ≤4000，右下实时计数 | 可选 |
| 成员角色 | 有序列表（上移/下移/移除）+ 添加下拉 | 至少 1 个？——**不强制**（允许空组建房后再加） | 只列启用角色 |

- 删除：会话策略列、`lifecycle` 相关 DOM/状态/文案、流程勾选区（`flow_template`）。
- 提交：`POST/PUT /teams` `{name, description, prompt, roleIds}`；失败保留表单 + ErrorBanner；成功关表单 + 列表静默刷新。
- 脏检查：`onDirtyChange` 与 `config-page` 的 `viewDirty.groups` 串联（沿用现状）。

### 7.4 空/加载/错误

| 场景 | 表现 |
|---|---|
| 列表加载 | 骨架 2 行（`LoadingState` 细粒度版） |
| 列表失败 | ErrorBanner + 重试按钮（沿用 `phase==='failed'`） |
| 编辑器加载失败 | 顶部红色 banner + 空画布，`保存` 禁用 |
| 保存失败（400） | banner 展示 issue 列表（与 §3.3 同组件） |
| 保存失败（网络） | 顶部 ErrorBanner「保存失败」，画布内容不动 |

## 8. Client：流程编辑器（新）

文件：`ui/flow-editor.tsx`（容器/工具条/面板）、`ui/flow-canvas.tsx`（画布与指针交互）、`ui/flow-logic.ts`（纯逻辑）、`ui/flow-inspector.tsx`（右面板，可并入 editor）。

### 8.1 打开与数据

- 入参：`{ t, roles, team?: Team, mode: 'create'|'edit', api, onClose, onSaved }`。
- 内部状态：

```ts
interface EditorState {
  name: string; description: string; prompt: string;   // 组信息
  graph: FlowGraph;                                    // 唯一图状态
  history: { stack: FlowGraph[]; index: number };       // 撤销栈（快照）
  selection: { kind: 'node'|'edge'; id: string } | null;
  view: { x: number; y: number; zoom: number };         // 视口
  issues: FlowIssue[];                                  // 校验结果
  phase: 'ready' | 'validating' | 'saving' | 'error';
  notice: string | null;                                // 保存成功 toast
}
```

- 图修改统一走 `applyGraph(next)`：写 `graph`、压历史、清 `issues`（banner 只在主动校验/保存后出现）。

### 8.2 布局（DOM）

```
.ta-flow-editor
├─ .ta-flow-toolbar        [← 返回] 名称输入 | [保存] [撤销] [重做] | [校验] [自动布局] | 右：状态字 + 缩放组
├─ .ta-flow-body
│  ├─ .ta-flow-library     4 个节点条目 + 图规则提示
│  ├─ .ta-flow-canvas      世界层 .ta-flow-world(transform) + svg(边) + 节点 div + 框选层 + 提示条
│  └─ .ta-flow-inspector   组信息 / 节点 / 边（互斥展示，折叠头）
└─ .ta-flow-banner         校验结果（有 issues 时出现在 toolbar 与 body 之间，占据整行）
```

- 尺寸：library 固定 176px、inspector 固定 330px、canvas 自适应；窄屏（<980px）inspector 变底部抽屉（`data-compact`）。
- 世界层坐标系：`world = { x: 0..4000, y: 0..3000 }`，初始取景 `fitView(graph)`；节点 `position` 直接写世界坐标。

### 8.3 工具条

| 控件 | 行为 | 禁用条件 | 快捷键 | 反馈 |
|---|---|---|---|---|
| ← 返回 | 脏则确认后关闭 | saving | — | 确认弹层 |
| 名称输入 | 就地改名 | — | — | 失焦即更新 `name` |
| 保存 | `validateGraph` → 有问题则 banner，否则 POST/PUT | saving / 图损坏（`graphError`） | `Ctrl+S` | 成功 toast「流程已保存（N 节点 · M 分支，成员：…）」3s；失败 banner；**名称空不禁用**：点击后聚焦名称 + 红字「请填写分组名称」+ toast（见 §21） |
| 撤销 / 重做 | 历史前后 | 栈底/栈顶 | `Ctrl+Z` / `Ctrl+Shift+Z` | 图表更新，选择保留（对象不存在则清空） |
| 校验 | 跑规则，写 `issues`，标红 | — | — | banner + 画布标红 |
| 自动布局 | 重排版（一次性压入历史） | 节点 <2 | — | 视口 `fitView` |
| 缩放 −/百分比/＋ | 见 §8.5 | — | `-` / `+` / `0` | 百分比文字同步 |

工具条右侧状态字：`就绪` / `校验未通过 · 保存已阻止`（红）/ `保存中…` / `已保存`。

### 8.4 节点库

| 条目 | 点击 | 拖入 | 禁用 |
|---|---|---|---|
| 开始 | 中心加 start | 落点加 start | 已有 start → 置灰 + tooltip「已有开始节点」 |
| Agent 节点 | 加 agent（1 个角色为空的占位？**已定：不加占位角色**，加完即选中并在面板提示「添加角色」） | 同左 | — |
| 判断节点 | 加 decision | 同左 | — |
| 结束 | 加 end（可多个） | 同左 | — |

- 新节点 id `n_<rand>`，标题默认值：`开始 / 结束 / Agent 节点 / 判断节点`；`position` = 中心（点击）或落点（拖入），吸附 8px。
- 加节点后：选中 + `fitView(新节点)`（若在视口外）+ 压历史。
- 双击画布空白 → 弹出 4 类菜单（同节点库，start 置灰）。

### 8.5 视口

- 变换：`screen = world * zoom + pan`；写进 world 层 `transform: translate(pan.x, pan.y) scale(zoom)`。
- 缩放：`0.1 – 2.0`，滚轮每档 ×`1.1`（`deltaY<0` 放大），以**指针位置**为锚：`pan' = p - (p - pan) * (zoom'/zoom)`；按钮±同样 1.1，`0` 重置 100% 并以画布中心为锚。
- 平移：空格按住 + 拖拽 / 中键拖拽；`pointerup` 释放；平移不入撤销栈。
- 取景 `fitView(target?)`：按目标节点包围盒 + 80px 边距算 zoom（夹在 0.1–2.0）与 pan。
- 初始：有图 → fitView(全图)；空图 → zoom=1、pan 居中。

### 8.6 选择

| 操作 | 行为 |
|---|---|
| 点节点 | 选中节点；inspector 切「节点」面板 |
| 点边（透明宽描边命中区，stroke-width 12） | 选中边；inspector 切「边」面板 |
| 点空白 | 清空选择；inspector 回「组信息」 |
| 空白拖拽 >4px | 框选（世界坐标矩形与节点包围盒相交即选中）+ 多选态（inspector 显示「已选 N 个节点」+ 批量删除） |
| `Esc` | 取消选择 / 取消连线 / 关闭节点类型菜单 |

> 多选仅支持「删除」与「拖动整组」（已定：多选拖动按整体位移，吸附按主节点算），不做批量改角色。

### 8.7 拖动节点

- `pointerdown` on `.ta-flow-node`（非锚点）→ `setPointerCapture`；记录 `startWorld`、节点初位、`moved=false`。
- `pointermove`：`dx,dy = world - startWorld`；`snap = Alt ? 0 : 8`；写节点 `position`（多选时整组位移）。
- `pointerup`：`moved (≥1px)` → 压一条历史（**拖动过程不压栈**）；否则视为点击选中。
- 拖动时 `z-index` 提升；边实时跟随（由同一 `graph` 状态驱动，无需额外计算）。
- 约束：`position` 夹在 `0..4000 / 0..3000`。

### 8.8 连线（两条等价路径）

![连线](../ux/07-connect-nodes.png)

**路径 A：拖拽锚点（主路径）**

> **端口竖排（v1.14.2 修订）**：节点右边缘不再只有一枚锚点，而是**每个出口一枚端口**，按 `graph.edges`
> 顺序从上到下竖排、以节点竖直中线对称分布（间距 16px），末尾多一枚虚线「＋ 添加出口」端口。
> 已有出口端口常驻半透明可见、悬停/选中时显示分支文案（`label ?? branchKey`）；`end` 节点无端口。
> **从已有出口端口拖出 = 重连那条分支**（只改 `to`，不新增边）；**从末尾「＋ 添加出口」端口拖出 = 新增出口**
> （自动命名 + 首条自动默认，同下）。边的起笔点落在它自己的端口上，多条分支不再挤在同一点。

| 阶段 | 触发 | 状态 | 表现 |
|---|---|---|---|
| idle | — | — | 已有出口端口常驻 `opacity:.55`；「添加出口」端口与端口文案 hover/选中时显形 |
| armed | `pointerdown` 某个出口端口 | `connect = { from, fromEdge?: edgeId, cursor }`（`edgeId` 非空 = 重连该分支） | 源节点 `data-src`，端口放大；工具条出现「正在连线 · Esc 取消」/「正在重新连接 · Esc 取消」 |
| 移动 | `pointermove` | 同上 | `elementFromPoint` 命中最近 `.ta-flow-node`：合法 → `data-drop="ok"`（绿环 + 「可连接 · 松开完成」）；非法 → `data-drop="bad"`（红环 + 原因徽标） |
| 落下 | `pointerup` 命中节点 | `fromEdge` 非空 → `reconnectEdge()`；否则 `canConnect()` | 通过 → 改边/加边、选中、压历史（每节点一条）；不通过 → toast 原因 |
| 取消 | `pointerup` 空白 / `Esc` / 右键 | idle | 无副作用（重连时还原原边） |

**路径 B：面板添加（键盘/读屏可达，等价）**

- 节点面板「出口」区末尾 `[＋ 添加出口 ▾]`：下拉列其它节点（排除自己与 `start`；`end` 允许）。
- 选择后执行同一个 `connectNodes(from, to)` 服务函数 → 同样的命名/默认边/历史规则；**DOM 上是一个原生 `<button>` + 列表**，可 Tab/Enter 完成。
- 目标节点在视口外时不必先平移画布（这是它相对拖拽的主要收益）。

**可连判定**（`canConnect(graph, from, to)` 纯函数，返回 `{ok}` 或 `{ok:false, reason}`；顺序执行，首个失败即返回）

| # | 条件 | reason code | 文案 |
|---|---|---|---|
| 1 | `from !== to` | `self-loop` | 节点不能连到自己 |
| 2 | `from.type !== 'end'` | `end-source` | 结束节点不能有出口 |
| 3 | `to.type !== 'start'` | `start-target` | 开始节点不能有入口 |
| 4 | `from.type !== 'start'` 或尚无出边 | `start-outlet` | 开始节点只能有 1 条出口；要分叉请加判断节点 |
| 4.5 | `from.type !== 'agent'` 或尚无出边 | `agent-outlet` | Agent 节点只能有 1 条出口；要分叉请加判断节点 |
| 5 | 同源 `branchKey` 未重复 | `duplicate-branch` | 分支键「{key}」在本节点内已存在 |
| 6 | 节点 ≤40 / 边 ≤80 | `too-large` | 流程过大（节点 ≤40、边 ≤80） |

- 画布与面板共用同一个 `canConnect`；面板下拉里不可连的目标直接置灰 + `title` 给原因。
- 自动命名：源节点现有出边数 n → `pass`、`fail`、`branch-3`…（跳过已占用 key）；`label` 默认空（画布显示 key）。
- 自动默认：见 §8.9（源节点第一条出边自动成为默认出口）。
- **重连**：选中边后两端出现圆点；拖端点 → `connect = { from: 源, fromEdge: edgeId }`，落到新目标后**改 `to` 而不是新增边**；落空白/Esc → 还原。面板「重新连接」按钮进入同一条路径（键盘可达）。
- 双击边 → 就地编辑「显示文案」（`contenteditable` 或同位置 input），Enter 提交、Esc 取消，提交进历史。

### 8.9 默认出口不变式（`flow-logic.ts` 集中维护）

| 事件 | 维护规则 |
|---|---|
| 加边（源节点此前 0 条出边） | 新边 `isDefault=true`、`branchKey='default'` |
| 加边（已有出边） | `isDefault=false`、`branchKey` 自动命名 |
| 删边（删的是默认边，源还有其他出边） | 出边数组第一条改 `isDefault=true`、`branchKey='default'`（旧 key 保留在 `label`），toast「已把「X」设为默认出口」 |
| 删边（源最后一条出边） | 直接删（此时源缺出口，校验会报） |
| 设为默认（边属性） | 该边 `isDefault=true, branchKey='default'`；同源其他边 `isDefault=false`，原默认边的新 key = 它原来的 `label` 或 `fail`/`branch-N` |
| 改分支键（边属性） | 同源唯一校验；与 `'default'` 冲突 → 拒绝并提示「默认出口的键固定为 default」 |
| 改节点类型为 end | 删除其所有出边（提示会删 N 条） |
| 改节点类型离开 end | 不自动补边（校验提示缺出口） |

### 8.10 节点属性面板

| 字段 | 控件 | 规则 |
|---|---|---|
| 标题 | 单行 | 非空，≤40；失焦写回 |
| 类型 | 只读文字 + 「改类型」入口 | 已有连线时改类型 → 确认「改类型会清空角色与不兼容的连线（N 条）」 |
| 提示词 | 多行 4 行 | **必填**（agent/decision），≤2000，进入节点时注入角色任务与 status 回执；start/end 隐藏 |
| 角色（仅 agent） | 列表：角色名 + 「保留会话」开关 + 移除 + 底部 `[+ 添加角色 ▾]` | 只列启用且未被本节点添加的角色；至少 1 个 |
| 出口（非 end） | 列表：`默认/pass` → 目标标题（默认徽标）+ 末尾 `[＋ 添加出口 ▾]` | 点击条目选中该边；下拉列可连目标（不可连置灰 + `title` 原因）；选择后走 `connectNodes`（§8.8 路径 B）。start 只读列出出口、end 只读列出入口 |
| 提示（decision） | 文案块 | 「判断节点不派发角色，进入后由 Lead 选择走哪条分支」 |
| 危险区 | 删除节点 | 确认「删除节点「X」？与它相连的 N 条连线一并删除」 |

### 8.11 边属性面板（分支条件）

![分支条件](../ux/08-branch-edge.png)

**语义（写在面板里的提示，避免用户以为是表达式）**：分支条件 = **节点提示词 + 这条边的分支说明（一段话）**；
节点结算后由 Lead 读「提示词 + 成员产出 + 各出口说明」调 `decide` 选择；`branchKey` 只是 decide 的参数名，不参与判断。

| 字段 | 控件 | 规则 | 即时反馈 |
|---|---|---|---|
| 连接 | 只读 `源 → 目标` | 改目标只能「重新连接」 | — |
| 分支键 | 单行 `mono` | `[A-Za-z0-9_-]{1,24}`；同源唯一；默认边只读 `default`；是 `decide` 的参数 | 冲突红框 + 「分支键「{key}」在本节点内已存在」；空值提示「分支键不能为空」 |
| 显示文案 | 单行 | ≤40；空 = 画布显示分支键 | 计数器 |
| 分支说明 | 多行 3 行 | ≤200；**多出口节点的非默认边必填**；这是 Lead 判断依据，写成一句「什么情况走这条」 | 空值红字「写一句分支说明，Lead 才能判断」 |
| 默认出口 | radio | 勾选 → §8.9 互斥转移；本节点已有默认时显示「本节点已有默认出口：{label} → {target}（虚线）」 | toast「已把「{label}」设为默认出口」 |
| 重新连接 | 按钮 | 进入 §8.8 连线态（`fromEdge` 模式），键盘可达 | 工具条提示「正在重新连接 · Esc 取消」 |
| 删除边 | 按钮 | 直接删；默认边兜底（§8.9） | toast 说明兜底结果 |

- 修改分支键/显示文案都进撤销栈（同一字段连续输入 500ms 合并一条）。
- 被选中时画布上该边加粗为主题蓝、两端显示可拖圆点；`双击边`就地编辑显示文案。

### 8.12 组信息面板

- 名称/身份描述/团队约定（同普通组字段，计数器 4000）。
- 「成员（由节点角色自动生成）」只读 chips + 提示「成员由节点角色自动生成，无需单独配置」。
- 「被 N 个房间使用（快照运行）」提示；编辑不阻止。

### 8.13 校验 banner

- 数据：`issues[]`（§3.2）；标题「流程还有 N 处不合法」；列表 ≤5，超出显示「还有 N 条」。
- 每条：`summary`（加粗关键节点名）+ `hint` + `state`；点击 → 选中并 `fitView`。
- 关闭：修改图或再次校验时清空；**保存失败后不自动消失**。
- 空结果：toast「校验通过（N 节点 · M 分支）」+ 状态字回到「就绪」。

### 8.14 撤销 / 重做

- 快照式：每次 `applyGraph` 压 `structuredClone(graph)`，容量 50；`index` 指针。
- 合并规则：拖动（一次 pointerup 一条）、连续输入标题不压栈（标题属组信息，不进图历史）。
- 撤销后：`issues` 清空；`selection` 指向不存在对象则清空。

### 8.15 删除

| 对象 | 快捷键 | 行为 |
|---|---|---|
| 节点 | `Delete` | 删除节点 + 所有相连边（一条历史）；确认弹层仅当节点有连线或角色非空 |
| 边 | `Delete`（选中边时） | 直接删（默认边兜底，§8.9） |
| 多选 | `Delete` | 批量删节点（含边） |

### 8.16 自动布局

- 分层：从 `start` 做 BFS 求 `depth`（每节点取最短层）；环上未被访问的节点追加到 `maxDepth+1` 列。
- 列内顺序：按 `nodes` 数组顺序；`x = 40 + depth*260`，`y = 40 + i*110`。
- 结果一次性 `applyGraph`（可撤销），随后 `fitView(全图)`。
- 确定性：同一图两次布局结果一致（测试断言）。

### 8.17 保存 / 离开

- 保存：校验 → `POST/PUT /teams`（flow 组带完整 `graph`）；成功后 `onSaved(list刷新)` + toast，**留在编辑器**，`dirty=false`。
- 名称空 → 焦点到名称 + 红字「请填写分组名称」。
- 离开（返回/切视图/刷新）：`dirty` → 确认弹层（`form.discard.*`）。

### 8.18 键盘

| 键 | 行为 |
|---|---|
| `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z`（`Ctrl+Y`） | 撤销 / 重做 |
| `Delete` / `Backspace` | 删除选中（节点或边） |
| `Esc` | 取消连线 / 取消选择 / 关菜单 |
| `Space`（按住） | 平移模式 |
| `Ctrl/Cmd+S` | 保存 |
| `+` / `-` / `0` | 缩放 / 重置 |
| 方向键（Shift 加速） | 选中节点位移 1px / 8px（一次按键一条历史，连续按键 300ms 内合并） |
| `Enter`（节点聚焦） | 选中节点并打开右侧面板 |
| `Enter`（边选中后） | 打开「重新连接」（进入连线态，方向键移指针 + `Enter` 落点） |
| `F2`（边选中后） | 就地编辑「显示文案」（等价双击边） |

### 8.19 可访问性

- 画布 `role="application"` + `aria-label`「流程画布，N 个节点，M 条连线」；节点 `role="button"`、`tabIndex=0`、`aria-label="{标题}，{类型}，{角色数} 个角色"`；`Enter` 选中、`Delete` 删除。
- **连线不只有拖拽**：节点面板「＋ 添加出口」与边面板「重新连接」都是原生按钮，纯键盘可完成建边/改边（§8.8 路径 B）。
- 节点库、工具条、inspector 均为常规表单控件（Tab 可达）。
- 校验 banner `role="alert"`；保存 toast `role="status"`。
- 颜色不作为唯一信息载体：错误节点同时有 `!` 图标；默认边同时有「默认」徽标与虚线。

### 8.20 性能与上限

- 节点 ≤40、边 ≤80（与 Host 校验一致）；超过时禁止加节点/连线并提示。
- 拖拽用 `requestAnimationFrame` 节流（每帧最多一次 setState）；边重算 O(E)。
- 不做虚拟化、不做正交路由；边用 3 次贝塞尔（`M sx,sy C c1 c2 tx,ty`），回边 `c1/c2` 外扩 80px 绕行。
- 撤销快照 `structuredClone` ≤40 节点，内存可忽略。

## 9. Client：房间顶部状态条

### 9.1 视图模型（纯函数，`ui/flow-status.ts` 新建）

```ts
export interface FlowStatusVM {
  visible: boolean;                 // kind==='flow' 且有 snapshot
  graphOk: boolean;
  groupName: string; nodeTitle: string | null;
  index: number; total: number;
  status: NodeStatus;
  statusText: string;               // i18n 后的词
  tone: 'idle'|'waiting'|'running'|'branch'|'error'|'paused'|'done';
  elapsedMs: number | null;         // running/retrying 时 = now - nodeStartedAt
  roles: Array<{ name: string; keepSession: boolean; memberStatus: string; dot: string }>;
  branches: Array<{ key: string; label: string; isDefault: boolean }>;
  track: Array<{ id: string; title: string; symbol: '○'|'◉'|'✓'|'↺'|'!'|'⏸'; tone: string; count: number }>;
  loopCount: number;
  ended: { reason: string; visits: number } | null;
}
export function deriveFlowStatus(flow: RoomFlowView, now: number, t: Translate): FlowStatusVM;
```

- 轨道推导（v1.15.4 / design §41 修订）：按 `graph` 节点顺序（视图需带 `nodeOrder: Array<{id,title}>`——**补字段**，见 §6.4 增补），每个节点：
  - `id === nodeId && status==='running'` → `◉`；`waiting_dispatch` → `◉`（灰）；`waiting_branch` → `⏸`；`paused` → `⏸`；该节点在 `failedNodes` 非空 → `!`（优先于 ended，已结束/手动停止仍保留失败标记）
  - 开始节点（`startNodeId`）在流程已启动（`startedAt !== null`）后按已访问展示 `✓`（引擎不进入 start，`visitCounts` 没有它；旧快照缺字段不臆造；客户端 `parseRoomFlowView` 必须透传该字段，v1.15.5）
  - 非当前已访问节点 → `✓`（访问次数 > 1 也保持 ✓，不再画 `↺`）
  - 当前节点第二圈重跑（`retrying` / `running` + 访问次数 > 1）→ `↺` + 次数（`↺` 只留给当前重试）
  - `visitCounts[id] > 1` → 轨道标题后显示 `×次数`（所有状态：已完成 / 已结束 / 等待分支 / 暂停 / 失败 / 当前重试）
  - 未访问（且不是已启动后的 start） → `○`
  - `ended` → 未失败的已访问节点 `✓`（仍带 `×次数`）；失败节点保持 `!`
- `ended` 时 `ended.visits = visitOrder.length`（去重后节点数）。

> §6.4 的 `nodeOrder` 就是轨道数据源；**不下发整张图**（省流量，也让状态条与编辑器解耦）。

### 9.2 八态映射（已定）

| 状态 | 文案 | tone | 点 | 计时 | 其它 |
|---|---|---|---|---|---|
| `idle` | 未开始 | idle | 灰 | 无 | 无按钮（开始由 Lead 触发） |
| `waiting_dispatch` | 等待派发 | waiting | 琥珀 + 呼吸动效 | 无 | 角色 chips 显示「未启动」 |
| `running` | 执行中 {mm:ss} | running | 绿 | `nodeStartedAt` 起 | 角色 chips 显示成员状态 |
| `waiting_branch` | 等待分支 | branch | 蓝 | 无 | 分支 chips 高亮可选 |
| `done` | 已完成 | done | 绿勾 | 冻结 | 与 `ended(end-node)` 同视觉，`done` 仅瞬时态（推进中） |
| `retrying` | 重试中 ({n}/∞) | running | 蓝 | 继续计时 | 轨道当前节点 `↺n` |
| `paused` | 已暂停 | paused | 橙 | 无 | tooltip 原因 |
| `ended` | 已结束 · 经过 N 个节点 | done | 灰勾 | 冻结 | 5s 后折叠（§9.7） |

- 「结束流程」按钮：`running/waiting_*/retrying/paused` 可点；`idle/ended` 不可点（`ended` 显示「展开」）。
- 计时器：`useElapsed(nodeStartedAt)`，1s tick；组件卸载/状态非 running 停止；`00:00` 起补零。

### 9.3 布局与 DOM

```
.ta-flow-bar[data-status][data-tone][data-compact]
├─ .ta-flow-bar-top   点 | 组名 | 流程 tag | 「第 i/N 步 · 节点名」 | 角色 chips | 状态字 + 计时 | [结束流程]
└─ .ta-flow-bar-track 节点轨道（横向滚动，当前项 scrollIntoView 居中）
```

- 只在 `flow.kind==='flow'` 渲染（普通组完全不渲染，不留占位）。
- 状态条不可聚焦控件（除「结束流程」）；读取失败沿用房间既有错误横幅（`pollErrorVisible`），状态条不单独做 stale 标记（保留上一份快照即可）。

### 9.4 轨道

- 符号 + 标题；相邻项之间 1px 连接线（`::after`）。
- 当前项：背景高亮 + 加粗；`failed` 项 `!` 红色。
- 节点数 > 8 时轨道横向滚动；`nodeId` 变化 → `scrollIntoView({ inline: 'center', block: 'nearest' })`。
- 点击轨道项：只读（`title` 显示「第 k 步 · 标题 · 状态」），不改变流程。

### 9.5 角色 chips

- 每角色一枚：`● 名称 [保留|重置] · 成员状态词`；点：`●` 绿=工作中、灰=未激活/已重置、蓝=空闲、红=出错、灰勾=已结束。
- `keepSession` 文案：`保留` / `重置`（小号弱色）。
- 角色 >4 时折叠「+N」，hover 展开浮层。

### 9.6 分支 chips

- 仅 `waiting_branch` 显示在状态字左侧：`[pass] [fail] [默认]`；只读，`title` = 「由 Lead 用 teamagents_flow_run decide 选择」。
- 默认分支 chip 带「默认」弱色标记；若 `branches` 为空（坏图）不显示。

### 9.7 结束与折叠

- 进入 `ended`：状态条保留 5s（`setTimeout`），随后 `collapsed=true` → 一行「流程已结束（点击展开）」；点击展开并 `pinned=true`（本次会话不再自动折叠）。
- `stop` 原因：文案「已结束（手动停止）」；`end-node`：「已结束 · 经过 N 个节点」。
- 组件卸载/切房间：重置 `collapsed/pinned`。

### 9.8 坏图降级

- `graphOk=false`：状态条红色 `data-status="unavailable"`，文案「流程不可用：{graphError}；本房间按普通任务组继续」，不显示轨道与按钮。
- 此时房间按普通组行为（闸门已放行，§5）。

### 9.9 集成点

| 文件 | 改动 |
|---|---|
| `ui/room-logic.ts` | 删除 `parseRoomFlow` 旧结构；新增 `parseRoomFlowView`（容错：`kind!=='flow'` → plain）；`RoomStateEnabled.flow: RoomFlowView` |
| `ui/room-store.ts` | 快照 `flow` 随 state 轮更新（不新增轮询）；删除 `pipeline/fetchPipeline` 相关字段 |
| `ui/flow-status.ts`（新） | 视图模型纯函数（§9.1） |
| `ui/flow-status-bar.tsx`（新） | 渲染 + 计时 + 折叠 + stop 调用 |
| `ui/chat-view.tsx` | `PipelineBar` → `FlowStatusBar`（位置不变：`.ta-chat-main` 顶部）；删除 `PipelineBadge` 与 `meta.pipeline` 展示 |
| `ui/room-api.ts` | `createTaPipelineApi` → `createTaFlowApi`（`{ stop(sessionId) }`，POST `/flow-run`） |
| `src/client.tsx` | 注入 `flowApi`（替代 `pipelineApi`） |

### 9.10 响应式与 a11y

- 容器宽 < 640px：`.ta-flow-bar[data-compact]` 只留「组名 · i/N · 状态字」，角色 chips 与轨道收进「展开」浮层（`aria-expanded`）。
- 计时容器 `aria-hidden="true"`；`<span role="status" aria-live="polite">` 只播报「{状态词} · {节点名}」（变化时）。
- 状态条根 `role="group"` `aria-label="流程状态"`；「结束流程」是唯一可聚焦控件（原生 button）。

## 10. i18n 键（新增/删除）

新增（`ui/i18n.ts`，中文即键值；英文键名用点分层）：

| key | 中文 | 参数 | 位置 |
|---|---|---|---|
| `groups.plain.title` | 普通任务组 | — | 配置页 |
| `groups.flow.title` | 流程任务组 | — | 配置页 |
| `groups.plain.new` / `groups.flow.new` | ＋ 新建普通任务组 / ＋ 新建流程任务组 | — | 配置页 |
| `groups.plain.empty` | 还没有普通任务组。新建一个，配置角色与团队约定即可开房。 | — | 列表空态 |
| `groups.flow.empty` | 还没有流程任务组。新建一个，用流程图编排每一步的角色与分支。 | — | 列表空态 |
| `groups.flow.meta` | {nodes} 节点 · {edges} 分支 | nodes, edges | 卡片 |
| `groups.usedBy` | 被 {count} 个房间使用（快照运行） | count | 卡片 |
| `flow.editGraph` | 编辑流程图 | — | 卡片按钮 |
| `flow.editor.back/save/undo/redo/validate/autoLayout` | ← 返回 / 保存 / 撤销 / 重做 / 校验 / 自动布局 | — | 工具条 |
| `flow.editor.ready/saved/validating/saving` | 就绪 / 已保存 / 校验中… / 保存中… | — | 状态字 |
| `flow.editor.saveBlocked` | 校验未通过 · 保存已阻止 | — | 状态字 |
| `flow.editor.savedToast` | 流程已保存（{nodes} 节点 · {edges} 分支，成员：{members}） | nodes, edges, members | toast |
| `flow.library.start/agent/decision/end` | 开始 / Agent 节点 / 判断节点 / 结束 | — | 节点库 |
| `flow.library.startExists` | 已有开始节点 | — | tooltip |
| `flow.library.rules` | 图规则：开始只有出口，结束只有入口；其它节点入、出口都要有；每个节点恰有 1 条默认出口（虚线） | — | 左栏 |
| `flow.node.title/type/prompt/roles/outlets/danger` | 标题 / 类型 / 提示词 / 角色 / 出口 / 危险区 | — | 面板 |
| `flow.node.promptPlaceholder` | 这一步要做什么、产出什么、判据是什么（进入节点时注入） | — | 面板 |
| `flow.edge.description` | 分支说明 | — | 面板 |
| `flow.edge.descriptionPlaceholder` | 什么情况走这条（如：测试通过且无 Critical） | — | 面板 |
| `flow.edge.descriptionRequired` | 写一句分支说明，Lead 才能判断 | — | 即时校验 |
| `flow.node.type.agent/decision/start/end` | Agent 节点 / 判断节点 / 开始 / 结束 | — | 面板 |
| `flow.node.keepSession` | 保留会话 | — | 角色行 |
| `flow.node.keepSessionHint` | 开＝离开本节点后复用该角色会话；关＝离开即重置（默认关） | — | 面板 |
| `flow.node.parallelHint` | 并行派发；全部结算后本节点才完成 | — | 面板 |
| `flow.node.noRoles` | 该节点还没有角色；至少添加 1 个 | — | 面板 |
| `flow.node.decisionHint` | 判断节点不派发角色，进入后由 Lead 选择走哪条分支 | — | 面板 |
| `flow.node.deleteConfirm` | 删除节点「{title}」？与它相连的 {count} 条连线一并删除 | title, count | 弹层 |
| `flow.edge.branchKey/label/default/delete/connection` | 分支键 / 显示文案 / 默认出口 / 删除边 / 连接 | — | 面板 |
| `flow.connect.armed` | 正在连线 · Esc 取消 | — | 工具条 |
| `flow.connect.release` | 松开完成连线 | — | 跟随指针 |
| `flow.connect.dropOk` | 可连接 · 松开完成 | — | 目标节点徽标 |
| `flow.connect.dropBad` | 不可连接：{reason} | reason | 目标节点徽标 |
| `flow.connect.selfLoop` | 节点不能连到自己 | — | toast |
| `flow.connect.endSource` | 结束节点不能有出口 | — | 提示 |
| `flow.connect.startTarget` | 开始节点不能有入口 | — | 提示 |
| `flow.connect.tooLarge` | 流程过大（节点 ≤40、边 ≤80） | — | toast |
| `flow.connect.reconnecting` | 正在重新连接 · Esc 取消 | — | 工具条 |
| `flow.node.addOutlet` | ＋ 添加出口 | — | 节点面板 |
| `flow.node.addOutletHint` | 与画布拖拽等价；连好后在「边属性」里改分支键与显示文案 | — | 节点面板 |
| `flow.edge.reconnect` | 重新连接 | — | 边面板 |
| `flow.edge.branchKeyHint` | 分支键是 Lead 调 decide 时传的值：teamagents_flow_run({action:'decide', branch:'{key}'}) | key | 边面板 |
| `flow.edge.labelHint` | 只影响画布与状态条展示，不参与匹配 | — | 边面板 |
| `flow.edge.branchKeyConflict` | 分支键「{key}」在本节点内已存在，改成 fail / rework 等唯一键 | key | 即时校验 |
| `flow.edge.branchKeyEmpty` | 分支键不能为空 | — | 即时校验 |
| `flow.edge.defaultFixed` | 默认出口的分支键固定为 default，不能改 | — | 边面板 |
| `flow.edge.defaultOwned` | 本节点已有默认出口：{label} → {target}（虚线） | label, target | 边面板 |
| `flow.edge.defaultToast` | 已把「{label}」设为默认出口 | label | toast |
| `flow.edge.defaultFixed` | 默认出口的分支键固定为 default | — | 提示 |
| `flow.edge.defaultTaken` | 已把「{title}」设为默认出口 | title | toast |
| `flow.members.derived` | 成员由节点角色自动生成，无需单独配置 | — | 面板 |
| `flow.validate.ok` | 校验通过（{nodes} 节点 · {edges} 分支） | nodes, edges | toast |
| `flow.validate.title` | 流程还有 {count} 处不合法 | count | banner |
| `flow.validate.more` | 还有 {count} 条 | count | banner |
| `flow.status.idle` | 未开始 | — | 状态条 |
| `flow.status.waitingDispatch` | 等待派发 | — | 状态条 |
| `flow.status.running` | 执行中 {time} | time | 状态条 |
| `flow.status.waitingBranch` | 等待分支 | — | 状态条 |
| `flow.status.done` | 已完成 | — | 状态条 |
| `flow.status.retrying` | 重试中 ({count}/∞) | count | 状态条 |
| `flow.status.paused` | 已暂停 | — | 状态条 |
| `flow.status.ended` | 已结束 · 经过 {count} 个节点 | count | 状态条 |
| `flow.status.endedStopped` | 已结束（手动停止） | — | 状态条 |
| `flow.status.endedFolded` | 流程已结束（点击展开） | — | 折叠行 |
| `flow.status.unavailable` | 流程不可用：{reason}；本房间按普通任务组继续 | reason | 状态条 |
| `flow.status.endFlow` | 结束流程 | — | 按钮 |
| `flow.status.endConfirm.title/body/confirm/cancel` | 结束流程？ / 在跑的流程角色会被中断并重置，已完成的节点不受影响。 / 结束 / 取消 | — | 弹层 |
| `flow.status.branchHint` | 由 Lead 用 teamagents_flow_run decide 选择 | — | chips tooltip |
| `flow.status.trackTitle` | 第 {index} 步 · {title} · {status} | index, title, status | 轨道 tooltip |
| `flow.status.step` | 第 {index}/{total} 步 · {title} | index, total, title | 首行 |

删除：`pipeline.*` 全部、`loop.*` 全部、`teams.lifecycle*` / `members.lifecycle*` / `team.members.lifecycle*`、`chat.pipeline.badge`、`flow.*`（旧 M26 的 loop 文案）。

## 11. 样式与配色（必须兼容 DSH 主题）

### 11.1 硬规则（违反即返工）

1. **只用 DSH token**：`--dsw-alias-*`（语义）/ `--dsw-static-*`（色阶）/ `--dsw-radius-*`（圆角）。插件**不建自己的色板**，界面里不出现 `#rrggbb`、`rgb()`、`hsl()` 字面量。
   - 唯一例外：`box-shadow` 的 `rgb(0 0 0 / 35%)`；以及 token 未覆盖时的 `var(--dsw-…, #hex)` 兜底（hex 必须与 DSH 当前值一致）。
2. **不写主题分支**：亮/暗由宿主在 `body` 上挂 `data-ds-dark-theme`（亮色 = 无该属性）并覆盖同名 token。插件 CSS **不得**出现 `[data-theme]`、`.dark`、`@media (prefers-color-scheme)` 这类分支——同一套规则必须两套主题都成立。
3. **不做「语义变量再包一层」**：`--x: var(--dsw-…)` 这种二层间接会在声明处就把 `var()` 解析成当前主题的值，`body` 上的暗色覆盖对它无效（渲染稿第一版就踩了这个坑，暗色下背景仍是白的）。要嘛直接用 token，要嘛在 `body` 上重新声明。
4. **浅底/半透明一律派生**：`color-mix(in srgb, var(--dsw-alias-state-…) 14%, transparent)`；DSH 自身的 token 也是这么写的，不要新增 alpha 色。
5. **主按钮 ≠ 主题蓝**：主按钮 = `--dsw-alias-brand-primary` 填充 + `--dsw-alias-bg-base` 文字（亮色＝黑底白字、暗色＝白底黑字，这是 DSH 的既有观感）。主题蓝只做强调。
6. **强调色固定用 `--dsw-alias-state-business-primary`**：选中节点描边、默认出口虚线、当前步骤高亮、流程 tag、链接、焦点环。
   > DSH 里还有一个生成出来的 `--dsw-alias-brand-primary-new-colorprimary-new-color`（名字重复、值同蓝），**不要用**：语义含糊且可能在下个版本改掉。
7. **正文不要直接用状态色**：浅底上对比度不足。正文用 `--dsw-alias-label-primary`，带色文字用派生：`color-mix(in srgb, var(--tone) 72%, var(--dsw-alias-label-primary))`。

### 11.2 元素 → token 映射表（含两套主题解析值，取自 DSH 安装包）

| 用途 | token | 亮色 | 暗色 |
|---|---|---|---|
| 页面/画布底 | `--dsw-alias-bg-base` | `#fff` | `#151517` |
| 卡片/节点底 | `--dsw-alias-bg-layer-1` | `#fff` | `#232324` |
| 输入/次级块 | `--dsw-alias-bg-layer-2` | `#fff` | `#2c2c2e` |
| hover/选中块 | `--dsw-alias-bg-layer-3` | `#fff` | `#353638` |
| 分隔线 | `--dsw-alias-border-l1` | `#0000000a` | `#ffffff0f` |
| 控件描边 | `--dsw-alias-border-l2` | `#0000001a` | `#ffffff1f` |
| 强调描边（节点外框） | `--dsw-alias-border-l3` | `#0000001f` | `#ffffff29` |
| 正文 | `--dsw-alias-label-primary` | `#0f1115` | `#f9fafb` |
| 次要文字 | `--dsw-alias-label-secondary` | `#61666b` | `#cfd3d6` |
| 弱文字/占位 | `--dsw-alias-label-tertiary` | `#81858c` | `#adb2b8` |
| 装饰/禁用 | `--dsw-alias-label-caption` | `#adb2b8` | `#81858c` |
| 彩色底上的文字 | `--dsw-alias-label-on-color` | `#fff` | `#fff` |
| 主按钮底 | `--dsw-alias-brand-primary` | `#0f1115` | `#f9fafb` |
| 主按钮 hover | `--dsw-alias-button-primary-hover` | `#43454a` | `#ebeef2` |
| 主按钮禁用 | `--dsw-alias-button-primary-dimmed` | `#ebeef2` | `#43454a` |
| 主题蓝（强调） | `--dsw-alias-state-business-primary` | `#4176e6` | `#5686fe` |
| 成功/执行中 | `--dsw-alias-state-success-primary` | `#22c55e` | `#22c55e` |
| 错误 | `--dsw-alias-state-error-primary` | `#ec1313` | `#f25a5a` |
| 等待/暂停 | `--dsw-alias-state-warn-primary` | `#f59e0b` | `#f59e0b` |
| 警告文字 | `--dsw-alias-state-warn-label` | `#dd8629` | `#dd8629` |
| 完成（勾/徽标） | `--dsw-alias-state-done-primary` | `#7c3aed` | `#a78bfa` |
| 未开始/灰点 | `--dsw-alias-state-idle-primary` | `#d4d4d4` | `#545557` |
| hover 底 | `--dsw-alias-interactive-bg-hover` | `#2631480f` | `#ffffff14` |
| hover 实底 | `--dsw-alias-interactive-bg-hover-solid` | `#f1f3f5` | `#353638` |
| toast 底 | `--dsw-alias-toast-bg` | `#353638` | `#43454a` |
| tooltip 底 | `--dsw-alias-tooltip-bg` | `#2c2c2e` | `#43454a` |
| 开关滑块 | `--dsw-alias-switch-thumb` | `#adb2b8` | `#adb2b8` |

> 主题值来源：DSH 安装包内 `design_platform_css_default` 的 `body{…}`（亮）与 `body[data-ds-dark-theme]{…}`（暗）两段；
> 渲染稿 [`ux/mockup.html`](./ux/mockup.html) 内联的就是这两段，`ux/*-light.png` / `ux/*.png` 分别对应两套主题。

### 11.3 状态条配色（八态）

| tone | 色点 | 文字/底 | 符号 |
|---|---|---|---|
| idle | `--dsw-alias-state-idle-primary` | `label-secondary` | 灰点，无计时 |
| waiting（等待派发） | `--dsw-alias-state-warn-primary` | warn 14% 底 + `label-primary` | 琥珀点 + 呼吸 |
| running（执行中/重试） | `--dsw-alias-state-success-primary` / 重试用 business | success 14% 底 + `label-primary` | 绿点 + 计时 |
| branch（等待分支） | `--dsw-alias-state-business-primary` | business 14% 底 + `label-primary` | 蓝点 |
| paused（暂停/坏图） | `--dsw-alias-state-warn-primary`（坏图用 error） | warn/error 14% 底 | 橙点 |
| done（完成/结束） | `--dsw-alias-state-done-primary` 勾 | success 底 | ✓ |

- 状态条外框：`color-mix(in srgb, var(--dsw-alias-state-business-primary) 34%, transparent)`；坏图改成 error 34%。
- 轨道 `↺` 用 done 紫、`!` 用 error、`⏸` 用 warn、`◉` 用 business、`✓` 用 success、`○` 用 `label-tertiary`。

### 11.4 画布（SVG）取色

- SVG 的 `stroke`/`fill` **不要**在属性里写 `var(--…)`（presentation attribute 对自定义属性不可靠）：在渲染时读值——
  `getComputedStyle(document.body).getPropertyValue('--dsw-alias-state-business-primary').trim()`。
- 主题切换（宿主改 `body[data-ds-dark-theme]`）后必须重新取色并重绘边：用一个 `MutationObserver` 监听 `document.body` 的 `data-ds-dark-theme`，变更时 `bump` 一个 state 触发 canvas 重渲染。
- 节点 DOM 用 CSS 取色即可（`background: var(--dsw-alias-bg-layer-1)`），只有 `<svg>` 里的线条需要 JS 取色。

### 11.5 类名与变体

- 新增（`ui/styles.tsx` 内联样式表，沿用 `.ta-` 前缀）：
  - 编辑器：`.ta-flow-editor` `.ta-flow-toolbar` `.ta-flow-body` `.ta-flow-library` `.ta-flow-libitem` `.ta-flow-canvas` `.ta-flow-world` `.ta-flow-node` `.ta-flow-anchor` `.ta-flow-edge` `.ta-flow-edge-hit` `.ta-flow-marquee` `.ta-flow-inspector` `.ta-flow-group` `.ta-flow-role-row` `.ta-flow-switch` `.ta-flow-banner` `.ta-flow-banner-item` `.ta-flow-empty`
  - 状态条：`.ta-flow-bar` `.ta-flow-bar-top` `.ta-flow-bar-track` `.ta-flow-step` `.ta-flow-role` `.ta-flow-branch` `.ta-flow-status` `.ta-flow-timer` `.ta-flow-folded`
- `data-*` 变体：`.ta-flow-node[data-kind]` `[data-selected]` `[data-invalid]` `[data-multi]`；`.ta-flow-bar[data-status]` `[data-tone]` `[data-compact]`。
- 圆角统一 `--dsw-radius-sm`(8) / `--dsw-radius-md`(12)，不要写死 px。
- 删除 `pipeline-*`、`loop-*`、`.ta-member-lifecycle*` 样式。

### 11.6 护栏测试（必须新增）

`tests/teamagents/flow-style-guard.test.ts`：读 `src/ui/styles.tsx`，截取新增段（用 `/* == flow-ui == */` … `/* == /flow-ui == */` 包裹），断言：

1. 段内无 `#[0-9a-fA-F]{3,8}`、无 `rgba(`、无 `hsl(`（`rgb(0 0 0 / …)` 阴影除外）。
2. 段内无 `data-theme`、无 `prefers-color-scheme`、无 `\.dark`。
3. 段内不出现 `--ta-` 前缀的自定义属性声明（禁止再造色板层）。
4. 必含 `--dsw-alias-state-business-primary`、`--dsw-alias-brand-primary`、`--dsw-alias-label-tertiary`、`--dsw-radius-md`。
5. 状态条规则里 `[data-tone="running"]` 命中 `--dsw-alias-state-success-primary`。

> 现存的 `var(--dsw-static-blue-500, #4c8bf5)` 这类**过期 fallback**（真实值是 `#3b82f6`）不要照抄到新代码；M28-7 可顺手对齐，不属于本里程碑验收项。

## 12. 文件级改动清单

### 12.1 Host

| 文件 | 改动 |
|---|---|
| `src/db.ts` | 迁移 v13；`TeamKind/FlowGraph/FlowNode/FlowEdge/FlowNodeRole`；`teams.kind/graph` 读写；`deriveMembersFromGraph`；`clearMemberSession`；删除 `flowTemplate`/`lifecycle` 读写 |
| `src/validation.ts` | `validateFlowGraph` + `FlowIssue`；team 输入 `kind/graph`；删除 `readFlowTemplate/readLifecycle/FLOW_ROLE_LIMIT` |
| `src/flow.ts`（新） | 运行引擎（§4）+ `flowSnapshot` + `flowDispatchGate` |
| `src/dispatch.ts` | 闸门接入 + `flow-locked` 错误；`mention` 旁路 note |
| `src/config-tools.ts` | team 视图 `kind/hasGraph/usedByRooms/graph`；`TEAM_INPUT_FIELDS` 增删；duplicate 深拷贝图；`changed` 比较扩展 |
| `src/duplicate.ts` | flow 组复制：graph 深拷贝 + id 重生 |
| `src/rooms.ts` | enable 时按 team.kind 快照 `flow_graph`；`RoomState.flow` 换 §6.4；删除 loop/pipeline 函数与类型 |
| `src/tools.ts` | 删 `teamagents_pipeline_*` / `teamagents_loop` / `teamagents_plan_approve`；新增 `teamagents_flow_run`；`teamagents_reset_team` 去掉 pipeline 分支；`teamagents_reconcile` 精简 |
| `src/host.ts` | 删 pipeline 路由与 `pipelineDeps`；新增 `/flow-run`、`/teams/:id`；`GET /sessions/:id` 换 flow |
| `src/charter.ts` | 流程位置段；删 pipeline 段 |
| `src/reconcile.ts` | 删 stage 对账；补 pending 结算兜底 |
| 删除 | `src/pipeline.ts`、`src/pipeline-api.ts`、`src/pipeline-tasks.ts`、`src/loop.ts` |

### 12.2 Client

| 文件 | 改动 |
|---|---|
| `ui/config-page.tsx` | `view: roles|groups`；editor 全屏状态；`GET /teams/:id` 装载；脏检查 |
| `ui/groups-view.tsx`（由 `teams-view.tsx` 改名/重写） | 两区块列表 + 卡片 + 空态；plain 表单（`TeamForm` 精简）；flow 卡片点击进编辑器 |
| `ui/flow-editor.tsx`（新） | 容器/工具条/banner/保存 |
| `ui/flow-canvas.tsx`（新） | 视口、节点、边、连线、框选、键盘 |
| `ui/flow-inspector.tsx`（新） | 组信息 / 节点 / 边面板 |
| `ui/flow-logic.ts`（新） | 图操作、默认边、命名、校验镜像、自动布局、历史 |
| `ui/flow-status.ts`（新） | `deriveFlowStatus` |
| `ui/flow-status-bar.tsx`（新） | 状态条渲染 |
| `ui/room-logic.ts` / `ui/room-store.ts` / `ui/room-api.ts` / `ui/chat-view.tsx` / `src/client.tsx` | §9.9；`chat-view.tsx` 另见 M28-0（§18） |
| `ui/markdown.ts` | **M28-0（§18）**：块解析扩展 + 行内 `em`/`del` |
| `ui/i18n.ts` / `ui/styles.tsx` | §10 / §11；`styles.tsx` 另加 §18 的 `.ta-md-*` 块样式 |
| 删除 | `ui/pipeline-bar.tsx`、`ui/pipeline-logic.ts`、`ui/pipeline-api.ts`（若存在）、`ui/loop-*` |

### 12.3 测试

删除：`pipeline*.test.ts`（7 个）、`loop.test.ts`、`host-pipeline-routes.test.ts`、`tools-pipeline.test.ts`、`tools-reset.test.ts`、`db-pipeline.test.ts`、`teams-view-lifecycle.test.ts`、`db-team-lifecycle.test.ts`、`roles-view-lifecycle.test.ts`、`member-status-task.test.ts`（若仅测 lifecycle）。
新增：见 §13。

## 13. 测试矩阵

| 文件 | 用例（关键断言） |
|---|---|
| `flow-migration.test.ts` | v12→v13：列存在/删除、`room_tasks` 不存在、`user_version=13`、旧房间 `flow_run=''` 读为 plain |
| `flow-validation.test.ts` | §3.2 十条各 1 合法 + 1 非法；issue code 顺序；三段式字段非空 |
| `flow-validation-parity.test.ts` | Host 与 `ui/flow-logic.ts` 对同一批 fixture 的 code 序列一致 |
| `flow-derive.test.ts` | 成员去重/顺序；角色停用 → 400；改名后推导不重复 |
| `flow-layout.test.ts` | 自动布局确定性（两次结果相同）、分层正确、环形图不丢节点 |
| `flow-engine.test.ts` | start 进入并把 `prompt` 注入派发任务；并行派发 pending；部分/全部结算；**出边=1 自动前进 / >1 进 waiting_branch**；`status` 回执含 nodePrompt + outputs；decide 命中 key/label；未知 key 走默认 + note；reason 落播报；decision 等待；keepSession 重置/保留；end 收尾；stop；回边 loopCount；坏图 paused；重复结算幂等；**不解析 FLOW_BRANCH**（成员写了也不影响走向） |
| `flow-rest.test.ts` | `/flow-run` 四 action；`/sessions/:id` flow 字段；`graphOk=false` 降级；404/405 |
| `flow-tools.test.ts` | `teamagents_flow_run` schema 与回执；错误码三段式 |
| `flow-team-rest.test.ts` | `GET/POST/PUT /teams` kind/graph/usedByRooms；plain 带 graph → 400；flow 空图 → 400 |
| `flow-graph-ops.test.ts` | `canConnect` 五种拒绝各有 code 与文案；加边自动命名（pass/fail/branch-3）；首条出边自动默认；删默认边改派 + toast；设默认互斥；**重连只改 `to` 不新增边**；**面板添加与拖拽结果同构**（同 `connectNodes`）；`F2`/双击改文案进历史 |
| `flow-editor-render.test.ts` | 节点面板「提示词」必填（空值阻止保存）、边面板「分支说明」（多出口非默认边空值红字）；连线态：源节点 `data-src`、目标 `data-drop="ok"`、工具条「正在连线 · Esc 取消」；不可连目标红环 + 原因；节点面板「＋ 添加出口」下拉列目标且不可连置灰；边面板含「重新连接/删除边」与默认出口说明；空图提示 |
| `flow-status-render.test.ts` | 八态文案与 tone、轨道符号序列（含 ↺n/!/⏸）、分支 chips、结束折叠、坏图降级、plain 不渲染、计时格式 |
| `markdown.test.ts` / `chat-render.test.ts` | **M28-0（§18.6）**：标题/表格/列表/引用/hr + 行内 em/del 共 10 + 4 条 |
| `flow-style-guard.test.ts` | §11.6 五条：无字面色 / 无主题分支 / 无自建色板 / 关键 token 在位 / `[data-tone="running"]` 用 success |
| `groups-view-render.test.ts` | 两区块标题/空态/卡片徽标（N 节点 · M 分支）/usedByRooms 文案；无会话策略列 |
| `chat-render.test.ts`（改） | 状态条在消息流上方；无 pipeline 组件 |
| `room-store.test.ts`（改） | flow 快照随 state 更新；解析容错 → plain |
| `layering.test.ts` | 不新增第三方依赖（无 @xyflow/react） |
| `npm run check` | typecheck + test + check:plugin + check:docs |

**手测清单（M28-5/6 各跑一遍）**：拖 8 节点连线 → 保存 → 开房 → 派发闸门拒绝 → 节点结算推进 → decision 分支 → 回边 → 结束折叠 → 停流程 → 坏图降级 → 窄屏。

## 14. 里程碑与门禁

| 里程碑 | 内容 | 完成标准 |
|---|---|---|
| **M28-0** | **气泡 Markdown 渲染**（§18，独立于流程，先做） | `markdown` / `chat-render` 绿；旧会话 seq 539 刷新即按新渲染显示；明暗两套主题各看一眼 |
| M28-1 | 迁移 v13 + 类型 + 校验 + 成员推导 + 图操作纯逻辑 | `flow-migration/validation/derive/graph-ops/layout` 绿；typecheck |
| M28-2 | `src/flow.ts` 引擎 + dispatch 闸门 + 结算钩子 | `flow-engine` 绿；三段落文案 |
| M28-3 | 工具/REST（flow_run、teams kind/graph、房间 flow 视图、charter） | `flow-rest/flow-tools/flow-team-rest` 绿；旧 pipeline/loop 工具与路由已删 |
| M28-4 | 配置页二分 + 普通组表单 + 列表 | `groups-view-render` 绿；手测列表/表单 |
| M28-5 | 画布编辑器（logic → canvas → inspector → banner） | `flow-editor-render` + `flow-style-guard` 绿；手测拖动/连线/撤销/布局/保存；明暗两套主题各看一眼 |
| M28-6 | 状态条 + 房间集成 + 降级 | `flow-status-render` 绿；`chat-render`/`room-store` 改后绿；手测八态 |
| M28-7 | 收口：删旧文件/测试、全量回归、文档回写、1.14.0、市场索引 | `npm run check` 四门；`release:plugin` |

每个里程碑独立提交（可 squash）；版本号在 M28-7 统一 bump。

## 15. 验收清单（对照渲染图）

| 图 | 验收点 |
|---|---|
| `01-config-two-modes.png` | 两区块标题/按钮；普通卡片无「节点/分支」；流程卡片有徽标与「被 N 个房间使用」；底部对照表落地为 HelpTip 或文档（UI 上不强制渲染表格） |
| `02-plain-team-form.png` | 四字段（名称/描述/约定/成员）；无会话策略列；计数 4000；保存/取消 |
| `03-flow-editor.png` | 工具条 7 组；节点库 4 项（开始置灰）；默认边虚线 + 「默认」徽标；分支边实线 + 键；节点选中品牌色描边；inspector 组信息 + 节点属性（角色行含保留开关）；画布网格与图例 |
| `04-flow-editor-validation.png` | banner 标题与三段式条目；问题节点红框 + `!`；问题边红色；inspector 边属性含「默认出口」radio 与错误提示；工具条红字「保存已阻止」 |
| **`07-connect-nodes.png`** | 拖拽态：源节点蓝环 + 锚点放大、虚线跟随、目标绿环 + 「可连接 · 松开完成」、工具条「正在连线 · Esc 取消」；顶部连线方式说明；节点面板「出口」含 `＋ 添加出口` 与等价提示 |
| **`09-bubble-markdown.png`** | M28-0：左（现状）右（改后）对照；标题层级、表头/斑马行、引用竖条、列表、hr、行内代码；原始 `#`/`|` 不再泄漏 |
| **`08-branch-edge.png`** | 选中边加粗主题蓝 + 两端圆点；边面板：连接只读、分支键 + 命中方式说明、显示文案 + 「不参与匹配」、默认出口 radio + 「已有默认」提示、同源唯一校验、重新连接/删除边；底部 toast 默认转移 |
| `05-room-status-bar.png` | 首行组名/流程 tag/第 i/N 步/角色 chips/状态字/结束按钮；次行轨道 `✓✓✓✓◉○○○`；仅 flow 房间渲染 |
| `06-status-states.png` | 八态文案与配色；`↺2`、`!`、`⏸`；结束折叠一行；坏图红条；窄屏只留三项 |

## 16. 发布与回写

1. `design.md §34` 与实现不一致处回写（尤其 §4.5 分支由 Lead 判断、§9 折叠行为）。
2. `README.md`（插件）与 `market.json`：描述改为「普通任务组 / 流程任务组」，删除 loop/pipeline 关键字。
3. `package.json` 1.13.0 → 1.14.0；`npm run check` 四门；`npm run release:plugin -- --only teamagents`；`git push origin main`。
4. `docs/plugins/teamagents/flow-ux.md` 顶部标注「已确认（M28 验收依据）」。

## 17. 风险与实现自由度

风险：

1. **大删除**：pipeline（68KB）+ loop（14KB）+ 7 个测试文件；按 M28-3 → M28-7 顺序删，避免中间态 typecheck 长期失败。
2. **并行结算**：派发失败必须计入 `failed` 并移出 `pending`，否则节点永久卡死（测试显式覆盖）。
3. **默认边不变式**：唯一写入点是 `flow-logic.ts`，画布/面板都不得直接改 `isDefault`。
4. **旧房间**：`flow_graph=''` 必须走 plain 路径（测试覆盖）。
5. **时钟**：计时用 `Date.now()` 差值，不做服务端倒计时；跨时区不影响。

实现自由度（不需要再确认）：

- 编辑器文件切分（editor/canvas/inspector 三文件或合并两文件）；
- 边线形状（贝塞尔 vs 折线）、节点折叠/分组、画布背景网格密度；
- 保存成功是否留驻编辑器（**已定：留驻 + toast**）；
- 轨道是否虚拟化（≤40 节点不虚拟化）；
- 校验 banner 是否可折叠。

## 18. M28-0：气泡 Markdown 渲染（独立工作包）

> 设计见 [`design.md §35`](./design.md#L1843)；视觉对照见
> [`ux/09-bubble-markdown.png`](./ux/09-bubble-markdown.png)。
> 现状：`ui/markdown.ts` 只支持围栏代码 / 行内代码 / `**bold**` / 链接 / 路径；
> 成员回报里的 `##` 标题、GFM 表格、列表、引用、分隔线全按原文显示（左侧图）。

### 18.1 为什么排在 M28-0

- 与流程功能**零耦合**：不改 DB、工具、REST，只改 Client 渲染。
- 但它和 M28-6 的顶部状态条**改同两个文件**（`chat-view.tsx`、`styles.tsx`）——先做可避免冲突。
- 历史消息**不需要迁移**：渲染纯客户端，升级刷新即生效（含旧会话）。
- 可独立验收、可随 1.14.0 一起发。

### 18.2 文件改动

| 文件 | 改动 |
|---|---|
| `src/ui/markdown.ts` | `MarkdownBlock` / `MarkdownInline` 类型扩展；行扫描式分块；行内 `em`/`del` |
| `src/ui/chat-view.tsx` | `MessageContent` 增加 heading / list / table / quote / hr 的渲染分支（其余不动） |
| `src/styles.tsx` | 新增 `.ta-md-h` `.ta-md-table-wrap` `.ta-md-table` `.ta-md-th` `.ta-md-td` `.ta-md-ul` `.ta-md-ol` `.ta-md-li` `.ta-md-quote` `.ta-md-hr` `.ta-md-em` `.ta-md-del`（token-only，§11.4 护栏同样生效） |
| `tests/teamagents/markdown.test.ts` | 新增 10 条分块/行内用例（§18.6） |
| `tests/teamagents/chat-render.test.ts` | 新增 4 条渲染断言（§18.6） |

无 Host / REST / DB / i18n 改动。

### 18.3 类型

```ts
export type MarkdownBlock =
  | { kind: 'para'; text: string }                       // 既有：段内换行保留（pre-wrap）
  | { kind: 'code'; lang: string; code: string }         // 既有：围栏
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { kind: 'list'; ordered: boolean; items: Array<{ depth: 0 | 1; text: string }> }
  | { kind: 'table'; align: Array<'left' | 'center' | 'right'>; header: string[]; rows: string[][] }
  | { kind: 'quote'; text: string }
  | { kind: 'hr' };

export type MarkdownInline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'link'; text: string; href: string }
  | { kind: 'path'; text: string }
  | { kind: 'em'; text: string }     // 新增：*x* / _x_
  | { kind: 'del'; text: string };   // 新增：~~x~~
```

### 18.4 分块算法（替换 `splitMarkdownBlocks` 实现，签名不变）

逐行状态机，行首最多容忍 3 个空格；**优先级：fence > heading > hr > table > list > quote > para**。

| 块 | 进入条件 | 结束条件 | 备注 |
|---|---|---|---|
| fence | `^ {0,3}```…` | 闭合围栏或 EOF | 未闭合把余文全当代码（既有行为） |
| heading | `^ {0,3}(#{1,6})\s+(.*)$` | 单行 | 标题文本去掉尾部 `#` |
| hr | `^ {0,3}(?:-{3,}\|\*{3,}\|_{3,})\s*$` | 单行 | 与列表 `- ` 区分：`-` 后必须有 `-`×3 |
| table | 当前行含 `\|` 且**下一行**匹配分隔行 | 遇到空行或非 `\|` 行 | 首行为表头；列数 = 表头单元格数 |
| list | `^(\s*)(?:[-*+]\|\d+\.)\s+(.*)$` | 空行或非列表行 | `depth = indent >= 2 ? 1 : 0`；`ordered` 由首项决定 |
| quote | `^ {0,3}>\s?(.*)$` | 非 `>` 行 | 连续行合并，内部 `\n` 连接，仍走行内解析 |
| para | 其它 | 空行或任一上表块的起始 | 段内 `\n` 保留（渲染 `white-space:pre-wrap`） |

**表格分隔行**：`/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/`；
单元格切分：按**未转义**的 `|` 切（`\|` → 字面 `|`），去掉首尾空段；行比表头短 → 补空单元格，长 → 截断。
对齐：`^:-+:` 居中 / `^-+:` 右 / `^:-+` 左 / 其余左。

**列表解析**：同块内连续的列表行；`depth` 变化即换层（只支持 0/1）；`ordered` 取首项；不解析任务列表勾选。

**行内新增**（在既有 `INLINE_CORE` 上扩展，顺序：`` ` `` > `**` > `~~` > `*`/`_` > 链接 > 自动链接 > 路径）：

- `~~x~~` → del；
- `*x*` / `_x_` → em，要求标记内侧非空白、外侧是词边界（`_` 额外要求左/右不同为字母数字，避免 `snake_case`）；
- 既有 `**bold**` 仍优先于 `*`；`2 * 3` 这类两侧有空白的 `*` 不成对。

### 18.5 渲染映射（`MessageContent`）

| 块 | 元素 | class |
|---|---|---|
| heading | `<div role="heading" aria-level={level}>` | `ta-md-h` + `data-level` |
| list | `<ul>` / `<ol>`（depth 1 用嵌套 `<ul>`/`<ol>` 包一层） | `ta-md-ul` / `ta-md-ol` / `ta-md-li` |
| table | `<div><table><thead><tbody>` | `ta-md-table-wrap` / `ta-md-table` / `ta-md-th` / `ta-md-td`（`style.textAlign`） |
| quote | `<blockquote>` | `ta-md-quote` |
| hr | `<hr>` | `ta-md-hr` |
| para（既有） | `<div>` + pre-wrap | `ta-md-para` |

- 每个单元格 / 标题 / 列表项文本仍走 `parseMarkdownInline`（粗体、行内代码、链接、路径、@ 都保留）。
- 用户气泡（`.ta-bubble-user`）里的表格与行内代码沿用既有反色覆盖方式（参考 `.ta-md-code` / `.ta-md-link`）。

### 18.6 测试

`tests/teamagents/markdown.test.ts` 新增：

1. `## 标题` → heading level 2；`######` → 6；`#######`（7 个）不成标题（仍是段落）。
2. 标题前后的段落被正确切开，段内换行仍保留。
3. GFM 表格：表头 + 分隔行 → table（列数/对齐）；行少于列补空、多于列截断。
4. 只有 `|` 没有分隔行的文本**不成表**（保持段落）。
5. `\|` 转义：单元格内字面竖线不切列。
6. 无序列表 `- * +` 与有序列表 `1.`；缩进 2 空格成第 2 层；列表后空行结束。
7. `---` / `***` / `___` → hr；`- 项` 不被误判成 hr。
8. 引用 `>` 连续行合并为 quote；`>` 后空行结束。
9. 行内 `*em*` / `_em_` / `~~del~~`；`snake_case`、`2 * 3` 不误判；`**bold**` 优先。
10. 既有用例全绿（普通多行仍是单 para、围栏行为不变）。

`tests/teamagents/chat-render.test.ts` 新增：

1. 含标题/表格/列表/引用/hr 的消息 → 对应 class 出现，且正文不再出现字面 `## ` / `| --- |` / `- `。
2. 表格单元格里的行内 `**bold**` 与 `` `code` `` 正常渲染。
3. 长消息折叠：含大表格时仍渲染折叠按钮，展开后表格完整。
4. 用户气泡里表格/行内代码的可读性 class（`ta-bubble-user` 覆盖存在）。

### 18.7 验收

对齐 [`design.md §35.6`](./design.md)：

1. 用 `ux/09-bubble-markdown.png` 右侧内容渲染，无 `#` / `|` / `- ` / `>` 原始泄漏。
2. 旧会话 `session-1462693b…` 的 seq 539（3455 字）刷新后按新规则显示，无需迁移。
3. 超宽表格在气泡内横向滚动，气泡不横向溢出。
4. 亮/暗主题下表格表头、斑马行、引用条可辨。
5. `npm run check` 四门。

### 18.8 风险

1. **段落切分回归**：现有测试断言「普通多行文本 = 单个 para」——新分块只在遇到块起始行时切，其余逻辑保持。
2. **表格误判**：必须有分隔行；`a | b` 普通文本不进入表格。
3. **行内正则回溯**：新增 `em`/`del` 备选要界住量词（`[^*\n]{1,512}`），并保持 `INLINE_CORE` 的 URL 优先顺序。
4. **主题**：样式只允许 token + `color-mix`（§11.4 护栏会把 M28-0 的 `.ta-md-*` 一起扫）。
5. **折叠测量**：表格改变高度后 `ResizeObserver` 已覆盖；无需改折叠逻辑。

## 19. 实施口径回写（M28-7）

> M28-1..M28-7 已按本文件实现；下表只列**本文件里会被读错**的段落（全量差异见
> [`design.md §34.12 / §35.7`](./design.md)）：原文 → 实现，**以实现为准**。
> M28-7 另补了两个 `flow_run` 契约字段（`pauseReason` / `failedNodes`），改动落在 `src/flow.ts`、
> `src/ui/flow-status.ts`、`src/ui/flow-status-bar.tsx`、`src/ui/room-logic.ts`。

| 段落 | 原文（会被读错的写法） | 实现（以此为准） |
|---|---|---|
| §2.1 | `FlowNodeRole` 用 `name`；id 是 `n_<uuid8>` / `e_<uuid8>` | `FlowNodeRole` 用 **`roleId`**（角色库 id，改名不影响图）；节点/边 id 是 **`n_<n>` / `e_<n>`**（图内唯一，非 uuid） |
| §2.3 | （design §34.3 的 SQL 段落容易被当成权威） | 迁移语句**顺序以本文件 §2.3 为准**：先加 `flow_graph/flow_run`，再删 loop/pipeline 列，最后 `DROP TABLE room_tasks` |
| §3.2 | 标题写「规则表（10 条）」；`branchKey` 唯一性易读成全图唯一 | 实际是**12 条规则**（表里 12 行 / 16 个 issue code：`start-count` … `branch-desc-missing`、`role-invalid`、`dead-end`、`unreachable`、`too-large`、`self-loop`）；`branchKey` 唯一性是**同源**（每个节点内），不同节点可同名 `pass`；默认边 `branchKey` 恒 `'default'` |
| §4.1 / §4.2 | `decide` / `stop` 也先跑 `validateFlowGraph` | 只有 **`start` 要求校验通过**；`decide` / `stop` 只要求图**可解析**（图在运行中变坏仍能推进/收尾，否则只剩死锁） |
| §4.5 | 「命中 key（或 label）」易读成大小写不敏感 / 模糊匹配 | 只有**精确 key → 精确 label** 两级，**无大小写宽容**（`Pass` ≠ `pass`）；未知/空/`'default'` → 默认出口 + 回执 `note`；`branch-unknown` **永不产出** |
| §4.6 | `stop` 时「按当前节点同样处理不保留角色」 | `stop` **只重置 `pending` 角色**：`waiting_branch` 停止时已结算的 `keepSession=false` 角色已在离开节点时重置；未绑定本节点的角色不动；中断失败只播报、不改控制流 |
| §5 | 五段判定（普通组 / 坏图 / 未开始或已结束 / 节点内角色 / 拒绝） | 还有**第六段防御**：图合法但 `run.nodeId` 不在图里 → 放行 + 专用播报（与「坏图」文案区分） |
| §6.1 | team 视图 `hasGraph` + `graph?` | 列表行实际字段：`kind` / `storedKind` / `graphError` / `nodeCount` / `edgeCount` / `usedByRooms` / `memberCount`（**不含 graph**）；`GET /teams/:id` 是唯一带 graph 的读路径；坏图 flow 组读路径 `kind` 降级 `plain` 但保留 `storedKind:'flow'` + `graphError`（修只能 `update {kind:'flow', graph}`） |
| §6.2 | 错误码含 `branch-unknown`、运行态失败抛异常 | 运行态失败走 **`{ok:false, error:{code,summary,hint,state}}` 回执**（不抛）；只有参数姿势错误（未知 action）才抛；`branch-unknown` 在枚举里但永不产出；`decide` 的 `reason` 落 system 播报 |
| §6.3 | 删除 `/rebuild` 等旧路由 | 实际路由：`/teams[/:id|/duplicate]`、`/sessions/:id[/enable|/disable|/messages|/interrupt|/reset-team|/flow-run]`；`/teams/:id` 带完整 graph；flow 组复制走 `POST /teams/duplicate`（立即创建、图深拷贝 + id 重生） |
| §6.4 | `RoomFlowView` 字段表 | 实际另有本轮新增的 **`pauseReason: string \| null`** 与 **`failedNodes: string[]`**；客户端缺字段按 `null` / `[]` 归一（**不整包降级**）；`roles[]` 带 `roleId` |
| §7.1 | 编辑态装载失败「不进入编辑器」 | 装载失败**仍进入**空画布 + 顶部 banner + 保存禁用；**create 保存成功后切 edit**（后续 PUT 同一 id，不重复 POST） |
| §7.3 | 名称 ≤60 / 身份描述 ≤200 当作服务端校验 | 这两条是**客户端**约束（Host 只挡空名）；团队约定 4000 两端同口径 |
| §8.7 | `position` 夹在 `0..4000 / 0..3000` | 夹取口径是「**节点整体不出世界层**」：`x ∈ 0..3832`、`y ∈ 0..2936`（world 4000×3000 减节点 168×64） |
| §8.8 | 重连「两端出现圆点」 | 重连**只拖目标端**（改 `to`、不新增边、不改源）；面板「＋ 添加出口」与拖拽共用同一条 `connectNodes` |
| §8.14 | 「标题不压栈」= 面板输入不落图 | 属性面板草稿在**切换选中 / 所有 mutation 入口 / 保存前** flush 落图并计入 dirty（连续输入仍按 500ms/300ms 合并一条历史） |
| §8.17 | 保存后 `onSaved` + 留在编辑器 | 一致；补充：**create（新建）保存成功后切到 edit**（之后走 PUT 同一 id），仍然留驻编辑器 |
| §9.1 | 当前节点 `◉` 优先于 `visitCounts>1` 的 `↺`；`ended.visits = visitOrder.length` | 轨道优先级：**`ended → ! → 当前卡住态(⏸) → 当前 retrying(↺n) → 回边(↺n) → 当前(◉/✓) → 已访问 ✓ → ○`**；`ended.visits` 由 `visitCounts` 推导（视图不下发 `visitOrder`） |
| §9.2 | 八态都作为持久态；`retrying` 由存储态写入 | `waiting_dispatch` / `done` **不作为持久态**出现（同一事务内被覆盖），两态由客户端视图模型支持并单测；**`retrying` 由引擎派生**（存储态 `running` + `visitCounts[nodeId] > 1`）；`paused` 的 tooltip 用 `flow_run.pauseReason` |
| §9.4 | 轨道「节点数 > 8 时横向滚动」 | 一致（阈值 **>8**）；`flow-ux.md` §5.1 的「超过 12 个」作废 |
| §9.6 | chip `title` = 固定 hint | hover 显示「**显示文案：分支说明**」，说明为空才回落到静态 hint |
| §10 | i18n 键表 | 表外还新增了 `flow.status.*` / `flow.role.status.*` / `groups.*` / `flow.editor.*` 等成套键（表内键均已在位，按实现为准） |
| §11.5 | 类名清单（编辑器 / 状态条两组） | 实现另有 **`.ta-flow-toolbar-status`**（编辑器状态字，避免与状态条 `.ta-flow-status` 冲突）、`.ta-flow-dot` / `.ta-flow-tag` / `.ta-flow-step-*` / `.ta-flow-role*` / `.ta-flow-branches` / `.ta-flow-live` / `.ta-flow-bar-*` / `.ta-flow-folded-btn`；`.ta-memberbar-reset*` 也在 `/* == flow-ui == */` 段内 |
| §12.3 | 删除清单含 `tools-reset.test.ts` | 该文件**未删除**：`teamagents_reset_team` 保留并被重写（去掉 pipeline 分支），测试仍绿 |
| §18.4 | 表格分隔行 `{3,}` 连字符；行短补齐 | 分隔行**每列 ≥1 连字符**（GFM）；**表头列数 ≥ 分隔行列数**（否则按段落），缺的分隔列对齐按 `left`；表头定列数，行短补齐、行多截断 |
| §18.5 | `para` 渲染成 `<div>` | 实际是 **`<p class="ta-md-para">`**；空引用丢弃（不渲染空 `<blockquote>`）、CRLF/裸 CR 归一 `\n`（见 design §35.7） |


## 20. v1.14.2 修订：出口端口竖排（2026-12-11 用户反馈）

> 用户原话：「我希望多个出口端口可以垂直排列显示，这样我可以方便选择节点连接」。

**改了什么**（实现见 `ui/flow-logic.ts` 的 `outletPort*` 与 `ui/flow-canvas.tsx` 的端口渲染）：

| # | 项 | 口径 |
|---|---|---|
| 1 | 端口数量 | 每个出口一枚端口（按 `graph.edges` 顺序），非 `end` 节点末尾再加一枚虚线「＋ 添加出口」端口；`end` 节点零端口 |
| 2 | 排布 | 右边缘竖排，以节点竖直中线对称，间距 `OUTLET_PORT_GAP = 16px`；端口常驻半透明（出口）／悬停显形（添加），悬停与选中时在端口外侧显示分支文案 `label ?? branchKey` |
| 3 | 拖已有出口端口 | **重连该分支**：`connect.fromEdge = 该边 id` → `reconnectEdge()`，只改 `to`、不新增边、不改 `branchKey` |
| 4 | 拖末尾虚线端口 | **新增出口**：`connect.fromEdge = null` → `connectNodes()`，自动命名 + 首条自动默认（同 §8.9） |
| 5 | 边的起笔点 | `edgeGeometry(from, to, anchor)` 支持显式起点；每条边从**自己的端口**出发，不再全部挤在节点右边缘中点 |
| 6 | 悬停文案 | 端口 `title` = `{分支键} → {目标标题}`（`flow.port.outletTitle`）；「添加出口」端口沿用 `flow.node.addOutlet` |
| 7 | 未变的约束 | `canConnect` 五拒绝、同源唯一、默认出口不变式、面板「＋ 添加出口」等价路径、键盘可达路径全部照旧 |

**新增类名**：`.ta-flow-port-label`（出口文案胶囊）；`.ta-flow-anchor[data-port="outlet"|"add"]` 变体用于区分常驻/虚线。

**测试**：`flow-graph-ops.test.ts` 新增 5 例（端口数、对称间距、锚点坐标、出边分组顺序、显式起点几何）；`flow-editor-render.test.ts` 新增 2 例（竖排渲染与分支键顺序、端口的 `edgeId` 交接与编辑器分派）。


## 21. v1.14.3 修订：保存按钮不再因「名称为空」而禁用（2026-12-11 用户反馈）

> 用户原话：「保存无效」+ 截图：新建流程任务组（名称框仍显示占位「未命名流程任务组」）点「保存」毫无反应。

**根因**：M28-5 审查把 §8.3 的「名称空 → 保存禁用」落成了 `disabled`。禁用按钮点下去**没有任何反馈**，
用户无法从界面上得知「要先填名称」——§8.17 要求的正是「名称空 → 聚焦到名称 + 红字『请填写分组名称』」，
而 disabled 让这条反馈路径根本走不到。

**口径（v1.14.3 起）**：

| 状态 | 保存按钮 | 点击行为 |
|---|---|---|
| `phase==='saving'` | 禁用 | — |
| 图损坏（编辑态 `graphError`） | 禁用（`title` 说明） | — |
| 无法落库（`canPersist===false`） | 禁用 | — |
| **名称空** | **可点** | 聚焦名称输入 + 输入框红框 + 行内红字「请填写分组名称」+ 同名 toast；**不**置「校验未通过 · 保存已阻止」状态字（那是图不合法才有的） |
| 图不合法 | 可点 | 校验 banner + 状态字「校验未通过 · 保存已阻止」 |
| 正常 | 可点 | POST/PUT → toast「流程已保存…」+ 留驻编辑器 |

**测试**：`flow-editor-render.test.ts` 的 P2-1 用例改为「名称空**不**禁用保存」，另加一例钉住「聚焦 + toast +
不置 saveBlocked」的源码契约（`flow.editor.nameMissing` 行内红字与 toast 共用同一键）。


## 22. v1.14.4 修订：画布右键菜单（2026-12-11 用户反馈）

> 用户原话：「添加一下右键编辑菜单（删除、复制、粘贴、添加节点，添加节点需要二级菜单）」。

**交互口径**（实现：`ui/flow-canvas.tsx` 的 `FlowContextMenuView` + `ui/flow-editor.tsx` 的 `context*` 处理 + `ui/flow-logic.ts` 的 `copyNodes` / `pasteNodes`）：

| # | 项 | 口径 |
|---|---|---|
| 1 | 打开 | 画布 `contextmenu`：命中节点 → 选中该节点（若已在多选里保留多选）；命中边 → 选中该边；空白 → 不改选区。**连线中右键仍是取消连线**，不开菜单 |
| 2 | 删除 | 节点（含相连边；多选时批量）/ 边；`end`/`start` 无特殊处理，走既有删除语义与确认弹层 |
| 3 | 复制 | 编辑器内剪贴板（不碰系统剪贴板）：`copyNodes(graph, ids)` 只带**两端都在选区内**的边；toast「已复制 N 个节点」 |
| 4 | 粘贴 | `pasteNodes(graph, clipboard, menu.world)`：以右键落点为整组包围盒中心（吸附 8px、整组夹回世界层内），节点/边 **id 重生成**、分支键/说明/默认标记原样，跨出去的连线不恢复；粘贴后选中整组并 toast 份数 |
| 5 | 添加节点 | 二级菜单四类（`FLOW_LIBRARY_TYPES`），落点为右键位置；与节点库点击/拖入、双击空白菜单共用 `addNode`（`start` 唯一、节点 ≤40） |
| 6 | 置灰 | 画布空白：删除/复制置灰；剪贴板空：粘贴置灰（tooltip `flow.menu.pasteEmpty`）；节点满 40：添加节点置灰；已有 `start`：二级菜单「开始」置灰 |
| 7 | 关闭 | `Esc`（优先级：连线 → 菜单 → 加节点菜单 → 清多选 → 清选中）、点画布空白/节点/边、执行任一菜单项 |
| 8 | 定位 | 屏幕坐标（相对画布）；贴边时 `editor.measure()` 收进画布内（画布 `overflow:hidden` 会裁） |
| 9 | 键盘/读屏 | 菜单 `role="menu"` + 每项 `role="menuitem"`、二级菜单 `aria-haspopup="menu"` + `aria-expanded`；`:disabled` 项不可聚焦 |
| 10 | 新类名 | `.ta-flow-menu` `.ta-flow-menu-item` `.ta-flow-menu-sub` `.ta-flow-menu-group` `.ta-flow-menu-sep` `.ta-flow-menu-arrow` `.ta-flow-menu-count`（均在 `/* == flow-ui == */` 段内，只用 token） |

**新增 i18n 键**：`flow.menu.label` / `delete` / `copy` / `paste` / `add` / `copied` / `pasted` / `pasteEmpty`。

**测试**：`flow-graph-ops.test.ts` +5 例（复制只带内部边、深拷贝、粘贴 id 重生成与相对位移、三种拒绝码、越界整组回推）；`flow-editor-render.test.ts` +4 例（四项与二级菜单、开始置灰、空白/剪贴板/满员置灰、多选份数徽标与容器接线）。


## 23. v1.14.5 修订：开始节点恰 1 条出口（2026-12-11 用户反馈）

> 用户原话：「开始节点只有一个出口，不应该允许动态添加，只有分支节点可以动态添加，其它的不能够动态添加出口节点，如果原来设计是允许，修改设计文档」。

**原设计**（§34.4 脚注）曾按「`start` 至少一条、可多条分支」实现（§2.2 的 I3 只约束「非 end 节点 ≥1 条」）。**本次改设计**：

| # | 项 | 新口径 |
|---|---|---|
| 1 | `start` 出口数 | **恰 1 条**（`start-outlet`：>1 即不合法；0 条仍由 `no-outlet` 报） |
| 2 | 谁能动态加出口 | **只有分支节点**（`agent` / `decision`）；`start` 在已有出口时**不渲染「＋ 添加出口」端口**，`end` 恒无出口 |
| 3 | 画布端口 | `outletPortCount`：`end` → 出口数 0；`start` → `出口数 + (出口数 === 0 ? 1 : 0)`（还没连时才给那唯一一枚）；`agent`/`decision` → `出口数 + 1` |
| 4 | 连线的 `canConnect` | 新增第 4 条拒绝 `start-outlet`（顺序：self-loop → end-source → start-target → **start-outlet** → duplicate-branch → too-large） |
| 5 | 校验 | 新增 issue code **`start-outlet`**（Host `validateFlowGraph` 与 Client `validateGraph` 同序同文案）：summary「开始节点只能有 1 条出口（当前 N 条）」/ hint「删掉多余的连线；要按分支走，请把分支挂到 Agent / 判断节点上」 |
| 6 | 面板 | 节点面板对 `start` 本来就只读列出出口（无「添加出口」入口）；只读提示改为「开始节点只读：恰好 1 条出口（多出口请挂在 Agent / 判断节点上）」 |
| 7 | 兼容 | 已存在于库里的「多出口 start」流程图在保存/校验时报 `start-outlet`，按 hint 删掉多余连线即可；不需要迁移（图是 JSON 快照，运行时 `start` 只走默认边） |

**测试**：`flow-validation` +1（3.5 start-outlet）、`flow-validation-parity` +1 fixture、`flow-graph-ops` 补 canConnect/端口数断言、`flow-editor-render` +1（有出口的 start 无「添加出口」端口）、`host-routes` 的 flow 建组夹具改为「分支挂在 Agent 上」。

## 24. v1.14.6 修订：属性面板控件重叠（2026-12-11 用户反馈）

> 用户现象（截图）：流程编辑器右侧属性面板里，「类型」的「改类型」按钮压住标签、「角色」的「＋ 添加角色」压住角色行、「出口」的「＋ 添加出口」压住出口行，三处控件叠在一起。

**根因**：类名撞车。v1.14.2 的面板内联下拉是 `<details class="ta-flow-menu">`（普通流内、靠 `display:inline-block` 排版）；v1.14.4 加右键菜单时把浮层根节点也写成 `.ta-flow-menu`，并给了 `position:absolute`。后写的 `.ta-flow-menu{display:inline-block}` 只覆盖了 display，**没有覆盖 position**，于是面板里三个 `<details>` 全部绝对定位到同一处，视觉上就是重叠。

**口径**：

| # | 项 | 新口径 |
|---|---|---|
| 1 | 画布浮层 | 右键菜单根节点与子项改用 `.ta-flow-context` / `-item` / `-count` / `-sep` / `-group` / `-arrow` / `-sub`，绝对定位只属于这一族 |
| 2 | 面板下拉 | 保留 `.ta-flow-menu`（`details`）/ `-list` / `-item` / `-empty`；`.ta-flow-menu` 只有 `display:inline-block`，**不得出现 position** |
| 3 | 护栏 | `flow-style-guard` +3：`.ta-flow-context` 根规则必须 `position:absolute`；所有 `.ta-flow-menu*` 规则不得 `position:absolute`；`flow-canvas.tsx` 与 `flow-inspector.tsx` 各用各的类名（源码断言，防再次撞车） |
| 4 | 测试 | `flow-editor-render` 里右键菜单的类名断言 `ta-flow-menu-sub` / `ta-flow-menu-count` → `ta-flow-context-*` |

**测试**：`flow-style-guard` +3、`flow-editor-render` 类名断言 4 处更新；typecheck / 全量 vitest / check:plugin 均通过。

## 25. v1.14.7 修订：Agent 节点也恰 1 条出口（2026-12-11 用户反馈）

> 用户原话：「Agent节点不要扩展出口，只用一个默认的就可以了，只有分支节点才可以扩展」。

**原设计**（§34.4-3，v1.14.5 修订后）是「`start` 恰 1 条，多出口属 `agent` / `decision`」。**本次收紧**：`agent` 也只走一条默认出口，**多出口只属判断节点**。

| # | 项 | 新口径 |
|---|---|---|
| 1 | 出口数 | `start` 恰 1、`agent` 恰 1（>1 不合法）、`decision` ≥1 可多、`end` 0；默认边规则不变（§34.4-4） |
| 2 | 校验 | 新增 issue code **`agent-outlet`**（紧随 `start-outlet`，Host `validateFlowGraph` 与 Client `validateGraph` 同序同文案）：summary「Agent 节点只能有 1 条出口（当前 N 条）」/ hint「删掉多余的连线；要按条件走分支，请在它后面加一个判断节点，由判断节点分叉」 |
| 3 | 连线的 `canConnect` | 新增拒绝 `agent-outlet`（顺序：self-loop → end-source → start-target → start-outlet → **agent-outlet** → duplicate-branch → too-large） |
| 4 | 画布端口 | `outletPortCount`：`decision` → 出口数 + 1（末尾「＋」）；`start` / `agent` → 出口数，**仅在 0 出口时给 1 枚端口**用于连第一条；`end` → 0 |
| 5 | 面板 | 只有 `decision` 显示「＋ 添加出口」；`agent` 的出口区改为只读提示「Agent 节点只走 1 条默认出口；要按条件分叉，请在它后面加一个判断节点」 |
| 6 | 运行时 | 引擎不用改：单出口节点本来就在完成时自动沿唯一出边前进（`completeNode` 的 `edges.length === 1` 分支）；多出口 agent 图属于坏图，房间会按坏图暂停 |
| 7 | 兼容 | 存量的「Agent 多出口」图在保存/校验时报 `agent-outlet`，按 hint 删掉多余连线（需要分叉就补一个判断节点）即可，不做数据迁移 |

**测试**：`flow-validation` 补 `agent-outlet` 用例、`flow-validation-parity` 补 fixture（同序同文案）、`flow-graph-ops` 补 canConnect / `outletPortCount` 断言、`flow-editor-render` 补「agent 面板无添加出口、decision 有」。
## 26. v1.14.8 修复：DSH 0.3.0 的 synced-config Proxy 被当成依赖注入（2026-12-14 用户反馈）

> 用户原话：「dsh 更新到最新版后，teamAgent插件启动失败……`TypeError: Cannot read properties of undefined (reading 'enabled')`」（插件页卡片：本页面的插件未能完成同步；服务端的启用状态保持不变）。

**根因**：DSH 0.3.0（`@deepseek-ai/dsh-client-modules`）给每个 client 插件的 `apply(ctx, config)` 下发的不再是 `{}` / `undefined`，而是 **synced-config Proxy**（`src/client/synced-config.ts` 的 `SyncedConfigActivation.config`）：

```js
this.config = new Proxy({}, {
  get: (_target, property) => typeof property === 'string' ? this.ref(property) : undefined, // ← 任意字符串键都返回一个 ref
  ...
})
```

即**任意字符串属性都返回 `SyncedConfigReference`（`{get, getSnapshot, subscribe}`），永远不是 undefined**。v1.14.7 的测试注入写法 `const tracker = deps?.tracker ?? createRoomTracker(...)` 于是命中 `deps.tracker` = 一个 ref（truthy）→ `ref.getSnapshot()` 返回该字段的配置值（本插件没有 Config，故 `undefined`）→ `undefined.enabled` → TypeError；`ClientEntries.reconcile()` 把它记成**该条目**的同步失败，卡片显示这条 TypeError。

**为什么只有 teamagents**：仓库里其余四个插件（aiworkflow / handoff / kinemesh / stock-push）的 client 入口都是 `apply(ctx)`，不读第二参 —— 与用户观察「只有 teamagents 报错」一致。

**定位手段**：把 `client.js` 的 factory / apply 各包一层 try/catch，把 `Error.stack` 塞进抛出的 Error（卡片文案就是 `String(error)`），栈直接指到 `syncRoomSurfaces` 的 `tracker.getSnapshot().enabled`（`client.tsx:135`）。

| # | 项 | 新口径 |
|---|---|---|
| 1 | 入口签名 | `apply(ctx, _config?)`：**只忽略**第二参，不得从 config 读任何字段（含「可选依赖注入」） |
| 2 | 测试注入 | 新增出口 `applyWithDeps(ctx, deps?)` + `ApplyDeps` 接口；`tests/teamagents/client-registration.test.ts` 改走它 |
| 3 | 回归测试 | 新增用例：第二参用与 DSH 同形的 Proxy（任意字符串键返回 ref）调 `apply`，断言不抛错、常驻四面照常注册、会话捕获条目里的 tracker 是真实 tracker（`getSnapshot().enabled === false`），且 enabled 翻转后页签 / @按钮照常注册 |
| 4 | 护栏 | 生产路径不再出现 `deps?.`；将来若要读插件配置，必须声明 `Config` schema 走 cordis 配置通道，不许再从 `apply` 第二参旁路 |

**测试**：`client-registration` +1（Proxy 回归），typecheck / 全量 vitest / check:plugin / check:docs 均通过。
## 27. v1.14.9 修复：v0.3.0 桌面壳（`dsh-app://`）下 REST 基址必须同源（2026-12-14 用户反馈）

> 现象：1.14.8 修好同步后，配置页报「连不上 TeamAgents 路由，请确认 DSH 正在运行。」（`TaHttpError(0)`）。

**根因**：DSH 0.3.0 桌面壳把应用文档从 `http://127.0.0.1:<port>/` 换成了自定义协议 **`dsh-app://app/`**（`protocol.registerSchemesAsPrivileged([{scheme:'dsh-app', privileges:{standard,secure,supportFetchAPI,corsEnabled,stream,codeCache}}])`）。桌面主进程的协议处理器只服务 `/`、`/index.html`、`/assets/*`、`/favicon.svg`、`/manifest.webmanifest`，**其余路径一律转发给 Host 并补 `cookie: <hostCookie>`**，同时剥掉 `origin` / `sec-fetch-site`：

```js
protocol.handle('dsh-app', (request) => {
  ...
  if (url.hostname === 'app') {
    if (静态路径) return serveWebDocument(...)
    return forwardWebRequest(request, hostUrl, hostCookie) // ← /teamagents/* 走这里
  }
})
```

而 `ta-fetch.ts:resolveEndpoint` 沿用的是 v0.2.x 口径「非 http(s) 就借 `__DSH_TRANSPORT__.streamBaseUrl` 拼绝对源」。0.2.x 的桌面页是 `file://`，那样写是对的；0.3.0 页面变成 `dsh-app://app/` 后，拼出来的 `http://127.0.0.1:<port>/teamagents/…` 是**跨源直连**：Host 的 Origin 判定返回 403 且不带 ACAO → 浏览器按 CORS 失败抛 TypeError → 面板落 `status 0`（连不上）。实测：无 cookie 直连 `GET /teamagents/presets` = 401；带 `Origin: dsh-app://app` 直连 = 403。

| # | 项 | 新口径 |
|---|---|---|
| 1 | 基址解析 | `resolveEndpoint` 改为**同源优先**：`protocol !== 'file:'`（http / https / dsh-app / 无 location）→ `new URL(relative, document.baseURI)`；只有 `file:` 老壳才读 transport（ws/wss → http/https 的分支原样保留） |
| 2 | 为什么同源就对 | `dsh-app://app/teamagents/*` 命中协议处理器的转发分支：Host 收到的是带 host cookie 的请求，且 `origin` 被剥掉 → 不会被自己的 Origin 判定挡下 |
| 3 | 回归测试 | `client-fetch` 新增 dsh-app 用例：`protocol: 'dsh-app:'` + `baseURI: 'dsh-app://app/'` + 有 transport 时，`resolveEndpoint('/teamagents/roles')` 与 `taUrl('/roles')` 都必须等于 `dsh-app://app/teamagents/roles`（不是 `http://127.0.0.1:…`） |
| 4 | 影响面 | 组件侧不动：所有 REST 都经 `taJson → taUrl → resolveEndpoint`。kinemesh / stock-push / aiworkflow 的 `endpoint.ts` 仍是旧三协议分支，同一坑待同步修（本轮只改 teamagents） |

**测试**：`client-fetch` +1；typecheck / 全量 vitest / check:plugin / check:docs 均通过。
## v1.15.0 流程结构编辑接口与 AI 说明书（§37 / §38，D91–D92，已实施）

| # | 改动 | 落点 |
|---|---|---|
| 1 | 布局复用画布既有 `ui/flow-logic.ts:autoLayout`（BFS 最短层、回边不推层、确定性），只在结构变更时重排 | 无新增文件 |
| 2 | 纯变换：add/update/remove node、add/update/remove edge，拒绝一律 `FlowOpReject(summary,hint)` | `src/flow-ops.ts` |
| 3 | 工具：`teamagents_flow`（10 个 action）——读图 → 变换 → `updateTeam` 整图写回（同一套 12 条校验，零新写路径） | `src/flow-tools.ts`、`src/host.ts` |
| 4 | 说明书：七章数据随 `index.js` 内联 + `teamagents_guide`（list/get，`section` 关键字过滤） | `src/guide-data.ts`、`src/guide-tools.ts` |
| 5 | 防漂移：导出 `FLOW_ACTIONS` / `FLOW_ISSUE_CODES`，测试双向断言（代码新增而说明书漏写即挂） | `src/flow-tools.ts`、`src/validation.ts`、`tests/teamagents/guide.test.ts` |
| 6 | 测试：ops 15、工具 9、说明书 10；`host-routes` 工具清单与可见性矩阵补两件新工具；布局沿用既有 `flow-layout.test.ts` | `tests/teamagents/{flow-ops,flow-graph-tools,guide,host-routes}.test.ts` |

**关键语义**：op 的产出始终合法（拼接插删、默认出口原子转移、多出口非默认边必须带说明）；id 与坐标归 Host（`n_`/`e_` + 8hex，单调不复用）；`create` 不传图（`start→end` 种子）；`validate` 零写入；画布整图 PUT 与 op 序列 parity（存储字节相同）。

**测试**：typecheck / 全量 vitest 2454 / check:plugin / check:docs 均通过。

## v1.15.2 配置入口按钮（§39 / D93，已实施）

| # | 改动 | 落点 |
|---|---|---|
| 1 | 纯逻辑：快照 → 提示词（四步做法 + 以 list 为准）；建会话适配器（uiWorkspace.startSession） | `src/ui/config-session.ts` |
| 2 | 配置页页头「新建配置会话」按钮 + 3 秒内联提示（不支持时复制兜底） | `src/ui/config-page.tsx`、`src/ui/i18n.ts` |
| 3 | Client 入口把 ctx 注入 sessionApi（createConfigSessionApi(() => ctx)） | `src/client.tsx` |
| 4 | 测试 5：提示词内容/空流程组、start 参数（cordis/replace/undefined workspace）、四种降级、prompt() 与 start 同源 | `tests/teamagents/config-session.test.ts` |

**依赖事实**：`@deepseek-ai/dsh-client-ui-workspace` 的 `UiWorkspaceService`（服务名 `uiWorkspace`）提供 `startSession(workspaceId, { agentPreset, prompt, whenDraftExists })`：建空白会话 → 导航 → `conversation.input.requestDraftInitialization` 预填草稿；`cordis` = UI 里的「创造模式」。

**测试**：typecheck / 全量 vitest / check:plugin / check:docs 通过。

## v1.15.3 流程组 Lead 编排协议注入（§40 / D94，已实施）

| # | 改动 | 落点 |
|---|---|---|
| 1 | 静态章程：流程任务组（`flow` 参数非空）用「流程任务组 · 编排协议」替代通用派发协议——收到执行任务先 `teamagents_flow_run({action:'start', task})`、运行中不自己实现/不用 subagent 或 dispatch 绕过；普通组逐字不变 | `src/charter.ts:renderLeadCharter` |
| 2 | 新增 `renderLeadFlowSection`：未开始 / 当前节点 / 等待分支出口 / 已结束 / 坏图的下一步文案 | `src/charter.ts` |
| 3 | 新动态段 `teamagents:lead-flow`（`order=TEAM_POLICY+1`，仅 `flowGraph` 非空的房间）：`text` 为 provider，每次装配读 `flowSnapshot` + `flowPosition`，流程 start/节点推进后无需重挂 | `src/lead-scope.ts` |
| 4 | `loadLeadRoom` 带 `flowGraph` 供挂载判断；DB 读失败返回兜底提示，绝不抛错 | `src/rooms.ts`、`src/lead-scope.ts` |
| 5 | 说明书 `teams-flow` 补「流程由 Lead（主 Agent）用 flow_run start 启动」 | `src/guide-data.ts` |
| 6 | 测试 3：静态流程协议（替代通用派发 + 不含「自己答还是派成员」）；动态 provider 走过 未开始 → 执行中 → 等待分支 → 已结束；坏图提示；既有普通组字符串级守门不改 | `tests/teamagents/lead-flow-prompt.test.ts` |

**根因**：2026-12-15 `session-129c5377…` 的房间流程从未 start（`flow_run=''`、8 成员全 `not_started`），主 Agent（Lead）以章程结尾「派发协议是引导不是约束」为据决定自己读仓库实现。修复只改注入面：静态编排协议 + 动态运行态段（§40）。

## v1.15.4 节点轨道：已执行状态与执行次数（§41 / D95，已实施）

| # | 改动 | 落点 |
|---|---|---|
| 1 | 视图契约加可选 `startNodeId`（Host flowSnapshot 填图里 start 节点 id） | `src/flow.ts` |
| 2 | 开始节点：`startedAt !== null` 且是 start 时轨道显示 `✓`（引擎不进入 start、visitCounts 无它；旧快照缺字段仍 ○） | `src/ui/flow-status.ts:trackOf` |
| 3 | 已执行节点统一 `✓`：非当前节点访问 >1 不再画 `↺`（`↺` 只留给当前节点第二圈重跑） | `src/ui/flow-status.ts` |
| 4 | 执行次数：`visitCounts > 1` 在所有状态都显示 `×N`（✓ / ⏸ / ! / ended / 当前重试），tooltip 同步 | `src/ui/flow-status.ts`、`src/ui/flow-status-bar.tsx` |
| 5 | 测试更新与新增：开始节点 ✓、✓×N、各状态保留次数、旧快照缺字段不变；flow-engine 断言 startNodeId | `tests/teamagents/flow-status-render.test.ts`、`flow-engine.test.ts` |

**范围**：纯展示层（状态条），不改流程引擎、`flow_run` 存储、`ended.visits` 计数口径；`npm run check` 四门通过。

## v1.15.5 节点轨道：结束态失败标记与 startNodeId 客户端透传（§42 / D96，已实施）

| # | 改动 | 落点 |
|---|---|---|
| 1 | 客户端 `parseRoomFlowView` 透传可选 `startNodeId`（缺失/非字符串 → null）；修复 v1.15.4 只在 Host `flowSnapshot` 加字段、客户端解析器按白名单重建对象时丢字段，导致流程启动后「开始」仍是 ○ | `src/ui/room-logic.ts` |
| 2 | 轨道推导把 `failedNodes` 的 `!` 提到 `ended` 分支之前：手动停止/结束后失败节点不再被 `✓` 覆盖 | `src/ui/flow-status.ts` |
| 3 | 回归测试：解析器透传 startNodeId；已结束 + failedNodes 显示 `!` | `tests/teamagents/room-logic.test.ts`、`flow-status-render.test.ts` |

**根因**：2026-12-15 v1.15.4 的 Host 视图已有 `startNodeId`，但 Client 的 `parseRoomFlowView` 未透传（测试直接喂视图对象，绕过了真实解析路径）；同时 `trackOf` 的 ended 分支优先于 failed 分支。用户截图（已结束 + ② 开发失败）暴露两处。**范围**：纯展示层，不改流程引擎/存储；`npm run check` 四门通过。

## v1.16.0 流程失败暂停、配置预检与并发上限（§43 / D97–D99，已实施）

> 依据：`flow-optimization-dev-plan.md`（v1.16.0 = W1 + W2 + W3），基线 v1.15.5。
> **口径变更**：本版取代 §4.3-4 / §4.4「派发失败计入 failed、不阻塞推进」与 §17 风险 2 的旧口径——
> 成员失败现在会使节点暂停并等待 `flow_run retry`；历史段落保留作 v1.14 设计记录。

| # | 改动 | 落点 |
|---|---|---|
| 1 | `FlowRun` 可选字段 `queued` / `pauseKind` / `failures`（纯 JSON、无迁移）；旧 run 缺省读成 `[] / null / []` | `src/flow.ts` |
| 2 | 失败结算只进 `failed`（不进 `settled`）；pending 空且有失败 → `paused(member-failure|lost-members)` + `pauseReason`（角色名+错误摘要）+ system 播报；结构暂停 `pauseKind=graph`；修复 `fireDispatches` 错误文本进入 failures | `src/flow.ts`、`src/host.ts` |
| 3 | 新 `retryFlow` + `teamagents_flow_run({action:'retry'})` + REST `/flow-run` retry；只重派当前节点未成功角色，不新建 run/不增加 `visitCounts`，清失败详情与当前节点 `failedNodes`；`FlowErrorCode` 增 `retry-unavailable` | `src/flow.ts`、`src/tools.ts`、`src/host.ts` |
| 4 | 对账：pending 中 ended/失联（含本次 running→idle）按 `onMemberSettled(ok=false, kind='lost')` 处理；结果保留 `settledFlowMembers`（恒 0）+ 新增 `failedFlowMembers`，notice 明确可 retry | `src/reconcile.ts`、`src/tools.ts` |
| 5 | preset/快照预检：新只读 `roomConfigWarnings`（名册 preset vs 角色库、流程快照 vs 团队图、host 暴露清单时校验 preset 存在/可部署）；`flow_run start/status/retry` 与 REST `flow-run`/enable 响应带可选 `warnings`，不自动改快照 | `src/flow-advice.ts`（新）、`src/tools.ts`、`src/host.ts` |
| 6 | Lead 章程硬规则（故障/配置错误停止报告、不改共享配置）+ 动态运行态按 `retryable` 区分 retry 与 stop→start；guide `teams-flow`/`flow-ops`/`troubleshooting` 补快照/retry/并发说明 | `src/charter.ts`、`src/lead-scope.ts`、`src/guide-data.ts` |
| 7 | `FlowNode.maxParallel?`（1..20 整数，缺省 2）：形状层 + `readFlowGraphObject` 精确三段式 + Host/Client 校验镜像（新 `max-parallel-invalid`，parity 覆盖）+ `teamagents_flow` 透传/digest；引擎 `queued` 按声明顺序补位，失败后不补位，retry 重排 failed+queued，stop 清空 | `src/db.ts`、`src/validation.ts`、`src/flow-ops.ts`、`src/flow-tools.ts`、`src/flow.ts`、`src/ui/flow-logic.ts` |

**测试**：新增/调整 `flow-engine`（失败暂停/retry/队列/失败原因/旧 run）、`flow-tools`（五 action、retry、warnings、对账失败暂停）、`reconcile-tool` / `reconcile`（failedFlowMembers）、`flow-ops` / `flow-graph-tools`（maxParallel）、`flow-validation` / parity（max-parallel-invalid）、`lead-flow-prompt`（失败暂停动态提示与章程硬规则）；全量 `npm run check` 四门通过。
