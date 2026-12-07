# delete-guard 设计

**目标：在“完全权限”之外增加一个删除拦截选项，只拦工作区外的文件删除；写入、git、npm、构建照常。**

## 1. 需求边界

- 权限菜单里出现 **“删除审批”**（`delete-guard`）选项；
- 工作区内删除：放行；
- 工作区外删除：审批，批准后目录写入工作区根 `.allowlist`；
- 只拦删除：写入、git、npm、构建都不拦；
- `.allowlist` 不能被 Agent 改写，否则白名单可自我授权。

## 2. 权限选项

DSH 的 `permissionPresets` 没有通用 `registerPreset`；Auto review 用的是固定的 `registerAuto`。Loader 的 config 覆盖是整体替换，所以插件 patch **重述 base 的三个默认预设**（值与 base 完全一致）并追加 `delete-guard`：

```yaml
read-only:          { sandbox: read-only,          approval: ask }
workspace-write:    { sandbox: workspace-write,    approval: ask }
danger-full-access: { sandbox: danger-full-access, approval: never }
delete-guard:       { sandbox: danger-full-access, approval: ask, name: 删除审批, ... }
```

这样菜单保留原来的“仅可查看 / 工作区内修改 / 完全权限 / 自动审查”，只多一项“删除审批”；完全权限的行为不变。代价是：用户自定义预设必须合并进同一个表，否则会被整体替换。`configEditor` 在 HMR 事务里不可用（实测 “HMR transactions cannot be nested”），所以不在运行时改预设表。

插件在 `tools/pre-execute` 里读 `permissionPresets.current(session)`；只有 `delete-guard` 时生效。

## 3. 数据文件

工作区根**只有一个文件** `.allowlist`：状态行 + 目录清单写在一起。

```
# delete-guard: enabled
# 一行一个目录（绝对路径或相对工作区根）；这些目录下的删除不再需要审批。
C:\Users\admin\AppData\Local\Temp\some-project
```

- 首行 `# delete-guard: enabled|disabled` 是启用标记，Host 与两个脚本钩子都按它判断；
- 其余非 `#` 行是允许目录；工作区根隐含允许；
- 没有状态行的同名文件视为“不是 delete-guard 的”，钩子不认（避免误伤别的工具）。

Host 在会话进入 `delete-guard` 时把状态写成 `enabled`（已经是 enabled 就不动文件，避免每次工具调用都重写）；离开且没有其它活跃会话时写成 `disabled`，已批准目录保留；`disabled` 且一条目录都没有时删掉文件，避免工作区里留空壳。0.1.0 的独立标记 `.delete-guard` 已废弃，Host 遇到旧文件会顺手清掉。

合并的理由：两个文件表达的其实是同一件事（“这个工作区启用了删除守卫 + 允许删哪些目录”），拆开只会带来同步负担和“标记在、白名单没了”的半启用状态；把停用写进状态行后，停用不必再牺牲已批准的目录。

## 4. 判定

### 4.1 命令层

`tools/pre-execute` 对 `pwsh` / `bash` 解析命令：

- 只识别删除命令：`Remove-Item`、`del/erase`、`rm`、`rd/rmdir`、`Move-Item` 的源；
- 目标在工作区/`.allowlist` 内 → 放行；
- 目标在工作区外 → `ctx.approval.request`；
  - `allowed-once` → 目录追加 `.allowlist`，继续执行；
  - 其它 → `DELETE_GUARD_DENIED`；
- 写/重定向或删除 `.allowlist` → 直接拒绝；
- `git` 整体跳过；脚本宿主（node/python）不解析，交给钩子。

### 4.2 脚本层

Host 在插件启动时注入环境变量：

- Node：`NODE_OPTIONS=--require <hooks>/node-delete-guard.cjs`；
- Python：`PYTHONPATH=<hooks>`（`sitecustomize.py`）。

钩子逻辑：

