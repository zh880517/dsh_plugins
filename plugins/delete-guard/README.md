# 删除审批（delete-guard）

**完全权限 + 删除拦截**：权限菜单里多一个“🗑 删除审批”选项；只拦**工作区外**的文件删除，工作区内的构建/清理、写入、git、npm 全部照常。审批通过后把目录写入工作区根 `.allowlist`，以后该目录下的删除不再询问。

- 预设：`sandbox: danger-full-access` + `approval: ask`；
- 命令行删除：解析 `Remove-Item` / `del` / `rm` / `rmdir` / `Move-Item` 的源；
- 脚本删除：Node / Python 通过删除钩子拦截（MVP 未覆盖 PowerShell 脚本）；
- 审批：原生审批弹窗；批准后追加 `.allowlist`；拒绝则返回错误；
- `.allowlist` / `.delete-guard` 受保护，防止 Agent 自己给自己授权。

## 安装

构建产物已随仓库提交：

```
git+https://github.com/zh880517/dsh_plugins.git#main&path:/plugins/delete-guard
```

装完后，权限菜单（输入框左侧）会出现 **“🗑 删除审批”**。选中它后：

1. 工作区内删除照常；
2. 工作区外删除触发审批；
3. 脚本里删工作区外文件会返回 `DELETE_GUARD_DENIED`，Agent 调 `delete_guard_approve` 申请；
4. 批准后目录写入工作区根 `.allowlist`，重试通过。

`.allowlist` 示例：

```
# delete-guard allowlist
C:\Users\admin\AppData\Local\Temp\some-project
```

## 边界（必读）

- **PowerShell 脚本（.ps1）不在 MVP 覆盖范围**：`pwsh` 固定 `-NoProfile`，没有通用删除钩子；直接 `Remove-Item` 命令仍会拦。
- Node/Python 钩子是**进程内**的：native 模块、`spawn` 出去的 `cmd`/`pwsh`、清掉 `NODE_OPTIONS`/`PYTHONPATH` 的脚本仍可绕过；这是防误删，不是安全边界。
- Node 钩子的路径**不能含空格**（`NODE_OPTIONS` 不支持）；含空格时自动跳过 Node 钩子，命令级删除仍有效。
- Python `-I` / `-S` 会跳过 `sitecustomize`。
- `git` 整体放行；`git clean -fdx` 可能删掉未跟踪的 `.allowlist` / `.delete-guard`（标记会在下一次工具调用时重建，allowlist 条目会丢，需要重新审批）。
- **菜单是新增一项**：插件 patch 原样保留 base 的“仅可查看 / 工作区内修改 / 完全权限”，再新增“删除审批”；不会移除或改写完全权限的行为。
- 因为 Loader 的 config 覆盖是整体替换，patch 里必须重述 base 的三个预设；如果你自己加过自定义预设，需要把它合并进 `cordis.patch.yml` 的表里。
- `git` 整体放行；`git clean -fdx` 可能删掉未跟踪的 `.allowlist` / `.delete-guard`（标记会在下一次工具调用时重建，allowlist 条目会丢，需要重新审批）。

完整说明见 [docs/plugins/delete-guard/README.md](../../docs/plugins/delete-guard/README.md)。
