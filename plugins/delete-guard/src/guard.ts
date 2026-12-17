/** The two-stage delete guard: warn once per turn, then require an approval grant. */

import { isUnderOrEqual, normalizeWindowsPath, pathKey } from './paths.js';
import {
  analyzeToolCall,
  isGuardedToolName,
  type RiskFinding,
  type ScanOptions,
} from './scan.js';

/** Tool the agent must call to turn a repeated risk into a user approval prompt. */
export const APPROVAL_TOOL_NAME = 'request_directory_delete_approval';

const MAX_APPROVAL_DIRECTORIES = 20;
const MAX_LISTED_FINDINGS = 12;
const MAX_REASON_CHARS = 6000;
const MAX_SHORT_TEXT = 300;
const MAX_APPROVAL_REASON_TEXT = 2000;

export interface GuardRuntime {
  readonly home: string;
  readonly tempRoots: readonly string[];
  readonly env: Record<string, string | undefined>;
  readonly isDirectory: (targetPath: string) => boolean;
  readonly readFile: (scriptPath: string) => string | undefined;
  readonly getCwd: (exec: unknown) => Promise<string | undefined>;
  /** Whether this guard is enabled for the session's current permission mode. */
  readonly isEnabled: (session: unknown) => boolean;
  readonly log?: (message: string) => void;
}

export interface PreToolDecisionLike {
  readonly kind: 'allow' | 'deny' | 'ask' | 'cancel';
  readonly reason?: string;
  readonly displayReason?: { readonly en: string; readonly [locale: string]: string };
}

export interface ApprovalToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  readonly output: {
    readonly schema: Record<string, unknown>;
    readonly render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }>;
  };
  readonly execute: (args: unknown, exec: unknown) => Promise<unknown>;
}

export interface Guard {
  readonly handle: (
    exec: unknown,
    next: () => Promise<PreToolDecisionLike>,
  ) => Promise<PreToolDecisionLike>;
  readonly approvalTool: ApprovalToolDefinition;
}

interface SessionState {
  warnedTurn: string | undefined;
  readonly grants: Set<string>;
}

interface SessionLike {
  readonly snapshotEvents?: () => readonly unknown[];
}

interface ExecLike {
  readonly name?: unknown;
  readonly arguments?: unknown;
  readonly agent?: {
    readonly session?: SessionLike;
  };
}

interface ApprovalArguments {
  readonly directories: readonly string[];
  readonly reason: string;
}

type ApprovalParseResult =
  | { readonly ok: true; readonly value: ApprovalArguments }
  | { readonly ok: false; readonly message: string };

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function clip(value: string, limit: number): string {
  if (value.length <= limit) return value;
  if (limit <= 1) return '…'.slice(0, Math.max(0, limit));
  return `${value.slice(0, limit - 1)}…`;
}

function oneLine(value: string, limit: number): string {
  return clip(value.replace(/[\r\n\t]+/g, ' ').trim(), limit);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function sessionOf(exec: unknown): SessionLike | undefined {
  if (!isObject(exec)) return undefined;
  const agent = exec['agent'];
  if (!isObject(agent)) return undefined;
  const session = agent['session'];
  return isObject(session) ? session as SessionLike : undefined;
}

function turnKeyOf(session: SessionLike | undefined): string {
  try {
    const events = session?.snapshotEvents;
    if (typeof events !== 'function') return 'untracked';
    const list = events.call(session);
    if (!Array.isArray(list)) return 'untracked';
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const event = list[index];
      if (!isObject(event)) continue;
      if (event['type'] !== 'user/message') continue;
      const data = event['data'];
      if (!isObject(data)) continue;
      const source = data['source'];
      if (!isObject(source) || source['kind'] !== 'user') continue;
      return `seq:${String(event['seq'] ?? '')}`;
    }
  } catch {
    // A session without readable events still gets a single warning per turn.
  }
  return 'untracked';
}

function dedupeFindings(findings: readonly RiskFinding[]): RiskFinding[] {
  const seen = new Set<string>();
  const unique: RiskFinding[] = [];
  for (const finding of findings) {
    const key = pathKey(finding.target);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(finding);
  }
  return unique;
}

