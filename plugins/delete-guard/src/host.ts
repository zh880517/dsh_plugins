// delete-guard Host 半：权限预设 + 删除命令判定 + 审批 + 脚本删除钩子。
//
// 只在权限菜单选中“删除审批”预设时生效；其它预设完全放行（git、npm、构建、写入都不受影响）。
// 脚本层：Node/Python 通过环境变量加载删除钩子；PowerShell 脚本不在 MVP 覆盖范围。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ALLOWLIST_FILE,
  PRESET,
  appendAllowlist,
  directoryOfTarget,
  ensureGuardFiles,
  isDeletionAllowed,
  isInside,
  isProtectedPath,
  isSafeWorkspace,
  parseDeleteCommand,
  readAllowlist,
  removeMarkerIfIdle,
  workspacePaths,
} from './policy.js';

export const inject = ['tools', 'approval', 'permissionPresets', 'sessions', 'workingDirectory'];

interface GuardState {
  readonly ctx: any;
  readonly activeByWorkspace: Map<string, Set<string>>;
}

export function apply(ctx: any): void {
  const state: GuardState = { ctx, activeByWorkspace: new Map() };

  // 1) 环境钩子：所有子进程继承；钩子自己在没有 .delete-guard 的工作区里是 no-op。
  ctx.effect(() => installHooks(), 'delete-guard hooks');

  // 2) 预执行判定。
  ctx.effect(function* () {
    yield ctx.on('tools/pre-execute', handler(state), { prepend: true });
    yield ctx.on('agent/created', (payload: any) => {
      const session = ctx.sessions.get(payload.agent.id);
      if (session !== undefined) syncSession(state, session);
    });
    yield ctx.on('session/event', (session: any, event: any) => {
      if (event?.type === 'permission/preset') syncSession(state, session);
    });
    yield ctx.on('agent/disposed', (payload: any) => {
      detachSession(state, payload.agent.id);
    });
  }, 'delete-guard policy');

  // 3) Agent 在钩子报错后调这个工具发起审批；批准后目录写入 .allowlist。
  ctx.effect(() => ctx.tools.register(approveTool(state)), 'delete-guard approve tool');
  // 4) 状态工具：确认预设是否已注入、当前会话/工作区/allowlist 情况。
  ctx.effect(() => ctx.tools.register(statusTool(state)), 'delete-guard status tool');

  // 5) 已在运行的会话：插件热加载时补一次同步。
  for (const session of ctx.sessions.list()) syncSession(state, session);
}

/** 预执行监听：只有当前预设是 delete-guard 时才判定。 */
function handler(state: GuardState) {
  const ctx = state.ctx;
  return async (exec: any, next: () => Promise<any>): Promise<any> => {
    try {
      const agent = exec.agent;
      if (agent === undefined) return next();
      const session = ctx.sessions.get(agent.id);
      if (session === undefined) return next();
      syncSession(state, session);
      if (ctx.permissionPresets.current(session) !== PRESET) return next();

      const root = workspaceRoot(ctx, session);
      if (root === undefined || !isSafeWorkspace(root)) return next();

      if (exec.name === 'write' || exec.name === 'edit') {
        const target = stringArg(exec.arguments?.file_path);
        if (target !== undefined) {
          const resolved = path.resolve(root, target);
          if (isProtectedPath(root, resolved)) {
            return deny(
              `DELETE_GUARD_PROTECTED: ${path.basename(resolved)} 是 delete-guard 的保护文件，Agent 不能写/改它。`,
              'DELETE_GUARD_PROTECTED',
            );
          }
        }
        return next();
      }

      if (exec.name !== 'pwsh' && exec.name !== 'bash') return next();

      const command = stringArg(exec.arguments?.command);
      if (command === undefined || command.trim() === '') return next();
      const workdir = stringArg(exec.arguments?.workdir);
      const cwd = workdir === undefined ? root : path.resolve(root, workdir);
      const parsed = parseDeleteCommand(command, cwd, root);

      if (parsed.protectedHits.length > 0) {
        return deny(
          `DELETE_GUARD_PROTECTED: 命令试图修改 delete-guard 的保护文件 ${parsed.protectedHits.join(', ')}；不允许。`,
          'DELETE_GUARD_PROTECTED',
        );
      }
      if (parsed.outside.length === 0) return next();

      const directories = [...new Set(parsed.outside.map(directoryOfTarget))];
      const approved = await askApproval(ctx, exec, directories, exec.name);
      if (!approved) {
        return deny(
          `DELETE_GUARD_DENIED: 用户未批准删除工作区外目标（${parsed.outside.join(', ')}）；未执行。`,
          'DELETE_GUARD_DENIED',
        );
      }
      appendAllowlist(root, directories);
      return next();
    } catch (error) {
      return deny(
        `DELETE_GUARD_ERROR: 删除守卫内部错误，已保守拒绝：${error instanceof Error ? error.message : String(error)}`,
        'DELETE_GUARD_ERROR',
      );
    }
  };
}

