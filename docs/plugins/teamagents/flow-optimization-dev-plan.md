# TeamAgents 流程优化开发文档（v1.16+）

> 依据：2026-12-16 对真实运行 `session-d7b9ba88-7c2c-4e37-a8ab-1c3e6a0a55cc`（Synaptex 开发循环工作流）的复盘，
> 以及《TeamAgents 流程优化方案》。
> 基线：**v1.15.5**（已含节点轨道解析补齐与结束态失败标记修复）。
> 范围：`plugins/teamagents/`、`tests/teamagents/`、`docs/plugins/teamagents/`；不改 `shared/`、其它插件或 DSH 宿主。
> 状态：**v1.16.0（W1 + W2 + W3）已实施并发布**（2026-12-17）；v1.17.0（W4 + W5）与 v1.18.0（W6 + W7）待实施。
> 实施结论见 `design.md` §43 / D97–D99 与 `flow-dev-plan.md` 的 v1.16.0 节。

---

## 0. 为什么要做

### 0.1 真实运行暴露的问题

| 观察（2026-12-16） | 根因 | 对应工作项 |
|---|---|---|
| 成员两轮都明说「派单未附目标原文」；第一轮任务规划把 T8 写成「文档整理/提交」，与用户明确的「不 commit」冲突 | `flow_run.task` 只注入 Lead 的流程运行态；成员只拿到节点 prompt，拿不到本轮目标和 Lead 裁决 | W4 |
| 开发节点 5 个角色同批启动：方案评审早于方案产出、代码审查/测试在开发前开始并轮询等待；开发按迟到的 plan 重写；第二轮 5 角色同时触发 429，全部失败 | 节点内角色没有阶段/依赖原语；派发无并发上限；失败被当作普通结算，节点会继续推进 | W3、W6 |
| `n_evidence` 节点进入后约 1 秒失败并被跳过，流程直接进入 `n_cleanup`；只有 `failedNodes:["n_evidence"]`，没有错误原因 | `代码阅读` 角色 `agentPreset=role-doc-reader` 在当前环境不存在；派发失败被 `settleFailed` 记成失败结算，pending 清空就完成节点并推进 | W2 |
| 重启后对账纠正 3 名失联成员，`settledFlowMembers=0`；`flow_run.pending` 仍卡着 3 个角色，只能由 Lead 流程外重派 | 对账把成员从 running 收口为 idle，但 `settleFlowPending` 只结算 `ended` 的 pending 成员 | W1 |
| Lead 用 `teamagents_mention` 通知 5 个运行中角色，5 次全部失败；`teamagents_dispatch` 对 running 成员报错；`teamagents_post` 只进群、成员看不到；原生 `send_message` 可用但章程未说明，直到第二轮由成员主动发消息才走通 | Lead→运行中成员没有正式的 TeamAgents 通道；工具角色边界依赖已失效的宿主 `when` 条件，错误文案也按错误角色生成 | W5 |
| 成员调用 `teamagents_roster`/`teamagents_room_context` 报「未开启 TeamAgents 群聊，先在该会话开启」；Lead 调用 mention 报「若你刚被拉起，稍等本轮结束再试」 | DSH 0.3 的 `ctx.tools.register(def,{when})` 第二参不生效，全部 TeamAgents 工具对 Lead/成员都可见；执行入口没有角色判定 | W5 |
| 成员 prompt 中节点提示词出现两次（「流程位置 · 本步提示词」与「Lead 派发的任务」）；「团队约定的临时目录」与「本会话临时目录」冲突，规划者花了多步权衡并把 tasks.md 复制两份 | 流程位置段重复注入节点 prompt；交接目录只有成员章程里的会话目录是绝对路径，团队约定无人解析 | W4、W7 |
| 用户为两次持久配置修改各点了一次「允许一次」：清空 `代码阅读` 的 agentPreset、修改 `n_cleanup` 节点提示词 | Lead 在修自己的流程故障；但已开房间使用开房快照，两项修改都没有改变该房间（见 §0.2） | W2、W4 |

最终交付是 Lead 在 flow 外单线派发「代码开发 → 文档整理」完成的；flow_run 停在 `n_dev`（手动停止），`n_check`/`n_conclusion` 从未执行。这不是需求实现失败，而是流程编排失败，也是本开发案的必要性所在。

### 0.2 两次审批与持久配置修改的结论

这两次审批不是 Lead 想篡改 TeamAgents，而是它在修自己编排时遇到的流程故障，已写入最终复盘：

