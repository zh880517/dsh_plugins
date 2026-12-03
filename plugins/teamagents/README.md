# @teamagents/dsh-plugin

DeepSeek Harness 插件：角色化多 Agent 群聊协作。预先定义角色（Agent 人格：身份描述 + 职责提示词 +
默认模型/强度）与预分组（角色阵容），新建会话时选一个分组，把普通会话升级成 IM 群聊房间——Lead 拆解任务
并派发给真实子代理成员；`@成员` 定向路由（只有被 @ 的成员处理），成员之间也能结构化 @ 交接。

**v1.7.0 完整能力（自 v1.0.0 起）**：角色/预分组配置页（角色「启用」真生效、**生命周期：常驻 / 一次性任务成员**、
**预分组成员级会话策略覆盖：分组里可为每个成员单独选 单任务/常驻（覆盖角色库默认，同一角色在不同分组可不同）**、
**Agent 组合绑定（角色专属 Skill 与工具集）**、**8 个内置卡通人头像（线稿）+ 颜色染色（或按名字自动）**）、新建会话开群、群聊页签（@高亮、成员卡片、文件路径复制、滚动跟随、
**产物 chip**）、成员栏（五态徽标/模型徽标/停止/折叠计数/行点击快捷 @/**一次性徽标与「已退场」**）、@按钮与 pre-step @路由、
成员间 mention、Lead 派发与成员惰性拉起、**一次性成员每次派发新开会话、完成即退场**、**会话临时目录
`.teamagents/<会话 id>/`**、11 个 Agent 工具（含 **AI 配置管理**：任意会话里让 Agent 直接增删改角色与预分组；
**开发流水线四件**：`teamagents_pipeline_create` / `_status` / `_control` + `teamagents_reset_team`）与全部 REST 路由
（房间状态/消息轮询/停止成员/Agent preset 列表/**流水线台账与控制/成员重建/团队重置**）；
**开发流水线（v1.6.0）**：房间级任务队列、按序自动推进、`PIPELINE_VERDICT` 判定协议与失败回退、fresh/sticky 混合会话策略、
`rebuild` 换新会话、`reset_team` 团队重置、群聊页签进度条与控制按钮；
**分组级成员会话策略（v1.7.0）**：`team_members.lifecycle` 三态覆盖（跟随即角色库 / 单任务 / 常驻）、`teamagents_team` 的 `members` 参数与 REST 写路径、配置页成员行三态选择器（生效值直接决定流水线阶段的 fresh/sticky）；
插件数据落 DSH 数据根 `~/.dsh/teamagents/`（旧库自动迁移）。

## 安装

DSH 侧栏 Plugins → Add plugin：`git+https://github.com/zh880517/dsh_plugins.git#main&path:/plugins/teamagents`；
本机开发用仓库根目录的 `.\scripts\install-profile.ps1 -Plugin teamagents`。

## 文档

完整文档（定位、快速上手、全量能力、路线与 P2 展望、REST 契约、数据与权限）在仓库里：

- [docs/plugins/teamagents/README.md](../../docs/plugins/teamagents/README.md)
- 架构与决策 D1–D61：[design.md](../../docs/plugins/teamagents/design.md)

## 开发

```bash
npm run build -- --only teamagents    # 生成 index.js / client.js（产物要提交）
npm run typecheck
npm test
```

