// M16 / D71 分组级团队约定的 REST 面守门（设计 §26.4）：
// `POST/PUT /teamagents/teams` body 支持 `prompt`、`GET /teamagents/teams` 返回全文
// （配置页要回填），并且与 db / validation 层同口径（同一份三段式、同一份 trim+4000 规则）。
// 手法同 host-routes.test.ts：fake ctx 捕获 webServer.register 的 handler，直接喂最小 req/res；
// TEAMAGENTS_HOME 重定向到临时目录，绝不污染真实 home。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apply } from '../../plugins/teamagents/src/host.js';
import { registerConfigTools } from '../../plugins/teamagents/src/config-tools.js';
import { enableRoom } from '../../plugins/teamagents/src/rooms.js';
import { closeDatabase, openDatabase } from '../../plugins/teamagents/src/sqlite.js';

interface Mounted {
  handler: (req: unknown, res: unknown) => Promise<void>;
  dispose: () => void;
}

type FakeRes = {
  statusCode: number;
  headers: Record<string, string | number>;
  text: string;
  setHeader: (name: string, value: string | number) => void;
  end: (chunk?: string | Buffer) => void;
};

function fakeReq(method: string, url: string, body?: unknown): unknown {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]) as unknown as {
    method: string;
    url: string;
    headers: Record<string, string>;
  };
  stream.method = method;
  stream.url = url;
  stream.headers = {};
  return stream;
}

function fakeRes(): FakeRes {
  const out: FakeRes = {
    statusCode: 0,
    headers: {},
    text: '',
    setHeader(name, value) {
      out.headers[name] = value;
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) out.text += chunk.toString();
    },
  };
  return out;
}

/** 最小 fake ctx：只满足 apply 的装配面（路由 / 工具注册 / 服务探测） */
function mountHost(): Mounted {
  const disposers: Array<() => void> = [];
  let handler: Mounted['handler'] | null = null;
  const ctx = {
    effect(fn: () => unknown) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose as () => void);
    },
    webServer: {
      register(options: { handler: Mounted['handler'] }) {
        handler = options.handler;
        return () => {};
      },
    },
    tools: {
      register() {
        return () => {};
      },
    },
    agents: {
      get() {
        return undefined;
      },
      list() {
        return [];
      },
    },
    subagents: {
      async startActivation() {
        return { childId: 'child-1', name: 'agent-1', messageId: 'm1' };
      },
      async prompt() {
        return { messageId: 'm2' };
      },
      interrupt() {},
      async sendMessage() {
        return 'msg-1';
      },
    },
    on() {
      return () => {};
    },
    get() {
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
  };
}

async function call(
  mounted: Mounted,
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; json: any }> {
  const res = fakeRes();
  await mounted.handler(fakeReq(method, url, body), res);
  return { status: res.statusCode, json: res.text === '' ? undefined : JSON.parse(res.text) };
}

/** 三段式错误断言：{ error: { summary, hint, state } } 且三段非空 */
function expectSelfHealing(response: { status: number; json: any }, status: number): any {
  expect(response.status).toBe(status);
  const { summary, hint, state } = response.json.error;
  expect(typeof summary).toBe('string');
  expect(summary.length).toBeGreaterThan(0);
  expect(typeof hint).toBe('string');
  expect(hint.length).toBeGreaterThan(0);
  expect(typeof state).toBe('string');
  expect(state.length).toBeGreaterThan(0);
  return response.json.error;
}

let mounted: Mounted;
let home: string;

beforeAll(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-team-prompt-rest-'));
  process.env.TEAMAGENTS_HOME = home;
  mounted = mountHost();
});

afterAll(() => {
  mounted.dispose();
  closeDatabase();
  delete process.env.TEAMAGENTS_HOME;
  fs.rmSync(home, { recursive: true, force: true });
});

async function createTeam(name: string, extra: Record<string, unknown> = {}): Promise<any> {
  const { status, json } = await call(mounted, 'POST', '/teamagents/teams', { name, ...extra });
  expect(status).toBe(200);
  expect(json.error).toBeUndefined();
  return json.team;
}

