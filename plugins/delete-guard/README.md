# 删除审批（delete-guard）

**完全权限 + 删除拦截**：权限菜单里多一个"🗑 删除审批"选项；只拦**工作区外**的文件删除，工作区内的构建/清理、写入、git、npm 全部照常。审批通过后把目录写入工作区根 `.allowlist`，以后该目录下的删除不再询问。

- 预设：`sandbox: danger-full-access` + `approval: ask`；
- 命令行删除：解析 `Remove-Item` / `del` / `rm` / `rmdir` / `Move-Item` 的源；
- 脚本删除：Node / Python 通过删除钩子拦截（MVP 未覆盖 PowerShell 脚本）；
- 审批：原生审批弹窗；批准后追加 `.allowlist`；拒绝则返回错误；
- **工作区根只有一个 `.allowlist`**：它同时是启用标记和白名单，`.allowlist` 受保护，防止 Agent 自己给自己授权。

## 安装

构建产物已随仓库提交：

```
git+https://github.com/zh880517/dsh_plugins.git#main&path:/plugins/delete-guard
```

装完后，权限菜单（输入框左侧）会出现 **"🗑 删除审批"**。选中它后：

1. 工作区内删除照常；
2. 工作区外删除触发审批；
3. 脚本里删工作区外文件会返回 `DELETE_GUARD_DENIED`，Agent 调 `delete_guard_approve` 申请；
4. 批准后目录写入工作区根 `.allowlist`，重试通过。

`.allowlist` 示例（首行状态行，下面一行一个目录）：

```
# delete-guard: enabled
# 一行一个目录（绝对路径或相对工作区根）；这些目录下的删除不再需要审批。
C:\Users\admin\AppData\Local\Temp\some-project
```

## 状态：启用 / 停用都在同一个文件里

没有单独的标记文件——首行 `# delete-guard: enabled|disabled` 就是状态：

| 首行 | 含义 |
|---|---|
| `# delete-guard: enabled` | 该工作区启用删除守卫，脚本钩子生效 |
| `# delete-guard: disabled` | 守卫暂停（例如你把预设切回"完全权限"），已批准的目录**保留** |
| 没有状态行 | 不是本插件的文件（同名 `.allowlist` 不会被当成守卫） |

- 选中"删除审批"预设时 Host 把状态改成 `enabled`；切回其它预设且没有活跃会话时改成 `disabled`；
- 只有 `disabled` 且一条目录都没有时才会删掉这个文件，避免工作区留空壳；
- 0.1.0 的独立标记 `.delete-guard` 已废弃，Host 遇到会顺手删掉。

## 边界（必读）

- **PowerShell 脚本（.ps1）不在 MVP 覆盖范围**：`pwsh` 固定 `-NoProfile`，没有通用删除钩子；直接 `Remove-Item` 命令仍会拦。
- Node/Python 钩子是**进程内**的：native 模块、`spawn` 出去的 `cmd`/`pwsh`、清掉 `NODE_OPTIONS`/`PYTHONPATH` 的脚本仍可绕过；这是防误删，不是安全边界。
- Node 钩子的路径**不能含空格**（`NODE_OPTIONS` 不支持）；含空格时自动跳过 Node 钩子，命令级删除仍有效。
- Python `-I` / `-S` 会跳过 `sitecustomize`。
- `git` 整体放行；`git clean -fdx` 可能删掉未跟踪的 `.allowlist`（状态与已批准目录会一起丢，需要重新审批）。
- **菜单是新增一项**：插件 patch 原样保留 base 的"仅可查看 / 工作区内修改 / 完全权限"，再新增"删除审批"；不会移除或改写完全权限的行为。
- 因为 Loader 的 config 覆盖是整体替换，patch 里必须重述 base 的三个预设；如果你自己加过自定义预设，需要把它合并进 `cordis.patch.yml` 的表里。
- **不自动创建 `.gitignore` 条目**：`.allowlist` 是机器本地状态，建议加进 `.gitignore`。

完整说明见 [docs/plugins/delete-guard/README.md](../../docs/plugins/delete-guard/README.md)。
