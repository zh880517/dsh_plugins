# TeamAgents（角色化多 Agent 协作）

**把「一个复杂任务的普通会话」升级成「一个 IM 群聊」。**

预先定义**角色**（Agent 人格：身份描述 + 职责提示词 + 默认模型/强度）与**任务组**（角色阵容，或一张流程图）；
新建会话时选一个任务组，该会话即成为 TeamAgents 房间——主 Agent（Lead）就是这个会话本身，
群成员是 Lead 派生出的真实子代理会话。用户在原生输入框发任务（可 `@成员` 定向），Lead 拆解并派发；
成员独立上下文干活、产出回群；`@成员` 的消息只有被 @ 的角色处理。
**核心价值：上下文隔离的团队协作，全部交互长在宿主既有 UI 上（零新窗口、零自定义发送通路）。**

这是本仓库的第五个 DSH 插件，包目录 [`plugins/teamagents/`](../../../plugins/teamagents/)。

**v1.14.0 是破坏性重构**：任务组分成**普通任务组**与**流程任务组**两种（§34）。
开发流水线（v1.6.0）、分组级会话策略 / 一次性成员（v1.2.0 / v1.7.0）、房间流程循环与方案审阅门
（v1.13.0）、`/sessions/:id/rebuild`、`teamagents_loop` / `teamagents_plan_approve` /
`teamagents_pipeline_*` 全部**移除，不留兼容层**；迁移 v13 直接丢弃对应列/表。
其余既有能力（角色库、Agent preset 绑定、头像、团队约定、@ 机制、成员栏、复制、临时目录、
气泡 Markdown 渲染）照旧。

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

## 当前版本能做什么（v1.16.0）

### 两种任务组（不能互相转化，复用只能复制）

| | 普通任务组 | 流程任务组 |
|---|---|---|
| 编辑 | 角色阵容 + 团队约定（表单） | **流程图**（整页画布编辑器） |
| 执行 | Lead 自由派发（无节点/分支/闸门） | 图驱动：节点并行执行、Lead 判断分支 |
| 成员 | 手选角色（有序） | 由图中节点绑定的角色**推导**（只读） |
| 状态条 | 不渲染 | 房间顶部**节点执行状态条** |

- **模式不能互转**：新建时选一种，之后只能删除重建或复制；判定的基准是库里 `teams.kind` 原始列
  （坏图的流程组在读取路径降级成普通组，但保留 `storedKind`/`graphError`，修复只能按流程组更新图）。
- 「普通 / 流程」两区块各自列表、各自新建入口，卡片操作：普通 → 编辑 / 复制 / 删除；
  流程 → 编辑流程图 / 复制 / 删除。流程卡片带「N 节点 · M 分支」与被几个房间使用（快照运行）。

### 流程任务组：画布编辑器

- **整页画布**：左侧节点库（开始 / 结束 / Agent / 判断）、中间画布、右侧属性面板；组信息在面板顶部折叠区。
  新建即自动放一个开始节点；空态文案只用于删光之后的场景。
- **连线两条等价路径**：拖节点右侧锚点（主），或节点面板「＋ 添加出口 ▾」下拉（键盘/读屏可达）；
  目标实时绿/红环并给出不可连原因；落空白或 `Esc` 取消；选中边可重连（**只改目标**，不新增边）；
  双击边就地改「显示文案」。
- **出口与默认出口**：每个非结束节点至少一条出口，**有且仅有一条默认出口**（`branchKey='default'`，
  虚线 +「默认」徽标）；同源 `branchKey` 唯一；第一条出边自动成为默认出口，删默认边自动改派。
- **分支说明 = 一段自然语言**：节点写「提示词」（这一步要什么、产出什么），每条出口写「分支说明」
  （什么情况走这条）；多出口节点的非默认边必填。**没有表达式、没有条件求值器**。
