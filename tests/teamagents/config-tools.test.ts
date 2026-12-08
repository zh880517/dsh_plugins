// 配置管理工具守门（M7-1/M7-2/M7-3，设计 §10 + 裁定 D25/D26/D27/D28；M13 追加 members/覆盖面）：teamagents_role / teamagents_team
// 的两工具契约（参数/返回/三段式错误）、action 矩阵（角色/预分组的 list/create/update/delete
// happy path、部分更新、roleIds 全量替换与顺序（M13 起 roleIds 保留既有覆盖）、enabled 切换、provider/model 空串=跟随、
// model 合成串与名册同口径的半配置空洞、reasoningEffort 可查）、
// 返回信息补强（角色视图 teams 映射及其单次查询、update 的 changed、delete 身份回执）、
// 校验错误矩阵（空白名/重名 NOCASE/非法 color/缺 name/缺 id/未知 action/重复或无效 roleIds）、
// delete 门槛（无 confirm 拒绝且未删除；confirm 后删角色返回级联预分组名）、id 不存在、
// 可见性（普通会话/Lead 可见、房间成员不可见、库故障仍可见——D26）与 execute 二次兜底、
// 库故障三段式、list 摘要默认不含 prompt。纯逻辑直测：内存 sqlite（node:sqlite）+ fake openDb/IdGen。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ROLE_AVATARS } from '../../plugins/teamagents/src/constants.js';
import { registerConfigTools, type ConfigToolsDeps } from '../../plugins/teamagents/src/config-tools.js';
import {
  createRole,
  createTeam,
  getRole,
  getTeam,
  listRoles,
  listTeams,
  migrateSchema,
  updateRole,
  updateTeam,
  type IdGen,
  type SqlWriter,
} from '../../plugins/teamagents/src/db.js';
import { enableRoom, type RoomEnableDeps } from '../../plugins/teamagents/src/rooms.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';

/** 工具注册的捕获形态 */
interface RegisteredTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  output: { schema: Record<string, unknown>; render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }> };
  execute: (args: unknown, exec?: unknown) => Promise<unknown>;
  when: (context: { agent?: { id?: unknown } }) => boolean;
}

function openMemoryDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

function makeIdGen(): IdGen {
  let n = 0;
  let tick = 0;
  return {
    roleId: () => `role-t${(n += 1)}`,
    teamId: () => `team-t${(n += 1)}`,
    now: () => `2026-12-02T00:00:0${(tick += 1)}.000Z`,
  };
}

function mount(deps: ConfigToolsDeps): { tools: RegisteredTool[]; dispose: () => void } {
  const tools: RegisteredTool[] = [];
  const disposers: Array<() => void> = [];
  const ctx = {
    tools: {
      register(
        definition: {
          name: string;
          description: string;
          parameters: Record<string, unknown>;
          output: RegisteredTool['output'];
          execute: (args: unknown, exec?: unknown) => Promise<unknown>;
        },
        options: { when: (context: { agent?: { id?: unknown } }) => boolean },
      ) {
        tools.push({ ...definition, when: options.when });
        disposers.push(() => {});
        return () => {};
      },
    },
  };
  const dispose = registerConfigTools(ctx as never, deps);
  return { tools, dispose };
}

/** 包一层库：统计 prepare 里出现 team_members 的次数（验证 role.list 只查一次、不做 N+1） */
function countTeamMemberQueries(inner: SqlWriter): { db: SqlWriter; count: () => number } {
  let teamMemberQueries = 0;
  const db: SqlWriter = {
    prepare(sql) {
      if (sql.includes('team_members')) teamMemberQueries += 1;
      return inner.prepare(sql);
    },
    exec(sql) {
      inner.exec(sql);
    },
    userVersion() {
      return inner.userVersion();
    },
    setUserVersion(version) {
      inner.setUserVersion(version);
    },
    transaction(fn) {
      return inner.transaction(fn);
    },
  };
  return { db, count: () => teamMemberQueries };
}

/** 工具执行错误的断言：抛错且 message 含给定关键词 */
async function expectToolError(promise: Promise<unknown>, ...phrases: string[]): Promise<Error> {
  const error = await promise.then(
    () => new Error('应当抛错'),
    (cause: unknown) => cause as Error,
  );
  expect(error.message).not.toBe('应当抛错');
  for (const phrase of phrases) expect(error.message).toContain(phrase);
  return error;
}

/** 三段式 message 的行数（summary/hint/state 各一行） */
function errorLines(error: Error): string[] {
  return error.message.split('\n');
}

const sessionChecks = (gen: IdGen): RoomEnableDeps => ({
  sessionCheck: async () => ({ exists: true, blank: true }),
  gen,
});

let db: NodeSqliteDb;
let gen: IdGen;
let tools: RegisteredTool[];
let disposeTools: () => void;

beforeEach(() => {
  db = openMemoryDb();
  gen = makeIdGen();
  const mounted = mount({ openDb: () => db, gen });
  tools = mounted.tools;
  disposeTools = mounted.dispose;
});

afterEach(() => {
  disposeTools();
  db.close();
});

function toolOf(name: string): RegisteredTool {
  const tool = tools.find((entry) => entry.name === name);
  if (tool === undefined) throw new Error(`工具 ${name} 未注册`);
  return tool;
}

const exec = { agent: { id: 'session-ordinary' } };

function seedRole(name: string, extra: Record<string, unknown> = {}) {
  return createRole(db, { name, ...extra }, gen);
}

function seedTeam(name: string, roleIds: string[]) {
  return createTeam(db, { name, roleIds }, gen);
}

/** 建一个房间：Lead 会话 + 一个已入群的成员子会话（可见性矩阵用） */
async function seedRoom(): Promise<{ lead: string; member: string }> {
  const role = seedRole('RoomDev');
  await enableRoom(db, { sessionId: 'session-lead', roleIds: [role.id] }, sessionChecks(gen));
  db.prepare("UPDATE room_members SET child_session_id = 'child-room-dev' WHERE room_id = 'session-lead' AND role_id = ?").run(role.id);
  return { lead: 'session-lead', member: 'child-room-dev' };
}

/** 角色/预分组结果的最小可读形状（断言用） */
interface RoleView {
  id: string;
  name: string;
  description: string;
  color: string;
  avatar: string;
  sort: number;
  enabled: boolean;
  agentPreset: string;
  provider: string;
  modelId: string;
  reasoningEffort: string;
  model: string;
  teams: string[];
  prompt?: string;
}

interface TeamView {
  id: string;
  name: string;
  description: string;
  memberCount: number;
  members: Array<{
    id: string;
    name: string;
    color: string;
    enabled: boolean;
    lifecycle: 'resident' | 'task';
    lifecycleOverride: '' | 'resident' | 'task';
  }>;
}

describe('工具注册形状', () => {
  it('注册两件配置工具，描述短句化且带用法；action enum 覆盖五动作（M15 增 duplicate）、每个参数有 description', () => {
    expect(tools.map((tool) => tool.name).sort()).toEqual(['teamagents_role', 'teamagents_team']);
    for (const tool of tools) {
      expect(tool.description).toContain('用法');
      expect(tool.description).toContain('confirm');
      const parameters = tool.parameters as {
        type: string;
        required: string[];
        properties: Record<string, { description?: string; enum?: unknown[] }>;
      };
      expect(parameters.type).toBe('object');
      expect(parameters.required).toEqual(['action']);
      expect(parameters.properties.action?.enum).toEqual(['list', 'create', 'update', 'delete', 'duplicate']);
      for (const [field, schema] of Object.entries(parameters.properties)) {
        expect(typeof schema.description, `${tool.name}.${field} 缺 description`).toBe('string');
      }
      expect(tool.output.render({}, { ok: true })[0]).toEqual({ type: 'text', text: JSON.stringify({ ok: true }, null, 2) });
    }
  });
});