- **修改角色 agentPreset 的动机**（seq 226）：取证节点为什么被跳过？角色 `agentPreset = role-doc-reader` 可能不存在，所以立刻失败。把 `代码阅读` 的 agentPreset 清空可让它继承 Lead 的组合，从而修复节点激活。它意识到该角色被多个团队共用、这是仓库外的环境维护，但判断为了走完文档流程是必要的。
- **修改 n_cleanup 节点提示词的动机**（seq 226/233）：清理节点的提示词和角色全局说明都要求提交，但用户明确说「不 commit」。它决定改这个流程组的 `n_cleanup` 提示词，加入不提交、文档、冒烟、清理和待提交清单；它知道这是配置修改，但认为这是自己的团队组且可用 `teamagents_flow`。
- **触发点**（seq 198）：代码审查刚给出「必须修改」，流程却因 `n_evidence` 失败自动推进到「文档整理与提交」。文档节点会在修复前清理/提交、可能删过程文档，也会违反用户「不 commit」，所以 Lead 先 `flow_run stop`，再考虑修角色/流程图配置。
- **自动审查的行为正确**：它看不到「Lead 在修流程」的完整背景，只能看到「修改共享角色/流程持久配置」且没有明确授权，所以拒绝并转人工确认；两次「允许一次」补上授权。
- **实际效果有限**：已开房间的 `rooms.flow_graph` 与 `room_members.snapshot` 都是开房时固化的。实测该房间的 `n_cleanup` 提示词仍是修改前的版本、名册快照的 `agentPreset` 仍是 `role-doc-reader`；因此这两项修改没有作用于该房间后续 flow（后续也没有再跑 flow 到这些节点）。这更说明：**根治不是让 Agent 更熟练地改共享配置，而是补齐每轮约束传递、失败暂停/重试与快照校验。**

### 0.3 目标与验收总纲

目标：

1. **故障可恢复**：重启、角色派发失败、成员执行失败时，节点不静默跳过，流程暂停并给出可读原因；一次 `flow_run retry` 能只重派失败/未完成的角色并继续，不新建 run、不增加 `visitCounts`。
2. **信息完整**：节点成员首次 prompt 带本轮 `brief` 与 Lead `notes`；Lead 可在节点运行中通知成员；误调 TeamAgents 工具得到准确的三段式提示。
3. **顺序与并发可控**：节点内可按阶段串行，阶段内支持并发上限；同一节点 5 个角色不再同时打爆 429。
4. **兼容**：普通任务组不变；旧 `flow_run`、旧 `FlowNode`、旧 Host 快照无迁移即可读取；无 SQLite schema 变更（全部是 JSON 可选字段）。

验收总则：

- 上述真实故障场景都能在测试中复现，并满足：无静默跳过、原因可见、可 retry；旧快照不崩；
- 每个版本 `npm run check` 四门通过；新客户端字段必须经过 `parseRoomFlowView` 测试（v1.15.5 的教训：只在 Host 加 `startNodeId`、客户端解析器漏传，导致 UI 不显示）；
- 实施完成后把最终决策回写 `design.md` 的新 D 编号与 `flow-dev-plan.md` 的版本节，更新 README / flow-ux / guide 数据并走仓库发布流程。

明确不做：

- 不改普通任务组的派发协议、成员栏和普通房间行为；
- 不修改 DSH 宿主 `when` 机制；插件自己在执行入口做运行时角色校验；
- 不做跨进程后台队列、自动 daemon 或外部调度器；
- v1.16 不做 provider 429 的自动重试退避（先暂停+人工 retry，自动退避留待后续评估）。

---

## 1. 工作项与版本拆分

| 编号 | 优先级 | 工作项 | 目标版本 | 一句话范围 |
|---|---|---|---|---|
| W1 | P0 | 失败暂停 + retry + 重启对账恢复 | v1.16.0 | 失败不再自动推进；对账把失联标注为失败并暂停；新增 `flow_run retry` |
| W2 | P0 | 失败原因可见 + 角色/快照预检 + 配置护栏 | v1.16.0 | 派发错误进入失败详情与 `pauseReason`；角色 preset/房间快照可诊断；不自动改共享配置 |
| W3 | P0 | 节点并发上限与派发队列 | v1.16.0 | `maxParallel`（默认 2）+ `queued`；失败后不再派发队列；429 走失败暂停/retry |
| W4 | P1 | 本轮 `brief` + Lead `notes` 注入 | v1.17.0 | 新 `start.brief`、`flow_run note`；成员 prompt 含目标和裁决；去掉重复节点 prompt |
| W5 | P1 | Lead→成员通知 + 运行时工具角色校验 | v1.17.0 | `teamagents_notify`；准确区分 Lead/成员/未开房的错误文案；原生 send_message 文档化 |
| W6 | P1 | 节点内角色阶段（可选） | v1.18.0 | `roles[].stage` + 阶段调度；解决 plan→dev→review/test 的依赖倒置 |
| W7 | P2 | 交接目录、UI 与配置治理 | v1.18.0 之后 | 统一 handoff 目录；失败原因/重试 UI；快照差异提示；文档/模板 |

---

