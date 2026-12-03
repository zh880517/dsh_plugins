# TeamAgents（角色群组）

**把「一个复杂任务的普通会话」升级成「一个 IM 群聊」。**

预先定义**角色**（Agent 人格：身份描述 + 职责提示词 + 默认模型/强度）与**预分组**（角色阵容）；新建会话时
选一个分组，该会话即成为 TeamAgents 房间——主 Agent（Lead）就是这个会话本身，群成员是 Lead 派生出的
真实子代理会话。用户在原生输入框发任务（可 `@成员` 定向），Lead 拆解并派发；成员独立上下文干活、产出回群；
`@成员` 的消息只有被 @ 的角色处理。**核心价值：上下文隔离的团队协作，全部交互长在宿主既有 UI 上
（零新窗口、零自定义发送通路）。**

这是本仓库的第五个 DSH 插件，包目录 [`plugins/teamagents/`](../../../plugins/teamagents/)。
**v1.8.0 已完成 M1–M14**（v1.0.1 为总审修复波；v1.1.0 新增 AI 配置管理工具与关闭群聊文案修复；v1.1.1 补强配置工具返回信息；v1.2.0 新增一次性任务成员与会话临时目录；v1.3.0 新增角色 Agent Preset 绑定——角色专属技能与工具集；v1.4.0 插件数据迁入 DSH 数据根 `~/.dsh/teamagents/`；v1.5.0 新增角色卡通头像与颜色染色；v1.6.0 新增**开发流水线**——任务队列、按序自动推进、判定协议、重建与团队重置、进度条；v1.7.0 新增**分组级成员会话策略**——分组里可为每个成员单独选 单任务/常驻，覆盖角色库默认；v1.8.0 借鉴宿主 Agent Teams 的活性对账、任务板容量上限与建议性写域重叠提示，并把结算降级显式化）：角色/预分组配置页、新建会话开群、
群聊页签与成员栏、@按钮与 @定向路由、成员间 @、Lead 派发与停止、让 Agent 直接管理配置、一次性任务角色、
`.teamagents/<会话 id>/` 会话临时目录、**角色绑定 Agent preset（角色专属 Skill 只对该角色可见）**、**开发流水线（一次按顺序跑完任务列表）**、**同一角色在不同分组可用不同会话策略**全部可用（见下文「当前版本能做什么」）。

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

## 当前版本能做什么（v1.8.0）

### 配置页（左侧导航「TeamAgents」图标 → 整页面板，页内左导航切两个视图）

- **角色**：卡片列表 + 新建/编辑/删除。字段：名称（必填，**禁空白字符**——@ 文本解析按空白切段，含空格的名字无法被 @）、
  身份描述、职责提示词、默认模型与推理强度（下拉来自 `GET /teamagents/models`，留空 = 跟随 Lead 当前路由）、
  **生命周期（常驻成员 / 一次性任务成员）**、**Agent 组合（绑定 DSH 的 Agent preset，承载角色专属技能与工具集）**、
  **卡通人头像（8 个内置人头线稿头像，可用角色颜色染色，或「自动」按名字分配）**、头像色、排序、启用开关
  （卡片带启用/已停用与「一次性」徽标）。
  删除有确认（提示：仅影响此后开启的会话）。
- **预分组**：名称 + 描述 + 成员编排（从角色库下拉添加、上移/下移排序），卡片显示成员名。**成员行「会话策略」三态选择器（v1.7.0）**：
  为每个成员单独选 **跟随角色 / 单任务 / 常驻**——覆盖只属于这个分组，不改角色库本身（同一角色在「开发组」可单任务、在「联调组」可常驻）；覆盖态显示「已覆盖」徽标，
  跟随态显示弱化的「角色默认：…」。卡片带「N 名成员覆盖会话策略」计数。
- **角色「启用」真生效**：选择器只列启用角色；按分组开启时跳过停用角色（卡片计数同口径并标注）；
  已开启房间按 enable 时快照继续运行。

### AI 配置管理（在任意会话里直接说）

- **说人话就能改配置**：在任意普通会话（或房间 Lead）里让 Agent 直接增删改查角色与预分组——
  `teamagents_role` / `teamagents_team` 两件工具（对房间成员子代理不可见，叶子工人不该改全局配置）。
  示例说法：「**帮我建一个测试工程师角色，职责是写测试，然后编进评审组**」——Agent 会自己 list/create/update。