describe('可见性 when（D26：非房间成员可见，库故障仍可见）', () => {
  it('普通会话 / 房间 Lead / 无身份 可见；房间成员子代理（child_session_id）不可见', async () => {
    const { lead, member } = await seedRoom();
    for (const tool of tools) {
      expect(tool.when({ agent: { id: 'session-stranger' } })).toBe(true);
      expect(tool.when({ agent: { id: lead } })).toBe(true);
      expect(tool.when({ agent: { id: member } })).toBe(false);
      expect(tool.when({ agent: undefined })).toBe(true);
      expect(tool.when({})).toBe(true);
    }
  });

  it('库不可用：判定失败按「不是成员」→ 两件工具仍可见且已注册（D26 不静默隐藏）', () => {
    const broken = mount({
      openDb: () => {
        throw new Error('db down');
      },
      gen: makeIdGen(),
    });
    try {
      expect(broken.tools.map((tool) => tool.name).sort()).toEqual(['teamagents_role', 'teamagents_team']);
      for (const tool of broken.tools) {
        expect(tool.when({ agent: { id: 'session-any' } })).toBe(true);
      }
    } finally {
      broken.dispose();
    }
  });
});

describe('execute 调用者兜底（D26：when 窗口期，成员拿到工具也不许改配置）', () => {
  it('房间成员直接调用（child_session_id 已落库）→ 两工具都三段式拒绝，且不读写任何配置', async () => {
    const { lead, member } = await seedRoom();
    const rolesBefore = listRoles(db).length;
    for (const name of ['teamagents_role', 'teamagents_team']) {
      const error = await expectToolError(toolOf(name).execute({ action: 'create', name: 'Ghost' }, { agent: { id: member } }), '房间成员', '没有读写任何配置');
      expect(errorLines(error)).toHaveLength(3);
    }
    // 写操作被挡住：库无变化
    expect(listRoles(db)).toHaveLength(rolesBefore);
    // Lead 与普通会话照常：兜底只针对成员
    const leadList = (await toolOf('teamagents_role').execute({ action: 'list' }, { agent: { id: lead } })) as { ok: boolean };
    expect(leadList.ok).toBe(true);
    const stranger = (await toolOf('teamagents_role').execute({ action: 'list' }, { agent: { id: 'session-stranger' } })) as { ok: boolean };
    expect(stranger.ok).toBe(true);
  });

  it('无身份 / 空 id 的调用不被兜底误伤（与 when 同口径：按非成员放行）', async () => {
    for (const exec of [{}, { agent: undefined }, { agent: { id: '' } }, { agent: { id: 42 } }]) {
      const result = (await toolOf('teamagents_role').execute({ action: 'list' }, exec)) as { ok: boolean };
      expect(result.ok).toBe(true);
    }
  });
});

describe('teamagents_role：list 摘要', () => {
  it('默认不返回 prompt；includePrompt:true 才返回；model 是 provider/model 合成串（空串=跟随 Lead）', async () => {
    const architect = seedRole('Architect', { description: '把关', prompt: '你是架构师。', provider: 'deepseek', model: 'chat', reasoningEffort: 'high' });
    const dev = seedRole('Dev', { description: '写代码' });

    const summary = (await toolOf('teamagents_role').execute({ action: 'list' }, exec)) as { ok: boolean; roles: RoleView[] };
    expect(summary.ok).toBe(true);
    expect(summary.roles.map((role) => role.name)).toEqual(['Architect', 'Dev']);
    const archView = summary.roles.find((role) => role.id === architect.id)!;
    expect(archView).toEqual({
      id: architect.id,
      name: 'Architect',
      description: '把关',
      color: 'blue',
      avatar: '',
      sort: 0,
      enabled: true,
      agentPreset: '',
      provider: 'deepseek',
      modelId: 'chat',
      reasoningEffort: 'high',
      model: 'deepseek/chat',
      teams: [],
    });
    expect(archView.prompt).toBeUndefined();
    expect(summary.roles.find((role) => role.id === dev.id)?.model).toBe('');

    const full = (await toolOf('teamagents_role').execute({ action: 'list', includePrompt: true }, exec)) as { roles: RoleView[] };
    expect(full.roles.find((role) => role.id === architect.id)?.prompt).toBe('你是架构师。');
    expect(full.roles.find((role) => role.id === dev.id)?.prompt).toBe('');
  });

  it('model 半配置对齐名册口径：只设 provider / 只设 model 都是空串，两侧都有才合成', async () => {
    const onlyProvider = seedRole('OnlyProvider', { provider: 'deepseek' });
    const onlyModel = seedRole('OnlyModel', { model: 'chat' });
    const both = seedRole('Both', { provider: 'deepseek', model: 'chat' });
    const list = (await toolOf('teamagents_role').execute({ action: 'list' }, exec)) as { roles: RoleView[] };
    const viewOf = (id: string): RoleView => list.roles.find((role) => role.id === id)!;

    // 合成串 = 空洞（与 rooms.ts modelBadgeOf 同口径：半配置不拆成单值）
    expect(viewOf(onlyProvider.id).model).toBe('');
    expect(viewOf(onlyModel.id).model).toBe('');
    expect(viewOf(both.id).model).toBe('deepseek/chat');
    // 原始值仍完整可读（半配置不丢信息）
    expect(viewOf(onlyProvider.id)).toMatchObject({ provider: 'deepseek', modelId: '', reasoningEffort: '' });
    expect(viewOf(onlyModel.id)).toMatchObject({ provider: '', modelId: 'chat' });
  });

  it('reasoningEffort 在角色视图里可查（空串=跟随），写回执同样带', async () => {
    const low = seedRole('LowEffort', { reasoningEffort: 'low' });
    const list = (await toolOf('teamagents_role').execute({ action: 'list' }, exec)) as { roles: RoleView[] };
    expect(list.roles.find((role) => role.id === low.id)?.reasoningEffort).toBe('low');
    const created = (await toolOf('teamagents_role').execute({ action: 'create', name: 'HighEffort', reasoningEffort: 'high' }, exec)) as {
      role: RoleView;
    };
    expect(created.role.reasoningEffort).toBe('high');
  });
});