- **12 条校验**（保存时三段式拒绝，UI 实时提示）：开始/结束节点的出入边、每个非结束节点必须有出口、
  默认出口恰好一条、同源分支键唯一、提示词必填/禁填、角色必须存在且启用（判断/开始/结束不绑角色）、
  可达性（start 可达全部、全部可达 end）、无自连、规模（≤40 节点 / ≤80 边）、多出口非默认边必须写说明。
  保存被拦时 banner 常驻 + 工具条红字「校验未通过 · 保存已阻止」；点条目定位到问题节点/边。
- **编辑手感**：拖动（8px 吸附，Alt 关掉）、多选、框选、撤销/重做（快照式，50 步）、自动布局（分层 BFS）、
  `Ctrl/Cmd+S` 保存、`Esc` 取消、方向键微移；属性面板草稿在切换选中 / 任何图操作 / 保存前落图并计入 dirty。
- **装载失败**仍进入空画布 + 顶部 banner + 保存禁用（不会把你卡在白屏）；新建保存成功后自动切到编辑态。

### 流程任务组：运行

- **开始**：Lead `teamagents_flow_run({action:'start', task})` → 进入开始节点的后继；`task` 是这一轮的任务名。
- **Lead 自动引导**（v1.15.3）：Lead 就是房间会话的主 Agent 本身（不是额外角色）。流程组房间的 Lead 章程会明确要求
  「收到执行任务先 `start`、运行中不要自己实现或绕过节点」，并每步注入「流程运行态」段
  （未开始 / 当前节点 / 等待分支出口 / 失败暂停 / 已结束 / 坏图），主 Agent 不会再漏掉启动或自己把活干完（见 design.md §40）。
- **并发执行与队列**（v1.16.0）：Agent 节点按 `maxParallel`（1..20，缺省 2；`teamagents_flow add-node/update-node` 可设）
  派发角色，超出的角色进入 `queued`，成功结算后按声明顺序补位；全部成功结算后节点才算完成。节点提示词拼进每个
  角色的派发任务，也作为 `status` 回执的 `nodePrompt` 返回给 Lead。
- **失败暂停与 retry**（v1.16.0）：成员派发/执行失败或对账发现失联后，不再静默跳过节点——当前在跑角色结算完后
  流程进入「已暂停」，`pauseReason` 写明角色与错误摘要（如未知 `agentPreset`、429 限流、`stopReason=error`）；
  修复根因后由 Lead 调 `teamagents_flow_run({action:'retry'})` 只重派失败/未完成角色（不新建 run、不增加步数，
  已成功角色不重派）。结构损坏（`pauseKind=graph`）或旧 run 不可 retry，需 stop 后重新 start。
- **重启对账**（v1.16.0）：`teamagents_reconcile` 把 `flow_run.pending` 中已结束/失联的成员按失败处理并让流程暂停，
  回执给出 `failedFlowMembers` 与「可 retry」提示；不会再把失联当成功自动推进。
- **配置预检**（v1.16.0）：`flow_run start/status/retry`、REST `flow-run` 与开启房间的响应在发现「开房快照与
  角色库/团队流程图不一致」或「角色绑定的 Agent preset 不存在/不可部署」时带 `warnings`（只提示、不自动改快照；
  修改角色/团队/流程图不影响已开房间，需新开房间）。
- **分支判定**：出边 =1 → 自动前进；出边 >1 → `waiting_branch`，Lead 读「提示词 + 成员产出 + 各出口说明」
  调 `decide`（可带 `reason` 落播报）；未知 / 空 / `default` → 走默认出口 + 回执 `note`（不报错、不暂停）。
  判断节点（decision）不派发角色，进入即等 Lead 选择。
- **keepSession**：每个角色声明离开节点时是否保留会话——保留则下次派发 resume 同一子会话，
  否则中断 + 重置（`member_status='reset'`），下次重新拉起。
- **回边不限次数**：允许环与自环，「重试 N 次」只由 `visitCounts` 推导展示（轨道 `↺n`、状态 `重试中 (n/∞)`），
  不拦执行。
