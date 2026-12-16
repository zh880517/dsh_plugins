# @teamagents/dsh-plugin

DeepSeek Harness 插件：角色化多 Agent 协作。预定义角色（Agent 人格：身份描述 + 职责提示词 +
默认模型/强度），把普通会话升级成 IM 群聊房间——Lead 拆解任务并派发给真实子代理成员；
`@成员` 定向路由（只有被 @ 的成员处理），成员之间也能结构化 @ 交接。

**v1.14.0 起任务组分两种**（不能互相转化，复用只能复制）：

- **普通任务组**：角色阵容 + 团队约定。执行时 Lead 自由派发，无节点、无分支、无闸门。
- **流程任务组**：一张**流程图**。节点绑定角色（可多个，**并行**执行），每个角色声明退出本节点是否保留会话；
  节点有 >1 条出口时由 Lead 读「提示词 + 成员产出 + 各出口说明」调 `teamagents_flow_run` 的 `decide` 推进，
  出边 =1 自动前进；默认出口兜底未知/空分支，回边不限次数；运行中只有当前节点绑定的角色能被
  `teamagents_dispatch` 派发（派发闸门），坏图自动降级为普通组。
  房间开启后 Lead（房间主 Agent）章程会要求先 `teamagents_flow_run({action:'start', task})` 启动，
  并每步注入当前节点/下一步的流程运行态（v1.15.3）。

共同能力：角色库（**Agent preset 绑定**：角色专属工具与技能；8 个内置卡通头像 + 颜色染色）、
团队约定（≤4000 字符，开房时注入 Lead 与每个成员章程）、`@` 定向路由与成员间 mention、
成员栏（实时状态 / 停止 / **重置团队**）、会话临时目录 `.teamagents/<会话 id>/` 与产物 chip、
气泡 Markdown 渲染（标题 / 表格 / 列表 / 引用 / 分隔线）、角色与任务组复制、
AI 直接管理配置（`teamagents_role` / `teamagents_team`）。

房间顶部**节点执行状态条**（仅流程任务组）：八态（未开始 / 等待派发 / 执行中 / 等待分支 / 已完成 /
重试中 / 已暂停 / 已结束）、节点轨道（`✓` 已执行（含开始）、`×N` 执行次数、`↺` 当前重试、`!` 出错（已结束也保留）、
`⏸` 等待或暂停）、角色 chips（保留/重置 +
成员状态）、分支 chips（hover 看分支说明）、结束 5 秒后折叠成一行、坏图红条降级、窄屏收起详情。

> v1.14.0 是破坏性重构：开发流水线、循环（含方案审阅门）、`/rebuild`、一次性成员与会话策略
> （`lifecycle`）全部移除，旧库升级时对应列/表直接丢弃。

## 安装

DSH 侧栏 Plugins → Add plugin：`git+https://github.com/zh880517/dsh_plugins.git#main&path:/plugins/teamagents`；
本机开发用仓库根目录的 `.\scripts\install-profile.ps1 -Plugin teamagents`。

## 文档

完整文档（定位、快速上手、全量能力、工具与 REST 契约、数据与权限）在仓库里：

- [docs/plugins/teamagents/README.md](../../docs/plugins/teamagents/README.md)
- 架构与决策：[design.md](../../docs/plugins/teamagents/design.md)（§34 两种任务组、§35 气泡 Markdown）

## 开发

```bash
npm run build -- --only teamagents    # 生成 index.js / client.js（产物要提交）
npm run typecheck
npm test
```