/** 审批工具：脚本钩子报错后，Agent 用它申请把目录写入 .allowlist。 */
function approveTool(state: GuardState): any {
  const ctx = state.ctx;
  return {
    name: 'delete_guard_approve',
    description:
      '当 delete-guard 的删除钩子返回 DELETE_GUARD_DENIED 时调用：申请把指定目录加入工作区根 .allowlist。批准后该目录下的删除不再需要审批。',
    parameters: {
      type: 'object',
      properties: {
        directory: {
          type: 'string',
          description: '要授权的绝对目录，或相对当前会话工作区的路径。',
        },
      },
      required: ['directory'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args: unknown, value: unknown): Array<{ type: 'text'; text: string }> => [
        { type: 'text', text: JSON.stringify(value, null, 2) },
      ],
    },
    async execute(args: any, exec: any): Promise<unknown> {
      const directory = typeof args?.directory === 'string' ? args.directory.trim() : '';
      if (directory === '') throw new Error('directory 不能为空');
      const session = ctx.sessions.get(exec.agent.id);
      if (session === undefined) throw new Error('delete-guard: 当前会话不可用');
      syncSession(state, session);
      if (ctx.permissionPresets.current(session) !== PRESET) {
        throw new Error(`delete-guard: 当前权限预设不是 ${PRESET}，审批工具不可用`);
      }
      const root = workspaceRoot(ctx, session);
      if (root === undefined || !isSafeWorkspace(root)) throw new Error('delete-guard: 工作区不可用');
      const resolved = path.isAbsolute(directory) ? path.normalize(directory) : path.resolve(root, directory);
      if (isInside(root, resolved) || isDeletionAllowed(root, resolved, readAllowlist(root))) {
        return { ok: true, alreadyAllowed: true, directory: resolved };
      }
      const approved = await askApproval(ctx, exec, [resolved], 'delete_guard_approve');
      if (!approved) throw new Error(`delete-guard: 用户未批准目录 ${resolved}`);
      const added = appendAllowlist(root, [resolved]);
      return { ok: true, added, allowlist: workspacePaths(root).allowlist };
    },
  };
}

/** 状态工具：诊断预设是否注入、当前会话与 allowlist。 */
function statusTool(state: GuardState): any {
  const ctx = state.ctx;
  return {
    name: 'delete_guard_status',
    description:
      '查看 delete-guard 状态：当前会话权限预设、权限菜单里可选的预设、工作区根、.allowlist 目录与脚本钩子是否已注入。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args: unknown, value: unknown): Array<{ type: 'text'; text: string }> => [
        { type: 'text', text: JSON.stringify(value, null, 2) },
      ],
    },
    async execute(_args: unknown, exec: any): Promise<unknown> {
      const session = ctx.sessions.get(exec.agent.id);
      const root = session === undefined ? undefined : workspaceRoot(ctx, session);
      let catalog: unknown;
      try {
        catalog = ctx.permissionPresets.catalog();
      } catch (error) {
        catalog = { error: error instanceof Error ? error.message : String(error) };
      }
      return {
        ok: true,
        preset: session === undefined ? undefined : currentPreset(ctx, session),
        catalog,
        workspace: root,
        marker: root === undefined ? undefined : workspacePaths(root).marker,
        allowlist: root === undefined ? undefined : workspacePaths(root).allowlist,
        allowlistEntries: root === undefined ? [] : readAllowlist(root),
        activeSessions: root === undefined ? 0 : (state.activeByWorkspace.get(root)?.size ?? 0),
        hooks: {
          node: process.env['NODE_OPTIONS'] ?? '',
          python: process.env['PYTHONPATH'] ?? '',
          nodeHookPath: hooksPath('node-delete-guard.cjs'),
          nodeHookUsable: hooksPath('node-delete-guard.cjs') !== undefined && !hooksPath('node-delete-guard.cjs')!.includes(' '),
        },
      };
    },
  };
}

