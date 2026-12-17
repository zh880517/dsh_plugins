/** Host half: install the pre-execute gate and its directory-delete approval tool. */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createGuard } from './guard.js';
import { normalizeWindowsPath } from './paths.js';

export const inject = ['tools', 'workingDirectory', 'permissionPresets', 'sandboxPolicy'];

const MAX_SCRIPT_BYTES = 512 * 1024;
const AUTO_REVIEW_PRESET = 'auto';
const FULL_ACCESS_SANDBOX_MODE = 'danger-full-access';

function normalizeRoot(root: string): string | undefined {
  if (root.trim() === '') return undefined;
  const windows = normalizeWindowsPath(root);
  if (windows !== undefined) return windows;
  return path.resolve(root).replace(/[\\/]+$/, '') || path.sep;
}

function temporaryRoots(): string[] {
  const roots = [os.tmpdir(), path.join(os.homedir(), 'AppData', 'Local', 'Temp')];
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    const normalized = normalizeRoot(root);
    if (normalized === undefined) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(normalized);
  }
  return unique;
}

function isDirectory(targetPath: string): boolean {
  try {
    return fs.statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
}

function readScriptFile(scriptPath: string): string | undefined {
  try {
    const stat = fs.statSync(scriptPath);
    if (!stat.isFile() || stat.size > MAX_SCRIPT_BYTES) return undefined;
    return fs.readFileSync(scriptPath, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * Enable this guard only while the session is in the full-access file mode,
 * excluding the experimental Auto-review preset (which shares the full-access
 * sandbox but already runs its own model review).
 * @param ctx - Cordis host context.
 * @param session - live session whose permission mode is checked.
 * @returns true when the guard should observe and gate tool calls.
 */
function isGuardEnabled(ctx: any, session: unknown): boolean {
  if (session === null || typeof session !== 'object') return false;
  try {
    if (ctx.permissionPresets.current(session) === AUTO_REVIEW_PRESET) return false;
    return ctx.sandboxPolicy.resolve({ session }).mode === FULL_ACCESS_SANDBOX_MODE;
  } catch {
    return false;
  }
}

async function resolveCwd(ctx: any, exec: any): Promise<string | undefined> {
  let base: string | undefined;
  const agent = exec?.agent;
  if (agent !== undefined && ctx.workingDirectory !== undefined && typeof ctx.workingDirectory.ensure === 'function') {
    try {
      const value = await ctx.workingDirectory.ensure(agent, exec?.signal);
      if (typeof value === 'string' && value.trim() !== '') base = value;
    } catch {
      base = undefined;
    }
  }
  if (base === undefined) base = process.cwd();

  const args = exec?.arguments;
  const workdir = args !== null && typeof args === 'object'
    && typeof (args as { readonly workdir?: unknown }).workdir === 'string'
    ? (args as { readonly workdir: string }).workdir.trim()
    : '';
  if (workdir === '') return base;
  if (/^[A-Za-z]:[\\/]/.test(workdir)) return path.win32.normalize(workdir);
  if (/^[A-Za-z]:[\\/]/.test(base)) return path.win32.resolve(base, workdir);
  if (path.isAbsolute(workdir)) return path.normalize(workdir);
  return path.resolve(base, workdir);
}

/**
 * Install the guard. The listener is prepended so no other policy listener can
 * let a risky deletion slip through before this check sees it.
 * @param ctx - Cordis host context with `tools` and `workingDirectory`.
 */
export function apply(ctx: any): void {
  const guard = createGuard({
    home: os.homedir(),
    tempRoots: temporaryRoots(),
    env: process.env,
    isDirectory,
    readFile: readScriptFile,
    getCwd: exec => resolveCwd(ctx, exec),
    isEnabled: session => isGuardEnabled(ctx, session),
    log: message => {
      try {
        ctx.logger?.warn?.(message);
      } catch {
        // Logging failures must not affect tool execution.
      }
    },
  });

  ctx.effect(() => {
    const stopListener = ctx.on(
      'tools/pre-execute',
      (exec: any, next: any) => guard.handle(exec, next),
      { prepend: true },
    );
    const stopTool = ctx.tools.register(guard.approvalTool);
    return () => {
      try {
        stopListener?.();
      } catch {
        // Repeated disposal is harmless.
      }
      try {
        stopTool?.();
      } catch {
        // Repeated disposal is harmless.
      }
    };
  }, 'delete-guard lifecycle');
}