describe('teamagents_role：create / update', () => {
  it('create：全字段落库，返回 {ok, role}（含 prompt 与 model 合成串），id 带 role- 前缀', async () => {
    const result = (await toolOf('teamagents_role').execute(
      {
        action: 'create',
        name: 'Tester',
        description: '写测试',
        prompt: '你是测试工程师。',
        provider: 'deepseek',
        model: 'chat',
        reasoningEffort: 'high',
        color: 'green',
        sort: 5,
        enabled: false,
      },
      exec,
    )) as { ok: boolean; role: RoleView };
    expect(result.ok).toBe(true);
    expect(result.role).toMatchObject({
      name: 'Tester',
      description: '写测试',
      prompt: '你是测试工程师。',
      color: 'green',
      sort: 5,
      enabled: false,
      model: 'deepseek/chat',
    });
    expect(result.role.id.startsWith('role-')).toBe(true);
    expect(Object.keys(result.role).sort()).toEqual([
      'agentPreset',
      'avatar',
      'color',
      'description',
      'enabled',
      'id',
      'model',
      'modelId',
      'name',
      'prompt',
      'provider',
      'reasoningEffort',
      'sort',
      'teams',
    ]);
    const stored = getRole(db, result.role.id)!;
    expect(stored).toMatchObject({ name: 'Tester', reasoningEffort: 'high', provider: 'deepseek', model: 'chat', enabled: false });
  });

  it('create：provider/model 空串 = 跟随 Lead（返回 model 为空串、其余默认值补齐）', async () => {
    const result = (await toolOf('teamagents_role').execute({ action: 'create', name: 'Follower', provider: '', model: '' }, exec)) as {
      role: RoleView;
    };
    expect(result.role.model).toBe('');
    expect(result.role).toMatchObject({ color: 'blue', sort: 0, enabled: true, description: '', prompt: '', teams: [] });
    expect(getRole(db, result.role.id)).toMatchObject({ provider: '', model: '' });
  });

  it('update：只改出现的字段（其余保持原值），返回改后的 role', async () => {
    const dev = seedRole('Dev', { description: '写代码', prompt: '你是开发。', provider: 'prov', model: 'mod', color: 'red', sort: 3 });
    const result = (await toolOf('teamagents_role').execute(
      { action: 'update', id: dev.id, description: '写更好的代码', enabled: false, reasoningEffort: 'low' },
      exec,
    )) as { ok: boolean; role: RoleView };
    expect(result.ok).toBe(true);
    expect(result.role).toMatchObject({
      id: dev.id,
      name: 'Dev',
      description: '写更好的代码',
      prompt: '你是开发。',
      color: 'red',
      sort: 3,
      enabled: false,
      model: 'prov/mod',
    });
    const stored = getRole(db, dev.id)!;
    expect(stored).toMatchObject({ description: '写更好的代码', reasoningEffort: 'low', enabled: false, provider: 'prov', model: 'mod' });
  });

  it('update：改名生效（NOCASE 唯一），provider/model 可改为新路由', async () => {
    const dev = seedRole('Dev');
    const result = (await toolOf('teamagents_role').execute(
      { action: 'update', id: dev.id, name: 'Developer', provider: 'p2', model: 'm2' },
      exec,
    )) as { role: RoleView };
    expect(result.role).toMatchObject({ id: dev.id, name: 'Developer', model: 'p2/m2' });
    expect(listRoles(db).map((role) => role.name)).toEqual(['Developer']);
  });
});

describe('teamagents_role：不再有生命周期（M24 / D80）', () => {
  it('create 带的 lifecycle 被静默忽略：回执与落库都没有该键，其它字段照常生效', async () => {
    const plain = (await toolOf('teamagents_role').execute({ action: 'create', name: 'Resident' }, exec)) as { role: RoleView };
    expect(plain.role).not.toHaveProperty('lifecycle');

    const legacy = (await toolOf('teamagents_role').execute({ action: 'create', name: 'OneShot', lifecycle: 'task' }, exec)) as {
      ok: boolean;
      role: RoleView;
    };
    expect(legacy.ok).toBe(true);
    expect(legacy.role).not.toHaveProperty('lifecycle');
    expect(legacy.role).toMatchObject({ name: 'OneShot', color: 'blue', enabled: true });
    // 落库也没有：角色表已无该列（v11）
    expect(getRole(db, legacy.role.id)).not.toHaveProperty('lifecycle');
    expect(Object.keys(getRole(db, legacy.role.id)!)).not.toContain('lifecycle');

    const list = (await toolOf('teamagents_role').execute({ action: 'list' }, exec)) as { roles: RoleView[] };
    for (const view of list.roles) expect(view).not.toHaveProperty('lifecycle');
  });

  it('update 只带 lifecycle → changed 为空（无实际改动），角色原样不动', async () => {
    const dev = seedRole('Dev', { description: '写代码' });
    const before = getRole(db, dev.id)!;

    const updated = (await toolOf('teamagents_role').execute({ action: 'update', id: dev.id, lifecycle: 'task' }, exec)) as {
      role: RoleView;
      changed: string[];
    };
    expect(updated.changed).toEqual([]); // lifecycle 不在 ROLE_INPUT_FIELDS 里，补丁是空的
    expect(updated.role).not.toHaveProperty('lifecycle');
    expect(getRole(db, dev.id)).toEqual(before);

    // 混在真实补丁里同样被忽略：只报真正改了的那一项
    const mixed = (await toolOf('teamagents_role').execute(
      { action: 'update', id: dev.id, description: '写更好的代码', lifecycle: 'resident' },
      exec,
    )) as { role: RoleView; changed: string[] };
    expect(mixed.changed).toEqual(['description']);
    expect(getRole(db, dev.id)?.description).toBe('写更好的代码');
  });

  it('工具 schema 里没有 lifecycle：角色入参与输出视图都不再声明该字段', () => {
    const roleTool = toolOf('teamagents_role');
    const parameters = roleTool.parameters as { properties?: Record<string, unknown> };
    expect(Object.keys(parameters.properties ?? {})).not.toContain('lifecycle');

    const output = roleTool.output.schema as {
      properties?: Record<string, { properties?: Record<string, unknown>; required?: string[] } | unknown>;
    };
    const roleProperty = output.properties?.role;
    const branches = Array.isArray((roleProperty as { oneOf?: unknown[] } | undefined)?.oneOf)
      ? ((roleProperty as { oneOf: unknown[] }).oneOf as unknown[])
      : [roleProperty];
    const viewSchema = branches[0] as { properties?: Record<string, unknown>; required?: string[] };
    expect(Object.keys(viewSchema.properties ?? {})).not.toContain('lifecycle');
    expect(viewSchema.required ?? []).not.toContain('lifecycle');
  });
});

