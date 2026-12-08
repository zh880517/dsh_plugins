// REST 路由守门：fake ctx 捕获 webServer.register 的 handler，直接喂最小 req/res
// （与 aiworkflow host-routes 同一套做法）。覆盖：全路由 happy path、错误分支的
// 三段式 {summary, hint, state} 结构、/models 的 llm 缺失/异常兜底、高版本库拒启；
// M2-1 追加：sessions/:id 房间路由（enable/disable/state）、enable 即挂章程/agent/created
// 重挂、Lead 工具与路由共存。TEAMAGENTS_HOME 重定向到临时目录，绝不污染真实 home。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { apply, replayAlignRooms } from '../../plugins/teamagents/src/host.js';
import { createRole as dbCreateRole, migrateSchema } from '../../plugins/teamagents/src/db.js';
import { createPipeline, getRoomTask } from '../../plugins/teamagents/src/pipeline-tasks.js';
import { NodeSqliteDb, closeDatabase, displayPath, openDatabase } from '../../plugins/teamagents/src/sqlite.js';

interface Mounted {
  handler: (req: unknown, res: unknown) => Promise<void>;
  dispose: () => void;
  /** apply 注册的 Lead 工具（含 when） */
  tools: Array<{ name: string; when: (context: { agent?: { id?: unknown } }) => boolean }>;
  /** fake agents 服务的数据面：id → live agent */
  agents: Map<string, FakeAgent>;
  /** ctx.on 捕获的监听器（agent/created、session/event 等；session/event 是双参监听） */
  listeners: Map<string, Array<(...args: unknown[]) => void>>;
  /** fake sessionQuery（enable 校验与重放对齐的宿主只读面：listEvents/readSession） */
  sessionQuery: { value: unknown };
  /** fake agentPresets（M9 /presets 路由的可选服务；value=undefined 模拟服务缺失） */
  presets: { value: unknown };
  /** mount 时的 fake ctx（二次 mount 覆盖模块级 pluginCtx 后用它复原） */
  ctx: any;
  /** fake subagents 的 startActivation 调用记录（dispatch 集成断言用） */
  subagentStarts: unknown[];
  /** fake subagents.interrupt 调用记录（M4 interrupt 路由断言用） */
  subagentInterrupts: Array<{ targetSessionId: string; authority: unknown }>;
  /** fake subagents.sendMessage 调用记录（M4 mention @Lead 断言用） */
  sendMessages: Array<{ sender: unknown; targetId: string; content: unknown; options: unknown }>;
}

/** fake live Agent：记录章程 section 注册与 dispose（attachLeadScope 走 agent.ctx）、pre-step 监听注册 */
interface FakeAgent {
  id: string;
  /** 宿主会话头（M8：临时目录从 session.header.cwd 解析；测试按需给值） */
  session?: { header?: { cwd?: unknown } };
  sections: Array<{ input: { name: string; order: number; text: string }; disposed: boolean }>;
  preStepListeners: Array<{ handler: (...args: unknown[]) => Promise<unknown>; disposed: boolean }>;
  ctx: unknown;
}

function fakeAgent(id: string, options: { cwd?: unknown } = {}): FakeAgent {
  const sections: FakeAgent['sections'] = [];
  const preStepListeners: FakeAgent['preStepListeners'] = [];
  const agent: FakeAgent = {
    id,
    sections,
    preStepListeners,
    ctx: {
      effect(fn: () => unknown): () => void {
        const inner = fn() as () => void;
        let active = true;
        return () => {
          if (!active) return;
          active = false;
          inner();
        };
      },
      on(_event: string, handler: (...args: unknown[]) => Promise<unknown>) {
        const record = { handler, disposed: false };
        preStepListeners.push(record);
        return () => {
          record.disposed = true;
        };
      },
      systemPrompt: {
        section(input: { name: string; order: number; text: string }) {
          const record = { input, disposed: false };
          sections.push(record);
          return () => {
            record.disposed = true;
          };
        },
        getSectionOrder(name: string) {
          return name === 'TEAM_POLICY' ? 600 : 0;
        },
      },
    },
  };
  if (options.cwd !== undefined) agent.session = { header: { cwd: options.cwd } };
  return agent;
}

function mountHost(llmRef: { value: unknown }, initialAgents: FakeAgent[] = [], presets: { value: unknown } = { value: undefined }): Mounted {
  const disposers: Array<() => void> = [];
  let handler: Mounted['handler'] | null = null;
  const tools: Mounted['tools'] = [];
  const agents = new Map<string, FakeAgent>(initialAgents.map((agent) => [agent.id, agent]));
  const listeners = new Map<string, Array<(payload: unknown) => void>>();
  const sessionQuery: { value: unknown } = { value: undefined };
  /** fake subagents 的 startActivation 调用记录（dispatch 集成断言用） */
  const subagentStarts: unknown[] = [];
  /** M4：interrupt / sendMessage 调用记录（路由与 mention 的宿主通道断言） */
  const subagentInterrupts: Mounted['subagentInterrupts'] = [];
  const sendMessages: Mounted['sendMessages'] = [];
  const ctx = {
    effect(fn: () => unknown) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose as () => void);
    },
    webServer: {
      register(opts: { handler: Mounted['handler'] }) {
        handler = opts.handler;
        return () => {};
      },
    },
    tools: {
      register(definition: { name: string }, options: { when: (context: { agent?: { id?: unknown } }) => boolean }) {
        tools.push({ name: definition.name, when: options.when });
        return () => {};
      },
    },
    agents: {
      get(id: string) {
        return agents.get(id);
      },
      list() {
        return [...agents.values()];
      },
    },
    // M3-1：fake subagents 服务（dispatch 工具的拉起通道；host-routes 只验证注册与
    // 状态机监听，矩阵细节在 dispatch.test.ts）——记录调用并返回确定性 childId
    subagents: {
      async startActivation(spec: unknown) {
        subagentStarts.push(spec);
        const name = (spec as { name?: string }).name ?? 'agent-1';
        return { childId: `child-host-${subagentStarts.length}`, name, messageId: 'm1' };
      },
      async prompt() {
        return { messageId: 'm2' };
      },
      interrupt(targetSessionId: string, authority: unknown) {
        subagentInterrupts.push({ targetSessionId, authority });
      },
      async sendMessage(sender: unknown, targetId: string, content: unknown, options: unknown) {
        sendMessages.push({ sender, targetId, content, options });
        return 'msg-sent';
      },
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return () => {
        const current = listeners.get(event) ?? [];
        const index = current.indexOf(listener);
        if (index >= 0) current.splice(index, 1);
      };
    },
    get(name: string) {
      if (name === 'llm') return llmRef.value;
      if (name === 'sessionQuery') return sessionQuery.value;
      if (name === 'agentPresets') return presets.value;
      return undefined;
    },
  };
  apply(ctx);
  if (handler === null) throw new Error('host 没有注册路由');
  return {
    handler,
    dispose: () => {
      for (const dispose of disposers.reverse()) dispose();
    },
    tools,
    agents,
    listeners,
    sessionQuery,
    presets,
    ctx,
    /** fake subagents 的 startActivation 调用记录 */
    subagentStarts,
    subagentInterrupts,
    sendMessages,
  };
}

function fakeReq(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): unknown {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]) as unknown as {
    method: string;
    url: string;
    headers: Record<string, string>;
  };
  stream.method = method;
  stream.url = url;
  stream.headers = headers;
  return stream;
}

function fakeRes(): {
  statusCode: number;
  headers: Record<string, string | number>;
  text: string;
  setHeader: (name: string, value: string | number) => void;
  end: (chunk?: string | Buffer) => void;
} {
  const out = {
    statusCode: 0,
    headers: {} as Record<string, string | number>,
    text: '',
    setHeader(name: string, value: string | number) {
      out.headers[name] = value;
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) out.text += chunk.toString();
    },
  };
  return out;
}

async function call(
  mounted: Mounted,
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; json: any }> {
  const res = fakeRes();
  await mounted.handler(fakeReq(method, url, body), res);
  return { status: res.statusCode, json: JSON.parse(res.text) as any };
}

/** 断言三段式错误结构：{ error: { summary, hint, state } } 且三段都是非空字符串 */
function expectSelfHealing(response: { status: number; json: any }, status: number): any {
  expect(response.status).toBe(status);
  expect(response.json.error).toBeDefined();
  const { summary, hint, state } = response.json.error;
  expect(typeof summary).toBe('string');
  expect(summary.length).toBeGreaterThan(0);
  expect(typeof hint).toBe('string');
  expect(hint.length).toBeGreaterThan(0);
  expect(typeof state).toBe('string');
  expect(state.length).toBeGreaterThan(0);
  expect(Object.keys(response.json.error).sort()).toEqual(['hint', 'state', 'summary']);
  return response.json.error;
}

const llmRef: { value: unknown } = { value: undefined };
let mounted: Mounted;
let home: string;

beforeAll(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-routes-'));
  process.env.TEAMAGENTS_HOME = home;
  mounted = mountHost(llmRef);
});

afterEach(() => {
  llmRef.value = undefined;
  mounted.presets.value = undefined;
});

afterAll(() => {
  mounted.dispose();
  closeDatabase();
  delete process.env.TEAMAGENTS_HOME;
  fs.rmSync(home, { recursive: true, force: true });
});

async function createRole(name: string, extra: Record<string, unknown> = {}): Promise<any> {
  const { json } = await call(mounted, 'POST', '/teamagents/roles', { name, ...extra });
  expect(json.error).toBeUndefined();
  return json.role;
}

/** 造一个 M10 之前的旧库（含一个角色），供迁移后的 state 断言用 */
function seedLegacyDb(file: string, roleName: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new NodeSqliteDb(file);
  try {
    migrateSchema(db);
    dbCreateRole(
      db,
      { name: roleName },
      {
        roleId: () => 'role-legacy-1',
        teamId: () => 'team-legacy-1',
        now: () => '2026-12-02T00:00:00.000Z',
      },
    );
  } finally {
    db.close();
  }
}

