// 活性对账工具守门（M14 / D63，设计 §24.4 / §24.9 / §24.11）：teamagents_reconcile 的
// 注册形状、when 可见性、三态计数结果（ok=true 有纠正 / ok=true 零改动 / ok=false
// unavailable 零写入，M6 裁决）、三段式错误与幂等。真行为直测：内存 node:sqlite + 真实
// 迁移/房间/流水线数据层；subagents 给假件（不真拉 Agent）。
import { describe, expect, it } from 'vitest';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { createRole, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
import { enableRoom } from '../../plugins/teamagents/src/rooms.js';
import { createPipeline, updateRoomTask } from '../../plugins/teamagents/src/pipeline-tasks.js';
import {
  type SubagentActivationLike,
  type SubagentPromptRequestLike,
  type SubagentStartSpec,
  type SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';
import { registerLeadTools, type LeadToolsDeps } from '../../plugins/teamagents/src/tools.js';

interface RegisteredTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  output?: { schema?: Record<string, unknown> };
  execute: (args: unknown, exec: unknown) => Promise<unknown>;
  when: (context: { agent?: { id?: unknown } }) => boolean;
}

type DescendantRow =
  | { kind: 'child'; id: string; activity: 'running' | 'inactive' }
  | { kind: 'diagnostic'; id: string; reason: 'corrupt' | 'unsupported' | 'unavailable' };

interface FakeOptions {
  withList?: boolean;
  descendants?: readonly DescendantRow[];
  listError?: unknown;
}

interface FakeSubagents extends SubagentsService {
  starts: SubagentStartSpec[];
  prompts: SubagentPromptRequestLike[];
  listCalls: Array<{ rootSessionId: string; signal: AbortSignal | undefined }>;
  /** P0 回归闸门（修复轮 3）：listDescendants 是依赖 this 的对象方法，裸调用会 TypeError。 */
  state: { descendants: readonly DescendantRow[]; listError: unknown };
}

function fakeSubagents(options: FakeOptions = {}): FakeSubagents {
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    listCalls: [],
    state: { descendants: options.descendants ?? [], listError: options.listError },
    async startActivation(spec: SubagentStartSpec): Promise<SubagentActivationLike> {
      fake.starts.push(spec);
      return { childId: `child-new-${fake.starts.length}`, name: spec.name ?? `child-new-${fake.starts.length}` };
    },
    async prompt(request: SubagentPromptRequestLike): Promise<{ messageId?: unknown }> {
      fake.prompts.push(request);
      return { messageId: `msg-${fake.prompts.length}` };
    },
  };
  if (options.withList !== false) {
    // function 而非 arrow：this 绑定 fake，状态只经 this.state 读（解构裸调用 → TypeError → 用例红）
    fake.listDescendants = async function (this: FakeSubagents, rootSessionId: string, signal?: AbortSignal): Promise<readonly unknown[]> {
      const state = this.state;
      this.listCalls.push({ rootSessionId, signal });
      if (state.listError !== undefined) throw state.listError;
      return state.descendants;
    };
  }
  return fake;
}

function openMemoryDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