- **删除要显式确认**：工具要求 `confirm: true` 才删（缺省拒绝并列出影响面，不静默删除）；删除回执带被删对象的 `{ id, name }`，删角色还返回它被移出的预分组名。
- **查得到、改得准**：角色列表/写回执带 `teams`（该角色在哪些预分组里），`update` 回执带 `changed`（这次实际改了哪些字段，空数组＝无实际改动）——Agent 不必二次查询确认。
- **与配置页同口径**：工具与 REST 路由**共用同一服务层**（同一份字段校验、同一套三段式错误），两种入口行为一致。

### 一次性任务成员与会话临时目录（v1.2.0）

- **两种角色生命周期**：默认「常驻成员」——@/派发即答、跨任务保留上下文；「**一次性任务成员**」——每次派活都
  新开子代理会话（上下文干净、不复用上一轮），**任务完成即退场**（成员栏显示「已退场」），可再次派发（再开新会话）。
  适合「取文档 → 分析 → 产出一份新文档交给下游」这类干一次就结束的活。
- **分组里可逐成员覆盖（v1.7.0）**：角色库的「常驻 / 一次性」是**默认值**；预分组里可给每个成员单独选「跟随角色 / 单任务 / 常驻」，
  覆盖只在该分组生效——**同一角色在不同分组可用相反策略**，角色库本身不变。修改只影响此后开启的房间（已开启房间按开启时快照）。
- **Lead 编排下游**：一次性成员完成后照常以结算通知回到 Lead，由 Lead 决定下游并派发（成员章程要求它在回复末尾
  列出产物路径，Lead 把路径写进下游任务的 `context`）。Host 不做自动转投。
- **会话临时目录**：开启群聊时自动在工作区建 `.teamagents/<会话 id>/`（`.teamagents/.gitignore` 写入 `*`，不进
  `git status`），并把绝对路径注入 Lead 与成员章程——临时文件与中间产物都放这里，全群共享；目录**不自动清理**，
  不需要时可手动删除（删掉后下次开启会话/恢复时会重建）。
- **产物 chip**：群里消息正文中指向该临时目录的路径会被识别为「产物」，在气泡下方显示为 chip，点击复制路径。

### 角色专属技能：绑定 Agent Preset（v1.3.0）

- **角色 = Agent 组合**：给角色绑定一个 DSH Agent preset，成员拉起时就以该 preset 的 **persona / 工具集 / 技能集**
  运行（空 = 继承 Lead 的组合）。不同角色可以完全不同的装备。
- **专属于角色的 Skill**：角色技能放进 preset 的 `skill-filesystem.customSkillDirs`（只对该 preset 的 Agent 可见），
  **不要**放 `~/.dsh/skills` 或项目 `.dsh/skills`（那是全局根，所有 Agent 都能看到）。配置页「Agent 组合」下拉
  来自 `GET /teamagents/presets`；preset 未部署/已移除时派发会三段式提示重新选择。
- **本地投放**：技能放 `~/.dsh/role-skills/<角色>/<技能名>/SKILL.md`；在 profile 的 `cordis.patch.yml` 里声明
  preset（`skill-filesystem` + `tool-skill` + 角色所需工具，从 `standard` 精简复制）。**新增/修改 preset 需重启 DSH**；
  角色绑定本身保存即生效。
- **最小权限**：preset 决定工具集——「取文档」角色可以只给 fs + web + skill，不给 shell。

### 开发流水线：任务队列与按序自动推进（v1.6.0）

- **一次贴一批任务，按顺序跑完**：给 Lead 一份任务列表，Lead 用 `teamagents_pipeline_create` 声明流水线
  （阶段 → 角色映射，如 dev → review → test → push → deploy）与任务清单；任务按序逐条完成，前一条没到终态
  不会开下一条。整个流程由 Host 的结算事件自动驱动，Lead 不需要逐段转发。
- **判定协议**：门禁（review/test）成员的最终回复末行写 `PIPELINE_VERDICT: pass` 或 `PIPELINE_VERDICT: fail`；
  不通过就回退到指定阶段重做（默认最多 3 轮），耗尽则任务失败并暂停队列等你处理。**解析不出标记 = 暂停**，
  不默认通过也不默认失败。
- **上下文隔离（回答「群聊上下文怎么办」）**：群聊历史**不注入任何成员**，阶段间只传 Host 组装的结构化交接包
  （结论摘要 + 产物路径 + 重做原因）；开发/review/测试类一次性角色**每阶段新开子会话**（上下文干净），
  推送/部署类常驻角色**全程复用同一会话**——按角色生命周期混合，正是你要的形态。
