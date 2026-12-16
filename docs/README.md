# docs 目录说明

本目录分三部分，规则不同：

| 目录 | 性质 | 生命周期 |
|---|---|---|
| `docs/`（根） | **跨插件项目文档**：文档规则、仓库级设计、共享约定 | 长期保留，随代码演进更新 |
| `docs/plugins/<id>/` | **单个插件的文档**：`<id>` 与 `plugins/<id>` 一一对应 | 长期保留，跟插件一起演进 |
| `docs/reference/<name>/` | **归档代码的参考文档**：不再安装 / 发布的代码说明 | 随归档代码保留 |
| `docs/dev/` | **开发临时文档**：阶段笔记、待处理项、审计记录 | 开发完成且验证通过后**删除**；结论回写正式文档 |

临时文档只服务于开发过程，不承担长期知识沉淀职责——最终有效的设计结论应回写进插件文档或根目录正式文档，
而不是留在 `docs/dev/` 里。2026-10-29 已按此约定删除三份“已实施”的设计笔记；2026-10-30 把编辑器交接
从 `docs/dev/` 吸收进 `docs/reference/aiworkflow/editor.md`（该插件现已停用归档）。

## 插件文档

每个插件必须有 `docs/plugins/<id>/`，最小内容：

| 文件 | 必选 | 内容 |
|---|---|---|
| `README.md` | 是 | 定位、安装 spec、功能、边界、数据与权限、开发命令、文档索引 |
| `design.md` | 是 | 架构、数据流、关键决策与取舍 |
| `<topic>.md` | 否 | 单主题深入（如 `editor.md`） |

| 插件 | 文档入口 | 代码目录 | 市场条目 |
|---|---|---|---|
| handoff | [docs/plugins/handoff/README.md](./plugins/handoff/README.md) | `plugins/handoff/` | `@handoff/dsh-plugin` |
| kinemesh | [docs/plugins/kinemesh/README.md](./plugins/kinemesh/README.md) | `plugins/kinemesh/` | `@kinemesh/dsh-plugin` |
| delete-guard | [docs/plugins/delete-guard/README.md](./plugins/delete-guard/README.md) | `plugins/delete-guard/` | `@delete-guard/dsh-plugin` |
| stock-push | [docs/plugins/stock-push/README.md](./plugins/stock-push/README.md) | `plugins/stock-push/` | `@stock-push/dsh-plugin` |
| teamagents | [docs/plugins/teamagents/README.md](./plugins/teamagents/README.md) | `plugins/teamagents/` | `@teamagents/dsh-plugin` |

归档参考（不参与安装 / 构建 / 发布 / `check:docs`）：

| 代码 | 文档入口 | 说明 |
|---|---|---|
| `reference/aiworkflow/` | [docs/reference/aiworkflow/README.md](./reference/aiworkflow/README.md) | 原 `@aiworkflow/dsh-plugin`，已下架，不在 `market/index.json` 中 |

单主题深入文档：kinemesh 的**第三方 Agent 安装说明**（给 Claude Code / Codex / 其它 Agent 的
Skill/CLI/MCP 安装，含可直接转发的链接）见
[plugins/kinemesh/install-skill.md](./plugins/kinemesh/install-skill.md)。

## 链接规则（`npm run check:docs` 会校验）

1. 根 `README.md` 的「插件」表必须有一行链到 `docs/plugins/<id>/README.md`；
2. 本文件的「插件文档」表必须有同一链接；
3. `plugins/<id>/README.md`（包内短版）必须链到 `docs/plugins/<id>/`；
4. `docs/plugins/` 下不允许有孤儿目录（没有对应插件包）；
5. `market/index.json` 必须有该插件的条目。

`docs/reference/` 下的归档文档不参与以上校验；停用插件时应把文档同步移到该目录。

新增插件时按 `npm run check:docs` 的报错补齐即可；模板见 `docs/plugins/handoff/`。

## 其他文档

- 多插件仓库改造与文档布局（已实施）：[2026-10-30-multi-plugin-repo-design.md](./2026-10-30-multi-plugin-repo-design.md)
- 待处理项（临时）：[dev/PENDING.md](./dev/PENDING.md)
- 2026-10-29 审计报告（临时）：[dev/2026-10-29-audit.md](./dev/2026-10-29-audit.md)
  - 审计修复补丁：[dev/2026-10-29-audit-fixes.patch](./dev/2026-10-29-audit-fixes.patch)（已应用到源码，保留作记录）
  - 复现用例：[dev/2026-10-29-audit-repro.test.ts](./dev/2026-10-29-audit-repro.test.ts)（复制到 `tests/` 运行）

> 项目以 DeepSeek Harness 插件为主；DSH 以外的 AI Agent 形态只支持 Skill 与 MCP
> （不做独立服务、install / hook 宿主集成或其它 Agent 客户端深度适配）。