## 2. 数据与契约增补

### 2.1 `FlowRun`（存于 `rooms.flow_run` JSON；全部可选、旧 run 缺省）

```ts
interface FlowRunAdditions {
  /** 本轮完整目标（flow_run start 的 brief；≤8000 字符；缺省回退 task） */
  brief?: string;
  /** Lead 在 run 期间追加的裁决（按时间顺序；单条 ≤2000，累计 text ≤8000） */
  notes?: Array<{ text: string; ts: string }>;
  /** 当前阶段还没派发的角色（stage 内按 maxParallel 排队） */
  queued?: string[];
  /** 当前阶段值（W6；缺省 0；仅在同一节点内变化，不增加 visitCounts） */
  stage?: number;
  /** 暂停原因分类；retry 只接受 member-failure / lost-members。旧 run 缺失 → null */
  pauseKind?: 'member-failure' | 'lost-members' | 'graph' | null;
  /** 本次运行中的失败详情（内部用；用于生成 pauseReason、重试判断） */
  failures?: Array<{
    nodeId: string;
    roleId: string;
    roleName: string;
    kind: 'dispatch' | 'member' | 'lost';
    message: string;
    ts: string;
  }>;
}
```

**语义约定（W1/W3 共同遵守）：**

- `pending` 从现在起只表示**已派发且尚未结算**的角色；未派发的角色放 `queued`（同属当前阶段的角色集合）。旧 run 没有 `queued` 时，`pending` 视为全部已派发，不重新派发。
- `settled` 只记录**成功结算**的角色；失败角色进 `failed`，不再同时进 `settled`。`failedNodes` 仍跨节点保留历史失败节点 id。
- 节点完成条件：`pending` 空且 `queued` 空且 `failed` 空；若 `pending` 空但 `failed` 非空或 `queued` 中还有角色，**不完成节点**，转为失败暂停（见 W1）。
- `retry` 不增加 `visitCounts`、不改变 `visitOrder`；只重派当前节点内失败/未完成的角色；成功后从 `failedNodes` 去掉当前节点 id（其他节点的历史失败保留）。
- 所有新字段只做 JSON 增补，不改 SQLite 表；解析时缺省如下：`brief=''`、`notes=[]`、`queued=[]`、`stage=0`、`pauseKind=null`、`failures=[]`。
- 只读视图 `RoomFlowView` **不新增失败明细字段**；暂停原因通过现有 `pauseReason` 展示，失败节点通过现有 `failedNodes` 展示。将来若 UI 要逐角色详情，必须同时更新 `parseRoomFlowView` 与客户端测试。

### 2.2 `FlowNode` / 角色绑定（`teams.graph`、`rooms.flow_graph` 快照）

```ts
interface FlowNodeRoleAdditions {
  /** W6：阶段值，非负整数；缺省 0；同节点按值升序分阶段，阶段内并行 */
  stage?: number;
}
interface FlowNodeAdditions {
  /** W3：同阶段最多同时派发的角色数；缺省 2；范围 1..20 */
  maxParallel?: number;
}
```

- 新增字段只增不改；校验器要拒绝非法类型/范围并给三段式。`teamagents_flow` 的节点编辑接口与画布编辑器要在 W6 时支持 `stage`（W3 只要求引擎读 `maxParallel`，编辑器可后补）。
- **快照事实**：`rooms.flow_graph` 与 `room_members.snapshot`（名册）是开房时固化（D3）。新字段对已开房间不生效，需要新开房间（或在 W7 增加显式的“快照刷新/差异”能力）。文档和 `flow_run` 输出应提示这一点。

### 2.3 工具面

- `teamagents_flow_run` 增加 `action: 'retry'`（W1）、`action: 'note'`（W4）；`start` 增加可选 `brief`（W4）与可选 `handoffDir`（W7）。
- 新增 `teamagents_notify`（W5，见该节）。
- `FlowErrorCode` 增加 `retry-unavailable`（W1）；`FLOW_ACTIONS`、guide-data `flow-ops`、工具 schema、单元测试和“说明书枚举双向一致性”测试同步。`note` 的字段校验走工具三段式（不新增 FlowError 码）。
- `flow_run status` 回执顶层增加可选 `brief`、`notes`（W4），仅供 Lead 在上下文压缩后取回；不进 `RoomFlowView`/客户端。
- 失败详情内部字段 `failures` 随 `FlowRun` 持久化，但 v1.16 不扩展 `RoomFlowView`。

---

## 3. W1：失败暂停 + retry + 对账恢复（P0，v1.16.0）

### 3.1 引擎（`src/flow.ts`）

