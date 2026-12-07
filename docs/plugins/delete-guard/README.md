# 删除审批（delete-guard）

**完全权限之外加一个“删除拦截”选项：只拦工作区外的文件删除，工作区内的构建、清理、写入、git、npm 照常。**

权限菜单里会出现 **“删除审批”**；选中后：

- 工作区内删除：直接放行；
- 工作区外删除：弹审批；批准后目录写入工作区根 `.allowlist`，以后该目录下的删除不再询问；
- 脚本删除：Node / Python 通过删除钩子拦截（MVP 未覆盖 PowerShell 脚本）；
- `.allowlist` / `.delete-guard` 受保护，防止 Agent 自己改白名单。

## 安装

```
git+https://github.com/zh880517/dsh_plugins.git#main&path:/plugins/delete-guard
```

安装后无需配置；在权限菜单选“🗑 删除审批”即可。插件 patch 会**原样保留** base 的“仅可查看 / 工作区内修改 / 完全权限”，并新增：

```yaml
delete-guard:
  sandbox: danger-full-access
  approval: ask
  name: 删除审批
  description: 完全权限；仅工作区外的文件删除需要审批，批准后目录写入 .allowlist
```

> Loader 的 config 覆盖是整体替换，所以 patch 里重述了 base 的三个预设（值与 base 完全一致）。如果你自己加过自定义预设，需要把本插件的表与自定义预设合并。

## 使用

### 直接删除命令

选中“删除审批”后执行：

```powershell
Remove-Item -Recurse D:\some\outside\dir
```

- 目标在工作区内 → 直接执行；
- 目标在工作区外且不在 `.allowlist` → 弹原生审批；
- 批准 → 目录写入 `.allowlist`，命令继续；
- 拒绝 → 返回 `DELETE_GUARD_DENIED`，命令不执行。

### 脚本删除（Node / Python）

```powershell
node cleanup.mjs
python cleanup.py
```

插件通过环境变量注入删除钩子：

- Node：`NODE_OPTIONS=--require <hooks>/node-delete-guard.cjs`；
- Python：`PYTHONPATH=<hooks>`，加载 `sitecustomize.py`。

钩子只在工作区根存在 `.delete-guard` 时生效；删除工作区外目标时抛 `DELETE_GUARD_DENIED`：

```
DELETE_GUARD_DENIED: delete "C:\...\x" is outside workspace "D:\proj" and not in .allowlist.
Call the delete_guard_approve tool with directory "C:\..." to request approval, then retry.
```

Agent 调 `delete_guard_approve({ directory })` → 原生审批 → 批准后写入 `.allowlist` → 重试脚本即可。

### 状态诊断

`delete_guard_status` 返回：当前预设、权限菜单可选预设、工作区根、`.allowlist` 条目、脚本钩子路径与是否可用。

## `.allowlist`

工作区根文件，一行一个目录，`#` 注释；相对路径按工作区根解析：

```
# delete-guard allowlist
C:\Users\admin\AppData\Local\Temp\some-project
D:\shared\data
```

语义：

- 工作区根本身**隐含允许**；
- 条目目录及其子目录的删除允许；
- 审批通过后由 Host 原子追加；
- `.allowlist` 与 `.delete-guard` 本身被保护：Agent 的 `write`/`edit`/删除、Node/Python 钩子写入都会被拒绝。

## 会做什么 / 不会做什么

会：

- 只改权限菜单选项与删除判定；写入、git、npm、构建全部放行；
- 直接命令行删除：解析 `Remove-Item` / `del` / `rm` / `rmdir` / `Move-Item` 源；
- Node/Python 脚本删除：钩子拦截；
- 审批通过后持久化目录到 `.allowlist`。

不会：

- **不覆盖 PowerShell 脚本（.ps1）**：`pwsh` 固定 `-NoProfile`，没有通用钩子；直接 `Remove-Item` 命令仍会拦。
- **不是安全边界**：native 模块、`spawn` 的 `cmd`/`pwsh`、清空环境变量的脚本可绕过；防误删足够，防对抗不够。
- **不拦读、写、git、npm**；`git clean -fdx` 不经过守卫，可能删掉未跟踪的 `.allowlist` / `.delete-guard`。
- **不自动创建 `.gitignore` 条目**：建议把 `.delete-guard` 加进 `.gitignore`；`.allowlist` 是否提交由你决定。

## 已知限制

- Node 钩子路径含空格时自动跳过（`NODE_OPTIONS` 不支持带空格路径）；命令级删除仍有效。
- Python `-I` / `-S` 跳过 `sitecustomize`。
- 钩子没有审批能力，只能抛错；审批由 `delete_guard_approve` 工具完成。
- 预设 patch 会重述 base 的三个默认预设；自定义预设需要手动合并，否则会被覆盖。
- 权限菜单的 SVG 图标由 DSH 客户端按 preset value 硬编码，插件无法注册自定义 SVG；本插件用 `name: 🗑 删除审批` 作为图标位。要与其他项一致的线稿图标，需要 shadow 权限选择器或修改 DSH 客户端。
- 审批依赖预设的 `approval: ask`；如果当前策略是 `never`，审批会失败并保守拒绝。

## 开发

```bash
npm run typecheck
npm test                       # tests/delete-guard/
npm run build -- --only delete-guard
```

## 文档

- 架构与实现：[design.md](./design.md)
- 仓库文档索引：[docs/README.md](../../README.md)