- **重建与团队重置**：常驻成员长跑后上下文劣化，用 `rebuild` 换新会话（重装章程与当前 preset/技能面）；
  一批任务做完用 `reset_team` 把一次性成员清理回「未入群」，下一批 @ 到的就是全新子代理。
  （常驻成员压缩时，群聊 system 播报会附一句「建议 rebuild」。）
- **进度条**：群聊页签顶部固定条显示「任务 3/12 · 实现 login · dev ✓ review ● test ○ … · 第 2/3 轮」，
  阶段点形状区分会话策略（fresh 用 ○/●/✓，sticky 用 ◇/◆/✓）；右侧有暂停/继续/跳过/重试/重建按钮。
  **流水线只是 opt-in**：没声明流水线的房间，行为与旧版完全一致。

### 会话内（全部长在宿主原生 UI 上）

- **新建会话开房**：新建会话行右侧「角色群组」按钮 → 选预分组（或手选角色）→ 该会话成为 TeamAgents 房间；
  首条用户消息前可改选/关闭群聊。关闭动作叫「关闭群聊」，确认框两键为「关闭群聊 / 取消」
  （红色的是关闭：会删房间与群聊记录；取消只放弃对话框）。
- **群聊页签**（条件注册，房间会话才出现）：IM 气泡按作者区分样式与署名；`@名` 高亮、点击成员 chip 看成员卡片
  （实时状态/描述/模型）；正文里的文件路径可点击**复制路径**（toast 提示）；贴底才跟随新消息，上翻时出
  「有新消息 ↓」。
- **成员栏**（群聊页签右侧，可折叠）：每行两行布局——色点 + 角色名；状态徽标（未入群/空闲/执行任务中/
  已结束/出错）+ 模型徽标 + 停止按钮（仅执行中/出错显示）；行点击（或 Enter/Space）快捷 @ 该成员；
  折叠时「圆点 + N」提示有几人在跑。
- **@按钮**（输入框下方条目区）：弹成员选择浮层（单选/多选/全体成员/Lead）→ 在光标处插入 `@名 `；
  手打 @ 与按钮插入走完全相同的路由。
- **@定向路由**：`@成员` 的消息只有该成员处理（未入群自动拉起）；`@Lead` 或无 @ → Lead 处理；
  `@所有人` → 全体成员（**不含 Lead**）。成员收到的是私有消息（不带全群历史）。
- **成员间 @**：成员用 `teamagents_mention` 交接给另一成员（Host 中转）或 @Lead（原生 relay）；
  同向连续 @ 有防 ping-pong 保护。
- **Lead 派发**：Lead 用 `teamagents_dispatch` 派任务；成员首次被派发/@ 时惰性拉起（一次调用入群开工），
  完成后原生 settlement 通知 Lead 继续编排；成员执行中可在成员栏点「停止」中断。
- **Agent 工具 ×12**（都按调用者身份条件可见）：Lead 侧 `teamagents_dispatch`（可选 `writeScopes` 声明写域，重叠时只提示不阻止） / `teamagents_post` /
  `teamagents_roster` / `teamagents_room_context` + 流水线四件 `teamagents_pipeline_create` /
  `teamagents_pipeline_status` / `teamagents_pipeline_control` / `teamagents_reset_team` +
  活性对账 `teamagents_reconcile`（成员/阶段卡 running 时按宿主活性纠正），成员侧
  `teamagents_mention`，任意非房间成员会话侧 `teamagents_role` / `teamagents_team`（AI 配置管理）。
- **Host REST**（与宿主同源 `/teamagents` 前缀）：`state`（诊断，含数据目录 `db.home/path/migratedFrom`）、`models`、`presets`（Agent preset 列表）、角色 CRUD（含 `lifecycle` / `agentPreset`）、预分组 CRUD（`POST`/`PUT` body `{ name?, description?, roleIds? | members? }`，`members[].lifecycle` 为逐成员会话策略覆盖；`GET /teams` 成员含生效值 `lifecycle` 与覆盖值 `lifecycleOverride`）、
  `sessions/:id`（房间状态，含成员 `lifecycle` / `agentPreset` 与会话临时目录 `scratchDir`）、`sessions/:id/enable|disable`（按分组开启时名册快照取分组生效值）、
  `sessions/:id/messages`（增量轮询）、`sessions/:id/interrupt`（停止成员）、
  `sessions/:id/pipeline`（流水线台账，群聊页签 2s 轮询）、`sessions/:id/pipeline/control`（暂停/继续/跳过/重试/重建）、
  `sessions/:id/rebuild`（常驻成员换新会话）、`sessions/:id/reset-team`（团队重置）。