describe('teamagents_role：Agent preset 绑定（M9 / D36）', () => {
  it('create 缺省空串（继承 Lead）；显式 preset 落库，list 与写回执都带 agentPreset', async () => {
    const inherited = (await toolOf('teamagents_role').execute({ action: 'create', name: 'Inherited' }, exec)) as { role: RoleView };
    expect(inherited.role.agentPreset).toBe('');

    const created = (await toolOf('teamagents_role').execute({ action: 'create', name: 'DocReader', agentPreset: 'cordis' }, exec)) as {
      role: RoleView;
    };
    expect(created.role.agentPreset).toBe('cordis');
    expect(getRole(db, created.role.id)?.agentPreset).toBe('cordis');

    const list = (await toolOf('teamagents_role').execute({ action: 'list' }, exec)) as { roles: RoleView[] };
    expect(list.roles.find((role) => role.id === created.role.id)?.agentPreset).toBe('cordis');
    expect(list.roles.find((role) => role.id === inherited.role.id)?.agentPreset).toBe('');
  });

  it('update 改 agentPreset → changed 含 agentPreset；同值重复提交 → changed 为空；清空回继承也计入 changed', async () => {
    const dev = seedRole('Dev');
    const bound = (await toolOf('teamagents_role').execute({ action: 'update', id: dev.id, agentPreset: 'cordis' }, exec)) as {
      role: RoleView;
      changed: string[];
    };
    expect(bound.role.agentPreset).toBe('cordis');
    expect(bound.changed).toEqual(['agentPreset']);
    expect(getRole(db, dev.id)?.agentPreset).toBe('cordis');

    const same = (await toolOf('teamagents_role').execute({ action: 'update', id: dev.id, agentPreset: 'cordis' }, exec)) as {
      changed: string[];
    };
    expect(same.changed).toEqual([]);

    const cleared = (await toolOf('teamagents_role').execute({ action: 'update', id: dev.id, agentPreset: '' }, exec)) as {
      role: RoleView;
      changed: string[];
    };
    expect(cleared.role.agentPreset).toBe('');
    expect(cleared.changed).toEqual(['agentPreset']);

    // update 不提 agentPreset 时保持原值（不回落成空串）
    const rebound = (await toolOf('teamagents_role').execute({ action: 'update', id: dev.id, agentPreset: 'reviewer' }, exec)) as {
      role: RoleView;
    };
    expect(rebound.role.agentPreset).toBe('reviewer');
    const renamed = (await toolOf('teamagents_role').execute({ action: 'update', id: dev.id, name: 'Dev2' }, exec)) as {
      role: RoleView;
    };
    expect(renamed.role.agentPreset).toBe('reviewer');
  });

  it('非法 agentPreset → 三段式（summary/hint/state 三行），被拒的创建不落库', async () => {
    const error = await expectToolError(
      toolOf('teamagents_role').execute({ action: 'create', name: 'BadPreset', agentPreset: 'Bad Preset' }, exec),
      'agentPreset',
      '格式不合法',
      '/teamagents/presets',
    );
    expect(errorLines(error)).toHaveLength(3);
    expect(listRoles(db).some((role) => role.name === 'BadPreset')).toBe(false);
  });

  it('工具 parameters 暴露 agentPreset（string，description 说明空 = 继承 Lead）；输出视图 schema 含该字段', () => {
    const roleTool = toolOf('teamagents_role');
    const parameters = roleTool.parameters as {
      properties: Record<string, { type?: string; description?: string }>;
    };
    expect(parameters.properties.agentPreset).toMatchObject({ type: 'string' });
    expect(parameters.properties.agentPreset?.description).toContain('继承 Lead');

    const schema = roleTool.output.schema as {
      properties: {
        role: { oneOf: Array<{ properties?: Record<string, unknown>; required?: string[] }> };
      };
    };
    const roleViewSchema = schema.properties.role.oneOf[0]!;
    expect(roleViewSchema.properties).toHaveProperty('agentPreset');
    expect(roleViewSchema.required).toContain('agentPreset');
  });
});

describe('teamagents_role：角色头像（M11 / D41）', () => {
  it('create 缺省空串（自动）；8 个内置 id 都能落库并在 list/写回执里带出', async () => {
    const auto = (await toolOf('teamagents_role').execute({ action: 'create', name: 'AutoAvatar' }, exec)) as { role: RoleView };
    expect(auto.role.avatar).toBe('');
    expect(getRole(db, auto.role.id)?.avatar).toBe('');

    const created: RoleView[] = [];
    for (const [index, avatar] of ROLE_AVATARS.entries()) {
      const result = (await toolOf('teamagents_role').execute({ action: 'create', name: `Avatar${index}`, avatar }, exec)) as {
        role: RoleView;
      };
      expect(result.role.avatar, avatar).toBe(avatar);
      expect(getRole(db, result.role.id)?.avatar).toBe(avatar);
      created.push(result.role);
    }

    const list = (await toolOf('teamagents_role').execute({ action: 'list' }, exec)) as { roles: RoleView[] };
    expect(list.roles.find((role) => role.id === auto.role.id)?.avatar).toBe('');
    for (const role of created) {
      expect(list.roles.find((entry) => entry.id === role.id)?.avatar).toBe(role.avatar);
    }
  });

  it('update 改 avatar → changed 含 avatar；同值重复提交 → changed 为空；清空回自动也计入 changed', async () => {
    const dev = seedRole('Dev');
    const bound = (await toolOf('teamagents_role').execute({ action: 'update', id: dev.id, avatar: 'headset' }, exec)) as {
      role: RoleView;
      changed: string[];
    };
    expect(bound.role.avatar).toBe('headset');
    expect(bound.changed).toEqual(['avatar']);
    expect(getRole(db, dev.id)?.avatar).toBe('headset');

    const same = (await toolOf('teamagents_role').execute({ action: 'update', id: dev.id, avatar: 'headset' }, exec)) as {
      changed: string[];
    };
    expect(same.changed).toEqual([]);

    const cleared = (await toolOf('teamagents_role').execute({ action: 'update', id: dev.id, avatar: '' }, exec)) as {
      role: RoleView;
      changed: string[];
    };
    expect(cleared.role.avatar).toBe('');
    expect(cleared.changed).toEqual(['avatar']);

    // update 不提 avatar 时保持原值（不回落成空串）
    const rebound = (await toolOf('teamagents_role').execute({ action: 'update', id: dev.id, avatar: 'cap' }, exec)) as {
      role: RoleView;
    };
    expect(rebound.role.avatar).toBe('cap');
    const renamed = (await toolOf('teamagents_role').execute({ action: 'update', id: dev.id, name: 'Dev2' }, exec)) as {
      role: RoleView;
    };
    expect(renamed.role.avatar).toBe('cap');
  });

  it('非法 avatar → 三段式（summary/hint/state 三行，hint 列出 8 个可选值），被拒的创建不落库', async () => {
    const error = await expectToolError(
      toolOf('teamagents_role').execute({ action: 'create', name: 'BadAvatar', avatar: 'dragon' }, exec),
      'avatar',
      '不在允许列表内',
      '空串',
    );
    expect(errorLines(error)).toHaveLength(3);
    expect(listRoles(db).some((role) => role.name === 'BadAvatar')).toBe(false);
  });

  it('工具 parameters 暴露 avatar（enum 含 8 个内置 id 与空串，description 说明空串 = 自动）；输出视图 schema 含该字段', () => {
    const roleTool = toolOf('teamagents_role');
    const parameters = roleTool.parameters as {
      properties: Record<string, { type?: string; description?: string; enum?: unknown[] }>;
    };
    expect(parameters.properties.avatar).toMatchObject({ type: 'string' });
    expect(parameters.properties.avatar?.enum).toEqual([...ROLE_AVATARS, '']);
    expect(parameters.properties.avatar?.description).toContain('空串');
    expect(parameters.properties.avatar?.description).toContain('自动');

    const schema = roleTool.output.schema as {
      properties: {
        role: { oneOf: Array<{ properties?: Record<string, unknown>; required?: string[] }> };
        roles: { items: { properties?: Record<string, unknown>; required?: string[] } };
      };
    };
    const roleViewSchema = schema.properties.role.oneOf[0]!;
    expect(roleViewSchema.properties).toHaveProperty('avatar');
    expect(roleViewSchema.required).toContain('avatar');
    expect(schema.properties.roles.items.properties).toHaveProperty('avatar');
  });
});