function isCovered(target: string, state: SessionState): boolean {
  for (const grant of state.grants) {
    if (isUnderOrEqual(target, grant)) return true;
  }
  return false;
}

/** Add a grant unless an existing one already covers it; prune redundant descendants. */
function addGrant(state: SessionState, target: string): boolean {
  for (const grant of state.grants) {
    if (isUnderOrEqual(target, grant)) return false;
  }
  for (const grant of [...state.grants]) {
    if (isUnderOrEqual(grant, target)) state.grants.delete(grant);
  }
  state.grants.add(target);
  return true;
}

function describeFindings(findings: readonly RiskFinding[]): string {
  const lines: string[] = [];
  for (const finding of findings.slice(0, MAX_LISTED_FINDINGS)) {
    const origin = finding.origin.trim();
    const originPart = origin !== '' && origin !== finding.target
      ? ` (via ${oneLine(origin, 140)})`
      : '';
    const scriptPart = finding.scriptPath !== undefined
      ? ` (in ${oneLine(finding.scriptPath, 180)})`
      : '';
    lines.push(`- ${clip(finding.target, MAX_SHORT_TEXT)}${originPart}${scriptPart}`);
  }
  if (findings.length > MAX_LISTED_FINDINGS) {
    lines.push(`- ... and ${findings.length - MAX_LISTED_FINDINGS} more target(s)`);
  }
  return lines.join('\n');
}

function renderRiskDenial(findings: readonly RiskFinding[], firstThisTurn: boolean): string {
  const header = 'Blocked before execution: this operation could delete directories on drive C: outside the user\'s temporary directory:';
  const list = describeFindings(findings);
  const nothing = 'Nothing was executed.';
  const fix = 'Fix the operation instead of trying to bypass this check. Do not rename or re-express variables while keeping the dangerous target, switch to another shell, command, or API, encode or obfuscate the command, spawn a subprocess, or move the deletion into a script to evade this check. Use an explicit path that you have verified is inside the user\'s temporary directory (or another safe location), then retry the corrected operation.';
  const approval = `If the deletion is genuinely required, call ${APPROVAL_TOOL_NAME} with directories (the exact directories you intend to delete) and reason (why it is necessary). After the user approves, those directories and their subdirectories are allowed for the rest of this session.`;
  if (firstThisTurn) {
    return clip(`${header}\n${list}\n\n${nothing}\n\n${fix}\n\n${approval}`, MAX_REASON_CHARS);
  }
  return clip(
    `${header}\n${list}\n\n${nothing}\n\nThis turn's repair instruction has already been given. Either fix the target or call ${APPROVAL_TOOL_NAME} with directories and reason; direct retries of this risky deletion will not execute.`,
    MAX_REASON_CHARS,
  );
}

function buildApprovalAuditReason(directories: readonly string[], reason: string): string {
  return clip(
    `Directory deletion approval requested. Directories: ${directories.join(', ')}. Agent reason: ${reason}`,
    MAX_REASON_CHARS,
  );
}

function buildApprovalDisplayReason(
  directories: readonly string[],
  reason: string,
): { readonly en: string; readonly zh: string } {
  const bullets = directories.map(directory => `- ${directory}`).join('\n');
  const shownReason = clip(reason, MAX_APPROVAL_REASON_TEXT);
  return {
    en: `The agent requests session-wide approval to delete these directories on drive C: outside your temporary directory:\n${bullets}\n\nAgent reason: ${shownReason}\n\nApproving allows deleting these directories and their subdirectories for the rest of this session.`,
    zh: `AI 请求在本会话内获准删除以下 C 盘目录（不在用户临时目录内）：\n${bullets}\n\nAI 给出的理由：${shownReason}\n\n批准后，本会话内删除这些目录及其子目录将直接通过。`,
  };
}