- **派发闸门**：流程运行中，`teamagents_dispatch` 只允许派发**当前节点绑定的角色**，其它角色三段式拒绝
  （`flow-locked`）；未开始 / 已结束 / 坏图时放行；用户 `@` 与成员 `@` 不受限（会记一条「流程锁定中」的 system note）。
- **停止**：`action:'stop'` → `ended(stopped)`，中断并重置当前待结算角色、清空未派发的 `queued`；图在运行中变坏也能收尾。
- **坏图降级**：房间快照图解析/校验不过 → 状态条红条「流程不可用：…；本房间按普通任务组继续」，
  派发闸门放行（每房间只播报一次）。

### 房间顶部节点执行状态条

- **八态**：未开始 / 等待派发 / 执行中（计时 `mm:ss`）/ 等待分支 / 已完成 / 重试中 `(n/∞)` / 已暂停（tooltip 给原因）/ 已结束。
- **节点轨道**：`○` 未到、`◉` 当前、`✓` 已执行（开始节点在流程启动后也标 `✓`）、`↺n` 当前节点重试、
  `!` 出错（历史失败节点；已结束/手动停止后仍保留）、`⏸` 等待分支或暂停；**执行次数 >1 的节点在标题后显示 `×N`**（已完成/已结束/
  等待分支/失败等状态都保留）；**>8 个节点**横向滚动，节点推进时当前项自动滚到可视区中央。
- **角色 chips**：`● 名称 [保留|重置] · 成员状态`（工作中 / 未激活 / 已重置 / 空闲 / 已结束 / 出错）；>4 个折叠「+N」。
- **分支 chips**：只在等待分支时出现在状态字左侧，显示「显示文案」；hover 显示该出口的**分支说明**（没写则给通用提示）。
- **结束**：到结束节点后保留 5 秒再折叠成一行「流程已结束（点击展开）」；手动停止显示「已结束（手动停止）」；
  点开即 pin（本次会话不再自动折叠）；切房间重置。
- **窄屏**：容器 < 640px 只留「组名 · i/N · 状态字」，角色 chips 与轨道收进「展开」浮层。
- 普通任务组房间**整块不渲染**，不留占位；状态条是只读的（唯一可点的是「结束流程」）。

### 配置页（左侧导航「TeamAgents」图标 → 整页面板，页内左导航切两个视图）

- **角色**：卡片列表 + 新建/编辑/删除。字段：名称（必填，**禁空白字符**——@ 文本解析按空白切分）、
  身份描述、职责提示词、默认模型与推理强度（下拉来自 `GET /teamagents/models`，留空 = 跟随 Lead 当前路由）、
  **Agent 组合（绑定 DSH 的 Agent preset，承载角色专属技能与工具集）**、
  **卡通人头像（8 个内置线稿头像，可用角色颜色染色，或「自动」按名字分配）**、头像色、排序、启用开关。
  **「复制」**：按该角色逐字段预填新建表单（名字预填 `<原名>-副本`，被占用则 `-副本2`…），改完保存才创建。
- **分组**：两区块（普通任务组 / 流程任务组），各自新建入口与卡片列表；「复制」按类型走两条路径——
  普通组预填表单（保存才创建），流程组由 Host 立即创建（图深拷贝 + 节点/边 id 重生）。
  删除有确认；流程组被房间使用时提示「有 N 个房间正在使用它的快照」。
- **角色「启用」真生效**：选择器只列启用角色；按任务组开启时跳过停用角色；已开启房间按 enable 时的快照继续运行。

### 团队约定、@ 机制与成员栏

- **团队约定**：每个任务组可写一段 ≤4000 字符的共用规矩（每轮流程、交接、门禁口径等），**开房时固化进房间**，
  自动注入 Lead 与每个成员的章程——写一次全组生效，改任务组不影响已开房间。