function makeGen(): IdGen {
  let n = 0;
  let tick = 0;
  return {
    roleId: () => `role-t${(n += 1)}`,
    teamId: () => `team-t${(n += 1)}`,
    now: () => `2026-12-03T00:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

const ROOM_ID = 'session-reconcile';
const STRANGER = 'session-stranger';

const EXEC = { agent: { id: ROOM_ID }, signal: new AbortController().signal };

interface Harness {
  db: NodeSqliteDb;
  gen: IdGen;
  fake: FakeSubagents;
  tools: RegisteredTool[];
  roles: { dev: string; architect: string };
  dispose: () => void;
}

async function setup(options: FakeOptions = {}): Promise<Harness> {
  const db = openMemoryDb();
  const gen = makeGen();
  const dev = createRole(db, { name: 'Dev', description: '写代码', lifecycle: 'task' }, gen);
  const architect = createRole(db, { name: 'Architect', description: '把关方案', lifecycle: 'resident' }, gen);
  await enableRoom(
    db,
    { sessionId: ROOM_ID, roleIds: [dev.id, architect.id] },
    { sessionCheck: async () => ({ exists: true, blank: true }), gen },
  );
  const fake = fakeSubagents(options);
  const tools: RegisteredTool[] = [];
  const ctx = {
    tools: {
      register(
        definition: Omit<RegisteredTool, 'when'>,
        registration: { when: RegisteredTool['when'] },
      ): () => void {
        tools.push({ ...definition, when: registration.when });
        return () => {};
      },
    },
  };
  const deps: LeadToolsDeps = {
    openDb: () => db,
    gen: makeGen(),
    subagents: fake,
    requestId: () => 'req-1',
  };
  const dispose = registerLeadTools(ctx as never, deps);
  return { db, gen, fake, tools, roles: { dev: dev.id, architect: architect.id }, dispose };
}

function toolOf(harness: Harness, name: string): RegisteredTool {
  const tool = harness.tools.find((entry) => entry.name === name);
  if (tool === undefined) throw new Error(`工具 ${name} 未注册`);
  return tool;
}

function setMember(db: NodeSqliteDb, roleId: string, childSessionId: string, memberStatus: string): void {
  db.prepare(
    'UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = ?, dispatch_count = 1, joined_at = ? WHERE room_id = ? AND role_id = ?',
  ).run(childSessionId, 'member-child', memberStatus, '2026-12-03T00:00:00.0001Z', ROOM_ID, roleId);
}

function systemContents(db: NodeSqliteDb): string[] {
  return (
    db.prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq ASC").all(ROOM_ID) as Array<{
      content: string;
    }>
  ).map((row) => row.content);
}

function seedRunningStage(db: NodeSqliteDb, gen: IdGen, stageChild: string): void {
  createPipeline(db, {
    roomId: ROOM_ID,
    definition: {
      stages: [
        { id: 'dev', role: 'Dev', kind: 'work' },
        { id: 'review', role: 'Architect', kind: 'gate', failTo: 'dev' },
      ],
      autoAdvance: true,
      maxAttempts: 3,
    },
    tasks: [{ title: '实现登录接口', detail: '' }],
    gen: { taskId: () => 'task-1', now: () => gen.now() },
  });
  updateRoomTask(db, {
    roomId: ROOM_ID,
    taskId: 'task-1',
    patch: { stageStatus: 'running', stageChild, attempts: 1 },
    now: gen.now(),
  });
}

/** 工具执行错误断言：抛错且 message 是三段式关键词 */
async function expectToolError(promise: Promise<unknown>, ...phrases: string[]): Promise<Error> {
  const error = await promise.then(
    () => new Error('应当抛错'),
    (e: unknown) => e as Error,
  );
  expect(error.message).not.toBe('应当抛错');
  for (const phrase of phrases) expect(error.message).toContain(phrase);
  return error;
}

interface ReconcileToolResult {
  ok: boolean;
  status: 'ok' | 'unavailable';
  correctedMembers: number;
  correctedStages: number;
  unavailable: boolean;
  notice: string;
}

async function reconcile(harness: Harness): Promise<ReconcileToolResult> {
  return (await toolOf(harness, 'teamagents_reconcile').execute({}, EXEC)) as ReconcileToolResult;
}

describe('teamagents_reconcile：注册形状与 when 可见性（D63 / §24.9）', () => {
  it('注册为房间 Lead 工具（无必填参数），when = isRoomLead；输出 schema 三态计数齐备', async () => {
    const h = await setup();
    const tool = toolOf(h, 'teamagents_reconcile');
    expect(tool.description).toContain('用法');
    expect(tool.parameters).toMatchObject({ type: 'object', properties: {}, additionalProperties: false });
    expect((tool.parameters as { required?: unknown }).required).toBeUndefined();
    expect(tool.when({ agent: { id: ROOM_ID } })).toBe(true);
    expect(tool.when({ agent: { id: STRANGER } })).toBe(false);
    expect(tool.when({ agent: undefined })).toBe(false);
    const schema = tool.output?.schema as { properties?: Record<string, unknown>; required?: string[] };
    expect(schema.required).toEqual(['ok', 'status', 'correctedMembers', 'correctedStages', 'unavailable', 'notice']);
    expect(Object.keys(schema.properties ?? {}).sort()).toEqual([
      'correctedMembers',
      'correctedStages',
      'notice',
      'ok',
      'status',
      'unavailable',
    ]);
    h.dispose();
    h.db.close();
  });

  it('库不可用时 when 降级不可见（安全侧，不抛错）', async () => {
    const broken: LeadToolsDeps = {
      openDb: () => {
        throw new Error('db down');
      },
      gen: makeGen(),
      subagents: fakeSubagents(),
      requestId: () => 'req-1',
    };
    const tools: RegisteredTool[] = [];
    const ctx = {
      tools: {
        register(definition: Omit<RegisteredTool, 'when'>, registration: { when: RegisteredTool['when'] }) {
          tools.push({ ...definition, when: registration.when });
          return () => {};
        },
      },
    };
    registerLeadTools(ctx as never, broken);
    expect(tools.find((tool) => tool.name === 'teamagents_reconcile')?.when({ agent: { id: ROOM_ID } })).toBe(false);
  });
});

describe('teamagents_reconcile：三态计数结果（§24.4）', () => {
  it('ok + 有纠正：成员按结束处理 + 阶段暂停的计数回显与结论文案', async () => {
    const h = await setup({
      descendants: [
        { kind: 'child', id: 'child-arch', activity: 'inactive' },
        { kind: 'child', id: 'child-pipe', activity: 'inactive' },
      ],
    });
    setMember(h.db, h.roles.architect, 'child-arch', 'running');
    seedRunningStage(h.db, h.gen, 'child-pipe');

    const result = await reconcile(h);

    expect(Object.keys(result).sort()).toEqual([
      'correctedMembers',
      'correctedStages',
      'notice',
      'ok',
      'status',
      'unavailable',
    ]);
    expect(result).toMatchObject({ ok: true, status: 'ok', correctedMembers: 1, correctedStages: 1, unavailable: false });
    expect(result.notice).toContain('Architect');
    expect(result.notice).toContain('按结束处理');
    expect(result.notice).toContain('流水线阶段');
    // 返回的每个键都是可 JSON 化的原语（宿主 schema 严格校验）
    for (const value of Object.values(result)) {
      expect(['string', 'number', 'boolean']).toContain(typeof value);
    }
    h.dispose();
    h.db.close();
  });

  it('ok + 零改动：没有卡住的成员/阶段时如实回报且不写入', async () => {
    const h = await setup({ descendants: [] });
    const before = systemContents(h.db);

    const result = await reconcile(h);

    expect(result).toMatchObject({ ok: true, status: 'ok', correctedMembers: 0, correctedStages: 0, unavailable: false });
    expect(result.notice).toContain('没有发现');
    expect(systemContents(h.db)).toEqual(before);
    h.dispose();
    h.db.close();
  });

  it('unavailable（服务缺失）→ ok=false 零写入 + 一句为什么 + 仍按旧状态', async () => {
    const h = await setup({ withList: false });
    setMember(h.db, h.roles.architect, 'child-arch', 'running');
    const before = systemContents(h.db);

    const result = await reconcile(h);

    // M6 裁决：ok = (status === 'ok')——对账未跑通时 ok:false，unavailable 作为显式标志保留
    expect(result).toMatchObject({ ok: false, status: 'unavailable', correctedMembers: 0, correctedStages: 0, unavailable: true });
    expect(result.notice).toContain('对账暂不可用');
    expect(result.notice).toContain('listDescendants');
    expect(result.notice).toContain('保持原样');
    const row = h.db
      .prepare('SELECT member_status FROM room_members WHERE room_id = ? AND role_id = ?')
      .get(ROOM_ID, h.roles.architect) as { member_status: string };
    expect(row.member_status).toBe('running');
    expect(systemContents(h.db)).toEqual(before);
    h.dispose();
    h.db.close();
  });

  it('列举抛错 → 不抛错但 ok=false，如实回报不可用', async () => {
    const h = await setup({ listError: new Error('catalog boom') });

    const result = await reconcile(h);

    expect(result).toMatchObject({ ok: false, status: 'unavailable', unavailable: true });
    expect(result.notice).toContain('catalog boom');
    h.dispose();
    h.db.close();
  });

  it('幂等：连续两次对账，第二次零纠正且不重复播报', async () => {
    const h = await setup({ descendants: [{ kind: 'child', id: 'child-arch', activity: 'inactive' }] });
    setMember(h.db, h.roles.architect, 'child-arch', 'running');

    const first = await reconcile(h);
    const afterFirst = systemContents(h.db);
    const second = await reconcile(h);

    expect(first.correctedMembers).toBe(1);
    expect(second.correctedMembers).toBe(0);
    expect(systemContents(h.db)).toEqual(afterFirst);
    h.dispose();
    h.db.close();
  });
});

describe('teamagents_reconcile：三段式错误（调用者 / 库）', () => {
  it('非房间 Lead 会话 → 三段式「未开启」；无身份 → 三段式「无法识别调用者会话」', async () => {
    const h = await setup();
    await expectToolError(toolOf(h, 'teamagents_reconcile').execute({}, { agent: { id: STRANGER } }), '未开启', 'enable');
    await expectToolError(toolOf(h, 'teamagents_reconcile').execute({}, {}), '无法识别调用者会话');
    h.dispose();
    h.db.close();
  });

  it('库不可用 → 数据库三段式（不落泛化错误）', async () => {
    const tools: RegisteredTool[] = [];
    const ctx = {
      tools: {
        register(definition: Omit<RegisteredTool, 'when'>, registration: { when: RegisteredTool['when'] }) {
          tools.push({ ...definition, when: registration.when });
          return () => {};
        },
      },
    };
    const deps: LeadToolsDeps = {
      openDb: () => {
        throw Object.assign(new Error('open failed'), { cause: new Error('cannot open') });
      },
      gen: makeGen(),
      subagents: fakeSubagents(),
      requestId: () => 'req-1',
    };
    registerLeadTools(ctx as never, deps);
    await expectToolError(
      tools.find((tool) => tool.name === 'teamagents_reconcile')!.execute({}, EXEC),
      'TeamAgents 数据库暂不可用',
      '稍后重试',
    );
  });
});
