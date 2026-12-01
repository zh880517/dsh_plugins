# @teamagents/dsh-plugin

DeepSeek Harness 插件：角色化多 Agent 群聊协作。预先定义角色（Agent 人格：身份描述 + 职责提示词 +
默认模型/强度）与预分组（角色阵容），新建会话时选一个分组，把普通会话升级成 IM 群聊房间——Lead 拆解任务
并派发给真实子代理成员，`@成员` 定向路由。当前 M1：独立配置页（角色/预分组管理），房间与协作从 M2 起交付。

## 安装

DSH 侧栏 Plugins → Add plugin：`git+https://github.com/zh880517/dsh_plugins.git#main&path:/plugins/teamagents`；
本机开发用仓库根目录的 `.\scripts\install-profile.ps1 -Plugin teamagents`。

## 文档

完整文档（定位、里程碑路线、设计思想、REST 契约、数据与权限）在仓库里：

- [docs/plugins/teamagents/README.md](../../docs/plugins/teamagents/README.md)
- 架构与决策：[design.md](../../docs/plugins/teamagents/design.md)

## 开发

```bash
npm run build -- --only teamagents    # 生成 index.js / client.js（产物要提交）
npm run typecheck
npm test
```
