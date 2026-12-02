// 会话临时目录（M8 / D32，设计 §19.2）：房间在**会话工作区**里拥有
// `<cwd>/.teamagents/<roomSessionId>/`——一次性成员的任务产物、中间文件都落这里，
// 群聊投递的产物路径以它为准（§19.3）。Host 专用（import node:fs/node:path），
// rooms.ts 只负责把绝对路径落 `rooms.scratch_dir`，目录创建/`.gitignore` 在这里。
//
// 降级口径（设计 D32）：**绝不抛错**——目录建不出来只返回中文 reason，调用方
// （host.ts 的 enable 接线与 agent/created 兜底）把 scratch_dir 置 NULL，开启照常成功。
// `.teamagents/.gitignore` 固定写 `*`：整个目录不进用户仓库的 git status，也不去改
// 用户仓库根的 .gitignore；每次创建都覆盖写同内容（幂等，目录被删也能恢复）。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * 会话临时目录的绝对路径：`<cwd>/.teamagents/<roomSessionId>`（设计 §19.2）。
 * `roomSessionId` 必须是**单段** id（同时用作目录名与路径片段）：空串、`.`、`..`、含
 * `/` 或 `\` 的形态会让目录逃出 `.teamagents/` 或指向父级，一律抛错——调用方
 * （host.ts 的 `ensureRoomScratch`）捕获后按「临时目录不可用」降级。
 */
export function scratchDirFor(cwd: string, roomSessionId: string): string {
  if (roomSessionId === '' || roomSessionId === '.' || roomSessionId === '..') {
    throw new Error(`会话 id 不能用作临时目录名（收到 ${JSON.stringify(roomSessionId)}）`);
  }
  if (roomSessionId.includes('/') || roomSessionId.includes('\\')) {
    throw new Error(`会话 id 不能含路径分隔符（收到 ${JSON.stringify(roomSessionId)}）`);
  }
  return join(cwd, '.teamagents', roomSessionId);
}

/** 目录创建结果：失败带中文可读原因（绝不抛错，调用方据此降级） */
export type EnsureScratchResult = { ok: true } | { ok: false; reason: string };

/**
 * 确保临时目录与其 `.teamagents/.gitignore` 就位（幂等：已存在视为成功并补齐 .gitignore）。
 * 失败只返回 `{ ok:false, reason }`——reason 含原始错误摘要，便于诊断日志与降级提示。
 * @param dir - `scratchDirFor` 产出的绝对路径。
 */
export function ensureScratchDir(dir: string): EnsureScratchResult {
  try {
    mkdirSync(dir, { recursive: true });
  } catch (error) {
    return { ok: false, reason: `会话临时目录创建失败（${dir}）：${describeError(error)}` };
  }
  const ignoreDir = dirname(dir);
  try {
    // 内容固定为 `*`：.teamagents 下的一切（含各房间目录）都不进用户仓库的 git status。
    writeFileSync(join(ignoreDir, '.gitignore'), '*\n');
  } catch (error) {
    return { ok: false, reason: `会话临时目录的 .gitignore 写入失败（${ignoreDir}）：${describeError(error)}` };
  }
  return { ok: true };
}

/** 错误文本摘要（非 Error 也给出可读形态） */
function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
