# 目录删除守卫（delete-guard）

**只拦截会删除 C 盘目录的调用，先让 AI 修复，AI 执意执行时才让你审批。**

它参考了社区事故
[#9173](https://github.com/deepseek-ai/deepseek-harness/discussions/9173)
（PowerShell 把 `$home = "…"` 当成可赋值变量，实际 `$home` 仍是只读自动变量
`$HOME`，随后 `Remove-Item $home -Recurse -Force` 删除了真实用户目录），也覆盖了
AI 写的 `.mjs` 测试脚本中再次出现 `$home` 删除的同类问题。

这是本仓库的第六个 DSH 插件，包目录 [`plugins/delete-guard/`](../../../plugins/delete-guard/)。

---

## 它怎么工作

### 0. 启用条件（仅完全权限）

- 只有当前会话的有效文件沙箱模式是 `danger-full-access`（即权限界面的「完全权限」）时才启用；
  `workspace-write` / `read-only` 不介入。
- 权限预设为「自动审查」（`auto`）时**不启用**：Auto 虽同样使用 full-access 文件沙箱，但已有自己的逐调用模型审查。
- 在 full-access 基础上单独调整审批策略、导致权限预设显示为 `custom` 时仍启用（仍属完全权限）。
- 判定实时读取 `ctx.sandboxPolicy.resolve({ session }).mode` 与 `ctx.permissionPresets.current(session)`；
  切换权限模式后下一次工具调用即按新状态处理。插件卸载或在非完全权限模式下，不检查也不拒绝任何调用。

### 1. 风险判定

一次操作同时满足以下条件才算风险：

1. 来自 `pwsh` 工具，或来自它启动的本地脚本（`.ps1`/`.mjs`/`.js`/`.cjs`/`.py`）；
2. 是目录删除（递归/强制删除、目录删除 API，或目标经检查确实是目录；通配符删除目录内容也算）；
3. 目标解析后位于 **C 盘**，且不在**当前用户个人临时目录**内
   （`os.tmpdir()` 与 `%USERPROFILE%\AppData\Local\Temp`）。

工作区如果本身在 C 盘，其下的 `dist`、`node_modules` 等目录也会被算作风险；
D 盘目录、临时目录内的目录、删除单个文件不触发。

### 2. 两段式交互

- **第一次（每个用户轮次一次）**：`deny`，不弹窗口。给模型的提示会列出目标目录，
  要求它**修复底层操作**，而不是改名/换 shell/换 API/编码混淆/起子进程/挪进脚本等
  方式绕过；并告诉它如果要执意删除，需要用专用工具提交目录和理由。
- **AI 执意执行**：调用宿主工具 `request_directory_delete_approval`，参数：

  ```json
  {
    "directories": ["C:\\Users\\alice\\AppData\\Local\\SomeCache"],
    "reason": "清理本次测试创建的缓存目录"
  }
  ```

  这时才弹出宿主审批框，展示目录、AI 给出的理由和中英提示。
- **用户批准**：工具主体把目录记入**本会话**授权（目录树：该目录及子目录）；
  AI 再执行实际删除时直接通过，之后整个会话再删这些目录也无需审批。
- **用户拒绝/取消**：不记录授权，实际删除无法执行。
- AI 不调用工具、只继续重试危险命令时，会继续被拒绝，不会弹出一个没有目录和理由的审批框。

“每个用户轮次一次”按会话里最新用户消息的序号判断；同轮后续尝试给较短的重复提示，
新一轮用户消息恢复完整提示。授权和提示状态只存在插件进程内存中，重载或重启失效。

### 3. 脚本侧是启发式，沙箱兜底

- `.ps1` 用同一套 PowerShell 扫描器读全文。
- `.mjs`/`.js`/`.cjs` 会提取字符串/模板字面量，对其中含 `Remove-Item` / `$home` 等
  的内容再按 PowerShell 规则扫描；也启发式识别 Node `rmSync`/`rm`/`rmdir*`/`rimraf`
  的递归目录删除，并解析 `os.homedir()`、`os.tmpdir()`、`process.env.*`、
  `path.join(...)`、`path.resolve(...)` 等静态目标。
- `.py` 同样先扫字符串里的 PowerShell 删除命令，并识别 `shutil.rmtree` / `os.rmdir`
   对可静态解析的主目录/C 盘路径的调用。
- 扫描失败、读不到脚本、动态拼接、`npm test` 间接脚本、跨脚本导入、符号链接等
  **可能漏判**；真正的系统层兜底是 DSH 的 `workspace-write` 沙箱（Windows 上是
  `pwsh-sandbox` 的 ACL 受限令牌）。建议让“生成并运行测试/清理脚本”的会话使用
  `workspace-write`，不要长期在 `danger-full-access` 下运行任意 AI 脚本。

---

## 安装与使用

本机开发（仓库根目录，`link:` 挂到缺省 desktop profile）：

```powershell
.\scripts\install-profile.ps1 -Plugin delete-guard
```

任意机器在 DSH 侧栏 **Plugins → Add plugin** 粘贴：

```
git+https://github.com/zh880517/dsh_plugins.git#main&path:/plugins/delete-guard
```

安装并启用插件后，只在会话处于「完全权限」（有效文件沙箱为 `danger-full-access` 且不是「自动审查」预设）
时生效；`只可查看`、`工作区内修改`、`自动审查` 模式不介入。无需命令或新增权限模式，没有自己的面板；
审批使用宿主的审批框。

审批弹窗还要求会话审批策略为 `ask`。默认的「完全权限」预设审批策略是 `never`：
此时风险仍会被识别并先拒绝，但 AI 执意提交的审批请求会被自动拒绝，不会弹窗也不会执行。
如果希望完全权限下也能弹窗，需要把审批策略设为 `ask`（此时权限预设可能显示为 `custom`，文件沙箱仍是 full access，插件仍启用）。

它不替代沙箱、不提供 UI，也不修改权限预设。

---

## 数据与权限

- 只监听 `tools/pre-execute`，只注册一个工具 `request_directory_delete_approval`；仅在上述完全权限条件下观察/拦截。
- 另读取 `permissionPresets` 与 `sandboxPolicy` 服务来判断当前权限模式，不修改它们。
- 不写文件系统、不执行被扫描的命令或脚本；脚本只作为文本读取（上限 512 KiB）。
- 状态按 live Session 存于内存；不写入 session 日志或磁盘。
- 不读取会话对话内容（只用 `snapshotEvents()` 找最新用户消息序号来按轮次计数）。
- 所有授权只在当前会话内存中生效。

---

## 已知限制

- 不是安全边界，只是启发式前置守卫；sandbox 才是执行层边界。
- 只处理 `pwsh`（及名字为 `powershell` 的工具），不处理 `bash`。
- 不处理 `apply_patch` 的单文件删除（它不能删除目录）。
- 仅在全文件权限（`danger-full-access`）且非 Auto 预设时启用；Auto 模式由 Auto review 自己逐调用审查。
- 不跟踪 `Set-Location`/`cd`；请用工具参数 `workdir`。
- 不展开包管理器脚本、运行时字符串拼接、动态调用（`& $cmd`、`Invoke-Expression`）。
- 非本地执行主机、非 Windows 主机上不保证匹配；只按字符串规范化路径，不解析符号链接。
- 多 token 表达式（如 `Join-Path`）不做完整求值。

---

## 开发

```bash
npm run typecheck
npm test
npm run build -- --only delete-guard
```

源码在 [`plugins/delete-guard/src/`](../../../plugins/delete-guard/src/)：

| 文件 | 职责 |
|---|---|
| `paths.ts` | Windows 路径归一化、C 盘/临时根/目录树判断 |
| `scan.ts` | PowerShell 词法扫描、脚本发现、JS/Python 启发式扫描 |
| `guard.ts` | 两段式状态机、提示文案、审批工具 |
| `host.ts` | 权限模式/沙箱判定、`tools/pre-execute` 注册、文件系统回调与生命周期 |

设计、决策和测试矩阵见 [design.md](./design.md)。