function approvalToolDescription(): string {
  return [
    'Request the user\'s approval to delete directories on drive C: outside the user\'s temporary directory.',
    'Call this only when a directory deletion was blocked and you have checked that the directories and the reason are correct.',
    '`directories` must list the exact directories you intend to delete (absolute paths, or paths relative to the current working directory).',
    '`reason` is shown to the user and must explain concretely why the deletion is necessary.',
    'When the user approves, those directories and their subdirectories are allowed for the rest of this session; then retry the actual deletion.',
    'This tool does not delete anything itself and cannot substitute for the actual operation.',
  ].join(' ');
}

function approvalToolOutputSchema(): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      directories: { type: 'array', items: { type: 'string' } },
      message: { type: 'string' },
    },
    required: ['ok', 'directories', 'message'],
    additionalProperties: false,
  };
}

function approvalToolRender(_args: unknown, value: unknown): Array<{ type: 'text'; text: string }> {
  if (isObject(value) && typeof value['message'] === 'string') {
    return [{ type: 'text', text: value['message'] }];
  }
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }];
}

/**
 * Create one guard instance. State is per instance, keyed by live Session.
 * @param runtime - host filesystem and session helpers.
 * @returns pre-execute handler and the approval tool definition.
 */
export function createGuard(runtime: GuardRuntime): Guard {
  const states = new WeakMap<object, SessionState>();
  const fallbackState: SessionState = { warnedTurn: undefined, grants: new Set() };

  const stateOf = (session: SessionLike | undefined): SessionState => {
    if (session === undefined) return fallbackState;
    const key = session as unknown as object;
    const existing = states.get(key);
    if (existing !== undefined) return existing;
    const created: SessionState = { warnedTurn: undefined, grants: new Set() };
    states.set(key, created);
    return created;
  };

  const scanOptions = async (exec: unknown): Promise<ScanOptions> => ({
    home: runtime.home,
    tempRoots: runtime.tempRoots,
    cwd: await runtime.getCwd(exec),
    env: runtime.env,
    isDirectory: runtime.isDirectory,
    readFile: runtime.readFile,
  });

  const resolveApprovalArguments = async (
    rawArgs: unknown,
    exec: unknown,
  ): Promise<ApprovalParseResult> => {
    if (!isObject(rawArgs)) {
      return { ok: false, message: 'arguments must be an object with directories and reason' };
    }
    const directories = rawArgs['directories'];
    const reason = rawArgs['reason'];
    if (!Array.isArray(directories) || directories.length === 0 || directories.length > MAX_APPROVAL_DIRECTORIES) {
      return {
        ok: false,
        message: `directories must be a non-empty array of at most ${MAX_APPROVAL_DIRECTORIES} directory paths`,
      };
    }
    if (typeof reason !== 'string' || reason.trim() === '') {
      return { ok: false, message: 'reason must be a non-empty string' };
    }
    const cwd = await runtime.getCwd(exec);
    const normalized: string[] = [];
    const seen = new Set<string>();
    for (const item of directories) {
      if (typeof item !== 'string' || item.trim() === '' || item.length > 1024) {
        return { ok: false, message: 'each directories entry must be a non-empty string under 1024 characters' };
      }
      const directory = normalizeWindowsPath(item.trim(), cwd);
      if (directory === undefined) {
        return { ok: false, message: `directory path cannot be resolved to an absolute Windows path: ${oneLine(item, 160)}` };
      }
      const key = pathKey(directory);
      if (seen.has(key)) continue;
      seen.add(key);
      normalized.push(directory);
    }
    return { ok: true, value: { directories: normalized, reason: reason.trim() } };
  };

  const handleApprovalRequest = async (
    exec: unknown,
    next: () => Promise<PreToolDecisionLike>,
  ): Promise<PreToolDecisionLike> => {
    const session = sessionOf(exec);
    if (session === undefined) {
      return {
        kind: 'deny',
        reason: `${APPROVAL_TOOL_NAME} requires an active agent session; nothing was executed.`,
      };
    }
    let parsed: ApprovalParseResult;
    try {
      parsed = await resolveApprovalArguments((exec as ExecLike).arguments, exec);
    } catch (error) {
      runtime.log?.(`delete-guard: approval argument check failed: ${describeError(error)}`);
      return {
        kind: 'deny',
        reason: `${APPROVAL_TOOL_NAME} could not validate its arguments; nothing was executed or approved.`,
      };
    }
    if (!parsed.ok) {
      return {
        kind: 'deny',
        reason: `${APPROVAL_TOOL_NAME} was not accepted: ${parsed.message}. Nothing was executed.`,
      };
    }
    const { directories, reason } = parsed.value;
    const state = stateOf(session);
    const pending = directories.filter(directory => !isCovered(directory, state));
    if (pending.length === 0) return next();
    return {
      kind: 'ask',
      reason: buildApprovalAuditReason(directories, reason),
      displayReason: buildApprovalDisplayReason(directories, reason),
    };
  };

  const handle = async (
    exec: unknown,
    next: () => Promise<PreToolDecisionLike>,
  ): Promise<PreToolDecisionLike> => {
    const name = isObject(exec) && typeof exec['name'] === 'string' ? exec['name'] : '';
    const session = sessionOf(exec);
    if (name === APPROVAL_TOOL_NAME) {
      if (session !== undefined && !runtime.isEnabled(session)) {
        return {
          kind: 'deny',
          reason: `${APPROVAL_TOOL_NAME} is only available in the full-access permission mode; nothing was approved.`,
        };
      }
      return handleApprovalRequest(exec, next);
    }
    if (!isGuardedToolName(name)) return next();
    if (!runtime.isEnabled(session)) return next();

    let findings: RiskFinding[];
    try {
      const options = await scanOptions(exec);
      const rawArgs = isObject(exec) ? exec['arguments'] : undefined;
      findings = dedupeFindings(analyzeToolCall(name, rawArgs, options));
    } catch (error) {
      runtime.log?.(`delete-guard: scan failed, allowing the call: ${describeError(error)}`);
      return next();
    }
    if (findings.length === 0) return next();
    const state = stateOf(session);
    const unapproved = findings.filter(finding => !isCovered(finding.target, state));
    if (unapproved.length === 0) return next();
    const turnKey = turnKeyOf(session);
    const firstThisTurn = state.warnedTurn !== turnKey;
    if (firstThisTurn) state.warnedTurn = turnKey;
    return { kind: 'deny', reason: renderRiskDenial(unapproved, firstThisTurn) };
  };

  const approvalTool: ApprovalToolDefinition = {
    name: APPROVAL_TOOL_NAME,
    description: approvalToolDescription(),
    parameters: {
      type: 'object',
      properties: {
        directories: {
          type: 'array',
          items: { type: 'string' },
          description: `Exact directory paths to delete (absolute, or relative to the current working directory); at most ${MAX_APPROVAL_DIRECTORIES}.`,
        },
        reason: {
          type: 'string',
          description: 'Concrete explanation for the user of why these directories must be deleted.',
        },
      },
      required: ['directories', 'reason'],
      additionalProperties: false,
    },
    output: {
      schema: approvalToolOutputSchema(),
      render: approvalToolRender,
    },
    async execute(rawArgs, exec) {
      const session = sessionOf(exec);
      if (session === undefined) {
        throw new Error('delete-guard: approval requires an active agent session');
      }
      if (!runtime.isEnabled(session)) {
        return {
          ok: false,
          directories: [],
          message: 'delete-guard is not active in the current permission mode; no approval was recorded.',
        };
      }
      const parsed = await resolveApprovalArguments(rawArgs, exec);
      if (!parsed.ok) {
        throw new Error(`delete-guard: ${parsed.message}`);
      }
      const state = stateOf(session);
      const newlyApproved: string[] = [];
      for (const directory of parsed.value.directories) {
        if (addGrant(state, directory)) newlyApproved.push(directory);
      }
      const message = newlyApproved.length > 0
        ? `Approved for the rest of this session: ${newlyApproved.join(', ')}. Retry the deletion now; targets inside those directories (including subdirectories) will pass without another prompt.`
        : `These directories are already approved for this session: ${parsed.value.directories.join(', ')}. Retry the deletion now.`;
      return {
        ok: true,
        directories: parsed.value.directories,
        message,
      };
    },
  };

  return { handle, approvalTool };
}