1. 成员结算 `ok=false`：仍从 `pending` 移除、记入 `failed`（并记 `failedNodes`），**不再**在 pending 空时调用 `completeNode`。
2. 当 `pending` 空且 `failed` 非空时，设置 `status='paused'`、`pauseKind='member-failure'`、`pauseReason`（含角色名和最强可得的错误摘要），并发一条 system 播报；`queued` 保留，不推进。
3. `fireDispatches` 的同步抛错和异步 reject 继续按失败结算，但把错误文本（`error instanceof Error ? error.message : String(error)`）交给结算函数，供 `failures`/`pauseReason` 使用。
4. 新增 `pauseKind='graph'` 给现有坏图/无默认出口/当前节点不在图里的暂停；这些暂停不可 retry。
5. 旧 run 没有 `pauseKind`：按不可 retry 处理；`stop` 后可用 `start` 重新开一轮。
6. `stopFlow` 清理 `pending` 的同时清理 `queued`、`stage` 等当前节点临时字段；已在跑成员仍按现有 interrupt 逻辑处理。

### 3.2 新 `flow_run` action: `retry`

- 前置校验：`status === 'paused'` 且 `pauseKind` 属于 `member-failure` / `lost-members`，且存在 `failed` 或 `queued` 角色；否则抛 `FlowError('retry-unavailable', …)` 三段式。
- 动作：清空 `pauseKind/pauseReason`；把 `failed` 与 `queued` 角色合并回待派发集合；从 `failedNodes` 去掉当前节点 id；保留已成功结算的角色；按 W3 的并发规则重新派发；状态回到 `running`。
- 若该节点有 W6 的阶段：只重试当前 stage 的失败/未派发角色，阶段成功后再进入下一阶段。
- 不新增 run、不改 `visitCounts`/`visitOrder`/`task`；`nodeStartedAt` 保持（计时可跨重试累计，若产品要求重置另定）。
- 返回 `flowSnapshot`（与现有 start/status/decide 一致）。

### 3.3 对账（`src/reconcile.ts`）

- 删除“把 pending 里的 `ended` 当成功结算（ok=true）”的口径。对账识别到当前 `pending` 中成员已结束/失联（包括本次从 running 纠正为 idle 的角色）时，调用 `onMemberSettled(ok=false, reason='对账：成员失联/已结束')`，由新引擎在合适的时机暂停。
- 对账仍 mark `running→idle`（不替用户退场）；流程侧只把该角色按失败记录，不自动推进。回执保留 `settledFlowMembers`（成功/普通结算数），**新增 `failedFlowMembers`**（对账发现并按其失败处理的 pending 成员数）；notice 明确写出“流程已暂停，可 flow_run retry”。
- 如果当前节点仍有其他 running 成员，继续等其结算（失败结算后不再派发 queued）；它们结算后按 pending 空/失败非空→暂停。若重启后已没有可运行成员，立即满足暂停条件。
- 测试：把原来 `flow-tools.test.ts` 的 ended→自动推进用例改为“失败结算→paused，retry 后恢复”；新增真实崩溃场景（running→idle 对账、pending 含 3 角色、settledFlowMembers、pauseReason）。

### 3.4 Lead 侧提示（`src/charter.ts` / `src/lead-scope.ts`）

- 动态运行态注入中，`paused` 的下一步区分：
  - `pauseKind=member-failure` / `lost-members`：提示“可调用 `teamagents_flow_run({action:'retry'})` 重派失败/未完成角色；先修根因（如角色 preset、限流）再重试；也可 stop 收尾”；
  - `pauseKind=graph` 或旧 run：保持“修正或 stop 后重新 start”的提示。
- 把 `pauseReason`、失败角色名一并显示在当前节点段，便于 Lead 判断。

### 3.5 验收

1. 成员失败后流程不会进入下一节点；`waiting_branch` 不会出现，除非所有角色成功且满足分支条件；
2. 重启后 reconcile 返回有意义的成员数，流程进入 `paused(member-failure/lost-members)`；一次 retry 只重派失败/未完成角色，已成功角色不重派；
3. 暂停状态有稳定、可读的 `pauseReason`（Lead 注入、`flow_run status`、状态条 tooltip、群 system 播报一致）；
4. 旧 run/旧 flow 测试不回归；`npm run check` 通过。

---

## 4. W2：失败原因可见 + 角色/快照预检 + 配置护栏（P0，v1.16.0）

### 4.1 失败原因链路

- `fireDispatches` 捕获的 dispatch 错误文本必须进入 `FlowRun.failures`，并在暂停时汇入 `pauseReason`（格式示例：`节点「③ 代码阅读取证」有 1 个角色派发失败：代码阅读（未知 agentPreset role-doc-reader）`）。
- `host.ts` 的 `settleFlowMember` 目前只传 `ok`。增加可选的 `reason`（至少包含 `stopReason`: completed/aborted/error/max-tokens/refusal/unknown；能拿到错误文本时带上）；`onMemberSettled` 的参数允许携带原因，写入 `failures`。没有错误文本时不得伪造，用 stopReason 归纳。
- 状态条（`src/ui/flow-status.ts` / `flow-status-bar.tsx`）在 `!` 节点的 tooltip 中尽量显示节点失败摘要（若 `failedNodes` 只能给 id，则至少状态条 tooltip 现有信息不受影响；详细原因继续通过 `paused` 的 `pauseReason` 展示）。