- **新建会话开房**：新建会话行右侧「角色群组」按钮 → 选任务组（或手选角色）→ 该会话成为房间；
  首条用户消息前可改选/关闭。关闭动作叫「关闭群聊」，确认框两键为「关闭群聊 / 取消」。
- **群聊页签**（条件注册，房间会话才出现）：IM 气泡按作者区分样式与署名；用户与 Lead 同侧在右、成员在左；
  `@名` 高亮、点击成员 chip 看成员卡片；正文里的文件路径可点击**复制路径**；贴底才跟随新消息，上翻时出
  「有新消息 ↓」；**长消息默认折叠**（超过 3 行才显示「展开全文 / 收起」）；气泡尾部带**时间戳**
  （当天 `HH:mm`，跨日 `YYYY-MM-DD HH:mm`，24 小时制，system 播报不显示）。
- **气泡 Markdown 渲染**（v1.14）：`#` 标题、GFM 表格（必须有分隔行，表内横向滚动）、有序/无序列表（最多 2 层）、
  `>` 引用、`---` 分隔线、`*斜体*` / `~~删除线~~`，与既有围栏代码 / 行内代码 / 粗体 / 链接 / 路径 / @ 共存；
  不引入 `dangerouslySetInnerHTML`，链接只放行 `http(s)`；畸形输入降级为普通段落。
- **成员栏**（群聊页签右侧，可折叠）：每行两行布局——色点 + 角色名；状态徽标（未激活 / 空闲中 / 工作中 /
  已结束 / 出错 / 已重置（还未激活））+ 模型徽标 + 停止按钮；行点击（或 Enter/Space）快捷 @ 该成员；
  折叠时「圆点 + N」提示有几人在跑。头部有**「重置团队」**（`POST /sessions/:id/reset-team`，确认后把成员
  全部重置回未激活，下一轮重新拉起）。
- **@按钮**：弹成员选择浮层（单选/多选/全体成员/Lead）→ 在光标处插入 `@名 `；手打 @ 与按钮插入走同一路由。
- **@定向路由**：`@成员` 的消息只有该成员处理（未入群自动拉起）；`@Lead` 或无 @ → Lead 处理；
  `@所有人` → 全体成员（**不含 Lead**）。成员收到的是私有消息（不带全群历史）。
- **成员间 @**：成员用 `teamagents_mention` 交接给另一成员（Host 中转）或 @Lead（原生 relay）；
  同向连续 @ 有防 ping-pong 保护。
- **Lead 派发**：`teamagents_dispatch` 派任务；成员首次被派发/@ 时惰性拉起，完成后原生 settlement 通知 Lead
  继续编排；成员执行中可在成员栏点「停止」中断。
- **会话临时目录**：开启群聊时自动在工作区建 `.teamagents/<会话 id>/`（`.teamagents/.gitignore` 写入 `*`），
  并把绝对路径注入 Lead 与成员章程；目录不自动清理，删掉后下次开启/恢复会重建。群里消息正文中指向该目录的
  路径会显示为**产物 chip**（点击复制路径）。

### 角色专属技能：绑定 Agent Preset

- 角色 = Agent 组合：绑定一个 DSH Agent preset，成员拉起时以该 preset 的 **persona / 工具集 / 技能集** 运行
  （空 = 继承 Lead 的组合）。
- 角色技能放进 preset 的 `skill-filesystem.customSkillDirs`（只对该 preset 的 Agent 可见），**不要**放
  `~/.dsh/skills` 或项目 `.dsh/skills`（全局根）。配置页下拉来自 `GET /teamagents/presets`；
  preset 未部署/已移除时派发会三段式提示重新选择。
- 本地投放：技能放 `~/.dsh/role-skills/<角色>/<技能名>/SKILL.md`，在 profile 的 `cordis.patch.yml` 里声明 preset。
  **新增/修改 preset 需重启 DSH**；角色绑定本身保存即生效。

### AI 配置管理（v1.15.0：结构化接口 + 按需说明书）

