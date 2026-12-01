// Host 半入口：注册 REST 前缀 /teamagents 并分发（M1 范围：state / roles / teams / models）。
// 数据层在 sqlite.ts（懒打开 node:sqlite）与 db.ts（纯 CRUD）；打开/迁移诊断记进
// GET /teamagents/state。错误一律三段式自愈：error.{summary, hint, state}。
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ROLE_ID_PREFIX, ROUTE_PREFIX, TEAM_ID_PREFIX } from './constants.js';
import {
  DuplicateRoleNameError,
  UnknownRoleIdsError,
  countRoles,
  countTeams,
  createRole,
  createTeam,
  deleteRole,
  deleteTeam,
  listRoles,
  listTeams,
  updateRole,
  updateTeam,
  type IdGen,
} from './db.js';
import { closeDatabase, describeOpenError, openDatabase } from './sqlite.js';
import { FieldValidationError } from './validation.js';

// M1 只需要 webServer；M2 追加 'tools' / 'agents' / 'subagents'（挂章程、pre-step 路由与 teamagents_* 工具）。
export const inject = ['webServer'];

/** apply 时记下的插件上下文：/models 路由用它 best-effort 取 llm 服务（服务可有可无） */
let pluginCtx: any = null;

/** id 与时钟注入（db.ts 是纯逻辑，不 import node:） */
const idGen: IdGen = {
  roleId: () => `${ROLE_ID_PREFIX}${randomUUID()}`,
  teamId: () => `${TEAM_ID_PREFIX}${randomUUID()}`,
  now: () => new Date().toISOString(),
};

/** 请求本身坏掉（JSON 不合法/过大）：数据未改动，state 固定 */
class BadRequestError extends Error {
  constructor(
    readonly summary: string,
    readonly hint: string,
  ) {
    super(summary);
  }
}

/** 目标实体不存在（路由层转 404 三段式） */
class NotFoundError extends Error {
  constructor(
    readonly kind: 'role' | 'team',
    readonly id: string,
  ) {
    super(`${kind} ${id} 不存在`);
  }
}

/** 懒打开失败（版本过高/目录坏/被锁）：503，丢弃连接等下一次请求自愈 */
class DatabaseUnavailableError extends Error {
  constructor(readonly cause: unknown) {
    super('数据库不可用');
  }
}

/** 打开数据库，失败归一成 DatabaseUnavailableError（503 分支） */
function openDb() {
  try {
    return openDatabase();
  } catch (error) {
    throw new DatabaseUnavailableError(error);
  }
}

export function apply(ctx: any): void {
  pluginCtx = ctx;
  ctx.effect(() => {
    const disposeRoute = ctx.webServer.register({
      kind: 'prefix',
      path: ROUTE_PREFIX,
      handler: handleRequest,
    });
    return () => {
      disposeRoute();
      closeDatabase();
    };
  });
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = req.method ?? 'GET';

    if (method === 'OPTIONS') {
      // 桌面壳用 file:// 载入渲染器时页面源是 null，需要显式放行跨源读写
      res.statusCode = 204;
      setCorsHeaders(res);
      res.end();
      return;
    }

    const parts = routeParts(url.pathname);
    const head = parts[0] ?? '';

    if (head === '' || head === 'state') {
      if (parts.length > 1) return sendNotFound(res, url.pathname);
      if (method !== 'GET') return methodNotAllowed(res, 'GET');
      send(res, 200, buildState());
      return;
    }

    if (head === 'models') {
      if (parts.length > 1) return sendNotFound(res, url.pathname);
      if (method !== 'GET') return methodNotAllowed(res, 'GET');
      send(res, 200, await listModelsCatalog());
      return;
    }

    if (head === 'roles') {
      if (parts.length === 1) {
        if (method === 'GET') {
          send(res, 200, { roles: listRoles(openDb()) });
          return;
        }
        if (method === 'POST') {
          send(res, 200, { role: createRole(openDb(), await readJsonBody(req), idGen) });
          return;
        }
        return methodNotAllowed(res, 'GET, POST');
      }
      if (parts.length === 2) {
        const id = decodeSegment(parts[1]!);
        if (method === 'PUT') {
          const role = updateRole(openDb(), id, await readJsonBody(req), idGen);
          if (role === undefined) throw new NotFoundError('role', id);
          send(res, 200, { role });
          return;
        }
        if (method === 'DELETE') {
          const result = deleteRole(openDb(), id);
          if (result === undefined) throw new NotFoundError('role', id);
          send(res, 200, { ok: true, removedFromTeams: result.removedFromTeams });
          return;
        }
        return methodNotAllowed(res, 'PUT, DELETE');
      }
      return sendNotFound(res, url.pathname);
    }

    if (head === 'teams') {
      if (parts.length === 1) {
        if (method === 'GET') {
          send(res, 200, { teams: listTeams(openDb()) });
          return;
        }
        if (method === 'POST') {
          send(res, 200, { team: createTeam(openDb(), await readJsonBody(req), idGen) });
          return;
        }
        return methodNotAllowed(res, 'GET, POST');
      }
      if (parts.length === 2) {
        const id = decodeSegment(parts[1]!);
        if (method === 'PUT') {
          const team = updateTeam(openDb(), id, await readJsonBody(req), idGen);
          if (team === undefined) throw new NotFoundError('team', id);
          send(res, 200, { team });
          return;
        }
        if (method === 'DELETE') {
          if (!deleteTeam(openDb(), id)) throw new NotFoundError('team', id);
          send(res, 200, { ok: true });
          return;
        }
        return methodNotAllowed(res, 'PUT, DELETE');
      }
      return sendNotFound(res, url.pathname);
    }

    sendNotFound(res, url.pathname);
  } catch (error) {
    sendFailure(res, error);
  }
}