### 4.2 角色 preset 与房间快照预检

- 只要宿主暴露了 agent preset 清单（服务/注册表），在**房间启用**和 **`flow_run start`** 时对当前流程节点（或全部 agent 节点）的角色 `agentPreset` 做 best-effort 校验；不存在则立即三段式拒绝或显式告警，指出角色名、preset 名与修复动作（改角色或新开房间）。
- 宿主不暴露清单时，不能阻塞启动；但派发失败必须走 W1 的暂停+原因路径，不再静默推进。
- 检查**已开房间快照与实时配置的差异**：`room_members.snapshot.agentPreset` vs `roles.agent_preset`、`rooms.flow_graph` vs `teams.graph`。在 `flow_run start/status` 结果中给出可读 warning（不自动改快照）：说明“本房间使用开房快照；修改团队配置不影响本房间，需要新开房间”。对已失效的 preset 给出修复建议。
- 平台事实（2026-12-16 实测）：清空全局角色 preset 后，该房间名册快照仍是旧 `role-doc-reader`；改团队 `n_cleanup` 提示词后，该房间 `flow_graph` 仍是旧提交提示词。开发/验收不得假设“改角色/改流程立即生效”。

### 4.3 配置护栏

- Lead 流程章程增加硬规则：流程故障/角色配置错误时，**停止并报告，请求用户决定**；不要为修流程自动修改共享角色、分组或流程图配置。需要给成员传约束时用 `flow_run note`（W4）；需要立即通知时用 `teamagents_notify`（W5）。
- 角色/流程编辑工具若检测到会修改共享配置且与当前任务无关，保持现有审批/三段式提示；不新增“自动修复配置”的能力。
- guide-data `teams-flow` / `troubleshooting` 增加“快照不回溯”和“失败后这样做”的说明；根 README/flow-ux 同步。

### 4.4 验收

1. 用 fake dispatch 抛错（或真实无效 preset）→ `paused`，`pauseReason` 含角色与错误摘要；节点不前进；
2. 对 `ended`/失联的 pending 成员对账后同样是失败暂停（不是成功结算）；
3. 房间快照与实时配置不一致时，start/status 有 warning，文档说明新开房间是生效路径；
4. Lead 不再需要修改共享配置即可完成本应能完成的流程。

---

## 5. W3：并发上限与派发队列（P0，v1.16.0）

### 5.1 语义

- 节点（或阶段）一次最多同时派发 `maxParallel` 个角色（缺省 **2**，范围 1..20；缺省值待拍板）。超过上限的角色进 `queued`，不启动子会话。
- 进入节点/阶段：按角色顺序取前 `maxParallel` 个放入 `pending`（已派发），剩余进 `queued`。
- 角色结算成功：从 `pending` 移除；若 `queued` 非空 → 按顺序派发下一个（不增加 `visitCounts`）；若 `pending`、`queued` 都空 → 完成节点/进入下一阶段。
- 任何角色失败：不再从 `queued` 派发新角色；等当前 `pending` 的在跑角色结算完；随后按 W1 进入失败暂停，`failed` 与 `queued` 保留给 retry。
- `retry`：把 `failed + queued` 重新按并发规则派发；已成功结算的角色不重派。
- `stop`：清空 `pending`/`queued` 并 interrupt 在跑角色。
- 429 处理：v1.16 **不**按错误文本自动重试；统一按成员失败暂停。限流恢复后由 Lead/用户 `retry`；如需自动退避，单独立项。
- 并发上限是 run 引擎的调度行为，不改变成员行状态机；`deliverToMember` 的 `member-running` 拦截等语义不变（手动 dispatch 仍按原规则）。

### 5.2 落点

- `src/flow.ts`：`FlowRun.queued`、派发队列、节点完成判定、retry/stop/reconcile 交互。
- `src/db.ts` / `src/flow.ts` 类型和 `src/flow-ops.ts`：`FlowNode.maxParallel` 校验/默认值。
- `src/guide-data.ts`：flow-ops 文档补充 `maxParallel` 与 retry 说明；`teamagents_flow` 的 schema 如需透传 `maxParallel`（至少读图时能保留）。
- 测试：待派发数不超过 maxParallel；队列顺序与失败停止；结算后补位；retry 重派 failed+queued；stop/pause 时队列清理；旧 run（无 queued）按已全部派发处理。
- **快照提醒**：已有房间的 `FlowNode` 没有 `maxParallel` 时按缺省 2 生效；若需要自定义值，新开房间/刷新图快照。