- **数据**落 `~/.dsh/teamagents/teamagents.db`（`node:sqlite`，单连接 WAL，懒打开）；群聊消息是会话日志的
  派生投影（缓存；Lead 会话可重放对齐补齐，成员会话离线事件不回补，P2）。

---

## 快速上手（三步）

1. **建角色 → 建分组**：左侧「TeamAgents」→「角色」新建（如 Dev / Reviewer，名字别带空格）→「预分组」
   把角色编入一个组。
2. **新建会话开房**：新建会话行点「角色群组」→ 选分组（首条消息前还能换/关闭群聊）。
3. **开工**：在原生输入框发任务；要定向就让某人处理——点 **@按钮** 选人，或直接打 `@Dev 帮我看下…`；
   群聊页签看各角色产出，成员栏可快捷 @ 或停止成员。

---

## 开发流水线怎么用（v1.6.0 使用姿势）

1. **建角色 → 建分组**：开发/review/测试类角色设「一次性任务成员」（fresh，每阶段新会话），推送/部署类设
   「常驻成员」（sticky，全程同一会话），编进同一个预分组。**每个成员的策略有两种配法**：角色库的「生命周期」是默认值；
   也可以在**预分组 → 成员行「会话策略」**里逐成员覆盖成 跟随角色 / 单任务 / 常驻——覆盖只属于这个分组、不改角色库，
   所以同一角色在不同分组可以用不同策略（例：开发组里 Dev 单任务、联调组里 Dev 常驻）。
2. **新建会话开房**：新建会话选这个分组，房间开启；在群里把任务清单直接发给 Lead（例如「按顺序做这 5 条：
   1) … 2) …」，可附每条验收口径）。
3. **让 Lead 建流水线**：让 Lead 用 `teamagents_pipeline_create` 声明阶段 → 角色映射与任务列表（它会先查
   `teamagents_roster` 确认角色名）。创建后首任务立即激活，自动模式直接派发 dev 阶段。
4. **看进度**：群聊页签顶部进度条显示任务序/阶段点/轮次（fresh ○●✓，sticky ◇◆✓），阶段流转有 system 播报；
   成员回复里能看到判定标记行。Lead 可用 `teamagents_pipeline_status` 随时报台账。
5. **需要时干预**：暂停/继续（pause/resume）、跳过一条（skip）、重试失败阶段（retry）、给常驻成员换新会话
   （rebuild）；一批任务做完用 `reset_team` 清空一次性成员簿记，再贴下一批任务建新流水线
   （典型节奏：跑完 → teardown → reset_team → 下一批）。

---

## 路线

**v1.1.0（M1–M7）已完成**：配置页 → 开房/章程/投影 → 派发/成员/状态机 → @路由/mention/停止 →
UX 打磨（@高亮、文件链接、快捷 @、可访问性）→ AI 配置管理工具（`teamagents_role` / `teamagents_team`）与
关闭群聊文案修复 → 发版与安装验证。**v1.1.1**：配置工具返回信息补强（`teams` / `changed` / 删除身份回执）。
**v1.2.0（M8）**：一次性任务成员（每次派发新开会话、完成即退场）+ 会话临时目录 `.teamagents/<会话 id>/`
+ 产物识别 chip + 容量口径修正（容量池是并发子代理数，空闲成员不占槽）。
**v1.3.0（M9）**：角色绑定 Agent Preset——角色专属 Skill 与工具集随 preset 作用域走（只有该角色成员可见），
配置页可选预设、派发透传、预设不存在三段式自愈。**v1.4.0（M10）**：插件数据从 `~/.teamagents/` 迁入 DSH 数据根 `~/.dsh/teamagents/`（旧库自动复制迁移、旧文件保留），`state` 暴露 `db.home/path/migratedFrom`。**v1.5.0（M11）**：角色头像——8 个内置卡通人头像 SVG 线稿、按角色颜色染色、「自动」按名字分配，七处展示面统一（角色卡/表单/成员栏/气泡/成员卡/@浮层/hero）。完整出口标准见 [design.md](./design.md) §15。**v1.6.0（M12）**：开发流水线——房间级任务队列、按序自动推进、`PIPELINE_VERDICT` 判定协议与失败策略、fresh/sticky 混合会话策略、`rebuild`（换新会话）与 `reset_team`（团队重置）、群聊页签进度条与控制按钮（§22，D43–D59）。**v1.7.0（M13）**：分组级成员会话策略——预分组里可为每个成员单独选 单任务/常驻（覆盖角色库默认），同一角色在不同分组可用不同策略；`team_members.lifecycle`（迁移 v8）、`teamagents_team` 的 `members` 参数与 REST `members` 写路径、配置页成员行三态选择器与徽标（§23，D60–D61）。**v1.8.0（M14）**：借鉴宿主 Agent Teams 的三件能力——活性对账（新增 `teamagents_reconcile`，漏 `subagent/end` 时按宿主活性自动纠正卡住的成员/阶段）、任务板容量上限（每房 200 行、超限三段式拒绝且不裁剪）、`writeScopes` 建议性写域重叠提示（只提示不阻止，迁移 v9）；另把结算降级（结论档案落盘失败）显式化进 `pipeline_status`。与宿主「智能体团队协作」**无依赖**、房间内不需要开启（§24，D62–D68）。