/** '/teamagents/roles/x' → ['roles','x']；'/teamagents' 与尾斜杠 → []；空段忽略 */
function routeParts(pathname: string): string[] {
  return pathname.slice(ROUTE_PREFIX.length).split('/').filter((part) => part !== '');
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

interface StatePayload {
  available: boolean;
  counts: { roles: number; teams: number };
  db: { version: number | null };
  reason: string | null;
}

/** GET /teamagents/state：诊断（available/reason/db.version）+ 计数 */
function buildState(): StatePayload {
  try {
    // 这里直接开库收原始错误（不走 openDb 包装）：reason 要的是诊断原文
    const db = openDatabase();
    return {
      available: true,
      counts: { roles: countRoles(db), teams: countTeams(db) },
      db: { version: db.userVersion() },
      reason: null,
    };
  } catch (error) {
    // 打不开（版本过高/目录坏/被锁）：丢弃连接，下一次请求重新尝试打开
    closeDatabase();
    return {
      available: false,
      counts: { roles: 0, teams: 0 },
      db: { version: null },
      reason: describeOpenError(error),
    };
  }
}

interface ModelCatalogEntry {
  provider: string;
  model: string;
  reasoningEfforts: string[];
}

/** GET /teamagents/models：llm 服务 best-effort 枚举；服务不在/枚举失败 → 空列表，不抛错 */
async function listModelsCatalog(): Promise<{ models: ModelCatalogEntry[] }> {
  const llm = pluginCtx?.get?.('llm');
  if (llm === undefined || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') {
    return { models: [] };
  }
  try {
    const providers = (await llm.listProviders()) as Array<{ id?: unknown }>;
    if (!Array.isArray(providers)) return { models: [] };
    const models: ModelCatalogEntry[] = [];
    for (const provider of providers) {
      if (typeof provider?.id !== 'string') continue;
      let listed: unknown;
      try {
        listed = await llm.listModels(provider.id);
      } catch {
        continue; // 单个 provider 失败跳过，不拖垮整张表
      }
      if (!Array.isArray(listed)) continue;
      for (const info of listed) {
        const model = (info as { id?: unknown } | undefined)?.id;
        if (typeof model !== 'string') continue;
        models.push({ provider: provider.id, model, reasoningEfforts: await reasoningEffortsOf(llm, provider.id, model) });
      }
    }
    return { models };
  } catch {
    return { models: [] };
  }
}

/** 单个 provider/model 的可选强度档位（resolveModelInfo 也是 best-effort） */
async function reasoningEffortsOf(llm: any, provider: string, model: string): Promise<string[]> {
  if (typeof llm.resolveModelInfo !== 'function') return [];
  try {
    const resolved = (await llm.resolveModelInfo(provider, model)) as
      | { reasoning?: { efforts?: Array<{ id?: unknown }> } }
      | undefined;
    const efforts = resolved?.reasoning?.efforts;
    if (!Array.isArray(efforts)) return [];
    return efforts.map((effort) => effort?.id).filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}

/** 业务错误的 state 段：库通常健康；读不出来退回静态文案（不让 state 段把 400 变成崩溃） */
function safeLibraryState(): string {
  try {
    const roles = listRoles(openDb());
    const names = roles.map((role) => role.name).join('、');
    return `当前共 ${roles.length} 个角色${names === '' ? '' : `（${names}）`}、${countTeams(openDb())} 个预分组。`;
  } catch {
    return '数据库暂不可读，无法给出当前角色库状态。';
  }
}

/** roleIds 无效时的 state 段：直接给出可用 id，照着改就能过 */
function safeValidRolesState(): string {
  try {
    const roles = listRoles(openDb());
    if (roles.length === 0) return '当前没有任何角色：先 POST /teamagents/roles 创建角色，再在预分组里引用 roleIds。';
    return `当前有效角色：${roles.map((role) => `${role.name}（${role.id}）`).join('、')}。`;
  } catch {
    return '数据库暂不可读，无法列出有效角色 id。';
  }
}

/** 错误统一出口：业务错误 → 400/404 三段式；库故障 → 丢弃连接回 503 三段式 */
function sendFailure(res: ServerResponse, error: unknown): void {
  if (error instanceof BadRequestError) {
    sendError(res, 400, error.summary, error.hint, '请求未被处理，数据未改动。');
    return;
  }
  if (error instanceof NotFoundError) {
    const label = error.kind === 'role' ? '角色' : '预分组';
    const list = error.kind === 'role' ? 'roles' : 'teams';
    sendError(
      res,
      404,
      `${label} ${error.id} 不存在`,
      `它可能已被删除；GET /teamagents/${list} 查看当前列表后再操作。`,
      safeLibraryState(),
    );
    return;
  }
  if (error instanceof FieldValidationError) {
    sendError(res, 400, error.issue.summary, error.issue.hint, safeLibraryState());
    return;
  }
  if (error instanceof DuplicateRoleNameError) {
    sendError(
      res,
      400,
      `角色名「${error.requested}」与已有角色「${error.existing}」重名（角色名不区分大小写）`,
      '换一个角色名，或用 PUT /teamagents/roles/<id> 直接修改那个既有角色。',
      safeLibraryState(),
    );
    return;
  }
  if (error instanceof UnknownRoleIdsError) {
    sendError(
      res,
      400,
      error.message,
      '先 GET /teamagents/roles 查看有效角色 id，再按期望的成员顺序提交 roleIds。',
      safeValidRolesState(),
    );
    return;
  }
  if (error instanceof DatabaseUnavailableError) {
    // 打不开（版本过高/目录坏/被锁）：丢弃连接，下一次请求重新尝试打开（自愈）
    closeDatabase();
    sendError(
      res,
      503,
      'TeamAgents 数据库暂不可用',
      '稍后重试；若持续失败，检查数据目录权限或升级 TeamAgents 插件后重启 DSH。',
      describeOpenError(error.cause),
    );
    return;
  }
  // 意料之外的错误（读写中途失败/代码缺陷）：同样丢弃连接等重开，带上原始错误便于定位
  closeDatabase();
  sendError(res, 500, 'TeamAgents 路由内部错误', '这是插件缺陷，不是请求姿势问题；重试无效请反馈给插件维护者。', errorText(error));
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > 2 * 1024 * 1024) {
      throw new BadRequestError('请求体过大（上限 2 MiB）', '角色/预分组的配置都很小；若贴了超长提示词，拆短后重试。');
    }
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (text === '') return {}; // 空体按空对象处理（PUT 空体 = 无字段更新）
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new BadRequestError('请求体不是合法 JSON', '请求体必须是一个 JSON 对象，例如 {"name":"Reviewer"}。');
  }
}

function methodNotAllowed(res: ServerResponse, allowed: string): void {
  sendError(res, 405, `不支持的方法（该端点允许：${allowed}）`, `改用 ${allowed} 里的方法访问这个端点。`, '请求未被处理，数据未改动。');
}

function sendNotFound(res: ServerResponse, pathname: string): void {
  sendError(
    res,
    404,
    `未知路由 ${pathname}`,
    '可用路由：/teamagents/state、/teamagents/models、/teamagents/roles[/:id]、/teamagents/teams[/:id]。',
    '请求未被处理，数据未改动。',
  );
}

function sendError(res: ServerResponse, status: number, summary: string, hint: string, state: string): void {
  send(res, status, { error: { summary, hint, state } });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  setCorsHeaders(res);
  res.end(JSON.stringify(body));
}

/**
 * 只读本地配置数据的跨源放行：页面可能来自 `dsh web`（同源，无需 CORS），也可能来自
 * 桌面壳的 file:// 渲染器（源为 null），后者必须显式允许（与 aiworkflow/kinemesh 同款）。
 */
function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('access-control-allow-headers', 'accept, content-type');
  res.setHeader('access-control-max-age', '600');
}
