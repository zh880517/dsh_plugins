// REST 路由守门：fake ctx 捕获 webServer.register 的 handler，直接喂最小 req/res
// （与 aiworkflow host-routes 同一套做法）。覆盖：全路由 happy path、错误分支的
// 三段式 {summary, hint, state} 结构、/models 的 llm 缺失/异常兜底、高版本库拒启。
// TEAMAGENTS_HOME 重定向到临时目录，绝不污染真实 home。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { apply } from '../../plugins/teamagents/src/host.js';
import { closeDatabase } from '../../plugins/teamagents/src/sqlite.js';

interface Mounted {
  handler: (req: unknown, res: unknown) => Promise<void>;
  dispose: () => void;
}

function mountHost(llmRef: { value: unknown }): Mounted {
  const disposers: Array<() => void> = [];
  let handler: Mounted['handler'] | null = null;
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
    get(name: string) {
      if (name === 'llm') return llmRef.value;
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

describe('state 与 OPTIONS', () => {
  it('GET /teamagents/state 空库：available + 计数 + schema 版本', async () => {
    const { status, json } = await call(mounted, 'GET', '/teamagents/state');
    expect(status).toBe(200);
    expect(json).toEqual({ available: true, counts: { roles: 0, teams: 0 }, db: { version: 1 }, reason: null });
  });

  it('GET /teamagents（裸前缀）也命中 state', async () => {
    const { status, json } = await call(mounted, 'GET', '/teamagents');
    expect(status).toBe(200);
    expect(json.available).toBe(true);
  });

  it('OPTIONS 预检 → 204 + CORS 放行（file:// null origin 桌面壳）', async () => {
    const res = fakeRes();
    await mounted.handler(fakeReq('OPTIONS', '/teamagents/roles'), res);
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(String(res.headers['access-control-allow-methods'])).toContain('POST');
    expect(String(res.headers['access-control-allow-methods'])).toContain('DELETE');
    expect(res.text).toBe('');
  });

  it('成功响应也带 CORS 头与 JSON content-type', async () => {
    const res = fakeRes();
    await mounted.handler(fakeReq('GET', '/teamagents/state'), res);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-store');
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
    expect(team.roles[0]).toEqual({ roleId: r2.id, name: 'R2', description: '', color: 'green', sort: 0 });

    const replaced = (await call(mounted, 'PUT', `/teamagents/teams/${team.id}`, { roleIds: [r1.id] })).json.team;
    expect(replaced.roles.map((entry: any) => entry.roleId)).toEqual([r1.id]);

    const deleted = await call(mounted, 'DELETE', `/teamagents/teams/${team.id}`);
    expect(deleted.json).toEqual({ ok: true });
    expect((await call(mounted, 'GET', '/teamagents/teams')).json.teams).toEqual([]);
  });

  it('GET /teams 名册为 roles 投影（不含 prompt/模型字段）', async () => {
    const r = await createRole('R', { prompt: '秘密章程', model: 'deepseek-chat' });
    const team = (await call(mounted, 'POST', '/teamagents/teams', { name: 'T', roleIds: [r.id] })).json.team;
    expect(Object.keys(team.roles[0]).sort()).toEqual(['color', 'description', 'name', 'roleId', 'sort']);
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
      expect(state.json.db).toEqual({ version: null });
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
