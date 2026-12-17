# @delete-guard/dsh-plugin

DeepSeek Harness 插件：**目录删除守卫**。只拦截 C 盘中除用户个人临时目录以外的目录删除：

- 每个用户轮次第一次遇到风险操作：`deny` 并把修复要求返回给模型，**不弹审批**；
- 模型仍坚持删除时，必须调用 `request_directory_delete_approval`，带上
  `directories`（要删的目录）和 `reason`（理由），此时才弹出宿主审批框；
- 用户批准后，本会话内删除这些目录及其子目录直接通过。

只在会话处于「完全权限」（有效文件沙箱为 `danger-full-access` 且不是「自动审查」预设）时启用；
`只可查看` / `工作区内修改` / `自动审查` 模式不介入。判断依据是 `tools/pre-execute` 上的
Host 侧扫描：`pwsh` 命令文本，以及由命令启动的 `.ps1` / `.mjs` / `.js` / `.cjs` / `.py`
脚本的启发式内容扫描。它不替代沙箱：动态拼接、包管理器脚本、跨脚本导入等漏判由
`workspace-write` 沙箱兜底。审批弹窗需要会话审批策略为 `ask`。

## 文档

- [完整文档](../../docs/plugins/delete-guard/README.md)
- [设计文档](../../docs/plugins/delete-guard/design.md)

## 开发

```bash
npm run build -- --only delete-guard
npm run typecheck
npm test
```