### 5.3 验收

- 5 角色节点默认同时最多 2 个 running，不会出现 5 路同时启动；
- 第一个角色失败后，队列不再派发新角色；当前在跑的结算后流程进入 `paused`，不前进；
- `retry` 恢复后剩余角色继续排队；不重复结算；`npm run check` 通过。

---

## 6. W4：本轮 brief + Lead notes 注入（P1，v1.17.0）

### 6.1 契约

- `teamagents_flow_run({action:'start', task, brief?})`：
  - `task` 仍必填、≤500 字符，用于状态条与短状态；
  - `brief` 可选，≤8000 字符；存 `FlowRun.brief`；成员节点任务的“本轮任务”优先用 `brief`，缺省回退 `task`。
- 新 action `note`：`teamagents_flow_run({action:'note', content})`：
  - Lead 在 run 未结束时可追加一条备注；单条 ≤2000，总字数 ≤8000；
  - 存 `FlowRun.notes`，返回回执时附当前 notes（或至少 `seq`/条数）。`ended`/无 run → `run-idle`；超限/空串 → 工具三段式；
  - **不**推进节点、不改 pending/failed；已经运行中的成员不会自动收到备注（需 W5 的 notify 或等待下一次派发）。
- `flow_run status` 回执顶层新增可选 `brief`、`notes`（便于 Lead 上下文压缩后取回；不进 `RoomFlowView`）。

### 6.2 成员 prompt

- `buildNodeTask(node, edges, run)`（或 dispatch 层）注入：
  1. `[本轮任务]`：`run.brief || run.task`；
  2. 节点提示词（保留现有）；
  3. `[Lead 备注]`：按时间顺序列出 `notes`（无则无此段）；
  4. 现有“节点/出口/汇报”行保留。
- `run.tasks[nodeId]` 存最终拼好的任务文本，重试时用当前 notes 重新拼装（新派发成员拿到最新裁决）。
- 去掉重复：`charter.ts` 的流程位置段保留“节点/角色/出口”，**移除“本步提示词”**（node prompt 只在任务正文出现一次）；对应测试同步。
- 不在普通任务组/旧 run 中新增成员 prompt 段（旧 run 无 brief/notes → 行为等价）。

### 6.3 验收

- 用只有通用节点 prompt 的流程启动，成员首 prompt 包含 brief；不传 brief 时仍包含 task；
- 运行中 `note` 后再进入下一节点/retry 的成员能看到全部 notes；正在运行的成员不会收到历史 notes（由 W5 notify 负责即时通知）；
- `flow_run status` 可读回 brief/notes；`RoomFlowView` 解析器不受影响；
- 节点 prompt 在成员 prompt 只出现一次；`npm run check` 通过。

---

## 7. W5：Lead→成员通知 + 运行时工具角色校验（P1，v1.17.0）

### 7.1 `teamagents_notify`

- 推荐新增 Lead 工具（**不**扩展 `teamagents_mention`：mention 是成员交接语义，含防乒乓、@Lead、self-mention 等；Lead 的“通知正在干活的成员”语义不同）。备选方案见 §12。
- 入参：`content`（非空，≤8000）；`roles?`（角色名数组，缺省 = 房间内当前 `running` 的成员；仅名册成员，大小写不敏感）。
- 行为：
  - 只投递给**已有 child 会话**的目标（running/idle/error 可续投；not_started/reset/ended 无会话跳过并在结果中列出）；**绝不**因为通知而拉起新成员（避免绕过流程）；
  - 复用 `subagents.prompt` 的 queue 语义，使运行中成员在下一步收到；不受 `member-running` 派发拦截；不改 flow 的 pending/failed/节点；
  - 落一条 Lead 的群消息作为审计记录（可标注目标名单），返回 `{ ok, delivered, skipped, seq }`；
  - 不自动写入 `FlowRun.notes`（持久约束由 `flow_run note` 负责）；Lead 章程/guide 建议二者搭配使用：`note` 给未来/重试成员，`notify` 给当前在跑成员。
- 同时更新 Lead 章程的可用通道说明：`teamagents_notify` 或原生 `send_message`；`teamagents_post` 只进群不投递成员；不要用修改共享配置作为通信手段。

### 7.2 工具运行时角色校验与错误文案

- 新增共享的调用者分类：Lead（房间会话 id）、Member（child_session_id 反查成员行）、NotInRoom。各 Lead-only 工具（roster/room_context/dispatch/post/flow_run/reconcile/reset_team/role/team/flow 及 notify）与成员工具 mention 的 `execute` 入口均做校验，不能只依赖 `when`。
- 准确文案（三段式）：
  - 成员调 Lead-only：`当前调用者是成员子代理，teamagents_X 仅 Lead 可用；如需上下文请由 Lead 提供，或 @Lead 汇报。`
  - Lead 调 mention：`你是房间 Lead，teamagents_mention 仅成员交接可用；请用 teamagents_notify / teamagents_post / flow_run note。`
  - 未开房：保留“会话未开启 TeamAgents 群聊，先开启”，但不能再把成员/Lead 误报成“未开房”。