describe('teamagents_role：delete 门槛（D27）', () => {
  it('无 confirm：拒绝且未删除（角色仍在、预分组引用仍在），state 段列出受影响的预分组名', async () => {
    const dev = seedRole('Dev');
    const teamA = seedTeam('前端组', [dev.id]);
    const teamB = seedTeam('评审组', [dev.id]);
    const error = await expectToolError(
      toolOf('teamagents_role').execute({ action: 'delete', id: dev.id }, exec),
      'confirm: true',
      '没有删除任何东西',
      '前端组',
      '评审组',
    );
    expect(errorLines(error)).toHaveLength(3);
    expect(getRole(db, dev.id)).toBeDefined();
    expect(getTeam(db, teamA.id)?.roles.map((entry) => entry.roleId)).toEqual([dev.id]);
    expect(getTeam(db, teamB.id)?.roles.map((entry) => entry.roleId)).toEqual([dev.id]);
  });

  it('confirm:true：删除角色并返回级联的预分组名（多个分组全部列出），分组本身保留', async () => {
    const dev = seedRole('Dev');
    const teamA = seedTeam('前端组', [dev.id]);
    const teamB = seedTeam('评审组', [dev.id]);
    const result = (await toolOf('teamagents_role').execute({ action: 'delete', id: dev.id, confirm: true }, exec)) as {
      ok: boolean;
      deleted: boolean;
      role: { id: string; name: string };
      removedFromTeams: string[];
    };
    expect(result).toEqual({
      ok: true,
      deleted: true,
      role: { id: dev.id, name: 'Dev' },
      removedFromTeams: expect.any(Array),
    });
    expect([...result.removedFromTeams].sort()).toEqual(['前端组', '评审组'].sort());
    expect(getRole(db, dev.id)).toBeUndefined();
    expect(getTeam(db, teamA.id)).toEqual({
      id: teamA.id,
      name: '前端组',
      description: '',
      prompt: '',
      // M26 / D82：分组流程声明缺省 = 无流程（null）
      flowTemplate: null,
      roles: [],
    });
    expect(listTeams(db).map((team) => team.id)).toEqual([teamA.id, teamB.id]);
  });

  it('角色不在任何分组：removedFromTeams 为空数组', async () => {
    const solo = seedRole('Solo');
    const result = (await toolOf('teamagents_role').execute({ action: 'delete', id: solo.id, confirm: true }, exec)) as {
      removedFromTeams: string[];
    };
    expect(result.removedFromTeams).toEqual([]);
  });
});