1. 从 `process.cwd()` 向上找最近的 `.allowlist`：带 `# delete-guard:` 状态行才算本插件的守卫文件；状态 `disabled` 或找不到 → 完全 no-op；
2. 读同一个文件的目录行，得到允许目录；
3. 包装删除 API：
   - Node：`fs.rm/rmdir/unlink`（sync/async/promises）、`rename` 源、写保护文件；
   - Python：`os.remove/unlink/rmdir/rename`、`shutil.rmtree/move`、`builtins.open` 写保护文件；
4. 工作区外删除未授权 → 抛 `DELETE_GUARD_DENIED`，错误里给出目录和“调用 `delete_guard_approve`”。

钩子是 best-effort：native 模块、spawn 的子进程、清空环境变量、Python `-I/-S` 都能绕过；这是防误删，不是安全边界。

### 4.3 审批工具

`delete_guard_approve({ directory })`：

- 校验当前预设；
- `ctx.approval.request` 弹原生审批；
- 批准后 `appendAllowlist` 原子写入；
- 返回 `{ ok, added }`；拒绝抛错。

## 5. 关键取舍

- **不做全量写入沙箱**：AclSandbox 已验证，但它限制所有写类操作；用户要求只拦删除，所以用命令层 + 运行时钩子，避免打断正常工具链。
- **不做 PowerShell 脚本钩子**：`pwsh` 固定 `-NoProfile`，没有通用入口；强行做需要自定义 shell 执行器，留到第二期。
- **审批用原生 approval 而非自定义 UI**：预设 `approval: ask` 已经提供弹窗；Host 直接 `ctx.approval.request` 拿到 `allowed-once`，才能可靠地写 `.allowlist`。
- **保护文件**：`.allowlist` 是唯一非删除拦截；否则白名单可被 Agent 改写，整个机制失效。
- **标记与白名单合一个文件**：少一个文件、少一次同步；“启用但白名单被删”这类半启用状态自然消失。停用写状态行而不是删文件，已批准目录不丢。
- **Node 钩子路径不能含空格**：`NODE_OPTIONS` 不支持带空格路径（引号也被 Node 当字面量）；含空格时跳过 Node 钩子，命令级删除仍有效。

## 6. 已知限制

- PowerShell 脚本不覆盖；
- 钩子可绕过（native/spawn/env）；
- `git clean -fdx` 可能删掉未跟踪的 `.allowlist`；状态与已批准目录一起丢失，下次工具调用会重建为 `enabled` 的空清单，需要重新审批；
- 审批策略为 `never` 时审批失败，保守拒绝；
- 权限菜单的 SVG 图标由 DSH 客户端按 preset value 硬编码，插件无法注册自定义 SVG；本插件用 `name: 🗑 删除审批` 作为图标位。要与其他项一致的线稿图标，需要 shadow `conversation.input.permission` 或修改 DSH 客户端。
- `.allowlist` 是机器本地状态，建议加入 `.gitignore`，插件不自动改用户的 git 配置。

## 7. 测试

`tests/delete-guard/guard.test.ts`：

- 删除命令解析：工作区内外、git 跳过、move 源、保护文件、嵌套 pwsh、allowlist 追加；
- 单一守卫文件：工作区根只有 `.allowlist`、状态行启用/停用、停用保留已批准目录、无条目时清理文件、0.1.0 旧标记清理、外来同名文件不认；
- 安全：用户目录/盘根不作为工作区；
- Node 钩子：内/外/allowlist 目录删除、`disabled` 放行、写 `.allowlist`；
- Python 钩子：内/外删除、`disabled` 放行、写 `.allowlist`。

## 8. 后续

- PowerShell 脚本：自定义 shell 执行器 + 删除只读 ACL 沙箱；
- 审批后只授权“本次删除”而不是目录（需要更细的账本）；
- 把 `.allowlist` 放到工作区外，彻底防 Agent 改写；
- 设置页/状态 UI。