P2 展望（未排期）：

- SSE / 逐 token 流式（现在轮询 2s/6s）
- 文件链接接宿主右栏文档预览（现在点击复制路径）
- 成员全量重放对齐、成员栏全局右栏版
- 流水线：自动 rebuild（压缩即换会话）、每阶段独立尝试计数、任务全览浮层/阶段时间线、并行多任务（§22.12）
- 折叠态持久化、已有会话开启、孤儿房间清理、房间内共享任务板接官方 Agent Teams 本体（已借鉴其活性发现/容量上限/写域提示三件，见设计 §24 / D62–D68）
- 成员间任意自由消息（P3）

---

## 设计思想（摘要）

1. **房间即会话** — TeamAgents 房间就是一个普通 DSH 会话（开启功能后）：工具调用、权限沙盒、上下文压缩、
   fork/恢复、原生输入框全部照旧；插件只增加页签、成员栏、@路由与群聊投影。
2. **会话日志是唯一事实源** — 群消息流是插件对多份会话日志的派生投影，SQLite 消息表是缓存（Lead 会话可重放对齐补齐；成员会话离线事件不回补，P2）。
3. **派发是引导，不是约束** — Lead 章程引导它按「群主」行事；原生 `subagent` / `send_message` 能力保留。
4. **@即路由，严格 IM 语义** — `@成员` → 只有该成员处理；`@Lead` 或无 @ → Lead 处理；`@所有人` → 全体成员（不含 Lead）。
5. **角色配置确定性注入** — 成员提示词、模型、强度由 Host 从角色快照直接组装，不经 Lead 转述。
6. **降噪投影** — 工具调用、reasoning、settlement 通知不进群消息流；群里只有用户/Lead/成员发言与少量系统事件。

完整架构、数据流、61 条决策记录（D1–D61）与已知局限见 [design.md](./design.md)。

---

## 数据与权限

- 数据目录 `<DSH_HOME>/teamagents/`（默认 `~/.dsh/teamagents/`，与 DSH 的 `sessions/`、`storages/`、`skills/` 等并列），
  数据库 `teamagents.db`；首次使用自动建库并跑迁移。旧版放在 `~/.teamagents/` 的库在首次打开时自动复制到新位置
  （旧文件保留作备份，可手动删）。测试/开发用 `TEAMAGENTS_HOME` 重定向，不污染真实 home。
- Host 半只注册 `ctx.webServer` 的 `/teamagents` 前缀路由，与宿主同源；不另起端口、不要 token。
- Host 半依赖 DSH 的 `webServer` / `tools` / `agents` / `subagents` 四个服务（缺任一不激活）；
  `llm`（模型预检/模型目录）与 `sessionQuery`（enable 的会话核验、重放对齐）经 `ctx.get` 可选——
  缺席时对应能力降级（预检/目录留空、重放对齐跳过；enable 无法核验会话时 503 三段式）。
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
- 仓库文档规则与插件索引：[docs/README.md](../../README.md)
- 根目录插件表：[README.md](../../../README.md)
- 插件源码与包内短版说明：[plugins/teamagents/README.md](../../../plugins/teamagents/README.md)