describe('teamagents_team：list / create / update / delete', () => {
  it('list：memberCount 与 members（顺序=roleIds 顺序），成员带 enabled（来自角色库）与分组会话策略', async () => {
    const architect = seedRole('Architect');
    const dev = seedRole('Dev');
    const disabled = seedRole('Retired', { enabled: false });
    const oneShot = seedRole('OneShot');
    // 会话策略只来自分组：oneShot 在组里被覆盖成 task，其余成员未覆盖 → 常驻
    const team = createTeam(
      db,
      {
        name: '评审组',
        members: [
          { roleId: dev.id },
          { roleId: architect.id },
          { roleId: disabled.id },
          { roleId: oneShot.id, lifecycle: 'task' },
        ],
      },
      gen,
    );

    const result = (await toolOf('teamagents_team').execute({ action: 'list' }, exec)) as { ok: boolean; teams: TeamView[] };
    expect(result.ok).toBe(true);
    expect(result.teams).toHaveLength(1);
    const view = result.teams[0]!;
    expect(view).toEqual({
      id: team.id,
      name: '评审组',
      description: '',
      // M16 / D71：list 默认不返回团队约定全文，只给 hasPrompt 布尔
      hasPrompt: false,
      // M26 / D82：流程声明同样只给布尔（list 默认省略 flowTemplate 全文）
      hasFlow: false,
      memberCount: 4,
      members: [
        { id: dev.id, name: 'Dev', color: 'blue', enabled: true, lifecycle: 'resident', lifecycleOverride: '' },
        { id: architect.id, name: 'Architect', color: 'blue', enabled: true, lifecycle: 'resident', lifecycleOverride: '' },
        { id: disabled.id, name: 'Retired', color: 'blue', enabled: false, lifecycle: 'resident', lifecycleOverride: '' },
        { id: oneShot.id, name: 'OneShot', color: 'blue', enabled: true, lifecycle: 'task', lifecycleOverride: 'task' },
      ],
    });
    expect(Object.keys(view).sort()).toEqual(['description', 'hasFlow', 'hasPrompt', 'id', 'memberCount', 'members', 'name']);
  });

  // M26 / D82：流程声明与团队约定同款——list 默认只给 hasFlow 布尔，includePrompt:true 才带全文；
  // create/update/duplicate 回执恒带全文（含 null = 无流程）
  it('flowTemplate（M26 / D82）：写回执带全文；list 默认只给 hasFlow；includePrompt:true 才给全文；null 清空', async () => {
    const dev = seedRole('FlowTplDev');
    const qa = seedRole('FlowTplQA');
    const created = (await toolOf('teamagents_team').execute(
      {
        action: 'create',
        name: '流程组',
        flowTemplate: { roles: ['FlowTplDev', 'FlowTplQA'], requireReview: true },
        roleIds: [dev.id, qa.id],
      },
      exec,
    )) as { team: TeamView & { hasFlow: boolean; flowTemplate: unknown } };
    expect(created.team.hasFlow).toBe(true);
    expect(created.team.flowTemplate).toEqual({ roles: ['FlowTplDev', 'FlowTplQA'], requireReview: true });
    expect(getTeam(db, created.team.id)?.flowTemplate).toEqual({ roles: ['FlowTplDev', 'FlowTplQA'], requireReview: true });

    // list 默认：只有 hasFlow（键集合由上面那条用例守住），没有 flowTemplate 全文
    const list = (await toolOf('teamagents_team').execute({ action: 'list' }, exec)) as { teams: TeamView[] };
    const summary = list.teams.find((team) => team.id === created.team.id)!;
    expect(summary).toMatchObject({ hasFlow: true });
    expect(summary).not.toHaveProperty('flowTemplate');

    // includePrompt:true（与团队约定同款开关）→ 全文
    const full = (await toolOf('teamagents_team').execute({ action: 'list', includePrompt: true }, exec)) as {
      teams: Array<TeamView & { flowTemplate: unknown }>;
    };
    expect(full.teams.find((team) => team.id === created.team.id)?.flowTemplate).toEqual({
      roles: ['FlowTplDev', 'FlowTplQA'],
      requireReview: true,
    });

    // update：改角色集合（requireReview 省略 → false）
    // 源码疑点：`changed` 目前不会报 flowTemplate——config-tools.ts:578 的 teamFields() 未收录该字段，
    // changedFields 比较 before/after 时两侧都是 undefined，差异被吞（详见交付报告 ③），此处不硬断言。
    const updated = (await toolOf('teamagents_team').execute(
      { action: 'update', id: created.team.id, flowTemplate: { roles: ['FlowTplQA'] } },
      exec,
    )) as { team: TeamView & { hasFlow: boolean; flowTemplate: unknown } };
    expect(updated.team.hasFlow).toBe(true);
    expect(updated.team.flowTemplate).toEqual({ roles: ['FlowTplQA'], requireReview: false });
    expect(getTeam(db, created.team.id)?.flowTemplate).toEqual({ roles: ['FlowTplQA'], requireReview: false });

    // null 清空 → hasFlow:false、flowTemplate:null；落库也是 null
    const cleared = (await toolOf('teamagents_team').execute(
      { action: 'update', id: created.team.id, flowTemplate: null },
      exec,
    )) as { team: TeamView & { hasFlow: boolean; flowTemplate: unknown } };
    expect(cleared.team.hasFlow).toBe(false);
    expect(cleared.team.flowTemplate).toBeNull();
    expect(getTeam(db, created.team.id)?.flowTemplate).toBeNull();
  });

  it('create：name + 有序 roleIds；返回 {ok, team}', async () => {
    const architect = seedRole('Architect');
    const dev = seedRole('Dev');
    const result = (await toolOf('teamagents_team').execute(
      { action: 'create', name: '开发组', description: '写代码的人', roleIds: [dev.id, architect.id] },
      exec,
    )) as { ok: boolean; team: TeamView };
    expect(result.ok).toBe(true);
    expect(result.team).toMatchObject({ name: '开发组', description: '写代码的人', memberCount: 2 });
    expect(result.team.members.map((member) => member.id)).toEqual([dev.id, architect.id]);
    expect(getTeam(db, result.team.id)?.roles.map((entry) => entry.roleId)).toEqual([dev.id, architect.id]);
  });

  it('create/update 回执的成员策略与 list 同口径：只由分组覆盖决定，角色库改动不影响', async () => {
    const resident = seedRole('Resident');
    const oneShot = seedRole('OneShot');
    const created = (await toolOf('teamagents_team').execute(
      {
        action: 'create',
        name: '混合组',
        members: [
          { roleId: resident.id },
          { roleId: oneShot.id, lifecycle: 'task' },
        ],
      },
      exec,
    )) as { team: TeamView };
    expect(created.team.members.map((member) => [member.lifecycle, member.lifecycleOverride])).toEqual([
      ['resident', ''],
      ['task', 'task'],
    ]);

    // 只改描述：成员策略保持（回执不回落、不被角色库顶掉）
    const updated = (await toolOf('teamagents_team').execute({ action: 'update', id: created.team.id, description: '交接用' }, exec)) as {
      team: TeamView;
    };
    expect(updated.team.members.map((member) => [member.lifecycle, member.lifecycleOverride])).toEqual([
      ['resident', ''],
      ['task', 'task'],
    ]);

    // 角色库没有生命周期字段：改角色的其它字段后回执里的策略仍是分组那两份
    updateRole(db, resident.id, { agentPreset: 'cordis' }, gen);
    updateRole(db, oneShot.id, { enabled: false }, gen);
    const after = (await toolOf('teamagents_team').execute({ action: 'update', id: created.team.id, name: '混合组2' }, exec)) as {
      team: TeamView;
    };
    expect(after.team.members.map((member) => [member.lifecycle, member.lifecycleOverride, member.enabled])).toEqual([
      ['resident', '', true],
      ['task', 'task', false],
    ]);
  });

  it('members 逐成员设置会话策略（M24 / D80：唯一入口）：create/update/list 都带生效值与覆盖值；roleIds 旧入口保留覆盖', async () => {
    const resident = seedRole('Resident');
    const oneShot = seedRole('OneShot');
    const created = (await toolOf('teamagents_team').execute(
      {
        action: 'create',
        name: '覆盖组',
        members: [
          { roleId: resident.id, lifecycle: 'task' },
          { roleId: oneShot.id, lifecycle: 'resident' },
        ],
      },
      exec,
    )) as { team: TeamView };
    // 生效值 = 覆盖值；覆盖值三态落库
    expect(created.team.members.map((member) => [member.lifecycle, member.lifecycleOverride])).toEqual([
      ['task', 'task'],
      ['resident', 'resident'],
    ]);

    const list = (await toolOf('teamagents_team').execute({ action: 'list' }, exec)) as { teams: TeamView[] };
    const view = list.teams.find((team) => team.id === created.team.id)!;
    expect(view.members.map((member) => [member.id, member.lifecycle, member.lifecycleOverride])).toEqual([
      [resident.id, 'task', 'task'],
      [oneShot.id, 'resident', 'resident'],
    ]);

    // 仅 members 重排顺序（集合与覆盖不变）：sort 实际变了 → changed 含 members（F1 收尾：有序比较）
    const reordered = (await toolOf('teamagents_team').execute(
      {
        action: 'update',
        id: created.team.id,
        members: [
          { roleId: oneShot.id, lifecycle: 'resident' },
          { roleId: resident.id, lifecycle: 'task' },
        ],
      },
      exec,
    )) as { team: TeamView; changed: string[] };
    expect(reordered.team.members.map((member) => [member.id, member.lifecycleOverride])).toEqual([
      [oneShot.id, 'resident'],
      [resident.id, 'task'],
    ]);
    expect(reordered.changed).toContain('members');

    // 同序同值再提交一次：无实际差异 → changed 为空（不误报 members）
    const noopSameOrder = (await toolOf('teamagents_team').execute(
      {
        action: 'update',
        id: created.team.id,
        members: [
          { roleId: oneShot.id, lifecycle: 'resident' },
          { roleId: resident.id, lifecycle: 'task' },
        ],
      },
      exec,
    )) as { changed: string[] };
    expect(noopSameOrder.changed).toEqual([]);

    // update 改回「未覆盖」：覆盖值 ''，生效值回落到常驻（角色库没有默认值可言）；changed 报 members
    const followed = (await toolOf('teamagents_team').execute(
      { action: 'update', id: created.team.id, members: [{ roleId: resident.id }, { roleId: oneShot.id, lifecycle: '' }] },
      exec,
    )) as { team: TeamView; changed: string[] };
    expect(followed.team.members.map((member) => [member.lifecycle, member.lifecycleOverride])).toEqual([
      ['resident', ''],
      ['resident', ''],
    ]);
    expect(followed.changed).toEqual(['members']);
    expect(getTeam(db, created.team.id)?.roles.map((entry) => entry.lifecycleOverride)).toEqual(['', '']);

    // 同上再提交一次（覆盖已全部为 ''）：实际无差异 → changed 为空
    const noop = (await toolOf('teamagents_team').execute(
      { action: 'update', id: created.team.id, members: [{ roleId: resident.id }, { roleId: oneShot.id }] },
      exec,
    )) as { team: TeamView; changed: string[] };
    expect(noop.changed).toEqual([]);
    expect(noop.team.members.map((member) => member.lifecycleOverride)).toEqual(['', '']);

    // roleIds 旧入口（F1）：即便库里原有覆盖，只做选择/排序时覆盖**保留**，不被静默清空
    const preserved = seedTeam('保留覆盖组', [resident.id, oneShot.id]);
    updateTeam(db, preserved.id, { members: [{ roleId: resident.id, lifecycle: 'task' }, { roleId: oneShot.id, lifecycle: 'resident' }] }, gen);
    const selected = (await toolOf('teamagents_team').execute(
      { action: 'update', id: preserved.id, roleIds: [resident.id, oneShot.id] },
      exec,
    )) as { team: TeamView; changed: string[] };
    expect(selected.team.members.map((member) => [member.lifecycle, member.lifecycleOverride])).toEqual([
      ['task', 'task'],
      ['resident', 'resident'],
    ]);
    expect(selected.changed).toEqual([]); // roleIds 集合/顺序与覆盖都没变 → 无实际改动
  });

  it('roleIds 旧入口与 changed（F1）：重排覆盖随角色保留且只报 roleIds；移除角色丢覆盖并补报 members', async () => {
    const a = seedRole('F1A');
    const b = seedRole('F1B');
    const c = seedRole('F1C');
    const team = seedTeam('F1组', [a.id, b.id, c.id]);
    updateTeam(
      db,
      team.id,
      {
        members: [
          { roleId: a.id, lifecycle: 'task' },
          { roleId: b.id, lifecycle: 'resident' },
          { roleId: c.id },
        ],
      },
      gen,
    );

    // 1) 重排：覆盖随角色保留（成员集合与覆盖均未变）→ changed 只报 roleIds
    const reordered = (await toolOf('teamagents_team').execute(
      { action: 'update', id: team.id, roleIds: [c.id, b.id, a.id] },
      exec,
    )) as { team: TeamView; changed: string[] };
    expect(reordered.team.members.map((member) => [member.id, member.lifecycle, member.lifecycleOverride])).toEqual([
      [c.id, 'resident', ''],
      [b.id, 'resident', 'resident'],
      [a.id, 'task', 'task'],
    ]);
    expect(reordered.changed).toEqual(['roleIds']);

    // 2) 重复提交同一顺序 → 无实际改动
    const noop = (await toolOf('teamagents_team').execute(
      { action: 'update', id: team.id, roleIds: [c.id, b.id, a.id] },
      exec,
    )) as { changed: string[] };
    expect(noop.changed).toEqual([]);

    // 3) 移除 c：保留项覆盖不变，c 连同覆盖丢弃；成员集合变化 → changed 补报 members
    const removed = (await toolOf('teamagents_team').execute({ action: 'update', id: team.id, roleIds: [b.id, a.id] }, exec)) as {
      team: TeamView;
      changed: string[];
    };
    expect(removed.team.members.map((member) => [member.id, member.lifecycleOverride])).toEqual([
      [b.id, 'resident'],
      [a.id, 'task'],
    ]);
    expect(removed.changed).toEqual(['roleIds', 'members']);
  });

  it('members 与 roleIds 同时给 / lifecycle 非法值 → 三段式（不改库）', async () => {
    const dev = seedRole('Dev');
    const before = listTeams(db).length;
    await expectToolError(
      toolOf('teamagents_team').execute({ action: 'create', name: '冲突组', roleIds: [dev.id], members: [{ roleId: dev.id }] }, exec),
      'members 与 roleIds 不能同时提供',
      '二选一',
    );
    expect(listTeams(db)).toHaveLength(before);

    const error = await expectToolError(
      toolOf('teamagents_team').execute(
        { action: 'create', name: '坏组', members: [{ roleId: dev.id, lifecycle: 'TASK' }] },
        exec,
      ),
      'lifecycle 不合法',
    );
    expect(errorLines(error)).toHaveLength(3);
    expect(listTeams(db)).toHaveLength(before);

    for (const members of [
      'not-an-array',
      [null],
      [{ roleId: '' }],
      'x',
    ]) {
      await expectToolError(toolOf('teamagents_team').execute({ action: 'create', name: '坏组2', members }, exec));
    }
    // 重复 roleId 拒绝
    await expectToolError(
      toolOf('teamagents_team').execute({ action: 'create', name: '重复组', members: [{ roleId: dev.id }, { roleId: dev.id }] }, exec),
      '重复',
    );
    expect(listTeams(db)).toHaveLength(before);
  });

  it('members 参数在工具 schema 里：数组、roleId 必填、lifecycle 三态；roleIds 仍保留', () => {
    const parameters = toolOf('teamagents_team').parameters as {
      required: string[];
      properties: {
        members?: { type?: string; description?: string; items?: { required?: string[]; properties?: Record<string, { enum?: unknown[] }> } };
        roleIds?: { type?: string };
      };
    };
    expect(parameters.required).toEqual(['action']);
    expect(parameters.properties.roleIds?.type).toBe('array');
    expect(parameters.properties.members?.type).toBe('array');
    expect(typeof parameters.properties.members?.description).toBe('string');
    expect(parameters.properties.members?.items?.required).toEqual(['roleId']);
    expect(parameters.properties.members?.items?.properties?.lifecycle?.enum).toEqual(['', 'resident', 'task']);
  });

  it('update：name/description 部分更新；roleIds 出现即全量替换且保持新顺序（空数组=清空成员）', async () => {
    const architect = seedRole('Architect');
    const dev = seedRole('Dev');
    const tester = seedRole('Tester');
    const team = seedTeam('评审组', [architect.id, dev.id]);

    const renamed = (await toolOf('teamagents_team').execute(
      { action: 'update', id: team.id, name: '前端评审组', description: '前端' },
      exec,
    )) as { team: TeamView };
    expect(renamed.team).toMatchObject({ name: '前端评审组', description: '前端', memberCount: 2 });
    expect(renamed.team.members.map((member) => member.id)).toEqual([architect.id, dev.id]);

    const reordered = (await toolOf('teamagents_team').execute({ action: 'update', id: team.id, roleIds: [tester.id, architect.id] }, exec)) as {
      team: TeamView;
    };
    expect(reordered.team.members.map((member) => member.id)).toEqual([tester.id, architect.id]);
    expect(getTeam(db, team.id)?.roles.map((entry) => entry.roleId)).toEqual([tester.id, architect.id]);

    const cleared = (await toolOf('teamagents_team').execute({ action: 'update', id: team.id, roleIds: [] }, exec)) as { team: TeamView };
    expect(cleared.team).toMatchObject({ memberCount: 0, members: [] });
  });

  it('delete：无 confirm 拒绝且未删除；confirm:true 删除分组（角色库不受影响）', async () => {
    const dev = seedRole('Dev');
    const team = seedTeam('评审组', [dev.id]);
    await expectToolError(toolOf('teamagents_team').execute({ action: 'delete', id: team.id }, exec), 'confirm: true', '没有删除任何东西');
    expect(getTeam(db, team.id)).toBeDefined();

    const result = (await toolOf('teamagents_team').execute({ action: 'delete', id: team.id, confirm: true }, exec)) as {
      ok: boolean;
      deleted: boolean;
      team: { id: string; name: string };
    };
    expect(result).toEqual({ ok: true, deleted: true, team: { id: team.id, name: '评审组' } });
    expect(getTeam(db, team.id)).toBeUndefined();
    expect(getRole(db, dev.id)).toBeDefined();
  });
});