describe('REST teams 的 prompt（M16 / D71 §26.4）', () => {
  it('POST 带 prompt → 响应含全文；GET /teams 返回全文（配置页回填口径）', async () => {
    const team = await createTeam('REST 开发组', { prompt: '团队约定\n- 每轮先对齐口径' });
    expect(team.prompt).toBe('团队约定\n- 每轮先对齐口径');

    const listed = await call(mounted, 'GET', '/teamagents/teams');
    expect(listed.status).toBe(200);
    const found = listed.json.teams.find((entry: any) => entry.id === team.id);
    expect(found.prompt).toBe('团队约定\n- 每轮先对齐口径');
    // 列表项都带 prompt 键（旧 Host 无该字段 → 客户端归一 ''，§26.5）
    for (const entry of listed.json.teams) expect(typeof entry.prompt).toBe('string');
  });

  it('POST 省略 prompt → \'\'；PUT prompt 覆盖 / null 置空 / 省略不改', async () => {
    const team = await createTeam('REST 约定组');
    expect(team.prompt).toBe('');

    // PUT 覆盖
    const replaced = await call(mounted, 'PUT', `/teamagents/teams/${team.id}`, { prompt: '新约定' });
    expect(replaced.status).toBe(200);
    expect(replaced.json.team.prompt).toBe('新约定');

    // PUT 省略 prompt（只改名）→ 约定保留
    const renamed = await call(mounted, 'PUT', `/teamagents/teams/${team.id}`, { name: 'REST 约定组2' });
    expect(renamed.json.team.prompt).toBe('新约定');
    expect(renamed.json.team.name).toBe('REST 约定组2');

    // PUT null → 置空
    const cleared = await call(mounted, 'PUT', `/teamagents/teams/${team.id}`, { prompt: null });
    expect(cleared.json.team.prompt).toBe('');

    // GET 再确认（读回一致）
    const listed = await call(mounted, 'GET', '/teamagents/teams');
    expect(listed.json.teams.find((entry: any) => entry.id === team.id).prompt).toBe('');
  });

  it('POST 超限 4001 → 400 三段式（无半成品落库）；4000 边界通过', async () => {
    const before = (await call(mounted, 'GET', '/teamagents/teams')).json.teams.length;
    const over = await call(mounted, 'POST', '/teamagents/teams', { name: '超长组', prompt: 'x'.repeat(4001) });
    const error = expectSelfHealing(over, 400);
    expect(error.summary).toContain('超长');
    expect(error.hint).toContain('4000');
    const after = (await call(mounted, 'GET', '/teamagents/teams')).json.teams.length;
    expect(after).toBe(before);

    const boundary = await createTeam('边界组', { prompt: 'x'.repeat(4000) });
    expect(boundary.prompt).toHaveLength(4000);
  });

  it('POST prompt 非字符串 → 400 三段式（字段级拒绝，不落库）', async () => {
    const response = await call(mounted, 'POST', '/teamagents/teams', { name: '坏类型组', prompt: 42 });
    const error = expectSelfHealing(response, 400);
    expect(error.summary).toContain('prompt');
    const listed = await call(mounted, 'GET', '/teamagents/teams');
    expect(listed.json.teams.some((entry: any) => entry.name === '坏类型组')).toBe(false);
  });

  it('PUT 超限 → 400 三段式且库中值不变', async () => {
    const team = await createTeam('PUT 超长组', { prompt: '原约定' });
    const response = await call(mounted, 'PUT', `/teamagents/teams/${team.id}`, { prompt: 'y'.repeat(4001) });
    expectSelfHealing(response, 400);
    const listed = await call(mounted, 'GET', '/teamagents/teams');
    expect(listed.json.teams.find((entry: any) => entry.id === team.id).prompt).toBe('原约定');
  });

  it('PUT 纯空白 prompt → trim 成空串落库，GET 回读空串（M16 审查 F6）', async () => {
    const team = await createTeam('空白置空组', { prompt: '原约定' });
    const response = await call(mounted, 'PUT', `/teamagents/teams/${team.id}`, { prompt: '  \n\t  ' });
    expect(response.status).toBe(200);
    expect(response.json.team.prompt).toBe('');
    // 落库即 ''（不是保留原始空白串），GET 回读一致
    const raw = openDatabase().prepare('SELECT prompt FROM teams WHERE id = ?').get(team.id) as { prompt: string };
    expect(raw.prompt).toBe('');
    const listed = await call(mounted, 'GET', '/teamagents/teams');
    expect(listed.json.teams.find((entry: any) => entry.id === team.id).prompt).toBe('');
  });

  it('GET /teamagents/sessions/:id 房间状态视图**不含** team_prompt（D72：约定只进章程，不进房间 payload）', async () => {
    const role = (await call(mounted, 'POST', '/teamagents/roles', { name: 'RoomViewRole' })).json.role;
    const team = await createTeam('房间视图组', { prompt: '房间视图不可见约定' });
    const filled = await call(mounted, 'PUT', `/teamagents/teams/${team.id}`, { roleIds: [role.id] });
    expect(filled.status).toBe(200);

    // enable 校验走 sessionQuery 服务，本 REST-only harness 未装配——直调服务层；快照写入路径与真实
    // enable 完全同一条（REST enable 也只是先 sessionCheck 再调本函数）
    const gen = { roleId: () => 'role-room-1', teamId: () => 'team-room-1', now: () => '2026-12-03T00:00:00.000Z' };
    await enableRoom(
      openDatabase(),
      { sessionId: 'session-room-state', teamId: team.id },
      { sessionCheck: async () => ({ exists: true, blank: true }), gen },
    );

    const state = await call(mounted, 'GET', '/teamagents/sessions/session-room-state');
    expect(state.status).toBe(200);
    expect(state.json.enabled).toBe(true);
    expect(state.json.teamName).toBe('房间视图组');
    // 房间视图契约不变：不带 team_prompt / teamPrompt（D72 刻意不进，避免无谓 payload）
    expect(Object.keys(state.json)).not.toContain('team_prompt');
    expect(Object.keys(state.json)).not.toContain('teamPrompt');
    expect(JSON.stringify(state.json)).not.toContain('房间视图不可见约定');
    // 名册仍在（证明这条确实是已开启房间的状态视图，不是空壳）
    expect(state.json.roster.map((entry: any) => entry.name)).toEqual(['RoomViewRole']);
  });

  it('duplicate 动作的 REST 面一并复制 prompt（M16 与 M15 叠加语义）', async () => {
    const source = await createTeam('REST 源组', { prompt: '被复制的约定' });
    const copied = await call(mounted, 'POST', '/teamagents/teams/duplicate', { sourceId: source.id });
    expect(copied.status).toBe(200);
    expect(copied.json.team.prompt).toBe('被复制的约定');
    expect(copied.json.team.id).not.toBe(source.id);
  });

  it('对照工具 list：REST GET /teamagents/teams **恒返回全文**（配置页回填），工具 list 默认只给 hasPrompt', async () => {
    const team = await createTeam('对照组', { prompt: 'REST 可见全文' });
    // REST：全文恒在（与工具 list 的省上下文口径刻意不同，见 Lead M16 裁决）
    const rest = await call(mounted, 'GET', '/teamagents/teams');
    expect(rest.json.teams.find((entry: any) => entry.id === team.id).prompt).toBe('REST 可见全文');

    // 工具：默认无 prompt 键、只有 hasPrompt；includePrompt:true 才带全文
    const tool = mountConfigTeamTool();
    const listed = await tool.execute({ action: 'list' }, {});
    const listedTeam = listed.teams.find((entry: any) => entry.id === team.id);
    expect(listedTeam.hasPrompt).toBe(true);
    expect(Object.hasOwn(listedTeam, 'prompt')).toBe(false);

    const withPrompt = await tool.execute({ action: 'list', includePrompt: true }, {});
    expect(withPrompt.teams.find((entry: any) => entry.id === team.id).prompt).toBe('REST 可见全文');
  });
});

/** 工具面最小挂载（REST/工具差异断言的对照方；与 config-tools.test.ts 同款捕获手法） */
interface RegisteredTool {
  name: string;
  parameters: Record<string, any>;
  output: { schema: Record<string, any> };
  execute: (args: unknown, exec?: unknown) => Promise<any>;
}

function mountConfigTeamTool(): RegisteredTool {
  const tools: RegisteredTool[] = [];
  const ctx = {
    tools: {
      register(definition: RegisteredTool) {
        tools.push(definition);
        return () => {};
      },
    },
  };
  let n = 0;
  registerConfigTools(ctx as never, {
    openDb: () => openDatabase(),
    gen: { roleId: () => `role-rest-${(n += 1)}`, teamId: () => `team-rest-${(n += 1)}`, now: () => '2026-12-03T00:00:00.000Z' },
  });
  const tool = tools.find((entry) => entry.name === 'teamagents_team');
  if (tool === undefined) throw new Error('没有注册 teamagents_team');
  return tool;
}
