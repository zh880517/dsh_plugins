# 目录删除守卫（delete-guard）设计文档

日期：2026-12-16（2026-12-17 调整启用条件）
状态：v0.1.1 已实施
适用范围：`plugins/delete-guard/`

## 1. 定位

一个只拦截 **C 盘目录删除** 的 DSH Host 插件。它不替代沙箱、不执行模型审查，也不处理普通文件删除：

- 风险操作：在 `pwsh` 命令或由它启动的脚本里删除 **C 盘目录（或其内容）**，且目标不在 **当前用户个人临时目录** 内。
- 第一次遇到风险操作：返回 `deny` 并给模型一条纠错提示，**不弹用户审批**。
- 模型坚持要做：必须通过一个专用工具提交「要删除的目录 + 理由」，此时才弹出 DSH 现有审批框。
- 用户批准后：这些目录（及子目录）在本会话内直接放行；用户拒绝则不记录授权。

不做的范围：

- 不拦截删除单个文件（`Remove-Item file.txt`、`fs.unlink` 等）；但删除目录内容（如 `C:\dir\*`）算目录删除。
- 不处理 D 盘及其他盘符；不处理 `bash` 工具；不处理 `apply_patch`（它不能删除目录）。
- 不解析任意运行时拼接的路径；不会执行脚本或命令来求值。
- 不是安全边界：真正的兜底是 DSH 的 `workspace-write` 沙箱。脚本内容扫描是启发式，用于提前给模型修复提示。

### 1.1 启用条件：仅全文件权限、排除 Auto

- 插件只在会话的有效文件沙箱模式为 `danger-full-access` 时运行；`workspace-write` / `read-only` 下完全透传。
- 权限预设为「自动审查」（`auto`）时不运行。Auto 虽然也使用 `danger-full-access` 文件沙箱，但它通过自身的逐调用模型审查处理风险，本插件不与之叠加。
- 判定写成“沙箱模式为 `danger-full-access` 且当前权限预设不是 `auto`”。在 full-access 基础上单独把审批策略设成 `ask` 会得到 `custom` 预设，这仍属于全文件权限，插件继续运行——否则用户无法在该模式下使用本插件的审批流程。
- 运行时读取 `ctx.sandboxPolicy.resolve({ session }).mode` 与 `ctx.permissionPresets.current(session)`；服务不可用或读取失败时按未启用处理。
- 监听器、审批工具处理与工具 `execute` 都以同一判定为准：未启用时不扫描/不拒绝风险调用；若模型仍调用 `request_directory_delete_approval`，则返回拒绝且不记录授权。
- 注意默认的「完全权限」预设审批策略是 `never`：第一次风险仍会被拒绝，但用户的审批请求会被 DSH 自动拒绝、不会弹窗。要弹审批框需把会话审批策略设为 `ask`。

## 2. 为什么需要它