describe('返回信息补强（D28：teams 映射 / changed / delete 身份回执）', () => {
  it('role.list 带 teams：角色在多个分组时按预分组创建顺序列出；不在任何分组=空数组', async () => {
    const dev = seedRole('Dev');
    const solo = seedRole('Solo');
    seedTeam('前端组', [dev.id]);
    seedTeam('评审组', [dev.id, solo.id]);

    const list = (await toolOf('teamagents_role').execute({ action: 'list' }, exec)) as { roles: RoleView[] };
    const viewOf = (id: string): RoleView => list.roles.find((role) => role.id === id)!;
    expect(viewOf(dev.id).teams).toEqual(['前端组', '评审组']);
    expect(viewOf(solo.id).teams).toEqual(['评审组']);
  });

  it('role.create / role.update 回执带 teams（新建=空数组；update 后立刻能看到所在分组）', async () => {
    const created = (await toolOf('teamagents_role').execute({ action: 'create', name: 'Dev' }, exec)) as { role: RoleView };
    expect(created.role.teams).toEqual([]);
    seedTeam('评审组', [created.role.id]);

    const updated = (await toolOf('teamagents_role').execute(
      { action: 'update', id: created.role.id, description: '写代码' },
      exec,
    )) as { role: RoleView };
    expect(updated.role.teams).toEqual(['评审组']);
  });

  it('role.list 的 teams 映射单次查询：不随角色数增长（不做 N+1）', async () => {
    const roleIds: string[] = [];
    for (let index = 0; index < 8; index += 1) roleIds.push(seedRole(`Dev${index}`).id);
    seedTeam('大组', roleIds);

    const counted = countTeamMemberQueries(db);
    const mounted = mount({ openDb: () => counted.db, gen });
    try {
      const tool = mounted.tools.find((entry) => entry.name === 'teamagents_role')!;
      const list = (await tool.execute({ action: 'list' }, exec)) as { roles: RoleView[] };
      expect(list.roles).toHaveLength(8);
      for (const role of list.roles) expect(role.teams).toEqual(['大组']);
      // 8 个角色的 teams 映射仍然只有 1 次 team_members 查询
      expect(counted.count()).toBe(1);
    } finally {
      mounted.dispose();
    }
  });

  it('role.update 的 changed：单字段、多字段、无实际改动（空补丁）三种情形', async () => {
    const dev = seedRole('Dev', { description: '写代码', prompt: '你是开发。', color: 'red', sort: 3, enabled: true });

    const single = (await toolOf('teamagents_role').execute(
      { action: 'update', id: dev.id, description: '写更好的代码' },
      exec,
    )) as { changed: string[] };
    expect(single.changed).toEqual(['description']);

    const multiple = (await toolOf('teamagents_role').execute(
      { action: 'update', id: dev.id, name: 'Developer', provider: 'p2', model: 'm2', enabled: false },
      exec,
    )) as { changed: string[] };
    expect(multiple.changed).toEqual(['name', 'provider', 'model', 'enabled']);

    const noop = (await toolOf('teamagents_role').execute(
      { action: 'update', id: dev.id, name: 'Developer', provider: 'p2', model: 'm2', enabled: false },
      exec,
    )) as { changed: string[] };
    expect(noop.changed).toEqual([]);

    const empty = (await toolOf('teamagents_role').execute({ action: 'update', id: dev.id }, exec)) as { changed: string[] };
    expect(empty.changed).toEqual([]);
  });

  it('team.update 的 changed：单字段、roleIds 全量替换/重排、无实际改动', async () => {
    const dev = seedRole('Dev');
    const tester = seedRole('Tester');
    const team = seedTeam('评审组', [dev.id, tester.id]);

    const single = (await toolOf('teamagents_team').execute(
      { action: 'update', id: team.id, description: '前端' },
      exec,
    )) as { changed: string[] };
    expect(single.changed).toEqual(['description']);

    const reordered = (await toolOf('teamagents_team').execute(
      { action: 'update', id: team.id, name: '前端组', roleIds: [tester.id, dev.id] },
      exec,
    )) as { changed: string[] };
    expect(reordered.changed).toEqual(['name', 'roleIds']);

    const noop = (await toolOf('teamagents_team').execute(
      { action: 'update', id: team.id, name: '前端组', roleIds: [tester.id, dev.id] },
      exec,
    )) as { changed: string[] };
    expect(noop.changed).toEqual([]);

    const empty = (await toolOf('teamagents_team').execute({ action: 'update', id: team.id }, exec)) as { changed: string[] };
    expect(empty.changed).toEqual([]);
  });
});