- 说明：`when` 失效是 DSH 0.3 宿主层问题，本项只保证插件侧行为正确、错误可自愈；不依赖宿主修复。成员仍不开放 `room_context`/`roster`（避免权限扩大）；上下文由 W4 的 brief/notes 注入。
- 测试：fake session id 分别构造 Lead/Member/陌生会话，覆盖至少 roster、room_context、dispatch、flow_run、mention、notify；断言不出现旧的误导提示。

### 7.3 验收

- Lead 通知 5 个运行中成员（fake subagents）全部入队，成员收到消息且不改变流程状态；不存在会话的成员不会新建；
- 上述误调工具都返回对应角色的准确三段式，且不执行副作用；
- `guide-data` 的 flow-ops/teams-flow/troubleshooting 与新工具/错误说明一致，枚举双向一致性测试通过。

---

## 8. W6：节点内角色阶段（P1，v1.18.0，可选）

> 不实施本项也可工作：先把团队流程图中的开发节点拆成多个节点（方案细化/评审 → 开发 → 审查/测试），利用现有跨节点同步等待语义即可避免依赖倒置。W6 是把这种阶段能力做进单个节点内。

- `FlowNodeRole.stage?: number`（非负整数，缺省 0）；同节点按 stage 升序分组，同组内按 `maxParallel` 并行。`teamagents_flow` 的 add/update-node 输入和画布编辑器提供 stage 编辑（至少先支持一个 `roleStages: Record<roleId, number>` 或等价字段；UI 后补）。
- 引擎：`FlowRun.stage` 记录当前阶段值；进入节点从最小阶段开始派发该阶段角色；当前阶段全部成功 → 派发下一阶段（仍同节点、不增加 visitCounts）；有失败 → 暂停（W1），不派发后续阶段；retry 只重派当前阶段失败/未派发角色；全部阶段成功 → 正常分支/完成。
- 兼容：所有角色没有 stage（旧图）视为同一阶段，行为等价于 W3 的全节点并行+并发上限；旧 run 的 `stage` 缺省 0。
- 验收：方案评审阶段不会在方案细化完成前启动；代码审查/测试阶段不会在代码开发成功前启动；阶段失败后 retry 只重跑失败阶段；`npm run check`。
- 流程模板：开发循环工作流的推荐阶段 = 方案细化（0）→ 方案评审（1）→ 代码开发（2）→ 代码审查+测试（3）；或者直接拆成 3 个节点。变更团队图后需要新开房间，已开房间快照不会更新（见 §2.2）。

---

## 9. W7：交接目录、UI 与配置治理（P2）

- **交接目录**：`flow_run start` 增加可选 `handoffDir`（绝对路径；缺省用房间 `scratchDir`），成员节点任务注入“交接物目录（Host 提供，优先于团队约定）：<abs>”。若与成员章程的会话临时目录不同，在提示中明确优先级；更新 guide 的团队约定写法，避免团队 prompt 再自创“临时目录”语义。旧 run/缺省行为不变。
- **UI**：状态条 `!` 节点 tooltip/暂停 tooltip 显示失败摘要（不新增轨道符号）；`paused` 且可重试时显示“重试”按钮（需 REST 暴露 flow_run retry 或专用端点）；成员 chips 显示队列中/等待派发（可选，避免和“未激活”混淆）；改 `RoomFlowView`/客户端时必须同步 `parseRoomFlowView` 与测试。
- **配置治理**：`flow_run start`/`status` 可给出房间快照与实时角色/图的差异 warning（W2 已含最小实现）；README / guide 明确“修改角色/流程图不影响已开房间”；提供显式“新开房间/重新固化快照”的建议，不自动改共享配置。对角色 preset 在开房/启动时做 best-effort 校验。
- **提示词清理**：移除流程位置段中重复的“本步提示词”（W4）；团队约定与 Injected 临时目录冲突的说明清理（本项）。
- **测试/文档**：同步 design.md（新 D 编号）、flow-dev-plan.md、flow-ux.md、README、guide；check:docs/check:plugin。

---

## 10. 测试计划