社区事故 [#9173](https://github.com/deepseek-ai/deepseek-harness/discussions/9173) 中，模型生成的 PowerShell 使用了：

```powershell
$home = "C:\work\out\fakehome"
Remove-Item $home -Recurse -Force
```

PowerShell 变量名大小写不敏感，`$home` 是只读自动变量 `$HOME`；赋值失败但默认 `Continue` 让下一条继续执行，最终删除真实用户目录。另有 AI 写的 `.mjs` 测试脚本在清理逻辑里重复了同一 `$home` 问题。

已有的第三方 `@argszero/dsh-destructive-command-guard` 只在 `tools/pre-execute` 做无状态的 `deny`，没有“先告诉 AI 修复，执意再问用户”的两段式流程，也不做会话级授权。本插件按后者实现。

## 3. 风险范围与检测

### 3.1 目录与临时目录

- `home`：`os.homedir()`（Windows 通常为 `C:\Users\<user>`）。
- 允许的临时根：`os.tmpdir()`，以及标准个人临时目录 `%USERPROFILE%\AppData\Local\Temp`（两者去重）。目标位于这些根之内（含根本身）时不算风险。
- 目标归一化：`path.win32` 处理盘符、正反斜杠、`..`、尾随分隔符；比较大小写不敏感。通配符（`*`、`?`）取被删除目录的基目录。
- 工作区如果在 C 盘，工作区里的目录也会被判定为风险，除非位于临时根内（符合“C 盘除了个人临时目录以外的目录”）。

### 3.2 `pwsh` 内联命令

`tools/pre-execute` 收到 `name === 'pwsh'` 且 `arguments.command` 是字符串时，扫描命令文本：

- 语句分隔：换行、`;`、`|`、`&&`、`||`、排除引号内的内容，并把 `{`/`}`（scriptblock）视为语句边界，使 `if (...) { Remove-Item ... }` 这类一行写法也能被读到；`${...}` 变量花括号不拆。
- 引号：PowerShell 规则——`'` 内不展开变量，`"` 内展开变量；反斜杠是路径分隔符而非转义（反引号才是转义）。
- 删除动词：`Remove-Item`（及 `ri`/`rm`/`del`/`erase`/`rd`/`rmdir` 别名，忽略模块路径前缀）。
- 识别参数：`-Recurse`/`-Rec`/`-R`、`-Force`/`-Fo`/`-F`、`-WhatIf`（含 `:$true/$false`）、`-Path`/`-LiteralPath`、常见不产生操作数的参数（`-ErrorAction` 等）。`-WhatIf` 为真的语句不算风险。
- 变量解析：
  - 自动变量：`$HOME`/`$home`、`$PWD`、`$PSScriptRoot`（脚本内）、`$PSCommandPath` 等有明确路径值的变量；**对自动变量的赋值被忽略**，所以 `$home = ...` 之后 `$home` 仍解析为真实主目录。
  - 环境变量：`$env:NAME` / `${env:NAME}` 从当前环境（含命令内 `$env:X = ...` 赋值）解析；`USERPROFILE`/`HOME` 缺失时回退主目录，`TEMP`/`TMP` 缺失时回退临时根。
  - 脚本内/命令内的单值赋值（`$x = 'C:\foo'`、`$x = $home`、`$x = "$home\tmp"`）会做常量折叠；多 token 表达式（如 `Join-Path`）不解析。
- 目标判定：
  - 目标解析后必须落在 C 盘且不在临时根内；
  - 删除操作必须“可能删目录”：带递归参数，或目标在文件系统中确实是目录，或通配符递归删除目录内容；
  - `Remove-Item C:\file.txt -Force` 这类不删目录的单文件操作不触发；
  - 路径里仍含未解析的 `$var`/表达式时不猜测，交给沙箱兜底。

### 3.3 脚本扫描（启发式）

当 `pwsh` 命令语句直接启动脚本（`pwsh -File x.ps1`、`node x.mjs`、`python x.py`、`.\x.ps1`、`node -e`/`python -c` 等）时，读取目标脚本（上限 512 KiB）：

- `.ps1`：用同一套 PowerShell 扫描器扫描脚本全文。
- `.mjs` / `.js` / `.cjs`：提取 JS 字符串/模板字符串字面量，对其中形似 PowerShell 删除命令的内容复用 PowerShell 扫描器（覆盖“`.mjs` 里嵌 `Remove-Item $home`”的事故）；另外启发式识别 Node `rm`/`rmSync`/`rmdir`/`rmdirSync`/`rimraf`/`removeSync` 的递归目录删除，并在参数能静态解析到 `os.homedir()`、绝对 C 盘路径、`path.join(...)`、`path.resolve(...)` 时判定目标。
- `.py`：提取 Python 字符串字面量并复用 PowerShell 扫描，另识别 `shutil.rmtree`/`os.rmdir` 对可解析主目录/C 盘路径的调用（基础启发式）。
- 直接启动的脚本按 `cwd` 解析路径；脚本内再启动脚本最多递归 2 层，同一路径在一次扫描中只读一次。
- 脚本读取失败、超出大小限制、解析异常时跳过（fail-open）；检测异常记录日志并放行，避免插件 bug 卡死所有工具调用。
- 不展开 `npm test` / `pnpm run` 等包管理器脚本、不跟踪跨脚本导入、不追踪动态拼接。

## 4. 两段式交互

### 4.1 第一次（每个用户轮次一次）

返回 `deny`，不弹窗。`reason` 面向模型，明确：

1. 本次没有执行；
2. 风险目标目录列表；
3. 禁止绕过（改名/换变量拼法、换 shell/命令/API、编码混淆、子进程、挪进脚本）；
4. 要求修复底层操作，使用已验证的临时目录/安全路径；
5. 如确实必须删除，调用 `request_directory_delete_approval`，带上精确目录和理由。

“每个用户轮次一次”按 session 里最新一条 `source.kind === 'user'` 的 `user/message` 事件 seq 作为轮次键；同轮次后续风险尝试返回较短的重复提示，仍拒绝。新一轮用户消息后恢复完整提示。状态只在插件实例内存中保存，重启/重载清空。

### 4.2 执意执行

新增宿主工具 `request_directory_delete_approval`：

```json
{
  "directories": ["C:\\Users\\alice\\AppData\\Local\\SomeApp"],
  "reason": "清理测试创建的同名缓存目录"
}
```

- 该工具调用的 `tools/pre-execute` 由本插件返回 `ask`（不是风险命令本身的自动弹窗），审批框显示目录、模型给出的理由和本地化说明。
- 用户批准后，工具 `execute` 把目录写入该 session 的授权集合（按规范化绝对路径，覆盖该目录及其子目录）；然后把“已批准，可重试删除”返回给模型。
- 用户拒绝/取消时工具主体不执行、不记录授权。
- 已获得授权的目录再次申请时直接允许（无需再次弹窗）。
- 该工具不执行任何删除，只做审批与记录。目录数上限 20；非法参数或缺少活动会话时返回拒绝说明。
- 授权只在内存中的当前会话有效，插件重载/应用重启失效。
- 依赖会话审批策略为 `ask`；`never` 下 `ask` 会被自动拒绝，不弹窗、不授权。

### 4.3 实际删除的放行条件

扫描出的未授权风险目标为空（全部被授权）→ 插件调用 `next()`，继续下游 pre-execute 门禁与正常执行。只要还有一个未授权目标，就按 4.1 拒绝。

## 5. 与自动审查、其它策略的叠加

- 本插件监听器用 `{ prepend: true }` 注册，确保能先看到风险调用；普通调用 `next()` 透传，风险调用直接 `deny`/`ask`，不绕过自身判断。
- 当前权限预设为 Auto 时本插件不运行；Auto review 按自己的逐调用审查处理。其它模式下本插件不扫描，也不会先于别的策略拒绝调用。
- 不修改沙箱策略、不修改权限预设，也不改变模型系统提示词。`workspace-write` 沙箱仍是脚本启发式扫描漏判时的系统层兜底。

## 6. 测试矩阵

- 扫描器纯逻辑：事故原样命令、`$HOME`、`$home` 赋值后删除、`$env:USERPROFILE`、带引号/反斜杠通配、字面 C 盘目录、非 C 盘、临时根内、单文件删除、`-WhatIf`、变量赋值与自动变量赋值、`-Path`/`-Force`/别名。
- 脚本：`.ps1` 事故、`.mjs` 字符串内嵌 PowerShell 事故、`.mjs` 中 `os.homedir()` + `fs.rmSync(...recursive)`、临时目录目标不触发、D 盘目标不触发。
- 宿主门禁：首次风险拒绝且不弹审批、同轮重复提示、新用户轮次恢复完整提示、审批工具含目录+理由弹 `ask`、批准后会话授权与子树覆盖、拒绝不写入、非法参数拒绝、已授权免审批、非风险/非 `pwsh` 调用透传。
- 启用条件：`danger-full-access` 且非 Auto 时生效；`workspace-write` / `read-only` 透传；Auto 预设即使沙箱是 full-access 也不介入；`custom` full-access 仍生效。
- 层约束：插件源码只依赖自身相对路径与 `node:` 内建，不 import `@deepseek-ai/*` 或其它裸包。

## 7. 已知限制

- 词法/启发式扫描，不是 PowerShell/JS 执行器；`$cmd` 动态调用、`Join-Path` 表达式、`Set-Variable`、跨脚本导入、包管理器脚本、`npm test` 等不可见或未解析。
- PowerShell 每行一条命令的实际语法不完全覆盖（例如极端注释/here-string、复杂脚本块）；解析不到时放行，由沙箱兜底。
- 不处理 bash、其它 shell 工具或除 `pwsh` 以外的执行器；不处理 PTC 内直接 Node 代码（`run_code` 外部不受 pre-execute 逐调用约束）。
- 不检查符号链接真实路径；路径按字符串规范化，不做 `realpath`。
- 远程执行主机、非本地路径解析不保证正确。