describe('校验错误矩阵（复用 validation.ts，三段式 + 当前库状态）', () => {
  it('未知 action / 缺失 action → 400 类三段式，hint 说明各动作必填什么', async () => {
    for (const args of [{}, { action: 'remove' }, { action: 42 }]) {
      const error = await expectToolError(toolOf('teamagents_role').execute(args, exec), '未知 action', 'list', 'create');
      expect(errorLines(error)).toHaveLength(3);
    }
  });

  it('update / delete / duplicate 缺 id → 三段式（hint 提示先 action:list，name 不是 id）', async () => {
    for (const action of ['update', 'delete', 'duplicate']) {
      await expectToolError(toolOf('teamagents_role').execute({ action, name: 'Dev' }, exec), '必须传 id', 'action:list');
      await expectToolError(toolOf('teamagents_team').execute({ action }, exec), '必须传 id', 'action:list');
    }
  });

  it('create 缺 name → 透传校验层 summary/hint + state 段列出现有角色/分组（名字+id）', async () => {
    const architect = seedRole('Architect');
    const team = seedTeam('评审组', [architect.id]);
    const error = await expectToolError(toolOf('teamagents_role').execute({ action: 'create' }, exec), '缺少角色名');
    const state = errorLines(error).at(-1)!;
    expect(state).toContain('Architect');
    expect(state).toContain(architect.id);
    expect(state).toContain('评审组');
    expect(state).toContain(team.id);
    await expectToolError(toolOf('teamagents_team').execute({ action: 'create', roleIds: [] }, exec), '缺少分组名');
  });

  it('角色名含空白 / 重名（NOCASE）/ 非法 color → 三段式', async () => {
    seedRole('Dev');
    await expectToolError(toolOf('teamagents_role').execute({ action: 'create', name: 'Bad Name' }, exec), '空白');
    await expectToolError(toolOf('teamagents_role').execute({ action: 'create', name: 'dev' }, exec), '重名');
    await expectToolError(toolOf('teamagents_role').execute({ action: 'create', name: 'Pink', color: 'pink' }, exec), '不在允许列表');
    // 非法 color 的 state 段给出可用 token（校验层 hint 的 allowlist）
    const error = await expectToolError(toolOf('teamagents_role').execute({ action: 'create', name: 'Pink2', color: 'pink' }, exec));
    expect(error.message).toContain('blue');
  });

  it('roleIds 重复 / 含无效 id → 三段式（无效 id 的 state 段列出可用角色）', async () => {
    const architect = seedRole('Architect');
    await expectToolError(toolOf('teamagents_team').execute({ action: 'create', name: '组', roleIds: [architect.id, architect.id] }, exec), '重复');
    const error = await expectToolError(
      toolOf('teamagents_team').execute({ action: 'create', name: '组', roleIds: [architect.id, 'role-nope'] }, exec),
      '不存在',
    );
    const state = errorLines(error).at(-1)!;
    expect(state).toContain('Architect');
    expect(state).toContain(architect.id);
  });
});

describe('id 不存在', () => {
  it('role update/delete 与 team update/delete → 三段式（hint 先 action:list），不改库', async () => {
    const before = { roles: listRoles(db).length, teams: listTeams(db).length };
    for (const action of ['update', 'delete']) {
      const roleError = await expectToolError(
        toolOf('teamagents_role').execute({ action, id: 'role-nope', ...(action === 'delete' ? { confirm: true } : {}) }, exec),
        '未找到角色',
        'action:list',
      );
      expect(errorLines(roleError)).toHaveLength(3);
      await expectToolError(
        toolOf('teamagents_team').execute({ action, id: 'team-nope', ...(action === 'delete' ? { confirm: true } : {}) }, exec),
        '未找到预分组',
        'action:list',
      );
    }
    expect(listRoles(db)).toHaveLength(before.roles);
    expect(listTeams(db)).toHaveLength(before.teams);
  });
});

describe('库故障（D26：工具仍注册，调用时三段式）', () => {
  it('openDb 抛错 → role/team 的 list 都返回三段式（含 teamagents.db 权限/占用提示），不是裸异常', async () => {
    const broken = mount({
      openDb: () => {
        throw new Error('disk on fire');
      },
      gen: makeIdGen(),
    });
    try {
      for (const name of ['teamagents_role', 'teamagents_team']) {
        const tool = broken.tools.find((entry) => entry.name === name)!;
        const error = await expectToolError(tool.execute({ action: 'list' }, exec), '数据库暂不可用', 'teamagents.db', 'disk on fire');
        expect(errorLines(error)).toHaveLength(3);
      }
    } finally {
      broken.dispose();
    }
  });

  it('openDb 抛带 cause 的包装错误（host.ts 的 DatabaseUnavailableError 形态）→ state 段用原始错误', async () => {
    const broken = mount({
      openDb: () => {
        throw Object.assign(new Error('数据库不可用'), { cause: Object.assign(new Error('打开失败'), { code: 'SQLITE_CANTOPEN' }) });
      },
      gen: makeIdGen(),
    });
    try {
      const error = await expectToolError(broken.tools[0]!.execute({ action: 'list' }, exec), '打开失败');
      expect(errorLines(error)).toHaveLength(3);
    } finally {
      broken.dispose();
    }
  });
});
