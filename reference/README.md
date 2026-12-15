# reference — 已停用代码（开发参考）

这里存放已下架插件的源码，仅供后续工具开发参考，**不参与构建、市场索引、发布与安装**。

- `aiworkflow/`：原 `@aiworkflow/dsh-plugin`（AI 工作流）。安装条目已从 `market/index.json`、根 README
  与 `scripts/install-profile.ps1` 的插件发现范围（`plugins/`）移除；文档在 `docs/reference/aiworkflow/`。
- 参考测试仍留在 `tests/aiworkflow/`，`npm test` 会继续跑它们。
- 复用这里的实现时，请新建 `plugins/<id>/` 并遵守仓库的插件约定，不要把归档目录直接装进 profile。