- 在任意普通会话（或房间 Lead）里让 Agent 直接增删改查角色与任务组——`teamagents_role` / `teamagents_team`
  两件工具（对房间成员子代理不可见，叶子工人不该改全局配置）。
- **流程组不再让 AI 手写整图 JSON**：`teamagents_flow` 提供
  `create / get / add-node / update-node / remove-node / add-edge / update-edge / remove-edge / layout / validate`，
  一次改一个节点或一条边；id、默认出口与坐标都由 Host 维护（见 [design.md §37](./design.md)）。
- **说明书不预注入上下文**：`teamagents_guide` 先 `list` 给七章目录（overview / roles / teams-plain /
  teams-flow / flow-ops / prompts / troubleshooting），再 `get {topic}` 取正文；正文随包内联、按需获取
  （见 [design.md §38](./design.md)）。
- **装好后对 AI 说一句话就够**：「用 `teamagents_guide` 取 `overview`，然后帮我配一个开发组」——
  Agent 会自己按目录取流程与字段说明，不需要你复制长提示词。
- **也可以点按钮**：配置页右上角「**新建配置会话**」→ 在创造模式新开一个空白会话并预填提示词
  （当前角色/分组快照 + 「先取 guide 再改、流程组只用 `teamagents_flow`」的做法）；输入框直接按发送即可。
  旧宿主没有建会话 API 时退化成复制提示词。
- 删除要 `confirm: true`（缺省拒绝并列出影响面）；写回执带 `changed`（这次实际改了哪些字段），
  角色列表/回执带 `teams`（该角色在哪些任务组里）。
- 与配置页同口径：工具与 REST 共用同一服务层（同一份字段校验、同一套三段式错误）。

### Agent 工具清单（12 件，按调用者身份条件可见）

| 工具 | 谁能用 | 作用 |
|---|---|---|
| `teamagents_post` | 房间内 | 在群里发言（Lead/成员同一出口） |
| `teamagents_roster` | 房间内 | 查名册（角色、状态、模型） |
| `teamagents_room_context` | 房间内 | 查房间上下文（任务组、约定、临时目录等） |
| `teamagents_dispatch` | Lead | 派发任务给成员（可选 `writeScopes` 声明写域，重叠只提示不阻止；流程房受闸门限制） |
| `teamagents_flow_run` | Lead | 流程运行面：`status` / `start` / `decide` / `stop`（仅流程任务组） |
| `teamagents_reset_team` | Lead | 团队重置（成员全部回未激活） |
| `teamagents_reconcile` | Lead | 房间活性对账（漏 `subagent/end` 时按宿主活性纠正卡住的成员） |
| `teamagents_mention` | 成员 | 成员间 @ 交接 |
| `teamagents_role` | 任意非房间成员会话 | 角色增删改查（AI 配置管理） |
| `teamagents_team` | 任意非房间成员会话 | 任务组增删改查 + 复制（`kind` / `graph`；`list` 不含图，`includeGraph:true` 才给） |
| `teamagents_flow` | 任意非房间成员会话 | **流程结构编辑**：一次一个节点/边（Host 管 id/默认出口/坐标），`validate` 只校验不写 |
| `teamagents_guide` | 任意非房间成员会话 | **配置说明书**：`list` 章节目录、`get {topic}` 取正文（不预注入上下文） |

### Host REST（与宿主同源 `/teamagents` 前缀）

- `GET /teamagents/state`（诊断，含数据目录 `db.home/path/migratedFrom`）、`GET /teamagents/models`、
  `GET /teamagents/presets`（Agent preset 列表）。
- 角色：`GET/POST /teamagents/roles`、`GET/PUT/DELETE /teamagents/roles/:id`、`POST /teamagents/roles/duplicate`。
- 任务组：`GET/POST /teamagents/teams`、`GET/PUT/DELETE /teamagents/teams/:id`（**唯一带 `graph` 的读路径**）、
  `POST /teamagents/teams/duplicate`。列表行给 `kind / storedKind / graphError / nodeCount / edgeCount /
  usedByRooms / memberCount`，不含图；写 body `{ name, description, prompt, kind, graph?, roleIds? }`。
