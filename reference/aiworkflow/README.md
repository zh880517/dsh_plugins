# @aiworkflow/dsh-plugin

> **已停用（归档参考）**：这个插件不再安装、构建或发布。源码从 `plugins/aiworkflow/` 移到
> `reference/aiworkflow/`，作为以后其它工具的开发参考保留；不要把它当作可安装插件接入 profile。

DeepSeek Harness 插件：把流程画成图，Agent 一次只领一步。
Host 半用 `node:sqlite` 打开 `~/.aiworkflow/aiworkflow.db`，执行引擎复用
`shared/src/`（构建时内联）。

## 文档

完整文档（功能、界面、工具、数据、开发、边界）在仓库里：

- [docs/reference/aiworkflow/README.md](../../docs/reference/aiworkflow/README.md)
- 架构与决策：[design.md](../../docs/reference/aiworkflow/design.md)
- 编辑器交接：[editor.md](../../docs/reference/aiworkflow/editor.md)

## 开发参考

根目录的 `npm run build` / `check:plugin` / `release:plugin` / `market:plugin` 与
`install-profile.ps1` 只扫描 `plugins/`，不会处理这里的代码。测试仍在 `tests/aiworkflow/`，
可跑 `npm test`；手动检查类型：

```bash
node node_modules/typescript/bin/tsc -p reference/aiworkflow/tsconfig.json --noEmit
```

如果以后要复用这里的实现，请复制到新的 `plugins/<id>/` 并按仓库约定接入；
不要直接把归档目录当插件安装。