| 文件 | 新增/调整的用例 |
|---|---|
| `tests/teamagents/flow-engine.test.ts` | 失败结算不推进；paused/pauseKind；retry 只重派 failed；`failedNodes` 清理；pending/queued 并发队列；stage 阶段推进（W6）；旧 run 缺字段兼容 |
| `tests/teamagents/flow-tools.test.ts` | retry action（成功/不可重试/空目标）；note action（长度/无 run/持久化）；start brief；status 返回 brief/notes；`retry-unavailable` schema；flow 枚举文档一致 |
| `tests/teamagents/reconcile.test.ts`、`flow-tools.test.ts` | 失联/ended pending 成员 → 失败暂停而非自动推进；`settledFlowMembers`、notice；retry 后恢复（更新原 auto-advance 用例） |
| `tests/teamagents/charter.test.ts`、`lead-flow-prompt.test.ts` | 成员 prompt 含 brief/notes；去重节点 prompt；Lead 的 paused next-step 提到 retry；Lead 章程的 notify/不改共享配置 |
| `tests/teamagents/flow-status-render.test.ts`、`room-logic.test.ts` | paused 原因 tooltip；失败节点在 ended 下保持 `!`（已有）；新增任何 `RoomFlowView` 字段必须过 `parseRoomFlowView` |
| `tests/teamagents/tools.test.ts`（或现有工具测试） | notify 的投递/跳过/不拉起/审计消息；Lead/Member/陌生会话的错误文案；mention Lead 调用；role preset/快照 warning |
| `tests/teamagents/flow-ops.test.ts`、`validation` 相关 | `maxParallel` 范围/类型；`stage` 校验（W6）；编辑器/工具序列化保留新字段 |
| 手工会话验收 | 4 个场景：重启（running 失联+对账+retry）、无效 preset（派发失败暂停，无跳节点）、5 角色/429（不超过并发上限，失败暂停后 retry）、无任务 brief 的流程（成员仍拿到目标/notes） |

实现纪律：新字段优先做**可选**；更新旧测试时不要删除既有断言（只增不删）；所有新请求路径同时保留普通房间/旧 run 回归。文档更新顺序：代码与测试 → `design.md`（新 D 编号）→ `flow-dev-plan.md` 版本节 → README/flow-ux/guide → `npm run check` → `npm run release:plugin -- --only teamagents` → 安装/重载验证。

---

## 11. 版本与落地顺序

| 版本 | 内容 | 关键验收 |
|---|---|---|
| v1.16.0 | W1 + W2 + W3（失败暂停/retry、对账恢复、失败原因、preset/快照 warning、并发队列） | 三个故障场景不跳节点、可 retry；旧 run 兼容 |
| v1.17.0 | W4 + W5（brief/notes、notify/工具错误文案） | 成员首 prompt 有目标与裁决；Lead 能通知在跑成员且不改流程状态 |
| v1.18.0 | W6 + W7（阶段字段、交接目录、UI/配置治理） | 开发节点阶段按顺序；已开房间快照提示正确 |

发布按仓库红线：每个版本 bump `plugins/teamagents/package.json`、构建并提交 `index.js`/`client.js`、更新市场索引、`npm run check`、推送；重载插件后提示用户强刷。

---

## 12. 待拍板（默认值建议）

| # | 决策 | 推荐默认 | 说明 |
|---|---|---|---|
| 1 | 成员失败后默认行为 | **暂停**，不再提供默认自动推进 | 失败静默跳过是本次最主要事故；如确需旧行为，后续再加显式开关，不用“默认 continue” |
| 2 | `maxParallel` 默认 | **2**，范围 1..20 | 5 角色同节点测试；用户现有房间无字段时也按 2 生效 |
| 3 | Lead 通知实现 | 新增 **`teamagents_notify`**；`teamagents_mention` 保持成员交接语义 | 若不想加工具，可只做原生 `send_message` 文档化（但不可审计、没有默认目标解析） |
| 4 | 节点阶段 | 保留 `roles[].stage` 作为 v1.18 可选能力；**当前先用拆节点作为即时修复** | 不改现有流程图也能靠拆分；stage 需要编辑器/工具 schema 后续支持 |
| 5 | 429 自动重试 | v1.16 **手动 retry**；不做自动退避 | 避免重试放大限流；后续按 provider 反馈另立项 |
| 6 | `brief`/`notes` 上限 | `brief ≤ 8000`；`note` 单条 ≤ 2000、总计 ≤ 8000 | 与 `teamagents_dispatch` 的 8000 上限同量级；超长材料落文件给路径 |
| 7 | 交接目录 | 新增可选 `handoffDir`；缺省房间 `scratchDir` | 需要用户在流程启动时显式决定；不自动推断仓库目录 |

实施顺序：先完成 **v1.16.0（W1/W2/W3）**，再按版本推进；每步都在 `design.md` 登记 D 编号、更新 `flow-dev-plan.md` 与 README，并保留旧流程快照与普通任务组的回归。
**v1.16.0 已按本表推荐值实施**（#1 失败暂停、#2 `maxParallel` 缺省 2、#5 429 手动 retry）；#3 notify、#4 阶段、#6 brief/notes 上限、#7 handoffDir 随 v1.17/v1.18 落地。