- 房间：`GET /teamagents/sessions/:id`（房间状态 + `roster` + `flow` 视图 + 临时目录）、
  `POST …/enable`、`POST …/disable`、`GET …/messages`（增量轮询）、`POST …/interrupt`（停止成员）、
  `POST …/reset-team`（团队重置）、`GET|POST …/flow-run`（流程状态 / `start|decide|stop`）。

### 数据

- 落 `~/.dsh/teamagents/teamagents.db`（`node:sqlite`，单连接 WAL，懒打开；旧版 `~/.teamagents/` 的库首次打开自动复制）。
- 群聊消息是会话日志的派生投影（缓存；Lead 会话可重放对齐补齐，成员会话离线事件不回补，P2）。

---

## 快速上手

1. **建角色 → 建任务组**：左侧「TeamAgents」→「角色」新建（如 Dev / Reviewer，名字别带空格）→「分组」里
   新建普通任务组（选角色 + 写团队约定）或流程任务组（在画布上编排节点与出口）。
2. **新建会话开房**：新建会话行点「角色群组」→ 选任务组（首条消息前还能换/关闭群聊）。
3. **开工**：在原生输入框发任务；要定向就点 **@按钮** 选人或直接打 `@Dev 帮我看下…`；
   流程任务组房间顶部会出现节点执行状态条，看到「等待分支」时让 Lead 决定走向。

### 流程任务组怎么用

1. **画图**：新建流程任务组 → 自动带一个开始节点 → 从节点库拖入 Agent / 判断 / 结束节点 →
   连出口（拖锚点或面板「＋ 添加出口」）→ 给节点写提示词、给每个角色选「保留/重置会话」→
   多出口节点给非默认边写分支说明 → 保存（校验不过会被拦在 banner 里）。
2. **开房**：新建会话选这个流程任务组；成员 = 图里节点绑定角色去重，无需单独配置。
3. **让 Lead 开跑**：把这一轮目标发给 Lead 即可（流程组 Lead 章程要求它先调 `teamagents_flow_run({action:'start', task})`），
   节点内角色并行开工；有多个出口时 Lead 读产出后 `decide`。
4. **需要时干预**：状态条右侧「结束流程」（确认后中断并重置在跑角色，已完成的节点不受影响）；
   Lead 也可 `action:'stop'`。改图只影响此后开启的房间（房间按开房时的快照运行）。

---

## 路线

**v1.1.0（M1–M7）**：配置页 → 开房/章程/投影 → 派发/成员/状态机 → @路由/mention/停止 → UX 打磨 →
AI 配置管理工具。**v1.1.1**：配置工具返回信息补强。**v1.2.0（M8）**：一次性任务成员与会话临时目录
（v1.14 起一次性成员与会话策略已移除，临时目录与产物 chip 保留）。**v1.3.0（M9）**：角色绑定 Agent Preset
（角色专属 Skill 与工具集）。**v1.4.0（M10）**：数据迁入 DSH 数据根 `~/.dsh/teamagents/`。
**v1.5.0（M11）**：角色头像（8 个内置线稿 + 颜色染色 + 自动）。**v1.6.0（M12）**：开发流水线
（v1.14 起已移除）。**v1.7.0（M13）**：分组级成员会话策略（v1.14 起已移除）。**v1.8.0（M14）**：
活性对账 / 任务板容量上限 / `writeScopes` 写域提示（对账与写域提示保留，任务板随流水线移除）。
**v1.9.0（M15）**：角色与任务组复制。**v1.10.0（M16）**：分组团队约定。**v1.10.3–v1.10.7（M17–M23）**：
群聊显示修复、长消息折叠、左右归属、派发撞名修复、气泡作者行顶对齐、成员栏状态词汇。
**v1.11.0（M24）**：会话策略归位（角色库去掉 lifecycle；该能力 v1.14 起整体移除）。
**v1.12.0（M25）**：气泡时间戳。**v1.13.0（M26）**：房间流程（开发循环 + 方案审阅门；v1.14 起已移除，
由流程任务组取代）。**v1.14.0（M27 设计 / M28 实施）**：普通任务组 / 流程任务组二分、手写画布流程图编辑器、
流程运行引擎（并行/分支/keepSession/回边/派发闸门）、房间节点执行状态条、气泡 Markdown 渲染。