/** 调原生审批；只有 allowed-once 算批准。 */
async function askApproval(ctx: any, exec: any, directories: readonly string[], toolName: string): Promise<boolean> {
  try {
    const outcome = await ctx.approval.request({
      agent: exec.agent,
      toolName,
      ...(exec.callId === undefined ? {} : { callId: exec.callId }),
      reason: `delete-guard: 删除工作区外目录需要审批：${directories.join(', ')}`,
      displayReason: {
        en: `Delete guard: approve deleting outside the workspace and add these directories to ${ALLOWLIST_FILE}? ${directories.join(', ')}`,
        zh: `删除审批：批准删除工作区外目标，并把目录写入 ${ALLOWLIST_FILE}？${directories.join(', ')}`,
      },
      signal: exec.signal,
    });
    return outcome === 'allowed-once';
  } catch {
    return false;
  }
}

function deny(reason: string, code: string): any {
  return { kind: 'deny', reason, info: { name: 'DeleteGuardDeniedError', code, reason } };
}

/** 当前会话工作区根。 */
function workspaceRoot(ctx: any, session: any): string | undefined {
  try {
    const fromService = ctx.workingDirectory.get(session);
    if (typeof fromService === 'string' && fromService !== '') return path.resolve(fromService);
  } catch {
    // 退回 header.cwd。
  }
  const cwd = session?.header?.cwd;
  return typeof cwd === 'string' && cwd !== '' ? path.resolve(cwd) : undefined;
}

/** 会话进入/离开 delete-guard 时维护工作区标记。 */
function syncSession(state: GuardState, session: any): void {
  const root = workspaceRoot(state.ctx, session);
  if (root === undefined || !isSafeWorkspace(root)) return;
  const preset = currentPreset(state.ctx, session);
  let set = state.activeByWorkspace.get(root);
  if (preset === PRESET) {
    if (set === undefined) {
      set = new Set();
      state.activeByWorkspace.set(root, set);
    }
    set.add(session.id);
    try {
      ensureGuardFiles(root);
    } catch {
      // 工作区不可写时不要阻断工具调用；命令级删除仍会判定，脚本钩子只是不启用。
    }
    return;
  }
  if (set !== undefined) {
    set.delete(session.id);
    if (set.size === 0) {
      state.activeByWorkspace.delete(root);
      removeMarkerIfIdle(root);
    }
  }
}

function detachSession(state: GuardState, sessionId: string): void {
  for (const [root, set] of state.activeByWorkspace) {
    if (!set.delete(sessionId)) continue;
    if (set.size === 0) {
      state.activeByWorkspace.delete(root);
      removeMarkerIfIdle(root);
    }
  }
}

function currentPreset(ctx: any, session: any): string {
  try {
    return ctx.permissionPresets.current(session);
  } catch {
    return 'custom';
  }
}

/** Node/Python 删除钩子的环境变量注入；没有 .delete-guard 的工作区里钩子自行 no-op。 */
function installHooks(): () => void {
  const packageRoot = path.dirname(fileURLToPath(import.meta.url));
  const hooksDir = path.join(packageRoot, 'hooks');
  const nodeHook = path.join(hooksDir, 'node-delete-guard.cjs');
  const previousNodeOptions = process.env['NODE_OPTIONS'];
  const previousPythonPath = process.env['PYTHONPATH'];

  if (fs.existsSync(nodeHook)) {
    // NODE_OPTIONS 不支持带空格的路径（引号也会被 Node 当字面量）；路径含空格时宁可不装，
    // 命令级删除仍然有效，脚本钩子在状态工具里显示为不可用。
    if (!nodeHook.includes(' ')) {
      const addition = `--require ${nodeHook}`;
      process.env['NODE_OPTIONS'] =
        previousNodeOptions === undefined || previousNodeOptions === '' ? addition : `${previousNodeOptions} ${addition}`;
    }
  }
  if (fs.existsSync(hooksDir)) {
    process.env['PYTHONPATH'] =
      previousPythonPath === undefined || previousPythonPath === ''
        ? hooksDir
        : `${hooksDir}${path.delimiter}${previousPythonPath}`;
  }

  return () => {
    if (previousNodeOptions === undefined) delete process.env['NODE_OPTIONS'];
    else process.env['NODE_OPTIONS'] = previousNodeOptions;
    if (previousPythonPath === undefined) delete process.env['PYTHONPATH'];
    else process.env['PYTHONPATH'] = previousPythonPath;
  };
}

function stringArg(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** 插件目录下的 hooks 文件绝对路径；打包后 index.js 与 hooks/ 同级。 */
function hooksPath(name: string): string | undefined {
  const packageRoot = path.dirname(fileURLToPath(import.meta.url));
  const candidate = path.join(packageRoot, 'hooks', name);
  return fs.existsSync(candidate) ? candidate : undefined;
}