describe('state 与 OPTIONS', () => {
  it('GET /teamagents/state 空库：available + 计数 + schema 版本 + 数据目录（M10）', async () => {
    const { status, json } = await call(mounted, 'GET', '/teamagents/state');
    expect(status).toBe(200);
    // TEAMAGENTS_HOME 就是本插件数据目录本身：path 指向其下 teamagents.db，home 是 `~` 缩写
    const dataHome = displayPath(home);
    expect(json).toEqual({
      available: true,
      counts: { roles: 0, teams: 0 },
      db: { version: 12, home: dataHome, path: path.join(home, 'teamagents.db'), migratedFrom: false },
      reason: null,
    });
  });

  it('GET /teamagents（裸前缀）也命中 state', async () => {
    const { status, json } = await call(mounted, 'GET', '/teamagents');
    expect(status).toBe(200);
    expect(json.available).toBe(true);
  });

  it('OPTIONS 预检 → 204 + CORS 放行（file:// null origin 桌面壳）', async () => {
    const res = fakeRes();
    await mounted.handler(fakeReq('OPTIONS', '/teamagents/roles', undefined, { origin: 'null' }), res);
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('null');
    expect(String(res.headers['access-control-allow-methods'])).toContain('POST');
    expect(String(res.headers['access-control-allow-methods'])).toContain('DELETE');
    expect(res.headers['vary']).toBe('Origin');
    expect(res.text).toBe('');
  });

  it('成功响应也带 CORS 头与 JSON content-type（允许的 origin 回显）', async () => {
    const res = fakeRes();
    await mounted.handler(fakeReq('GET', '/teamagents/state', undefined, { origin: 'null' }), res);
    expect(res.headers['access-control-allow-origin']).toBe('null');
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

/** 带 Origin 的请求 + 响应头（CORS 矩阵直测；路由本身在其它 describe 覆盖） */
async function callWithOrigin(
  method: string,
  url: string,
  origin: string | undefined,
  options: { body?: unknown; host?: string } = {},
): Promise<{ status: number; headers: Record<string, string | number>; json: any }> {
  const headers: Record<string, string> = {};
  if (origin !== undefined) headers['origin'] = origin;
  if (options.host !== undefined) headers['host'] = options.host;
  const res = fakeRes();
  await mounted.handler(fakeReq(method, url, options.body, headers), res);
  return { status: res.statusCode, headers: res.headers, json: res.text === '' ? undefined : JSON.parse(res.text) };
}

describe('CORS（A1：按 Origin 分层，不再无条件 `ACAO: *`）', () => {
  it('三种允许的 origin 都回显：null（file:// 桌面壳）/ dsh-app:// / 同源 host（dsh web）', async () => {
    const desktop = await callWithOrigin('GET', '/teamagents/state', 'null');
    expect(desktop.status).toBe(200);
    expect(desktop.headers['access-control-allow-origin']).toBe('null');

    const shell = await callWithOrigin('GET', '/teamagents/state', 'dsh-app://desktop');
    expect(shell.headers['access-control-allow-origin']).toBe('dsh-app://desktop');

    const sameOrigin = 'http://127.0.0.1:52684';
    const web = await callWithOrigin('GET', '/teamagents/state', sameOrigin, { host: '127.0.0.1:52684' });
    expect(web.headers['access-control-allow-origin']).toBe(sameOrigin);

    for (const response of [desktop, shell, web]) {
      expect(response.headers['vary']).toBe('Origin');
      expect(String(response.headers['access-control-allow-methods'])).toContain('POST');
    }
  });

  it('陌生 origin（外部网页）不回显 ACAO：读路由拿不到响应体', async () => {
    const response = await callWithOrigin('GET', '/teamagents/state', 'https://evil.example', { host: '127.0.0.1:52684' });
    expect(response.status).toBe(200); // 服务端照常应答；浏览器侧读不到
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(response.headers['vary']).toBe('Origin');
  });

  it('陌生 origin 的写路由同样不回显 ACAO（预检被拦，浏览器发不出写请求）', async () => {
    const write = await callWithOrigin('POST', '/teamagents/roles', 'https://evil.example', {
      body: { name: 'A1CorsWrite' },
      host: '127.0.0.1:52684',
    });
    expect(write.status).toBe(200);
    expect(write.headers['access-control-allow-origin']).toBeUndefined();
    // 允许的 origin 写成功：回显 ACAO
    const allowed = await callWithOrigin('POST', '/teamagents/roles', 'null', { body: { name: 'A1CorsAllow' } });
    expect(allowed.status).toBe(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('null');

    // OPTIONS 预检：陌生 origin 不给 ACAO，允许 origin 正常放行
    const preflightForeign = fakeRes();
    await mounted.handler(fakeReq('OPTIONS', '/teamagents/roles', undefined, { origin: 'https://evil.example', host: '127.0.0.1:52684' }), preflightForeign);
    expect(preflightForeign.statusCode).toBe(204);
    expect(preflightForeign.headers['access-control-allow-origin']).toBeUndefined();

    const preflightAllowed = fakeRes();
    await mounted.handler(fakeReq('OPTIONS', '/teamagents/roles', undefined, { origin: 'null' }), preflightAllowed);
    expect(preflightAllowed.statusCode).toBe(204);
    expect(preflightAllowed.headers['access-control-allow-origin']).toBe('null');
  });

  it('没有 Origin（同源请求 / 非浏览器）不设 ACAO，但保留 Vary: Origin', async () => {
    const response = await callWithOrigin('GET', '/teamagents/state', undefined);
    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(response.headers['vary']).toBe('Origin');
  });
});

describe('roles 路由', () => {
  it('POST 全字段缺省 → role 默认值；id 形如 role-<uuid>', async () => {
    const role = await createRole('Reviewer');
    expect(role.name).toBe('Reviewer');
    expect(role.description).toBe('');
    expect(role.prompt).toBe('');
    expect(role.provider).toBe('');
    expect(role.model).toBe('');
    expect(role.reasoningEffort).toBe('');
    expect(role.color).toBe('blue');
    expect(role.sort).toBe(0);
    expect(role.enabled).toBe(true);
    expect(Object.hasOwn(role, 'lifecycle')).toBe(false); // M24 / D80：角色不再有会话策略（v11 删列）
    expect(role.agentPreset).toBe(''); // M9：缺省空串 = 继承 Lead 组合（D36，REST JSON 直接来自 db.ts 的 Role）
    expect(role.avatar).toBe(''); // M11：缺省空串 = 自动头像（D41，客户端按角色名散列）
    expect(role.id).toMatch(/^role-[0-9a-f-]{36}$/);
    expect(role.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('POST 全字段提交 → 原样读回（空串 = 跟随 Lead 的模型字段）', async () => {
    const role = await createRole('Architect', {
      description: '把关技术方案',
      prompt: '你是架构师。',
      provider: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: 'high',
      color: 'violet',
      sort: 10,
      enabled: false,
    });
    expect(role).toMatchObject({
      description: '把关技术方案',
      prompt: '你是架构师。',
      provider: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: 'high',
      color: 'violet',
      sort: 10,
      enabled: false,
    });
    expect(Object.hasOwn(role, 'lifecycle')).toBe(false); // 角色视图不再有会话策略
  });

  it('roles 视图不再有 lifecycle（v11 删列）：请求体里残留的 lifecycle 被忽略、不再 400', async () => {
    const role = await createRole('OneShot', { lifecycle: 'task' });
    expect(Object.hasOwn(role, 'lifecycle')).toBe(false); // 字段不存在（不是 undefined 值）
    const list = (await call(mounted, 'GET', '/teamagents/roles')).json.roles as Array<Record<string, unknown>>;
    expect(Object.hasOwn(list.find((entry) => entry.id === role.id)!, 'lifecycle')).toBe(false);

    // 旧客户端可能还在传 lifecycle：读路径不再校验它（v11 删列后无读写方）
    const legacy = await createRole('LegacyLifecycle', { lifecycle: 'TASK' });
    expect(legacy.name).toBe('LegacyLifecycle');
    expect(Object.hasOwn(legacy, 'lifecycle')).toBe(false);

    // PUT 同样不接受：角色其余字段照常更新，视图里依旧没有 lifecycle
    const updated = (await call(mounted, 'PUT', `/teamagents/roles/${role.id}`, { lifecycle: 'resident', description: '改描述' })).json.role;
    expect(updated.description).toBe('改描述');
    expect(Object.hasOwn(updated, 'lifecycle')).toBe(false);
  });

  it('POST 带 agentPreset → REST 原样读回；空串 = 继承 Lead；非法格式 → 400 三段式；PUT 可清空回继承', async () => {
    const bound = await createRole('PresetBound', { agentPreset: 'cordis' });
    expect(bound.agentPreset).toBe('cordis');
    const list = (await call(mounted, 'GET', '/teamagents/roles')).json.roles as Array<{ id: string; agentPreset: string }>;
    expect(list.find((entry) => entry.id === bound.id)?.agentPreset).toBe('cordis');

    const inherit = await createRole('PresetInherit');
    expect(inherit.agentPreset).toBe('');

    const error = expectSelfHealing(await call(mounted, 'POST', '/teamagents/roles', { name: 'BadPreset', agentPreset: 'Bad Preset' }), 400);
    expect(error.summary).toContain('格式不合法');
    expect(error.hint).toContain('/teamagents/presets');

    const cleared = (await call(mounted, 'PUT', `/teamagents/roles/${bound.id}`, { agentPreset: '' })).json.role;
    expect(cleared.agentPreset).toBe('');
  });

  it('POST 带 avatar → REST 原样读回；非法 id → 400 三段式；PUT 可清空回自动；enable 后 state roster 带 avatar', async () => {
    const panda = await createRole('AvatarPanda', { avatar: 'cap' });
    expect(panda.avatar).toBe('cap');
    const list = (await call(mounted, 'GET', '/teamagents/roles')).json.roles as Array<{ id: string; avatar: string }>;
    expect(list.find((entry) => entry.id === panda.id)?.avatar).toBe('cap');

    const auto = await createRole('AvatarAuto');
    expect(auto.avatar).toBe('');

    const error = expectSelfHealing(await call(mounted, 'POST', '/teamagents/roles', { name: 'BadAvatar', avatar: 'dragon' }), 400);
    expect(error.summary).toContain('头像');
    expect(error.hint).toContain('avatar');
    expect(error.hint).toContain('空串');

    // avatar 快照：enable 后 GET session 的 roster 行带出（空串也照原样带出 = 自动）
    mounted.sessionQuery.value = blankSessions('sess-avatar-1');
    mounted.agents.set('sess-avatar-1', fakeAgent('sess-avatar-1'));
    const enabled = await call(mounted, 'POST', '/teamagents/sessions/sess-avatar-1/enable', { roleIds: [panda.id, auto.id] });
    expect(enabled.status).toBe(200);
    const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-avatar-1')).json;
    const avatars = new Map<string, string>(
      (state.roster as Array<{ roleId: string; avatar: string }>).map((entry) => [entry.roleId, entry.avatar]),
    );
    expect(avatars.get(panda.id)).toBe('cap');
    expect(avatars.get(auto.id)).toBe('');

    const cleared = (await call(mounted, 'PUT', `/teamagents/roles/${panda.id}`, { avatar: '' })).json.role;
    expect(cleared.avatar).toBe('');
  });

  it('GET /roles 按 sort 升序', async () => {
    // 同毫秒创建时 createdAt 会并列（真实时钟），排序由 sort 决定才稳定；
    // createdAt 次序的确定性行为在 db.test.ts 用假时钟单独覆盖。
    await createRole('A', { sort: 2 });
    await createRole('B', { sort: 0 });
    await createRole('C', { sort: 1 });
    const { json } = await call(mounted, 'GET', '/teamagents/roles');
    // 库里可能已有其它测试建的角色；只对本批断言相对顺序
    const names = json.roles.map((role: any) => role.name).filter((name: string) => ['A', 'B', 'C'].includes(name));
    expect(names).toEqual(['B', 'C', 'A']);
  });

  it('PUT /roles/:id 部分更新；空 patch 是 no-op', async () => {
    const role = await createRole('Dev', { prompt: 'v1', sort: 3 });
    const updated = (await call(mounted, 'PUT', `/teamagents/roles/${role.id}`, { prompt: 'v2' })).json.role;
    expect(updated.prompt).toBe('v2');
    expect(updated.name).toBe('Dev');
    expect(updated.sort).toBe(3);
    const noop = (await call(mounted, 'PUT', `/teamagents/roles/${role.id}`, {})).json.role;
    expect(noop).toEqual(updated);
  });

  it('DELETE /roles/:id 未知 id → 404 三段式', async () => {
    const error = expectSelfHealing(await call(mounted, 'DELETE', '/teamagents/roles/role-nope'), 404);
    expect(error.summary).toContain('role-nope');
  });
});

describe('teams 路由与角色级联', () => {
  it('POST /teams roleIds 有序即名册顺序；PUT 全量替换；DELETE 删除', async () => {
    const r1 = await createRole('R1', { color: 'red', description: '一号' });
    const r2 = await createRole('R2', { color: 'green' });

    const team = (await call(mounted, 'POST', '/teamagents/teams', { name: '评审组', roleIds: [r2.id, r1.id] })).json.team;
    expect(team.name).toBe('评审组');
    expect(team.roles.map((entry: any) => entry.roleId)).toEqual([r2.id, r1.id]);
    expect(team.roles[0]).toEqual({
      roleId: r2.id,
      name: 'R2',
      description: '',
      color: 'green',
      sort: 0,
      lifecycle: 'resident',
      lifecycleOverride: '',
    });

    const replaced = (await call(mounted, 'PUT', `/teamagents/teams/${team.id}`, { roleIds: [r1.id] })).json.team;
    expect(replaced.roles.map((entry: any) => entry.roleId)).toEqual([r1.id]);

    const deleted = await call(mounted, 'DELETE', `/teamagents/teams/${team.id}`);
    expect(deleted.json).toEqual({ ok: true });
    expect((await call(mounted, 'GET', '/teamagents/teams')).json.teams).toEqual([]);
  });

  it('GET /teams 名册为 roles 投影（不含 prompt/模型字段，含 lifecycle 生效值与 lifecycleOverride 覆盖值）', async () => {
    const r = await createRole('R', { prompt: '秘密章程', model: 'deepseek-chat' });
    const team = (await call(mounted, 'POST', '/teamagents/teams', { name: 'T', roleIds: [r.id] })).json.team;
    expect(Object.keys(team.roles[0]).sort()).toEqual(['color', 'description', 'lifecycle', 'lifecycleOverride', 'name', 'roleId', 'sort']);
    expect(team.roles[0].lifecycle).toBe('resident');
    expect(team.roles[0].lifecycleOverride).toBe('');
  });

  it('PUT /teams 走旧 roleIds 入口保留既有会话策略（F1：不静默清空覆盖）', async () => {
    const a = await createRole('M13F1A');
    const b = await createRole('M13F1B');
    const c = await createRole('M13F1C');
    const team = (
      await call(mounted, 'POST', '/teamagents/teams', {
        name: 'F1REST组',
        members: [
          { roleId: a.id, lifecycle: 'task' },
          { roleId: b.id, lifecycle: 'resident' },
          { roleId: c.id },
        ],
      })
    ).json.team;

    // roleIds 重排：覆盖随角色保留
    const reordered = (await call(mounted, 'PUT', `/teamagents/teams/${team.id}`, { roleIds: [c.id, b.id, a.id] })).json.team;
    expect(reordered.roles.map((entry: any) => [entry.roleId, entry.lifecycle, entry.lifecycleOverride])).toEqual([
      [c.id, 'resident', ''],
      [b.id, 'resident', 'resident'],
      [a.id, 'task', 'task'],
    ]);

    // roleIds 移除 c：保留项覆盖不变，c 连同覆盖丢弃
    const removed = (await call(mounted, 'PUT', `/teamagents/teams/${team.id}`, { roleIds: [a.id, b.id] })).json.team;
    expect(removed.roles.map((entry: any) => [entry.roleId, entry.lifecycleOverride])).toEqual([
      [a.id, 'task'],
      [b.id, 'resident'],
    ]);
  });

  it('POST/PUT /teams 接受 members（逐成员会话策略）：生效值与覆盖值、快照按分组取值', async () => {
    const resident = await createRole('M13Resident');
    const oneShot = await createRole('M13OneShot');
    // M24 / D80：角色没有自带策略，members[].lifecycle 是唯一设置位置（覆盖 task / 覆盖 resident）
    const team = (
      await call(mounted, 'POST', '/teamagents/teams', {
        name: '覆盖组',
        members: [
          { roleId: resident.id, lifecycle: 'task' },
          { roleId: oneShot.id, lifecycle: 'resident' },
        ],
      })
    ).json.team;
    expect(team.roles.map((entry: any) => [entry.lifecycle, entry.lifecycleOverride])).toEqual([
      ['task', 'task'],
      ['resident', 'resident'],
    ]);

    // 按分组 enable：快照固化生效值（D3 快照语义）
    mounted.sessionQuery.value = blankSessions('sess-m13-team');
    await call(mounted, 'POST', '/teamagents/sessions/sess-m13-team/enable', { teamId: team.id });
    const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-m13-team')).json;
    expect(state.roster.map((entry: any) => entry.lifecycle).sort()).toEqual(['resident', 'task']);

    // PUT 改回未覆盖：lifecycleOverride=''，生效值回落缺省常驻（不再有角色库默认可跟随）
    const updated = (
      await call(mounted, 'PUT', `/teamagents/teams/${team.id}`, {
        members: [{ roleId: resident.id }, { roleId: oneShot.id, lifecycle: '' }],
      })
    ).json.team;
    expect(updated.roles.map((entry: any) => [entry.lifecycle, entry.lifecycleOverride])).toEqual([
      ['resident', ''],
      ['resident', ''],
    ]);

    // members 与 roleIds 同时给 → 400 三段式
    const conflict = expectSelfHealing(
      await call(mounted, 'POST', '/teamagents/teams', { name: '冲突', roleIds: [resident.id], members: [{ roleId: resident.id }] }),
      400,
    );
    expect(conflict.summary).toContain('members');
    expect(conflict.summary).toContain('roleIds');

    // 非法 lifecycle → 400 三段式，分组未落库
    const bad = expectSelfHealing(
      await call(mounted, 'POST', '/teamagents/teams', { name: '坏值', members: [{ roleId: resident.id, lifecycle: 'TASK' }] }),
      400,
    );
    expect(bad.summary).toContain('lifecycle');
    expect((await call(mounted, 'GET', '/teamagents/teams')).json.teams.map((entry: any) => entry.name)).not.toContain('坏值');
  });

  it('DELETE /roles/:id 级联移除引用并在 removedFromTeams 里列出', async () => {
    const before = (await call(mounted, 'GET', '/teamagents/state')).json.counts;
    const r1 = await createRole('X1');
    const r2 = await createRole('X2');
    const t1 = (await call(mounted, 'POST', '/teamagents/teams', { name: 'T1', roleIds: [r1.id, r2.id] })).json.team;
    const t2 = (await call(mounted, 'POST', '/teamagents/teams', { name: 'T2', roleIds: [r1.id] })).json.team;

    const deleted = await call(mounted, 'DELETE', `/teamagents/roles/${r1.id}`);
    expect(deleted.json).toEqual({ ok: true, removedFromTeams: [t1.id, t2.id].sort() });

    const teams = (await call(mounted, 'GET', '/teamagents/teams')).json.teams;
    expect(teams.find((team: any) => team.id === t1.id).roles.map((entry: any) => entry.roleId)).toEqual([r2.id]);
    expect(teams.find((team: any) => team.id === t2.id).roles).toEqual([]);

    const state = (await call(mounted, 'GET', '/teamagents/state')).json;
    // 净变化：+2 角色（X1/X2）-1（删 X1）= +1；+2 分组
    expect(state.counts).toEqual({ roles: before.roles + 1, teams: before.teams + 2 });
  });

  it('PUT /teams/:id 未知 id → 404 三段式；DELETE 重复 → 404', async () => {
    const error = expectSelfHealing(await call(mounted, 'PUT', '/teamagents/teams/team-nope', { name: 'X' }), 404);
    expect(error.summary).toContain('team-nope');
    expectSelfHealing(await call(mounted, 'DELETE', '/teamagents/teams/team-nope'), 404);
  });
});

/** fake sessionQuery（宿主只读面）：known 映射会话 → 事件序列；未知会话抛 NOT_FOUND。
 *  M5-2 #13：可传 calls 记录 listEvents 调用（断言 enable 只读一次会话日志）。 */
function fakeSessionQuery(
  known: Record<string, Array<{ type: string }>>,
  calls?: string[],
): {
  listEvents: (id: string) => Promise<Array<{ type: string }>>;
  readSession: (id: string) => Promise<{ session: { id: string }; events: Array<{ type: string }> }>;
} {
  return {
    async listEvents(id: string) {
      calls?.push(id);
      if (!Object.hasOwn(known, id)) {
        const error = new Error(`session "${id}" not found`) as Error & { code: string };
        error.code = 'SESSION_QUERY_SESSION_NOT_FOUND';
        throw error;
      }
      return known[id]!;
    },
    async readSession(id: string) {
      if (!Object.hasOwn(known, id)) {
        const error = new Error(`session "${id}" not found`) as Error & { code: string };
        error.code = 'SESSION_QUERY_SESSION_NOT_FOUND';
        throw error;
      }
      return { session: { id }, events: known[id]! };
    },
  };
}

/** 一个可用的 sessionQuery（会话存在且空白） */
function blankSessions(...ids: string[]): { listEvents: (id: string) => Promise<Array<{ type: string }>> } {
  const known: Record<string, Array<{ type: string }>> = {};
  for (const id of ids) known[id] = [];
  return fakeSessionQuery(known);
}

describe('sessions 房间路由（M2-1）', () => {
  it('GET /sessions/:id 未开启 → {enabled:false}（轮询语义，不报错）', async () => {
    const { status, json } = await call(mounted, 'GET', '/teamagents/sessions/sess-none');
    expect(status).toBe(200);
    expect(json).toEqual({ enabled: false });
  });

  it('POST enable（teamId）：落房间 + system 消息 + 立即挂章程到 live Agent', async () => {
    const role = await createRole('EnArch', { description: '把关' });
    const role2 = await createRole('EnDev', { description: '写码' });
    const team = (await call(mounted, 'POST', '/teamagents/teams', { name: '启用组', roleIds: [role.id, role2.id] })).json.team;
    mounted.sessionQuery.value = blankSessions('sess-enable-1');
    const agent = fakeAgent('sess-enable-1');
    mounted.agents.set('sess-enable-1', agent);

    const { status, json } = await call(mounted, 'POST', '/teamagents/sessions/sess-enable-1/enable', { teamId: team.id });
    expect(status).toBe(200);
    expect(json).toEqual({ room: { sessionId: 'sess-enable-1', teamName: '启用组', memberCount: 2 } });

    // state 变化：enabled + 名册 + system 消息计数（M8：fake Agent 没有 session.header.cwd，
    // 临时目录降级 → 多一条 system 降级提示，见「会话临时目录」describe）
    const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-enable-1')).json;
    expect(state.enabled).toBe(true);
    expect(state.teamName).toBe('启用组');
    expect(state.locked).toBe(false);
    expect(state.counts).toEqual({ messages: 2 });
    expect(state.scratchDir).toBeNull(); // cwd 读不到 → 降级为 NULL（开启照常成功，D32）
    expect(state.roster.map((entry: any) => entry.name).sort()).toEqual(['EnArch', 'EnDev']);
    expect(state.roster.every((entry: any) => entry.lifecycle === 'resident')).toBe(true);

    // enable 即挂章程：live Agent 的 systemPrompt 段注册成功
    expect(agent.sections).toHaveLength(1);
    expect(agent.sections[0]!.input.name).toBe('teamagents:lead-charter');
    expect(agent.sections[0]!.input.text).toContain('启用组');
    expect(agent.sections[0]!.input.text).toContain('EnArch：把关');
  });

  it('POST enable（roleIds 手选）：teamName 为 null；改角色库不影响房间名册', async () => {
    const role = await createRole('SoloDev', { description: '独狼' });
    mounted.sessionQuery.value = blankSessions('sess-enable-2');
    const agent = fakeAgent('sess-enable-2');
    mounted.agents.set('sess-enable-2', agent);

    const { status, json } = await call(mounted, 'POST', '/teamagents/sessions/sess-enable-2/enable', { roleIds: [role.id] });
    expect(status).toBe(200);
    expect(json).toEqual({ room: { sessionId: 'sess-enable-2', teamName: null, memberCount: 1 } });
    expect(agent.sections).toHaveLength(1);

    // 角色库改名后，房间名册仍是快照
    await call(mounted, 'PUT', `/teamagents/roles/${role.id}`, { name: 'SoloDev2' });
    const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-enable-2')).json;
    expect(state.roster[0].name).toBe('SoloDev');
  });

  it('enable 固化会话策略：task 成员进房间后 state roster 带 task；改分组不影响已开启房间', async () => {
    const role = await createRole('TaskMember');
    const team = (await call(mounted, 'POST', '/teamagents/teams', { name: '策略组', members: [{ roleId: role.id, lifecycle: 'task' }] })).json.team;
    mounted.sessionQuery.value = blankSessions('sess-lifecycle-1');
    mounted.agents.set('sess-lifecycle-1', fakeAgent('sess-lifecycle-1'));

    const { status } = await call(mounted, 'POST', '/teamagents/sessions/sess-lifecycle-1/enable', { teamId: team.id });
    expect(status).toBe(200);
    const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-lifecycle-1')).json;
    expect(state.enabled).toBe(true);
    expect(state.scratchDir).toBeNull();
    expect(state.roster[0].lifecycle).toBe('task');

    // 快照语义（D3）：分组改回常驻不改变已开启房间
    await call(mounted, 'PUT', `/teamagents/teams/${team.id}`, { members: [{ roleId: role.id, lifecycle: 'resident' }] });
    const after = (await call(mounted, 'GET', '/teamagents/sessions/sess-lifecycle-1')).json;
    expect(after.roster[0].lifecycle).toBe('task');
  });

  it('POST disable：成功取消、卸章程、房间消息全删', async () => {
    const role = await createRole('DisRole');
    mounted.sessionQuery.value = blankSessions('sess-disable-1');
    const agent = fakeAgent('sess-disable-1');
    mounted.agents.set('sess-disable-1', agent);
    await call(mounted, 'POST', '/teamagents/sessions/sess-disable-1/enable', { roleIds: [role.id] });
    expect(agent.sections).toHaveLength(1);

    const { status, json } = await call(mounted, 'POST', '/teamagents/sessions/sess-disable-1/disable');
    expect(status).toBe(200);
    expect(json).toEqual({ ok: true });
    expect((await call(mounted, 'GET', '/teamagents/sessions/sess-disable-1')).json).toEqual({ enabled: false });
    expect(agent.sections[0]!.disposed).toBe(true); // 章程已卸
  });

  it('enable 错误分支：会话不存在/非空白/已开启/分组无效，全 400 三段式', async () => {
    const role = await createRole('ErrRole');
    const team = (await call(mounted, 'POST', '/teamagents/teams', { name: '错误组', roleIds: [role.id] })).json.team;

    // 会话不存在（sessionQuery 抛 NOT_FOUND）
    mounted.sessionQuery.value = fakeSessionQuery({});
    const notFound = expectSelfHealing(
      await call(mounted, 'POST', '/teamagents/sessions/sess-unknown/enable', { teamId: team.id }),
      400,
    );
    expect(notFound.summary).toContain('sess-unknown');

    // 会话存在但非空白（有 user/message 事件）
    mounted.sessionQuery.value = fakeSessionQuery({ 'sess-dirty': [{ type: 'user/message' }] });
    const dirty = expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-dirty/enable', { teamId: team.id }), 400);
    expect(dirty.summary).toContain('不是空白会话');

    // 已开启
    mounted.sessionQuery.value = blankSessions('sess-dup');
    await call(mounted, 'POST', '/teamagents/sessions/sess-dup/enable', { teamId: team.id });
    const dup = expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-dup/enable', { teamId: team.id }), 400);
    expect(dup.summary).toContain('已开启过');

    // 分组不存在
    mounted.sessionQuery.value = blankSessions('sess-badteam');
    const badTeam = expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-badteam/enable', { teamId: 'team-missing' }), 400);
    expect(badTeam.summary).toContain('team-missing');

    // roleIds 含无效 id
    mounted.sessionQuery.value = blankSessions('sess-badroles');
    const badRoles = expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-badroles/enable', { roleIds: [role.id, 'role-missing'] }), 400);
    expect(badRoles.summary).toContain('role-missing');
  });

  it('M5-2 #13：enable 只读一次会话日志（存在 / 空白由同一次 listEvents 回答）', async () => {
    const role = await createRole('OnceRole');
    const calls: string[] = [];
    mounted.sessionQuery.value = fakeSessionQuery({ 'sess-once': [] }, calls);
    const { status } = await call(mounted, 'POST', '/teamagents/sessions/sess-once/enable', { roleIds: [role.id] });
    expect(status).toBe(200);
    expect(calls).toEqual(['sess-once']); // 旧实现是 ['sess-once','sess-once']
  });

  it('enable 请求体校验：缺选组方式/两者同给 → 400 三段式', async () => {
    mounted.sessionQuery.value = blankSessions('sess-body');
    const missing = expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-body/enable', {}), 400);
    expect(missing.summary).toContain('teamId');
    const both = expectSelfHealing(
      await call(mounted, 'POST', '/teamagents/sessions/sess-body/enable', { teamId: 'team-1', roleIds: ['role-1'] }),
      400,
    );
    expect(both.summary).toContain('不能同时提供');
  });

  it('sessionQuery 服务缺失 → 503 三段式（enable 无法核验会话）', async () => {
    mounted.sessionQuery.value = undefined;
    const error = expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-any/enable', { roleIds: ['role-x'] }), 503);
    expect(error.summary).toContain('核验会话');
    // 其余路由不受影响（工具与房间状态读取不依赖 sessionQuery）
    expect((await call(mounted, 'GET', '/teamagents/sessions/sess-any')).json).toEqual({ enabled: false });
  });

  it('disable 错误分支：未开启 400；锁定后 400', async () => {
    const notEnabled = expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-none/disable'), 400);
    expect(notEnabled.summary).toContain('未开启');

    const role = await createRole('LockRole');
    mounted.sessionQuery.value = blankSessions('sess-locked');
    await call(mounted, 'POST', '/teamagents/sessions/sess-locked/enable', { roleIds: [role.id] });
    // 首条用户消息落库后锁定（M2-2 投影落地前直接走 disable 之外的库写入；
    // M8 起 enable 后已占 seq 1（开启提示）+ seq 2（临时目录降级提示），这里从 seq 3 续写）
    openDatabase()
      .prepare(
        "INSERT INTO room_messages (room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta) VALUES ('sess-locked', 3, 'user', NULL, '用户', '开锁', 't', 'sess-locked', 1, NULL)",
      )
      .run();
    const locked = expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-locked/disable'), 400);
    expect(locked.summary).toContain('锁定');
  });

  it('方法与路由形态：enable 用 GET → 405；/sessions/:id 非 GET → 405；/messages 非 GET → 405', async () => {
    expectSelfHealing(await call(mounted, 'GET', '/teamagents/sessions/sess-x/enable'), 405);
    expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-x'), 405);
    expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-x/messages'), 405);
  });
});

// ---- M26 / D82–D84：房间级流程设置（GET 读 / PUT 改；循环中 PUT 被拒） -------------------
describe('sessions/:id/flow（M26 / D82）', () => {
  /** 建一个带流程声明的分组并按它开房（角色名即快照，开房时校验名册齐全） */
  async function seedFlowRoom(sessionId: string, names: { dev: string; qa: string }): Promise<void> {
    const dev = await createRole(names.dev, { description: '写代码' });
    const qa = await createRole(names.qa, { description: '跑测试' });
    const team = (
      await call(mounted, 'POST', '/teamagents/teams', {
        name: `流程组-${sessionId}`,
        flowTemplate: { roles: [names.dev, names.qa], requireReview: true },
        members: [{ roleId: dev.id }, { roleId: qa.id }],
      })
    ).json.team;
    mounted.sessionQuery.value = blankSessions(sessionId);
    const enabled = await call(mounted, 'POST', `/teamagents/sessions/${sessionId}/enable`, { teamId: team.id });
    expect(enabled.status).toBe(200);
  }

  const ZERO_FLOW = { enabled: false, roles: [], requireReview: false, loopState: 'idle', loopTask: '', planReview: null };

  it('GET /flow：未开启房间 → 200 + 零值 flow（轮询语义不报错）；PUT → 400 三段式', async () => {
    const read = await call(mounted, 'GET', '/teamagents/sessions/sess-flow-none/flow');
    expect(read.status).toBe(200);
    expect(read.json).toEqual({ flow: ZERO_FLOW });

    const write = expectSelfHealing(
      await call(mounted, 'PUT', '/teamagents/sessions/sess-flow-none/flow', { enabled: true, roles: ['FlowX'] }),
      400,
    );
    expect(write.summary).toContain('未开启');
  });

  it('开房快照流程：GET /flow 给出快照；/sessions/:id 的 flow 同源；enable 播报流程已启用', async () => {
    await seedFlowRoom('sess-flow-1', { dev: 'FlowDev', qa: 'FlowQA' });

    const read = await call(mounted, 'GET', '/teamagents/sessions/sess-flow-1/flow');
    expect(read.status).toBe(200);
    expect(read.json.flow).toEqual({
      enabled: true,
      roles: ['FlowDev', 'FlowQA'],
      requireReview: true,
      loopState: 'idle',
      loopTask: '',
      planReview: null,
    });
    // 房间状态与 /flow 同源（同一 loadRoomFlow）
    const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-flow-1')).json;
    expect(state.flow).toEqual(read.json.flow);

    // enable 的 system 播报带上流程声明（快照生效的可见证据）
    const messages = (await call(mounted, 'GET', '/teamagents/sessions/sess-flow-1/messages')).json.messages as Array<{
      kind: string;
      content: string;
    }>;
    const notice = messages.find((message) => message.kind === 'system' && message.content.includes('流程已启用'));
    expect(notice?.content).toContain('流程已启用：FlowDev → FlowQA');
    expect(notice?.content).toContain('需方案审阅批准');
  });

  it('PUT /flow：关闭 → 零值；再启用并改角色顺序 / requireReview；落库是 JSON 快照', async () => {
    const off = await call(mounted, 'PUT', '/teamagents/sessions/sess-flow-1/flow', { enabled: false });
    expect(off.status).toBe(200);
    expect(off.json).toEqual({ flow: ZERO_FLOW });
    expect((openDatabase().prepare('SELECT flow_decl FROM rooms WHERE id = ?').get('sess-flow-1') as { flow_decl: string }).flow_decl).toBe('');

    const on = await call(mounted, 'PUT', '/teamagents/sessions/sess-flow-1/flow', {
      enabled: true,
      roles: ['FlowQA', 'FlowDev'],
      requireReview: false,
    });
    expect(on.status).toBe(200);
    expect(on.json.flow).toMatchObject({ enabled: true, roles: ['FlowQA', 'FlowDev'], requireReview: false, loopState: 'idle' });
    const row = openDatabase().prepare('SELECT flow_decl FROM rooms WHERE id = ?').get('sess-flow-1') as { flow_decl: string };
    expect(JSON.parse(row.flow_decl)).toEqual({ roles: ['FlowQA', 'FlowDev'], requireReview: false });
  });

  it('PUT /flow：名册缺角色 → 400（不改库）；enabled 但 roles 空 → 400', async () => {
    const missing = expectSelfHealing(
      await call(mounted, 'PUT', '/teamagents/sessions/sess-flow-1/flow', { enabled: true, roles: ['FlowDev', '名册外角色'] }),
      400,
    );
    expect(missing.summary).toContain('不在房间名册里');
    expect(missing.summary).toContain('名册外角色');
    // 失败不动库：上一条用例改的顺序仍在
    expect((await call(mounted, 'GET', '/teamagents/sessions/sess-flow-1/flow')).json.flow.roles).toEqual(['FlowQA', 'FlowDev']);

    const empty = expectSelfHealing(
      await call(mounted, 'PUT', '/teamagents/sessions/sess-flow-1/flow', { enabled: true, roles: [] }),
      400,
    );
    expect(empty.summary).toContain('至少要选一个流程角色');
  });

  it('PUT /flow：循环进行中 → 400 loop-active（先结束循环），循环状态不被改', async () => {
    openDatabase().prepare("UPDATE rooms SET loop_state = 'active', loop_task = 'T9' WHERE id = ?").run('sess-flow-1');
    try {
      const blocked = expectSelfHealing(
        await call(mounted, 'PUT', '/teamagents/sessions/sess-flow-1/flow', { enabled: false }),
        400,
      );
      expect(blocked.summary).toContain('循环进行中');
      expect((await call(mounted, 'GET', '/teamagents/sessions/sess-flow-1/flow')).json.flow).toMatchObject({
        enabled: true,
        loopState: 'active',
        loopTask: 'T9',
      });
    } finally {
      // 同一 DB 供后续用例共享：复原循环状态
      openDatabase().prepare("UPDATE rooms SET loop_state = 'idle', loop_task = '' WHERE id = ?").run('sess-flow-1');
    }
  });

  it('enable body 的 flow:false：按分组开房但不启用流程（分组模板仍保留）；flow 非布尔 → 400', async () => {
    const offRole = await createRole('FlowOffDev');
    const team = (
      await call(mounted, 'POST', '/teamagents/teams', {
        name: '关流程组',
        flowTemplate: { roles: ['FlowOffDev'], requireReview: false },
        roleIds: [offRole.id],
      })
    ).json.team;
    mounted.sessionQuery.value = blankSessions('sess-flow-off');
    const enabled = await call(mounted, 'POST', '/teamagents/sessions/sess-flow-off/enable', { teamId: team.id, flow: false });
    expect(enabled.status).toBe(200);
    // 房间侧未启用：flow 零值
    expect((await call(mounted, 'GET', '/teamagents/sessions/sess-flow-off/flow')).json.flow).toEqual(ZERO_FLOW);
    // 分组侧模板仍在（开房只是不启用，不删声明）
    const teams = (await call(mounted, 'GET', '/teamagents/teams')).json.teams as Array<{ id: string; flowTemplate: unknown }>;
    expect(teams.find((entry) => entry.id === team.id)?.flowTemplate).toEqual({ roles: ['FlowOffDev'], requireReview: false });

    // flow 非布尔 → 校验层 400 三段式（在会话核验之前）
    const bad = expectSelfHealing(
      await call(mounted, 'POST', '/teamagents/sessions/sess-flow-bad/enable', { teamId: team.id, flow: 'yes' }),
      400,
    );
    expect(bad.summary).toContain('flow 必须是布尔值');
  });
});

describe('Lead 工具与 agent/created 重挂（M2-1）', () => {
  it('apply 注册 Lead 工具 + 流水线四件 + 两件成员工具（mention / plan_approve）+ 两件配置工具 + 一件活性对账 + 循环工具，与路由共存；when 由房间表/成员表派生', async () => {
    expect(mounted.tools.map((tool) => tool.name).sort()).toEqual([
      'teamagents_dispatch',
      'teamagents_loop',
      'teamagents_mention',
      'teamagents_pipeline_control',
      'teamagents_pipeline_create',
      'teamagents_pipeline_status',
      'teamagents_plan_approve',
      'teamagents_post',
      'teamagents_reconcile',
      'teamagents_reset_team',
      'teamagents_role',
      'teamagents_room_context',
      'teamagents_roster',
      'teamagents_team',
    ]);
    const role = await createRole('ToolRole');
    mounted.sessionQuery.value = blankSessions('sess-tool-1');
    await call(mounted, 'POST', '/teamagents/sessions/sess-tool-1/enable', { roleIds: [role.id] });
    for (const tool of mounted.tools) {
      // M26 / D84：plan_approve 与 mention 同款——成员工具，Lead 会话不可见
      if (tool.name === 'teamagents_mention' || tool.name === 'teamagents_plan_approve') {
        // 成员工具：Lead 会话不可见（还不是任何房间的成员子会话）
        expect(tool.when({ agent: { id: 'sess-tool-1' } })).toBe(false);
        expect(tool.when({ agent: { id: 'sess-no-room' } })).toBe(false);
        continue;
      }
      if (tool.name === 'teamagents_role' || tool.name === 'teamagents_team') {
        // M7-1 配置工具（D22）：全局可见——普通会话与房间 Lead 都可见，只对房间成员子代理隐藏
        expect(tool.when({ agent: { id: 'sess-tool-1' } })).toBe(true);
        expect(tool.when({ agent: { id: 'sess-no-room' } })).toBe(true);
        continue;
      }
      expect(tool.when({ agent: { id: 'sess-tool-1' } })).toBe(true);
      expect(tool.when({ agent: { id: 'sess-no-room' } })).toBe(false);
    }
  });

  it('agent/created：在 rooms 的（幂等）重挂，不在 rooms 的不挂', async () => {
    const role = await createRole('ReattachRole');
    mounted.sessionQuery.value = blankSessions('sess-re-1');
    await call(mounted, 'POST', '/teamagents/sessions/sess-re-1/enable', { roleIds: [role.id] });
    const created = mounted.listeners.get('agent/created');
    expect(created).toBeDefined();

    const first = fakeAgent('sess-re-1');
    created![0]!({ agent: first });
    expect(first.sections).toHaveLength(1);

    // agent 重建（resume/compact）后再次触发：旧注册先 dispose
    const reborn = fakeAgent('sess-re-1');
    created![0]!({ agent: reborn });
    expect(first.sections[0]!.disposed).toBe(true);
    expect(reborn.sections).toHaveLength(1);
    expect(reborn.sections[0]!.input.text).toContain('ReattachRole');

    // 非房间会话的 agent/created：不挂
    const stranger = fakeAgent('sess-stranger-2');
    created![0]!({ agent: stranger });
    expect(stranger.sections).toHaveLength(0);
  });

  it('apply 启动时扫描已 live 的房间 Lead（插件后装场景：agent/created 已错过）', async () => {
    // 先用原 host 建房间（此时 pluginCtx 还是原 ctx，sessionQuery 生效）
    const role = await createRole('SweepRole');
    mounted.sessionQuery.value = blankSessions('sess-sweep');
    await call(mounted, 'POST', '/teamagents/sessions/sess-sweep/enable', { roleIds: [role.id] });

    // 房间已存在 + live Lead 在 agents 表里 → 新 host apply 的启动扫描直接挂上章程
    const agent = fakeAgent('sess-sweep');
    const fresh = mountHost(llmRef, [agent]);
    try {
      expect(agent.sections).toHaveLength(1);
      expect(agent.sections[0]!.input.name).toBe('teamagents:lead-charter');
      expect(agent.sections[0]!.input.text).toContain('SweepRole');
      // 新 host 也注册了同款 Lead 工具 + 流水线四件 + 两件成员工具 + 两件配置工具 + 一件活性对账 + 循环工具（多 host 实例共存无冲突）
      expect(fresh.tools.map((tool) => tool.name).sort()).toEqual([
        'teamagents_dispatch',
        'teamagents_loop',
        'teamagents_mention',
        'teamagents_pipeline_control',
        'teamagents_pipeline_create',
        'teamagents_pipeline_status',
        'teamagents_plan_approve',
        'teamagents_post',
        'teamagents_reconcile',
        'teamagents_reset_team',
        'teamagents_role',
        'teamagents_room_context',
        'teamagents_roster',
        'teamagents_team',
      ]);
    } finally {
      fresh.dispose();
      // fresh.dispose 卸掉它自己挂的章程段；后续测试重新打开库（懒打开自愈）
      expect(agent.sections[0]!.disposed).toBe(true);
      // 复原模块级 pluginCtx：fresh mount 时 apply 覆盖了它，后续测试对原 fixture 的
      // sessionQuery 注入必须继续打到原 host（否则靠测试顺序运气）。重新 apply 原 ctx
      // 恢复引用；其重复注册的句柄由原 fixture 的 disposers 统一收纳、afterAll 兜底。
      apply(mounted.ctx);
    }
  });

  it('pluginCtx 复原回归：扫描测试之后的 enable 仍读原 fixture 的 sessionQuery（不靠顺序运气）', async () => {
    // 若上一测试未复原 pluginCtx，这里会打到已卸载的 fresh mount（sessionQuery 为
    // undefined）而 503——该回归测试就是复原逻辑的守门。
    const role = await createRole('AfterSweepRole');
    mounted.sessionQuery.value = blankSessions('sess-after-sweep');
    const { status, json } = await call(mounted, 'POST', '/teamagents/sessions/sess-after-sweep/enable', { roleIds: [role.id] });
    expect(status).toBe(200);
    expect(json.room).toEqual({ sessionId: 'sess-after-sweep', teamName: null, memberCount: 1 });
  });
});

// ---- M2-2：消息投影 + 轮询路由 + 重放对齐 ------------------------------------------------

/** 合成完整会话事件（宿主 SessionEvent 形状：type/seq/time/data[±surfaceOp]） */
interface FakeEvent {
  type: string;
  seq: number;
  time: number;
  data?: unknown;
  surfaceOp?: unknown;
}

const LIVE_TIME = 1700000000000;

function fev(type: string, seq: number, data: unknown, surfaceOp?: unknown): FakeEvent {
  const event: FakeEvent = { type, seq, time: LIVE_TIME + seq, data };
  if (surfaceOp !== undefined) event.surfaceOp = surfaceOp;
  return event;
}

function userEventData(kind: string, text: string, extra: Record<string, unknown> = {}): unknown {
  return { content: [{ type: 'text', text }], source: { kind, ...extra } };
}

/** 触发插件根注册的 session/event 监听器（live 投影路径） */
function fireSessionEvent(sessionId: string, event: unknown): void {
  const listeners = mounted.listeners.get('session/event');
  expect(listeners).toBeDefined();
  listeners![0]!({ id: sessionId }, event);
}

/** 经路由开一间单人房间（会话空白），返回角色 id */
async function enableRoomViaRoutes(sessionId: string, roleName: string, extra: Record<string, unknown> = {}): Promise<string> {
  const role = await createRole(roleName, extra);
  mounted.sessionQuery.value = fakeSessionQuery({ [sessionId]: [] });
  const { status } = await call(mounted, 'POST', `/teamagents/sessions/${sessionId}/enable`, { roleIds: [role.id] });
  expect(status).toBe(200);
  return role.id;
}

/** 全库消息行数（断言零污染/零重复用） */
function totalMessageRows(): number {
  return (openDatabase().prepare('SELECT COUNT(*) AS n FROM room_messages').get() as { n: number }).n;
}

describe('session/event 监听器（M2-2 投影 live 路径）', () => {
  it('apply 注册了 session/event 监听器；房间会话的 user/assistant 事件进投影', async () => {
    await enableRoomViaRoutes('sess-live-1', 'LiveRole');
    fireSessionEvent('sess-live-1', fev('user/message', 0, userEventData('user', '@LiveRole 你好')));
    fireSessionEvent('sess-live-1', fev('assistant/message', 1, { turn: 1, step: 1, message: { content: [{ type: 'text', text: '我是 Lead 的回复' }], source: { kind: 'model', provider: 'p', model: 'm' } }, stream: [] }));

    const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-live-1')).json;
    expect(state.counts.messages).toBe(4); // enable system + 临时目录降级 system + user + lead
    expect(state.locked).toBe(true); // 首条用户消息随投影锁定（isRoomLocked 口径不变）
    const messages = (await call(mounted, 'GET', '/teamagents/sessions/sess-live-1/messages')).json.messages;
    expect(messages.map((message: any) => [message.kind, message.authorName, message.content])).toEqual([
      ['system', 'TeamAgents', '群聊已开启，共 1 名成员'],
      // M8：无 live Agent cwd → 临时目录降级提示（D32，开启照常成功）
      ['system', 'TeamAgents', expect.stringContaining('会话临时目录暂不可用')],
      ['user', '用户', '@LiveRole 你好'],
      ['lead', 'Lead', '我是 Lead 的回复'],
    ]);
    expect(messages[2].meta).toEqual({ mentions: ['LiveRole'] }); // meta 原样透传（已解析对象）
  });

  it('成员子会话事件投影成 member 气泡（authorColor 取快照）；tool 事件不进群', async () => {
    await enableRoomViaRoutes('sess-live-2', 'ColorRole', { color: 'amber' });
    openDatabase().prepare('UPDATE room_members SET child_session_id = ? WHERE room_id = ?').run('child-live-2', 'sess-live-2');
    fireSessionEvent('child-live-2', fev('assistant/message', 3, { turn: 1, step: 1, message: { content: [{ type: 'text', text: '成员产出' }], source: { kind: 'model', provider: 'p', model: 'm' } }, stream: [] }));
    fireSessionEvent('sess-live-2', fev('tool/call', 4, { turn: 1, step: 1, callId: 'c1', name: 'read', arguments: '{}' }));

    const messages = (await call(mounted, 'GET', '/teamagents/sessions/sess-live-2/messages')).json.messages;
    expect(messages).toHaveLength(3); // enable system + 临时目录降级 system + member（tool/call 跳过）
    expect(messages[2]).toMatchObject({ kind: 'member', authorColor: 'amber', content: '成员产出' });
    expect(messages[0].authorColor).toBe(null); // authorColor 仅 member 消息
  });

  it('非房间会话的事件零开销：不落任何行', async () => {
    const before = totalMessageRows();
    fireSessionEvent('sess-stranger-9', fev('user/message', 0, userEventData('user', '路人消息')));
    fireSessionEvent('child-stranger-9', fev('assistant/message', 1, { message: { content: [] } }));
    expect(totalMessageRows()).toBe(before);
  });

  it('监听器绝不抛错：畸形 payload / 库不可用都被吞掉（emit 旁路纪律）', async () => {
    await enableRoomViaRoutes('sess-live-3', 'SafeRole');
    expect(() => fireSessionEvent('sess-live-3', null)).not.toThrow();
    expect(() => fireSessionEvent('sess-live-3', { type: 'user/message' })).not.toThrow(); // 无 seq
    expect(() => fireSessionEvent('sess-live-3', fev('user/message', -1, userEventData('user', 'x')))).not.toThrow();
    expect(() => {
      const listeners = mounted.listeners.get('session/event')!;
      listeners[0]!(null, undefined);
      listeners[0]!({ id: 42 }, fev('user/message', 0, userEventData('user', 'x')));
    }).not.toThrow();

    // 库打不开（高版本拒启）：openDb 抛错被监听器兜底吞掉，绝不向上传播
    const badHome = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-listen-bad-'));
    const previous = process.env.TEAMAGENTS_HOME;
    try {
      const raw = new DatabaseSync(path.join(badHome, 'teamagents.db'));
      raw.exec('PRAGMA user_version = 99');
      raw.close();
      process.env.TEAMAGENTS_HOME = badHome;
      closeDatabase();
      expect(() => fireSessionEvent('sess-live-3', fev('user/message', 5, userEventData('user', 'x')))).not.toThrow();
    } finally {
      process.env.TEAMAGENTS_HOME = previous;
      closeDatabase();
      fs.rmSync(badHome, { recursive: true, force: true });
    }
  });
});

// ---- M3-1：subagent/start|end 状态机监听 ------------------------------------------------

/** 触发插件根注册的 subagent/start|end 监听器（payload 形状按宿主源码核实：id 即子会话 id） */
function fireSubagentEvent(event: 'subagent/start' | 'subagent/end', info: unknown): void {
  const listeners = mounted.listeners.get(event);
  expect(listeners).toBeDefined();
  listeners![0]!(info);
}

describe('subagent/start|end 监听器（M3-1 状态机）', () => {
  it('apply 注册了两个监听器；成员子会话事件驱动状态机 + system 消息；非插件子代理零开销', async () => {
    const roleId = await enableRoomViaRoutes('sess-status-1', 'StatusRole');
    openDatabase().prepare('UPDATE room_members SET child_session_id = ?, member_status = ? WHERE room_id = ? AND role_id = ?').run('child-status-1', 'running', 'sess-status-1', roleId);

    fireSubagentEvent('subagent/start', { runId: 'r1', provider: 'spawn', parentSessionId: 'sess-status-1', id: 'child-status-1', local: true });
    // dispatch 拉起时已置 running → start 事件幂等（不重复写）
    const stateRunning = (await call(mounted, 'GET', '/teamagents/sessions/sess-status-1')).json;
    expect(stateRunning.roster[0].memberStatus).toBe('running');

    fireSubagentEvent('subagent/end', { runId: 'r1', provider: 'spawn', parentSessionId: 'sess-status-1', id: 'child-status-1', local: true, stopReason: 'completed' });
    const stateIdle = (await call(mounted, 'GET', '/teamagents/sessions/sess-status-1')).json;
    expect(stateIdle.roster[0].memberStatus).toBe('idle');
    const messages = (await call(mounted, 'GET', '/teamagents/sessions/sess-status-1/messages')).json.messages;
    expect(messages.map((message: any) => [message.kind, message.content])).toEqual([
      ['system', '群聊已开启，共 1 名成员'],
      // M8：无 live Agent cwd → 临时目录降级提示
      ['system', expect.stringContaining('会话临时目录暂不可用')],
      ['system', 'StatusRole 已完成当前任务'],
    ]);

    // 非本插件子代理：零开销（状态与消息都不动）
    fireSubagentEvent('subagent/start', { id: 'child-stranger', local: true });
    fireSubagentEvent('subagent/end', { id: 'child-stranger', stopReason: 'error' });
    const after = (await call(mounted, 'GET', '/teamagents/sessions/sess-status-1')).json;
    expect(after.roster[0].memberStatus).toBe('idle');
    expect(after.counts.messages).toBe(3);
  });

  it('监听器绝不抛错：畸形 payload / 库不可用都被吞掉', async () => {
    const roleId = await enableRoomViaRoutes('sess-status-2', 'SafeStatusRole');
    openDatabase().prepare('UPDATE room_members SET child_session_id = ? WHERE room_id = ? AND role_id = ?').run('child-status-2', 'sess-status-2', roleId);
    expect(() => fireSubagentEvent('subagent/start', null)).not.toThrow();
    expect(() => fireSubagentEvent('subagent/start', {})).not.toThrow();
    expect(() => fireSubagentEvent('subagent/end', { id: 42, stopReason: 'completed' })).not.toThrow();
    expect(() => fireSubagentEvent('subagent/end', 'not-an-object')).not.toThrow();

    const badHome = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-status-bad-'));
    const previous = process.env.TEAMAGENTS_HOME;
    try {
      const raw = new DatabaseSync(path.join(badHome, 'teamagents.db'));
      raw.exec('PRAGMA user_version = 99');
      raw.close();
      process.env.TEAMAGENTS_HOME = badHome;
      closeDatabase();
      expect(() => fireSubagentEvent('subagent/end', { id: 'child-status-2', stopReason: 'completed' })).not.toThrow();
    } finally {
      process.env.TEAMAGENTS_HOME = previous;
      closeDatabase();
      fs.rmSync(badHome, { recursive: true, force: true });
    }
  });
});

describe('GET /teamagents/sessions/:id/messages（M2-2 轮询路由）', () => {
  it('未开启房间 → 404 三段式（与 state 路由的两态语义并存）', async () => {
    const error = expectSelfHealing(await call(mounted, 'GET', '/teamagents/sessions/sess-never/messages'), 404);
    expect(error.summary).toContain('sess-never');
    expect(error.summary).toContain('未开启');
    expect(error.hint).toContain('enable');
  });

  it('after 语义：缺省 0 全量升序；after=N 只取新增；meta/authorColor 透传', async () => {
    await enableRoomViaRoutes('sess-poll-1', 'PollRole', { color: 'violet' });
    openDatabase().prepare('UPDATE room_members SET child_session_id = ? WHERE room_id = ?').run('child-poll-1', 'sess-poll-1');
    fireSessionEvent('sess-poll-1', fev('user/message', 0, userEventData('user', '第一条 @PollRole')));
    fireSessionEvent('sess-poll-1', fev('assistant/message', 1, { turn: 1, step: 1, message: { content: [{ type: 'text', text: '回复一' }], source: { kind: 'model', provider: 'p', model: 'm' } }, stream: [] }));
    fireSessionEvent('child-poll-1', fev('user/message', 2, {
      content: [
        { type: 'text', text: 'Agent lead sent a message: ' },
        { type: 'text', text: '请继续' },
      ],
      source: { kind: 'agent-message', form: 'relay', senderSessionId: 'sess-poll-1' },
    }));

    const first = (await call(mounted, 'GET', '/teamagents/sessions/sess-poll-1/messages')).json;
    // M8 起 enable 多一条临时目录降级 system（seq 2），其后消息整体后移一位
    expect(first.messages.map((message: any) => message.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(first.lastSeq).toBe(5);
    expect(first.dropped).toBeUndefined();
    // 消息行字段一字不差（REST 契约）
    expect(Object.keys(first.messages[2]!).sort()).toEqual(['authorColor', 'authorName', 'content', 'kind', 'meta', 'seq', 'ts']);
    expect(first.messages[2].meta).toEqual({ mentions: ['PollRole'] });
    expect(first.messages[4]).toMatchObject({ kind: 'lead', authorColor: null });
    // to_role = 成员名（Lead 拍板：与 M3-1 dispatch 定向气泡同口径，客户端「→ @名」小标直接渲染）
    expect(first.messages[4].meta).toEqual({ to_role: 'PollRole' });

    // after=2：只回 seq>2 的三条
    const second = (await call(mounted, 'GET', '/teamagents/sessions/sess-poll-1/messages?after=2')).json;
    expect(second.messages.map((message: any) => message.seq)).toEqual([3, 4, 5]);
    expect(second.lastSeq).toBe(5);
    // after 超前：空批，lastSeq 回房内最大 seq
    const empty = (await call(mounted, 'GET', '/teamagents/sessions/sess-poll-1/messages?after=99')).json;
    expect(empty).toEqual({ messages: [], lastSeq: 5 });
  });

  it('上限 200：超出回最旧一段 + dropped 计数；翻页不丢消息', async () => {
    await enableRoomViaRoutes('sess-cap', 'CapRole');
    for (let seq = 0; seq < 205; seq += 1) {
      fireSessionEvent('sess-cap', fev('user/message', seq, userEventData('user', `消息 ${seq}`)));
    }
    // 房内：enable system(seq=1) + 临时目录降级 system(seq=2) + 205 条 user(seq=3..207)，共 207 行
    const page1 = (await call(mounted, 'GET', '/teamagents/sessions/sess-cap/messages')).json;
    expect(page1.messages).toHaveLength(200);
    expect(page1.dropped).toBe(7);
    expect(page1.lastSeq).toBe(200); // 本批最后一条（=第 200 行，seq 200）
    expect(page1.messages[0].seq).toBe(1);
    expect(page1.messages[199].seq).toBe(200);

    const page2 = (await call(mounted, 'GET', '/teamagents/sessions/sess-cap/messages?after=200')).json;
    expect(page2.messages).toHaveLength(7);
    expect(page2.dropped).toBeUndefined();
    expect(page2.lastSeq).toBe(207);
    // 两页拼起来 = 全量 207 条，零丢失
    expect(page1.messages.concat(page2.messages).map((message: any) => message.seq)).toEqual(
      Array.from({ length: 207 }, (_, index) => index + 1),
    );
  });

  it('after 非法（非数字/负数/小数/越界）→ 400 三段式', async () => {
    await enableRoomViaRoutes('sess-after-bad', 'AfterBadRole');
    for (const bad of ['abc', '-1', '1.5', '1e3', '0x10', '99999999999999999999']) {
      const error = expectSelfHealing(await call(mounted, 'GET', `/teamagents/sessions/sess-after-bad/messages?after=${bad}`), 400);
      expect(error.summary).toContain('after');
    }
    // 空值按缺省 0 处理
    const lenient = await call(mounted, 'GET', '/teamagents/sessions/sess-after-bad/messages?after=');
    expect(lenient.status).toBe(200);
  });
});

describe('重放对齐（M2-2：插件离线期间错过的投影补齐）', () => {
  it('seed 日志后对齐补投影 + 首条用户消息锁定生效 + 二次重放零重复', async () => {
    // 插件在线时房间空白开启；随后「离线」期间日志长出了内容
    const known: Record<string, Array<{ type: string }>> = { 'sess-replay-1': [] };
    mounted.sessionQuery.value = fakeSessionQuery(known);
    const role = await createRole('ReplayRole');
    const { status } = await call(mounted, 'POST', '/teamagents/sessions/sess-replay-1/enable', { roleIds: [role.id] });
    expect(status).toBe(200);
    expect((await call(mounted, 'GET', '/teamagents/sessions/sess-replay-1')).json.locked).toBe(false);

    known['sess-replay-1'] = [
      fev('user/message', 0, userEventData('user', '离线期间的任务 @ReplayRole')) as { type: string },
      fev('assistant/message', 1, { turn: 1, step: 1, message: { content: [{ type: 'text', text: '离线回复' }], source: { kind: 'model', provider: 'p', model: 'm' } }, stream: [] }) as { type: string },
    ] as Array<{ type: string }>;

    await replayAlignRooms();
    const messages = (await call(mounted, 'GET', '/teamagents/sessions/sess-replay-1/messages')).json.messages;
    expect(messages.map((message: any) => [message.kind, message.authorName, message.content])).toEqual([
      ['system', 'TeamAgents', '群聊已开启，共 1 名成员'],
      // M8：无 live Agent cwd → 临时目录降级 system（开启照常成功）
      ['system', 'TeamAgents', expect.stringContaining('会话临时目录暂不可用')],
      ['user', '用户', '离线期间的任务 @ReplayRole'],
      ['lead', 'Lead', '离线回复'],
    ]);

    // 锁定生效：首条用户消息已投影，disable 被 400 拒绝
    const locked = expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-replay-1/disable'), 400);
    expect(locked.summary).toContain('锁定');

    // 二次重放零重复（去重键 (source_session, source_seq) 兜底）
    await replayAlignRooms();
    const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-replay-1')).json;
    expect(state.counts.messages).toBe(4);
  });

  it('live 投影与重放对齐同键：先 live 再重放不重复', async () => {
    const known: Record<string, Array<{ type: string }>> = { 'sess-replay-2': [] };
    mounted.sessionQuery.value = fakeSessionQuery(known);
    const role = await createRole('Replay2Role');
    await call(mounted, 'POST', '/teamagents/sessions/sess-replay-2/enable', { roleIds: [role.id] });
    const event = fev('user/message', 3, userEventData('user', '同一条消息'));
    fireSessionEvent('sess-replay-2', event); // live 先投影
    known['sess-replay-2'] = [event, fev('user/message', 4, userEventData('user', '离线补的'))] as Array<{ type: string }>;
    await replayAlignRooms(); // 重放对齐：seq 3 已在（跳过），只补 seq 4
    const messages = (await call(mounted, 'GET', '/teamagents/sessions/sess-replay-2/messages')).json.messages;
    expect(messages.map((message: any) => message.content)).toEqual([
      '群聊已开启，共 1 名成员',
      expect.stringContaining('会话临时目录暂不可用'), // M8：临时目录降级提示
      '同一条消息',
      '离线补的',
    ]);
  });

  it('sessionQuery 缺失 / 会话读不出来：记诊断不抛错，库不动', async () => {
    const before = totalMessageRows();
    mounted.sessionQuery.value = undefined;
    await expect(replayAlignRooms()).resolves.toBeUndefined(); // 服务缺失：不抛
    mounted.sessionQuery.value = fakeSessionQuery({}); // 里面一间房间都没有：全部 NOT_FOUND
    await expect(replayAlignRooms()).resolves.toBeUndefined();
    expect(totalMessageRows()).toBe(before);
  });

  it('A3：连接在 readSession await 期间被关 → 重放对齐干净停止，不抛 unhandled rejection', async () => {
    // 两个房间：第一间在 await 期间关连接，第二间 loadProjectionRoom 撞上已关句柄——
    // 修复前 SQLITE_MISUSE 会逃出 fire-and-forget 的 promise（Node 默认终止宿主进程）。
    const role = await createRole('A3Role');
    mounted.sessionQuery.value = blankSessions('sess-a3-a', 'sess-a3-b');
    await expect(call(mounted, 'POST', '/teamagents/sessions/sess-a3-a/enable', { roleIds: [role.id] })).resolves.toMatchObject({ status: 200 });
    await expect(call(mounted, 'POST', '/teamagents/sessions/sess-a3-b/enable', { roleIds: [role.id] })).resolves.toMatchObject({ status: 200 });
    mounted.sessionQuery.value = {
      async readSession() {
        closeDatabase(); // 模拟插件卸载 / 另一请求的 503·500 路径关掉共享连接
        return { events: [] };
      },
    };
    await expect(replayAlignRooms()).resolves.toBeUndefined();
    mounted.sessionQuery.value = undefined; // 复原：后续用例按各自剧本设置（懒打开会重开连接）
  });
});

describe('错误分支三段式', () => {
  it('POST /roles 名含空白 → 400 三段式，且不落库', async () => {
    const before = (await call(mounted, 'GET', '/teamagents/roles')).json.roles.length;
    const error = expectSelfHealing(await call(mounted, 'POST', '/teamagents/roles', { name: 'De v' }), 400);
    expect(error.summary).toContain('空白');
    expect(error.hint).toContain('@');
    expect(error.state).toContain('个角色');
    const after = (await call(mounted, 'GET', '/teamagents/roles')).json.roles.length;
    expect(after).toBe(before);
  });

  it('角色名禁空白矩阵（前后空格/全角空格/tab/换行/含空格中文名）', async () => {
    const before = (await call(mounted, 'GET', '/teamagents/roles')).json.roles.length;
    for (const name of [' dev', 'dev ', 'dev\t', 'dev\n', 'dev\u3000x', '设 计师']) {
      const error = expectSelfHealing(await call(mounted, 'POST', '/teamagents/roles', { name }), 400);
      expect(error.summary).toContain('空白');
    }
    const after = (await call(mounted, 'GET', '/teamagents/roles')).json.roles.length;
    expect(after).toBe(before); // 全部拒绝，一个都没落库
  });

  it('重名不区分大小写 → 400 三段式', async () => {
    await createRole('Dupper');
    const error = expectSelfHealing(await call(mounted, 'POST', '/teamagents/roles', { name: 'DUPPER' }), 400);
    expect(error.summary).toContain('Dupper');
    expect(error.summary).toContain('DUPPER');
    expect(error.hint).toContain('PUT');
  });

  it('color 不在 allowlist → 400 三段式（hint 列出可用 token）', async () => {
    const error = expectSelfHealing(await call(mounted, 'POST', '/teamagents/roles', { name: 'X', color: 'pink' }), 400);
    expect(error.hint).toContain('violet');
  });

  it('sort 非整数 / enabled 非布尔 → 400 三段式', async () => {
    expectSelfHealing(await call(mounted, 'POST', '/teamagents/roles', { name: 'X', sort: 1.5 }), 400);
    expectSelfHealing(await call(mounted, 'POST', '/teamagents/roles', { name: 'X', sort: '10' }), 400);
    expectSelfHealing(await call(mounted, 'POST', '/teamagents/roles', { name: 'X', enabled: 'yes' }), 400);
  });

  it('POST /roles 缺 name / 非对象请求体 → 400 三段式', async () => {
    expectSelfHealing(await call(mounted, 'POST', '/teamagents/roles', {}), 400);
    expectSelfHealing(await call(mounted, 'POST', '/teamagents/roles', ['数组']), 400);
  });

  it('POST /teams 缺 name / roleIds 含无效 id → 400 三段式（state 列出有效角色）', async () => {
    expectSelfHealing(await call(mounted, 'POST', '/teamagents/teams', { roleIds: [] }), 400);
    const error = expectSelfHealing(
      await call(mounted, 'POST', '/teamagents/teams', { name: 'T', roleIds: ['role-missing'] }),
      400,
    );
    expect(error.summary).toContain('role-missing');
    expect(error.hint).toContain('/teamagents/roles');
  });

  it('坏 JSON → 400 三段式', async () => {
    const res = fakeRes();
    const broken = Readable.from([Buffer.from('{not json')]) as unknown as {
      method: string;
      url: string;
      headers: Record<string, string>;
    };
    broken.method = 'POST';
    broken.url = '/teamagents/roles';
    broken.headers = {};
    await mounted.handler(broken, res);
    const error = JSON.parse(res.text) as any;
    expect(res.statusCode).toBe(400);
    expect(Object.keys(error.error).sort()).toEqual(['hint', 'state', 'summary']);
    expect(error.error.summary).toContain('JSON');
  });

  it('未知路由 → 404；不支持的方法 → 405（都带三段式）', async () => {
    expectSelfHealing(await call(mounted, 'GET', '/teamagents/nope'), 404);
    expectSelfHealing(await call(mounted, 'PATCH', '/teamagents/roles'), 405);
    expectSelfHealing(await call(mounted, 'POST', '/teamagents/state'), 405);
  });
});

describe('GET /teamagents/models（llm best-effort）', () => {
  it('llm 服务缺失 → { models: [] }，不抛错', async () => {
    const { status, json } = await call(mounted, 'GET', '/teamagents/models');
    expect(status).toBe(200);
    expect(json).toEqual({ models: [] });
  });

  it('llm 在位 → provider/model/reasoningEfforts 形状', async () => {
    llmRef.value = {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async (provider: string) =>
        provider === 'deepseek' ? [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] : [],
      resolveModelInfo: async (provider: string, model: string) => ({
        reasoning:
          model === 'deepseek-reasoner'
            ? { efforts: [{ id: 'low' }, { id: 'high' }] }
            : undefined,
      }),
    };
    const { status, json } = await call(mounted, 'GET', '/teamagents/models');
    expect(status).toBe(200);
    expect(json.models).toEqual([
      { provider: 'deepseek', model: 'deepseek-chat', reasoningEfforts: [] },
      { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEfforts: ['low', 'high'] },
    ]);
  });

  it('枚举抛错（listProviders/listModels/resolveModelInfo 任一）→ 不拖垮路由', async () => {
    llmRef.value = {
      listProviders: () => {
        throw new Error('boom');
      },
      listModels: async () => {
        throw new Error('net');
      },
    };
    expect((await call(mounted, 'GET', '/teamagents/models')).json).toEqual({ models: [] });

    llmRef.value = {
      listProviders: () => [{ id: 'p' }],
      listModels: async () => {
        throw new Error('net');
      },
    };
    expect((await call(mounted, 'GET', '/teamagents/models')).json).toEqual({ models: [] });

    llmRef.value = {
      listProviders: () => [{ id: 'p' }],
      listModels: async () => [{ id: 'm' }],
      resolveModelInfo: async () => {
        throw new Error('resolve');
      },
    };
    expect((await call(mounted, 'GET', '/teamagents/models')).json).toEqual({
      models: [{ provider: 'p', model: 'm', reasoningEfforts: [] }],
    });
  });
});

describe('GET /teamagents/presets（M9：可选 agentPresets 服务，D38）', () => {
  it('服务在位 → available:true + 投影 {id,name?,description?,broken?}（order 丢弃、缺字段不补）', async () => {
    mounted.presets.value = {
      list: async () => [
        { id: 'cordis', name: 'Cordis', description: '内置组合', order: 0 },
        { id: 'role-doc', description: '文档角色', order: 1 },
        { id: 'broken-one', name: 'Broken', broken: 'missing service: tool-skill' },
      ],
    };
    const { status, json } = await call(mounted, 'GET', '/teamagents/presets');
    expect(status).toBe(200);
    expect(json).toEqual({
      available: true,
      presets: [
        { id: 'cordis', name: 'Cordis', description: '内置组合' },
        { id: 'role-doc', description: '文档角色' },
        { id: 'broken-one', name: 'Broken', broken: 'missing service: tool-skill' },
      ],
    });
  });

  it('agentPresets 服务缺失 → available:false + 中文 reason（HTTP 仍 200，不阻塞配置页）', async () => {
    const { status, json } = await call(mounted, 'GET', '/teamagents/presets');
    expect(status).toBe(200);
    expect(json.available).toBe(false);
    expect(json.presets).toEqual([]);
    expect(typeof json.reason).toBe('string');
    expect(json.reason).toContain('Agent preset 服务不可用');
    expect(json.reason).toContain('未提供 agentPresets');
    expect(json.reason).toContain('继承 Lead');
  });

  it('list() 抛错 → available:false + reason 带原因（不 500）', async () => {
    mounted.presets.value = {
      list: async () => {
        throw new Error('preset mount failed: duplicate agent preset');
      },
    };
    const { status, json } = await call(mounted, 'GET', '/teamagents/presets');
    expect(status).toBe(200);
    expect(json.available).toBe(false);
    expect(json.presets).toEqual([]);
    expect(json.reason).toContain('Agent preset 列表读取失败');
    expect(json.reason).toContain('duplicate agent preset');
  });

  it('服务对象存在但没有 list() → 与「未提供 agentPresets」区分（HTTP 仍 200）', async () => {
    mounted.presets.value = {};
    const { status, json } = await call(mounted, 'GET', '/teamagents/presets');
    expect(status).toBe(200);
    expect(json.available).toBe(false);
    expect(json.presets).toEqual([]);
    expect(json.reason).toContain('未提供 list()');
    expect(json.reason).toContain('继承 Lead');
  });

  it('fake ctx 连 get 方法都没有（pluginCtx?.get?. 的 ?. 分支）→ 降级而不是 500', async () => {
    const get = mounted.ctx.get;
    delete mounted.ctx.get;
    try {
      const { status, json } = await call(mounted, 'GET', '/teamagents/presets');
      expect(status).toBe(200);
      expect(json.available).toBe(false);
      expect(json.presets).toEqual([]);
      expect(json.reason).toContain('未提供 agentPresets');
    } finally {
      mounted.ctx.get = get;
    }
  });

  it('返回非数组 → 降级；数组里坏行/缺 id 跳过，不拖垮整包', async () => {
    mounted.presets.value = {
      list: async () => ({ presets: [{ id: 'not-array' }] }),
    };
    const degraded = await call(mounted, 'GET', '/teamagents/presets');
    expect(degraded.status).toBe(200);
    expect(degraded.json.available).toBe(false);
    expect(degraded.json.presets).toEqual([]);
    expect(degraded.json.reason).toContain('非数组');

    mounted.presets.value = {
      list: async () => [{ id: 'ok' }, null, {}, { id: '' }, { id: 42 }, { id: 'fine', name: 'Fine' }],
    };
    expect((await call(mounted, 'GET', '/teamagents/presets')).json).toEqual({
      available: true,
      presets: [{ id: 'ok' }, { id: 'fine', name: 'Fine' }],
    });
  });

  it('非 GET / 多余路径段 → 405 / 404 三段式', async () => {
    expectSelfHealing(await call(mounted, 'POST', '/teamagents/presets'), 405);
    expectSelfHealing(await call(mounted, 'GET', '/teamagents/presets/extra'), 404);
  });
});

describe('库不可用（高版本拒启）', () => {
  it('state 报 available:false + 诊断；业务路由 503 三段式', async () => {
    const badHome = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-too-new-'));
    const previous = process.env.TEAMAGENTS_HOME;
    try {
      // 手工造一个 schema 版本高于代码的库
      const raw = new DatabaseSync(path.join(badHome, 'teamagents.db'));
      raw.exec('PRAGMA user_version = 99');
      raw.close();

      process.env.TEAMAGENTS_HOME = badHome;
      closeDatabase(); // 丢弃好库的连接，强制下一请求重新打开

      const state = await call(mounted, 'GET', '/teamagents/state');
      expect(state.status).toBe(200);
      expect(state.json.available).toBe(false);
      expect(state.json.counts).toEqual({ roles: 0, teams: 0 });
      expect(state.json.db).toEqual({
        version: null,
        home: displayPath(badHome),
        path: path.join(badHome, 'teamagents.db'),
        migratedFrom: false,
      });
      expect(state.json.reason).toContain('99');
      expect(state.json.reason).toContain('高于当前插件支持');

      const error = expectSelfHealing(await call(mounted, 'GET', '/teamagents/roles'), 503);
      expect(error.summary).toContain('数据库');
      const postError = expectSelfHealing(await call(mounted, 'POST', '/teamagents/roles', { name: 'X' }), 503);
      expect(postError.state).toContain('高于当前插件支持'); // 503 的 state 即打开失败的诊断
    } finally {
      process.env.TEAMAGENTS_HOME = previous;
      closeDatabase();
      fs.rmSync(badHome, { recursive: true, force: true });
    }
  });
});

// ---- M10：旧目录自动迁移在 state 上的暴露（设计 §12 / D39）------------------------------
describe('state 的数据目录与旧库迁移（M10）', () => {
  const ENV_KEYS = ['TEAMAGENTS_HOME', 'DSH_HOME', 'TEAMAGENTS_LEGACY_HOME'] as const;
  type EnvSnapshot = Record<(typeof ENV_KEYS)[number], string | undefined>;

  function snapshotEnv(): EnvSnapshot {
    return {
      TEAMAGENTS_HOME: process.env.TEAMAGENTS_HOME,
      DSH_HOME: process.env.DSH_HOME,
      TEAMAGENTS_LEGACY_HOME: process.env.TEAMAGENTS_LEGACY_HOME,
    };
  }

  function restoreEnv(snapshot: EnvSnapshot): void {
    for (const key of ENV_KEYS) {
      const value = snapshot[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  it('迁移成功：db 指向 <DSH_HOME>/teamagents、migratedFrom=true、home 用 ~ 缩写；旧库保留', async () => {
    const previous = snapshotEnv();
    const migrationRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-migrate-'));
    try {
      const dsh = path.join(migrationRoot, 'dsh');
      const legacyDir = path.join(migrationRoot, 'legacy');
      const legacyFile = path.join(legacyDir, 'teamagents.db');
      seedLegacyDb(legacyFile, 'MigratedRole');

      delete process.env.TEAMAGENTS_HOME; // 迁移只在默认数据目录（未设 TEAMAGENTS_HOME）发生
      process.env.DSH_HOME = dsh;
      process.env.TEAMAGENTS_LEGACY_HOME = legacyDir;
      closeDatabase();

      const state = await call(mounted, 'GET', '/teamagents/state');
      expect(state.status).toBe(200);
      expect(state.json.available).toBe(true);
      expect(state.json.counts.roles).toBe(1); // 读的就是复制后的新库
      const target = path.join(dsh, 'teamagents', 'teamagents.db');
      expect(state.json.db).toEqual({
        version: 12,
        home: displayPath(path.join(dsh, 'teamagents')),
        path: target,
        migratedFrom: true,
      });
      expect(fs.existsSync(target)).toBe(true);
      expect(fs.existsSync(legacyFile)).toBe(true); // 旧文件保留作备份，不删
    } finally {
      closeDatabase();
      restoreEnv(previous);
      fs.rmSync(migrationRoot, { recursive: true, force: true });
    }
  });

  it('迁移失败回退旧路径：db 指向旧库、migratedFrom=false + migrationError 诊断，旧库仍可用', async () => {
    const previous = snapshotEnv();
    const migrationRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-migrate-fail-'));
    try {
      const blocked = path.join(migrationRoot, 'blocked');
      fs.writeFileSync(blocked, 'not a directory'); // <blocked>/teamagents 建不出来
      const legacyDir = path.join(migrationRoot, 'legacy');
      const legacyFile = path.join(legacyDir, 'teamagents.db');
      seedLegacyDb(legacyFile, 'FallbackRole');

      delete process.env.TEAMAGENTS_HOME;
      process.env.DSH_HOME = blocked;
      process.env.TEAMAGENTS_LEGACY_HOME = legacyDir;
      closeDatabase();

      const state = await call(mounted, 'GET', '/teamagents/state');
      expect(state.status).toBe(200);
      expect(state.json.available).toBe(true); // 回退旧库继续可用，不丢数据
      expect(state.json.counts.roles).toBe(1);
      expect(state.json.db.version).toBe(12);
      expect(state.json.db.path).toBe(path.resolve(legacyFile));
      expect(state.json.db.home).toBe(displayPath(legacyDir));
      expect(state.json.db.migratedFrom).toBe(false);
      expect(typeof state.json.db.migrationError).toBe('string');
      expect(String(state.json.db.migrationError).length).toBeGreaterThan(0);
    } finally {
      closeDatabase();
      restoreEnv(previous);
      fs.rmSync(migrationRoot, { recursive: true, force: true });
    }
  });
  it('回退态 503 诊断指向回退后的旧库路径（describeOpenError 在 closeDatabase 之前取样）', async () => {
    const previous = snapshotEnv();
    const migrationRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-migrate-503-'));
    try {
      const dsh = path.join(migrationRoot, 'dsh');
      const legacyDir = path.join(migrationRoot, 'legacy');
      const legacyFile = path.join(legacyDir, 'teamagents.db');
      fs.mkdirSync(legacyDir, { recursive: true });
      fs.writeFileSync(legacyFile, 'not a sqlite database file (legacy residue)');

      delete process.env.TEAMAGENTS_HOME;
      process.env.DSH_HOME = dsh;
      process.env.TEAMAGENTS_LEGACY_HOME = legacyDir;
      closeDatabase();

      // 迁移失败（旧库不是库）→ 回退旧库 → 旧库也打不开 → 业务路由 503
      const error = expectSelfHealing(await call(mounted, 'GET', '/teamagents/roles'), 503);
      expect(error.state).toContain(displayPath(legacyFile)); // 指向实际尝试打开的旧库
      expect(error.state).not.toContain(displayPath(path.join(dsh, 'teamagents', 'teamagents.db')));
    } finally {
      closeDatabase();
      restoreEnv(previous);
      fs.rmSync(migrationRoot, { recursive: true, force: true });
    }
  });
});

// ---- M4-1：成员中断 REST 路由 -----------------------------------------------------------
describe('POST /teamagents/sessions/:id/interrupt（M4-1）', () => {
  /** enable 一个房间并返回其唯一成员 roleId */
  async function enableRoomWithRole(sessionId: string, roleName: string): Promise<string> {
    const role = await createRole(roleName);
    mounted.sessionQuery.value = blankSessions(sessionId);
    const enabled = await call(mounted, 'POST', `/teamagents/sessions/${sessionId}/enable`, { roleIds: [role.id] });
    expect(enabled.status).toBe(200);
    return role.id as string;
  }

  function setMemberRow(sessionId: string, roleId: string, childSessionId: string, status: string): void {
    openDatabase()
      .prepare('UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = ? WHERE room_id = ? AND role_id = ?')
      .run(childSessionId, childSessionId, status, sessionId, roleId);
  }

  it('running → 200 {ok, member:{name,status:ended}}；宿主 interrupt(child,{kind:user})；状态机落 system', async () => {
    const roleId = await enableRoomWithRole('sess-int-1', 'IntRole');
    setMemberRow('sess-int-1', roleId, 'child-int-1', 'running');
    const { status, json } = await call(mounted, 'POST', '/teamagents/sessions/sess-int-1/interrupt', { roleId });
    expect(status).toBe(200);
    expect(json).toEqual({ ok: true, member: { name: 'IntRole', status: 'ended' } });
    expect(mounted.subagentInterrupts.at(-1)).toEqual({ targetSessionId: 'child-int-1', authority: { kind: 'user' } });
    // 状态与系统消息都落库（用户可感知）
    const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-int-1')).json;
    expect(state.roster[0].memberStatus).toBe('ended');
    const messages = (await call(mounted, 'GET', '/teamagents/sessions/sess-int-1/messages')).json;
    expect(messages.messages.at(-1).content).toBe('IntRole 已停止');
  });

  it('error 成员 → 200 回收 ended；不重复调用宿主 interrupt', async () => {
    const roleId = await enableRoomWithRole('sess-int-2', 'IntErrRole');
    setMemberRow('sess-int-2', roleId, 'child-int-2', 'error');
    const before = mounted.subagentInterrupts.length;
    const { status, json } = await call(mounted, 'POST', '/teamagents/sessions/sess-int-2/interrupt', { roleId });
    expect(status).toBe(200);
    expect(json).toEqual({ ok: true, member: { name: 'IntErrRole', status: 'ended' } });
    expect(mounted.subagentInterrupts).toHaveLength(before); // error 无 live 执行
  });

  it('非名册成员 → 404 三段式；idle 成员 → 400 三段式', async () => {
    const roleId = await enableRoomWithRole('sess-int-3', 'IntIdleRole');
    const notMember = expectSelfHealing(
      await call(mounted, 'POST', '/teamagents/sessions/sess-int-3/interrupt', { roleId: 'role-missing' }),
      404,
    );
    expect(notMember.summary).toContain('role-missing');

    setMemberRow('sess-int-3', roleId, 'child-int-3', 'idle');
    const idle = expectSelfHealing(
      await call(mounted, 'POST', '/teamagents/sessions/sess-int-3/interrupt', { roleId }),
      400,
    );
    expect(idle.summary).toContain('不可停止');
  });

  it('未开启房间 → 400；GET → 405；缺 roleId → 400', async () => {
    const notRoom = expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-int-none/interrupt', { roleId: 'r' }), 400);
    expect(notRoom.summary).toContain('未开启');
    expectSelfHealing(await call(mounted, 'GET', '/teamagents/sessions/sess-int-none/interrupt'), 405);
    const missing = expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-int-none/interrupt', {}), 400);
    expect(missing.summary).toContain('roleId');
  });
});

// ---- M4-1：pre-step @ 路由（集成：宿主 waterfall 里的真实接线 + 投影/locked 断言） -----------
describe('pre-step @ 路由（M4-1 集成）', () => {
  it('【C1】纯成员 @ 经 pre-step reject 后：群聊 user 行 + locked=true + disable 锁定保护生效', async () => {
    const role = await createRole('AtDev', { description: '被 @ 的成员' });
    mounted.sessionQuery.value = blankSessions('sess-route-1');
    const agent = fakeAgent('sess-route-1');
    mounted.agents.set('sess-route-1', agent);
    const enabled = await call(mounted, 'POST', '/teamagents/sessions/sess-route-1/enable', { roleIds: [role.id] });
    expect(enabled.status).toBe(200);
    expect(agent.preStepListeners).toHaveLength(1); // 章程挂载同时挂了 pre-step 路由

    const message = {
      id: 'msg-route-1',
      role: 'user',
      content: [{ type: 'text', text: '@AtDev 帮我看下' }],
      source: { kind: 'user' },
    };
    const decision = { kind: 'enter', messages: [message] };
    const handler = agent.preStepListeners[0]!.handler;
    const result = await handler(
      { agent, messages: [message], signal: new AbortController().signal },
      async () => decision,
    );
    expect(result).toEqual({ kind: 'reject' }); // 纯成员 @：Lead 本回合不跑模型

    // C1：宿主拒绝的 claim 永不发 user/message（agent.ts:469-480），投影由路由自己落
    const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-route-1')).json;
    expect(state.locked).toBe(true);
    const messages = (await call(mounted, 'GET', '/teamagents/sessions/sess-route-1/messages')).json;
    const userRow = messages.messages.find((entry: any) => entry.kind === 'user');
    expect(userRow.content).toBe('@AtDev 帮我看下');
    expect(userRow.meta).toEqual({ mentions: ['AtDev'] });
    // locked 的真实效果：disable 拒绝（rooms.ts:315-337）
    const locked = expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-route-1/disable'), 400);
    expect(locked.summary).toContain('锁定');
  });

  it('【M1】已取消 turn（signal.aborted）→ 路由不做投递、不落投影', async () => {
    const role = await createRole('AtCancel');
    mounted.sessionQuery.value = blankSessions('sess-route-cancel');
    const agent = fakeAgent('sess-route-cancel');
    mounted.agents.set('sess-route-cancel', agent);
    await call(mounted, 'POST', '/teamagents/sessions/sess-route-cancel/enable', { roleIds: [role.id] });
    const message = {
      id: 'msg-route-cancel',
      role: 'user',
      content: [{ type: 'text', text: '@AtCancel 干活' }],
      source: { kind: 'user' },
    };
    const decision = { kind: 'enter', messages: [message] };
    const controller = new AbortController();
    controller.abort();
    const handler = agent.preStepListeners[0]!.handler;
    const starts = mounted.subagentStarts.length;
    const result = await handler({ agent, messages: [message], signal: controller.signal }, async () => decision);
    expect(result).toBe(decision); // 原样放行，无副作用
    expect(mounted.subagentStarts).toHaveLength(starts);
    const messages = (await call(mounted, 'GET', '/teamagents/sessions/sess-route-cancel/messages')).json;
    expect(messages.messages.filter((entry: any) => entry.kind === 'user')).toEqual([]);
    const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-route-cancel')).json;
    expect(state.locked).toBe(false);
  });
});

// ---- M8：会话临时目录接线（D32 / 设计 §19.2） ------------------------------------------

/** 造一个临时会话工作区（测试结束删除） */
function tempCwd(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-cwd-'));
}

/** 触发插件根注册的 agent/created 监听器（首个即可；重复 apply 会追加同款监听） */
function fireAgentCreated(agent: FakeAgent): void {
  const listeners = mounted.listeners.get('agent/created');
  expect(listeners).toBeDefined();
  listeners![0]!({ agent });
}

describe('会话临时目录（M8 / D32）', () => {
  it('enable 解析 live Agent 的 session.header.cwd：建 <cwd>/.teamagents/<id>/ + .gitignore + state.scratchDir', async () => {
    const cwd = tempCwd();
    try {
      const role = await createRole('ScratchRole');
      mounted.sessionQuery.value = blankSessions('sess-scratch-1');
      mounted.agents.set('sess-scratch-1', fakeAgent('sess-scratch-1', { cwd }));

      const { status, json } = await call(mounted, 'POST', '/teamagents/sessions/sess-scratch-1/enable', { roleIds: [role.id] });
      expect(status).toBe(200);
      expect(json.room).toEqual({ sessionId: 'sess-scratch-1', teamName: null, memberCount: 1 });

      const expected = path.join(cwd, '.teamagents', 'sess-scratch-1');
      expect(fs.existsSync(expected)).toBe(true);
      expect(fs.statSync(expected).isDirectory()).toBe(true);
      expect(fs.readFileSync(path.join(cwd, '.teamagents', '.gitignore'), 'utf8').trim()).toBe('*');

      const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-1')).json;
      expect(state.scratchDir).toBe(expected);
      // 成功路径不落降级消息：房间消息只有开启提示
      const messages = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-1/messages')).json.messages;
      expect(messages.map((message: any) => message.kind)).toEqual(['system']);
    } finally {
      mounted.agents.delete('sess-scratch-1'); // 不让后续启动扫描拿到已删 cwd 的 Agent
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('live Agent 但 session.header.cwd 缺失 / 非字符串：enable 成功、scratchDir=null、落降级消息', async () => {
    // 缺失：fakeAgent 没有 session 字段
    mounted.sessionQuery.value = blankSessions('sess-scratch-cwd-missing');
    mounted.agents.set('sess-scratch-cwd-missing', fakeAgent('sess-scratch-cwd-missing'));
    const role = await createRole('ScratchCwdMissing');
    const missing = await call(mounted, 'POST', '/teamagents/sessions/sess-scratch-cwd-missing/enable', { roleIds: [role.id] });
    expect(missing.status).toBe(200);
    const missingState = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-cwd-missing')).json;
    expect(missingState.enabled).toBe(true);
    expect(missingState.scratchDir).toBeNull();
    const missingMessages = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-cwd-missing/messages')).json.messages;
    expect(missingMessages.at(-1).content).toContain('会话临时目录暂不可用');

    // 非字符串：session.header.cwd = 42（防御式 typeof 判定，不物化路径）
    mounted.sessionQuery.value = blankSessions('sess-scratch-cwd-bad');
    mounted.agents.set('sess-scratch-cwd-bad', fakeAgent('sess-scratch-cwd-bad', { cwd: 42 }));
    const bad = await call(mounted, 'POST', '/teamagents/sessions/sess-scratch-cwd-bad/enable', { roleIds: [role.id] });
    expect(bad.status).toBe(200);
    const badState = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-cwd-bad')).json;
    expect(badState.scratchDir).toBeNull();
    const badMessages = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-cwd-bad/messages')).json.messages;
    expect(badMessages.at(-1).content).toContain('会话临时目录暂不可用');

    mounted.agents.delete('sess-scratch-cwd-missing');
    mounted.agents.delete('sess-scratch-cwd-bad');
  });

  it('无 live Agent / Agent 无 cwd：enable 成功、scratchDir=null、落一条 system 降级消息', async () => {
    const role = await createRole('ScratchNoCwd');
    mounted.sessionQuery.value = blankSessions('sess-scratch-2');
    const { status, json } = await call(mounted, 'POST', '/teamagents/sessions/sess-scratch-2/enable', { roleIds: [role.id] });
    expect(status).toBe(200);
    expect(json.room).toEqual({ sessionId: 'sess-scratch-2', teamName: null, memberCount: 1 });

    const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-2')).json;
    expect(state.enabled).toBe(true);
    expect(state.scratchDir).toBeNull();
    const messages = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-2/messages')).json.messages;
    expect(messages).toHaveLength(2);
    expect(messages[1]).toMatchObject({ kind: 'system', authorName: 'TeamAgents' });
    expect(messages[1].content).toContain('会话临时目录暂不可用');
  });

  it('创建失败降级：cwd 下 .teamagents 是文件 → enable 照常 200 + 降级消息，不抛错', async () => {
    const cwd = tempCwd();
    try {
      fs.writeFileSync(path.join(cwd, '.teamagents'), 'occupied'); // 父级是文件 → mkdirSync 失败
      const role = await createRole('ScratchFail');
      mounted.sessionQuery.value = blankSessions('sess-scratch-3');
      mounted.agents.set('sess-scratch-3', fakeAgent('sess-scratch-3', { cwd }));

      const { status } = await call(mounted, 'POST', '/teamagents/sessions/sess-scratch-3/enable', { roleIds: [role.id] });
      expect(status).toBe(200);
      const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-3')).json;
      expect(state.scratchDir).toBeNull();
      const messages = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-3/messages')).json.messages;
      expect(messages.at(-1).content).toContain('会话临时目录暂不可用');
    } finally {
      mounted.agents.delete('sess-scratch-3'); // 不让后续启动扫描拿到已删 cwd 的 Agent
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('agent/created 兜底：scratchDir 为空时用新 Agent 的 cwd 补建 + setScratchDir + system 就绪消息；幂等补齐', async () => {
    const role = await createRole('ScratchCreated');
    mounted.sessionQuery.value = blankSessions('sess-scratch-4');
    await call(mounted, 'POST', '/teamagents/sessions/sess-scratch-4/enable', { roleIds: [role.id] });
    expect((await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-4')).json.scratchDir).toBeNull();

    const cwd = tempCwd();
    try {
      const agent = fakeAgent('sess-scratch-4', { cwd });
      fireAgentCreated(agent); // agent 晚于 enable 创建：兜底补建
      const expected = path.join(cwd, '.teamagents', 'sess-scratch-4');
      expect(fs.existsSync(expected)).toBe(true);
      const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-4')).json;
      expect(state.scratchDir).toBe(expected);
      const messages = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-4/messages')).json.messages;
      expect(messages.at(-1).content).toBe(`本会话临时目录已就绪：${expected}`);

      // 再次 agent/created（同 Agent）：幂等，不重复落就绪消息
      fireAgentCreated(agent);
      const again = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-4/messages')).json.messages;
      expect(again.filter((message: any) => String(message.content).startsWith('本会话临时目录已就绪'))).toHaveLength(1);

      // 目录被删 → 已就绪路径幂等重建（不落消息、不抛错）
      fs.rmSync(expected, { recursive: true, force: true });
      fireAgentCreated(agent);
      expect(fs.existsSync(expected)).toBe(true);
      const afterRecreate = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-4/messages')).json.messages;
      expect(afterRecreate).toHaveLength(again.length);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('agent/created 无 cwd / 非房间会话：不抛错、不落消息、scratchDir 仍为 null', async () => {
    const role = await createRole('ScratchCreatedNone');
    mounted.sessionQuery.value = blankSessions('sess-scratch-5');
    await call(mounted, 'POST', '/teamagents/sessions/sess-scratch-5/enable', { roleIds: [role.id] });
    const before = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-5')).json.counts.messages;

    expect(() => fireAgentCreated(fakeAgent('sess-scratch-5'))).not.toThrow(); // 无 cwd
    expect(() => fireAgentCreated(fakeAgent('sess-stranger-scratch'))).not.toThrow(); // 非房间

    const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-5')).json;
    expect(state.scratchDir).toBeNull();
    expect(state.counts.messages).toBe(before);
  });

  it('启动扫描兜底：插件后装/重启时已 live 的房间 Lead 在扫描里补临时目录（升级遗留 scratchDir=NULL）', async () => {
    const role = await createRole('ScratchSweep');
    mounted.sessionQuery.value = blankSessions('sess-scratch-sweep');
    await call(mounted, 'POST', '/teamagents/sessions/sess-scratch-sweep/enable', { roleIds: [role.id] });
    // 升级遗留形态：房间已开启但 scratch_dir 仍是 NULL（enable 时 Agent 未 live）
    expect((await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-sweep')).json.scratchDir).toBeNull();

    const cwd = tempCwd();
    try {
      const agent = fakeAgent('sess-scratch-sweep', { cwd });
      // 新 host 实例的 apply 等价于插件加载：启动扫描先补临时目录，再挂章程
      const fresh = mountHost(llmRef, [agent]);
      try {
        const expected = path.join(cwd, '.teamagents', 'sess-scratch-sweep');
        expect(fs.existsSync(expected)).toBe(true); // 启动扫描已建目录
        expect(agent.sections).toHaveLength(1); // 章程照常挂载（读到的 LeadRoom 已带 scratchDir）
        const state = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-sweep')).json;
        expect(state.scratchDir).toBe(expected);
        const messages = (await call(mounted, 'GET', '/teamagents/sessions/sess-scratch-sweep/messages')).json.messages;
        expect(messages.at(-1).content).toBe(`本会话临时目录已就绪：${expected}`);
      } finally {
        fresh.dispose();
        // fresh.dispose 关库并卸它挂的章程；复原模块级 pluginCtx（同「启动时扫描已 live」用例）
        expect(agent.sections[0]!.disposed).toBe(true);
        apply(mounted.ctx);
      }
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe('流水线自动推进挂点（M12 / T2，设计 §22.6）', () => {
  /**
   * 轮询等待条件成立（审查修复 M8）：结算/派发链是 fire-and-forget，固定 sleep 在慢 CI
   * 上有偶发 flaky 风险；改成「条件满足即返回，超时才失败」。
   */
  async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error('等待流水线推进超时（fire-and-forget 链未在时限内完成）');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  it('agent/created → kick 派发首阶段；subagent/end → 结算后自动派发下一阶段', async () => {
    const dev = await createRole('PipeDev');
    const review = await createRole('PipeReview');
    const sessionId = 'sess-pipeline-1';
    mounted.sessionQuery.value = blankSessions(sessionId);
    const agent = fakeAgent(sessionId);
    mounted.agents.set(sessionId, agent);
    const enabled = await call(mounted, 'POST', `/teamagents/sessions/${sessionId}/enable`, { roleIds: [dev.id, review.id] });
    expect(enabled.status).toBe(200);

    const db = openDatabase();
    createPipeline(db, {
      roomId: sessionId,
      definition: {
        stages: [
          { id: 'dev', role: 'PipeDev', kind: 'work' },
          { id: 'review', role: 'PipeReview', kind: 'gate', failTo: 'dev' },
        ],
        autoAdvance: true,
        maxAttempts: 3,
      },
      tasks: [{ title: '管线任务', detail: '验收：两阶段' }],
      gen: { taskId: () => 'task-pipe-1', now: () => '2026-12-03T00:00:00.000Z' },
    });

    // agent/created 兜底链：attach 成功后 kick → 首阶段派发（parent = live Agent）
    const created = mounted.listeners.get('agent/created') ?? [];
    expect(created.length).toBeGreaterThan(0);
    const startsBefore = mounted.subagentStarts.length;
    for (const listener of created) listener({ agent });
    await waitFor(() => mounted.subagentStarts.length === startsBefore + 1);
    expect(mounted.subagentStarts.length).toBe(startsBefore + 1);
    let task = getRoomTask(db, sessionId, 'task-pipe-1')!;
    expect(task).toMatchObject({ stage: 'dev', stageStatus: 'running', attempts: 1, status: 'active' });
    const child = task.stageChild!;
    expect(child).not.toBeNull();

    // subagent/end(completed) → 成员行状态机 + settlement 收口 → 自动派发 review（gate）
    const ends = mounted.listeners.get('subagent/end') ?? [];
    expect(ends.length).toBeGreaterThan(0);
    for (const listener of ends) listener({ id: child, stopReason: 'completed', lastAssistantMessage: 'dev 完成\nD:\\repo\\a.cs' });
    // 条件等待：结算推进 + 下一阶段派发都完成（无固定 sleep）
    await waitFor(() => {
      const current = getRoomTask(db, sessionId, 'task-pipe-1');
      return current?.stage === 'review' && current.stageStatus === 'running' && mounted.subagentStarts.length === startsBefore + 2;
    });
    task = getRoomTask(db, sessionId, 'task-pipe-1')!;
    expect(task).toMatchObject({ stage: 'review', stageStatus: 'running', attempts: 1 });
    expect(task.artifacts).toEqual(['D:\\repo\\a.cs']);
    expect(mounted.subagentStarts.length).toBe(startsBefore + 2);
    // 阶段播报进群（meta.pipeline 契约）
    const messages = (await call(mounted, 'GET', `/teamagents/sessions/${sessionId}/messages`)).json.messages as Array<{
      kind: string;
      content: string;
      meta: any;
    }>;
    const start = messages.find((message) => message.kind === 'system' && message.content.includes('dev 阶段开始'));
    expect(start?.meta).toEqual({ pipeline: { taskId: 'task-pipe-1', seq: 1, stage: 'dev', round: 1 } });
  });
});