P2 展望（未排期）：

- SSE / 逐 token 流式（现在轮询 2s/6s）
- 文件链接接宿主右栏文档预览（现在点击复制路径）
- 成员全量重放对齐、成员栏全局右栏版
- 折叠态持久化、已有会话开启、孤儿房间清理、房间内共享任务板接官方 Agent Teams 本体
- 成员间任意自由消息（P3）

---

## 设计思想（摘要）

1. **房间即会话** — TeamAgents 房间就是一个普通 DSH 会话（开启功能后）：工具调用、权限沙盒、上下文压缩、
   fork/恢复、原生输入框全部照旧；插件只增加页签、成员栏、@路由与群聊投影。
2. **会话日志是唯一事实源** — 群消息流是插件对多份会话日志的派生投影，SQLite 消息表是缓存。
3. **派发是引导，不是约束** — Lead 章程引导它按「群主」行事；原生 `subagent` / `send_message` 能力保留。
   流程任务组额外有**派发闸门**（只约束 `teamagents_dispatch`，不拦用户 @）。
4. **@即路由，严格 IM 语义** — `@成员` → 只有该成员处理；`@Lead` 或无 @ → Lead 处理；`@所有人` → 全体成员（不含 Lead）。
5. **角色配置确定性注入** — 成员提示词、模型、强度由 Host 从角色快照直接组装，不经 Lead 转述。
6. **分支是「一段话」** — 流程的分支条件 = 节点提示词 + 出口说明，由 Lead 判断；不做表达式、不做求值器。
7. **降噪投影** — 工具调用、reasoning、settlement 通知不进群消息流；群里只有用户/Lead/成员发言与少量系统事件。

完整架构、数据流与决策记录见 [design.md](./design.md)（§34 两种任务组、§35 气泡 Markdown、§18 决策表）。

---

## 数据与权限

- 数据目录 `<DSH_HOME>/teamagents/`（默认 `~/.dsh/teamagents/`，与 DSH 的 `sessions/`、`storages/`、`skills/` 等并列），
  数据库 `teamagents.db`；首次使用自动建库并跑迁移。测试/开发用 `TEAMAGENTS_HOME` 重定向，不污染真实 home。
- Host 半只注册 `ctx.webServer` 的 `/teamagents` 前缀路由，与宿主同源；不另起端口、不要 token。
- Host 半依赖 DSH 的 `webServer` / `tools` / `agents` / `subagents` 四个服务（缺任一不激活）；
  `llm`（模型预检/模型目录）与 `sessionQuery`（enable 的会话核验、重放对齐）经 `ctx.get` 可选——
  缺席时对应能力降级。
- 插件不自建 Agent 运行时、不自建消息通路：房间是真实会话、成员是真实子代理、发送永远走原生 composer。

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
- 流程任务的交互稿：[flow-ux.md](./flow-ux.md)；开发案：[flow-dev-plan.md](./flow-dev-plan.md)
- 流程故障恢复与通信优化开发案（v1.16.0 W1–W3 已实施；W4+ 待实施）：[flow-optimization-dev-plan.md](./flow-optimization-dev-plan.md)
- 仓库文档规则与插件索引：[docs/README.md](../../README.md)
- 根目录插件表：[README.md](../../../README.md)
- 插件源码与包内短版说明：[plugins/teamagents/README.md](../../../plugins/teamagents/README.md)
