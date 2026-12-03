// M14-2 审查补测（修复轮 2）：**工具输出 schema 一致性**守门。
//
// 为什么重要：安装版 DSH 在工具执行成功后会 `validateJsonSchemaValue(tool.output.schema, value)`
// （`createSuccessResult`），任何多余键（`additionalProperties:false`）或必填键缺失/类型不符都会
// 变成 `ToolOutputError` —— 整个工具调用失败，不是降级。M14 给 `teamagents_pipeline_status`
// 加了 `taskCount`/`taskLimit`/`tasks[].degraded`/`degradedReason`/`degradedHint` 等新键，
// schema 与返回值的「键集合 / required / 类型」必须逐字段对齐，否则上线即炸。
//
// 本文件对真跑一次的工具输出做**递归 schema 校验**（object properties/additionalProperties/
// required、array items、enum、oneOf、基础类型），覆盖：
// - `teamagents_pipeline_status`：正常态 + 有 degraded 任务态（optional 键出现时也不越界）；
// - `teamagents_reconcile`（M14-1）：服务缺失时的 unavailable 结果也必须是合法输出；
// - `teamagents_team`（M16 / D71）：写回执带 `prompt` 全文、list 默认只给 `hasPrompt`、
//   list+includePrompt 带全文——三个分支都要过同一份严格校验（`prompt` 可选 / `hasPrompt` required）。
//
// 真行为直测：内存 node:sqlite + 真迁移 + 真实房间/流水线数据层；subagents 给假件（不真拉 Agent）。
import { describe, expect, it } from 'vitest';
import { registerConfigTools, type ConfigToolsDeps } from '../../plugins/teamagents/src/config-tools.js';
import { createRole, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
import type {
  SubagentActivationLike,
  SubagentStartSpec,
  SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';
import { getActiveRoomTask, updateRoomTask } from '../../plugins/teamagents/src/pipeline-tasks.js';
import { enableRoom } from '../../plugins/teamagents/src/rooms.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { registerLeadTools, type LeadToolsDeps } from '../../plugins/teamagents/src/tools.js';

// ———————————————— 迷你 JSON Schema 校验器（只覆盖本插件工具 schema 用到的子集） ————————————————

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 返回违规描述列表；空数组 = 与 schema 完全一致 */
function schemaProblems(schema: unknown, value: unknown, path: string): string[] {
  if (!isObject(schema)) return [];
  const problems: string[] = [];

  // oneOf：至少一个分支完全匹配；全不匹配时额外报「最接近分支」的具体违规，
  // 便于定位「缺的是哪个 required 键」（M14-3 修复轮 2：oneOf 根也要 required 缺失即红）
  if (Array.isArray(schema.oneOf)) {
    const branches = schema.oneOf.map((branch) => schemaProblems(branch, value, path));
    if (!branches.some((entry) => entry.length === 0)) {
      const closest = branches.reduce((best, entry) => (entry.length < best.length ? entry : best));
      problems.push(...closest);
      problems.push(`${path}: 不匹配任何 oneOf 分支（实际 ${JSON.stringify(value)}）`);
    }
    return problems;
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((entry) => entry === value)) {
    problems.push(`${path}: 不在 enum ${JSON.stringify(schema.enum)} 内（实际 ${JSON.stringify(value)}）`);
  }

  const type = schema.type;
  if (typeof type === 'string') {
    const actualOk =
      type === 'object'
        ? isObject(value)
        : type === 'array'
          ? Array.isArray(value)
          : type === 'string'
            ? typeof value === 'string'
            : type === 'integer'
              ? typeof value === 'number' && Number.isSafeInteger(value)
              : type === 'number'
                ? typeof value === 'number' && Number.isFinite(value)
                : type === 'boolean'
                  ? typeof value === 'boolean'
                  : type === 'null'
                    ? value === null
                    : true;
    if (!actualOk) {
      problems.push(`${path}: 类型应为 ${type}（实际 ${value === null ? 'null' : typeof value}）`);
      return problems;
    }
  }

  if (Array.isArray(schema.items)) {
    // 本插件不用 tuple schema；防御性忽略
  } else if (isObject(schema.items) && Array.isArray(value)) {
    value.forEach((entry, index) => problems.push(...schemaProblems(schema.items, entry, `${path}[${index}]`)));
  }

  if (isObject(schema.properties) && isObject(value)) {
    const properties = schema.properties;
    const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
    for (const key of required) {
      if (!(key in value)) problems.push(`${path}: 缺少 required 键 ${key}`);
    }
    for (const [key, entry] of Object.entries(value)) {
      if (!(key in properties)) {
        if (schema.additionalProperties === false) problems.push(`${path}: 出现 schema 未声明的键 ${key}（additionalProperties:false）`);
        continue;
      }
      problems.push(...schemaProblems(properties[key], entry, `${path}.${key}`));
    }
  }

  return problems;
}

/**
 * oneOf 根：返回唯一匹配的分支（无匹配/非 oneOf → undefined）。M14-3 修复轮 2 起
 * `teamagents_pipeline_status` 的 output 是 oneOf（未声明 = 只有 enabled；已声明 = 完整形状），
 * 显式键集/required 断言要落在实际匹配的分支上。
 */
function matchedOneOfBranch(schema: JsonObject, value: unknown): JsonObject | undefined {
  if (!Array.isArray(schema.oneOf)) return undefined;
  const branches = schema.oneOf.filter((branch): branch is JsonObject => isObject(branch));
  const matched = branches.filter((branch) => schemaProblems(branch, value, 'branch').length === 0);
  return matched.length === 1 ? matched[0] : undefined;
}

function expectConformsToOutputSchema(tool: RegisteredTool, value: unknown): void {
  const schema = tool.output?.schema;
  expect(schema, `${tool.name} 缺 output.schema`).toBeDefined();
  const root = schema as JsonObject;
  // 递归校验（含 oneOf 唯一匹配与分支内 required/additionalProperties）；失败信息带上全部违规，
  // 让「多键/缺 required」都能被逐字定位（显式断言在下一段做，键名更直观）
  const problems = schemaProblems(root, value, tool.name);
  expect(problems, `${tool.name} 输出与 output.schema 不一致：${problems.join('；')}`).toEqual([]);
  // 顶层键集合 / required 显式断言（与递归校验互补，失败信息更直观）：oneOf 根取唯一匹配分支
  const branch = matchedOneOfBranch(root, value) ?? root;
  const properties = branch.properties as JsonObject;
  const required = (branch.required as string[] | undefined) ?? [];
  expect(isObject(value)).toBe(true);
  const actualKeys = Object.keys(value as JsonObject);
  for (const key of actualKeys) {
    expect(Object.keys(properties), `${tool.name} 返回了 schema 未声明的键 ${key}`).toContain(key);
  }
  for (const key of required) {
    expect(actualKeys, `${tool.name} 缺少 required 键 ${key}`).toContain(key);
  }
}

// ———————————————— 宿主假件与最小装配 ————————————————

interface RegisteredTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  output?: { schema: Record<string, unknown> };
  execute: (args: unknown, exec: unknown) => Promise<unknown>;
  when: (context: { agent?: { id?: unknown } }) => boolean;
}

interface FakeSubagents extends SubagentsService {
  starts: SubagentStartSpec[];
}

function fakeSubagents(): FakeSubagents {
  let n = 0;
  const starts: SubagentStartSpec[] = [];
  return {
    starts,
    async startActivation(spec: SubagentStartSpec): Promise<SubagentActivationLike> {
      starts.push(spec);
      n += 1;
      return { childId: `child-${n}`, name: spec.name ?? `child-${n}`, messageId: `m-${n}` };
    },
    async prompt(): Promise<{ messageId?: unknown }> {
      return { messageId: 'mp-1' };
    },
    interrupt(): void {},
  };
}

function makeGen(): IdGen & { tick(): string } {
  let n = 0;
  return {
    roleId: () => `role-${++n}`,
    teamId: () => `team-${++n}`,
    now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, n++)).toISOString(),
    tick: () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++n)).toISOString(),
  };
}

function mountTools(deps: LeadToolsDeps): { tools: RegisteredTool[]; dispose: () => void } {
  const tools: RegisteredTool[] = [];
  const ctx = {
    tools: {
      register(definition: Omit<RegisteredTool, 'when'>, options: { when: RegisteredTool['when'] }) {
        tools.push({ ...definition, when: options.when });
        return () => {};
      },
    },
  };
  const dispose = registerLeadTools(ctx as never, deps);
  return { tools, dispose };
}

/** 配置工具（M7 / M16）挂载：`teamagents_team` 的 output.schema 守门需要它 */
function mountConfigTools(deps: ConfigToolsDeps): RegisteredTool[] {
  const tools: RegisteredTool[] = [];
  const ctx = {
    tools: {
      register(definition: Omit<RegisteredTool, 'when'>, options: { when: RegisteredTool['when'] }) {
        tools.push({ ...definition, when: options.when });
        return () => {};
      },
    },
  };
  registerConfigTools(ctx as never, deps);
  return tools;
}

const ROOM = 'session-lead';
const EXEC = { agent: { id: ROOM, marker: 'live-lead' }, signal: new AbortController().signal };

interface Harness {
  db: NodeSqliteDb;
  gen: ReturnType<typeof makeGen>;
  tools: RegisteredTool[];
  dispose: () => void;
}

async function setup(): Promise<Harness> {
  const db = new NodeSqliteDb(':memory:');
  migrateSchema(db);
  const gen = makeGen();
  const dev = createRole(db, { name: 'Dev', description: '写代码', lifecycle: 'task' }, gen);
  const reviewer = createRole(db, { name: 'Reviewer', description: '审查实现', lifecycle: 'task' }, gen);
  const publisher = createRole(db, { name: 'Publisher', description: '推送部署', lifecycle: 'resident' }, gen);
  await enableRoom(
    db,
    { sessionId: ROOM, roleIds: [dev.id, reviewer.id, publisher.id] },
    { sessionCheck: async () => ({ exists: true, blank: true }), gen },
  );
  let req = 0;
  const deps: LeadToolsDeps = {
    openDb: () => db,
    gen,
    subagents: fakeSubagents(),
    requestId: () => `req-${++req}`,
    leadAgentOf: (sessionId: string) => (sessionId === ROOM ? { id: sessionId } : undefined),
  };
  const mounted = mountTools(deps);
  return { db, gen, tools: mounted.tools, dispose: mounted.dispose };
}

function toolOf(h: Harness, name: string): RegisteredTool {
  const tool = h.tools.find((entry) => entry.name === name);
  if (tool === undefined) throw new Error(`工具 ${name} 未注册`);
  return tool;
}

/** 声明流水线（首阶段会派发给假 subagents，不真拉 Agent） */
async function createPipeline(h: Harness): Promise<unknown> {
  return toolOf(h, 'teamagents_pipeline_create').execute(
    {
      stages: [
        { id: 'dev', role: 'Dev', kind: 'work' },
        { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
        { id: 'push', role: 'Publisher', kind: 'work' },
      ],
      tasks: [{ title: '实现登录接口', detail: '验收：登录成功' }, { title: '实现登出' }],
    },
    EXEC,
  );
}

// ———————————————— 用例 ————————————————

describe('工具输出与 output.schema 一致（宿主严格校验的守门）', () => {
  it('teamagents_pipeline_status 正常态：全部返回键在 schema properties 内、required 齐全、类型合法', async () => {
    const h = await setup();
    try {
      const tool = toolOf(h, 'teamagents_pipeline_status');
      await createPipeline(h);
      const value = await tool.execute({}, EXEC);
      expectConformsToOutputSchema(tool, value);
      // 新增键必须真的出现（否则 required/additionalProperties 守门会「空转」）
      const payload = value as Record<string, unknown>;
      expect(payload.taskCount).toBe(2);
      expect(payload.taskLimit).toBe(200);
      expect('degradedHint' in payload).toBe(false);
      const tasks = payload.tasks as Array<Record<string, unknown>>;
      expect(typeof tasks[0]!.degraded).toBe('boolean');
    } finally {
      h.dispose();
    }
  });

  it('teamagents_pipeline_status 有 degraded 任务：optional 键（degradedReason/degradedHint）出现时也不越界', async () => {
    const h = await setup();
    try {
      const tool = toolOf(h, 'teamagents_pipeline_status');
      await createPipeline(h);
      const active = getActiveRoomTask(h.db, ROOM);
      if (active === undefined) throw new Error('没有 active 任务');
      // 模拟「有结论摘要但档案落盘失败」：handoff 有值 + handoff_path NULL
      updateRoomTask(h.db, { roomId: ROOM, taskId: active.taskId, patch: { handoff: '结论摘要', handoffPath: null }, now: h.gen.tick() });

      const value = (await tool.execute({}, EXEC)) as Record<string, unknown>;
      expectConformsToOutputSchema(tool, value);
      const tasks = value.tasks as Array<Record<string, unknown>>;
      expect(tasks[0]!.degraded).toBe(true);
      expect(tasks[0]!.degradedReason).toBe('handoff-archive-failed');
      expect(typeof value.degradedHint).toBe('string');
    } finally {
      h.dispose();
    }
  });

  it('未声明流水线：`{enabled:false}` 单键也符合 schema（additionalProperties:false 不误伤）', async () => {
    const h = await setup();
    try {
      const tool = toolOf(h, 'teamagents_pipeline_status');
      const value = await tool.execute({}, EXEC);
      expect(value).toEqual({ enabled: false });
      expectConformsToOutputSchema(tool, value);
    } finally {
      h.dispose();
    }
  });

  it('teamagents_reconcile（M14-1）：服务缺失时的 unavailable 结果也符合 schema', async () => {
    const h = await setup();
    try {
      const tool = toolOf(h, 'teamagents_reconcile');
      const value = await tool.execute({}, EXEC);
      expectConformsToOutputSchema(tool, value);
      // 假 subagents 没有 listDescendants → 对账 unavailable、零写入（只读结果，不改台账）
      const payload = value as Record<string, unknown>;
      expect(payload.unavailable).toBe(true);
    } finally {
      h.dispose();
    }
  });

  it('teamagents_dispatch（M14-3）：writeScopeNotice 出现/缺省的两种结果都符合 schema', async () => {
    const h = await setup();
    try {
      const dispatchTool = toolOf(h, 'teamagents_dispatch');
      await dispatchTool.execute({ role: 'Dev', task: '实现', writeScopes: ['src'] }, EXEC);
      const withNotice = (await dispatchTool.execute(
        { role: 'Reviewer', task: '审查', writeScopes: ['src/a.ts'] },
        EXEC,
      )) as Record<string, unknown>;
      expectConformsToOutputSchema(dispatchTool, withNotice);
      expect(typeof withNotice.writeScopeNotice).toBe('string');

      // 未声明写域 → 不带 optional 键，也必须是合法输出（required 里没有它）
      const plain = (await dispatchTool.execute({ role: 'Publisher', task: '发布' }, EXEC)) as Record<string, unknown>;
      expectConformsToOutputSchema(dispatchTool, plain);
      expect('writeScopeNotice' in plain).toBe(false);
    } finally {
      h.dispose();
    }
  });

  it('teamagents_roster（M14-3）：running 成员的 writeScopes 出现时也符合 schema', async () => {
    const h = await setup();
    try {
      await toolOf(h, 'teamagents_dispatch').execute({ role: 'Dev', task: '实现', writeScopes: ['src'] }, EXEC);
      const rosterTool = toolOf(h, 'teamagents_roster');
      const value = await rosterTool.execute({}, EXEC);
      expectConformsToOutputSchema(rosterTool, value);
      const roster = (value as { roster: Array<Record<string, unknown>> }).roster;
      expect(roster.find((entry) => entry.name === 'Dev')?.writeScopes).toEqual(['src']);
    } finally {
      h.dispose();
    }
  });

  it('teamagents_team（M16 / D71）：写回执 / list 默认（hasPrompt）/ list+includePrompt（全文）三分支都符合 schema', async () => {
    const h = await setup();
    try {
      const configTools = mountConfigTools({ openDb: () => h.db, gen: h.gen });
      const tool = configTools.find((entry) => entry.name === 'teamagents_team');
      if (tool === undefined) throw new Error('teamagents_team 未注册');
      const exec = { agent: { id: 'plain-config-session' } }; // 非房间成员：配置工具可见且可执行（D26）

      // 分支 A：create 写回执——恒带 prompt 全文（单条，无膨胀风险）
      const created = (await tool.execute({ action: 'create', name: '有约定组', prompt: '团队约定\n第二行' }, exec)) as Record<
        string,
        unknown
      >;
      expectConformsToOutputSchema(tool, created);
      expect((created.team as Record<string, unknown>).prompt).toBe('团队约定\n第二行');
      await tool.execute({ action: 'create', name: '空约定组' }, exec);

      // 分支 B：list 默认——只有 hasPrompt（required），prompt 键必须缺席（可选键）
      const plain = (await tool.execute({ action: 'list' }, exec)) as Record<string, unknown>;
      expectConformsToOutputSchema(tool, plain);
      const plainTeams = plain.teams as Array<Record<string, unknown>>;
      for (const entry of plainTeams) {
        expect('prompt' in entry).toBe(false);
        expect(typeof entry.hasPrompt).toBe('boolean');
      }

      // 分支 C：list+includePrompt:true——prompt 全文出现，仍是合法输出
      const full = (await tool.execute({ action: 'list', includePrompt: true }, exec)) as Record<string, unknown>;
      expectConformsToOutputSchema(tool, full);
      const fullTeams = full.teams as Array<Record<string, unknown>>;
      expect(fullTeams.map((entry) => entry.prompt)).toEqual(['团队约定\n第二行', '']);
    } finally {
      h.dispose();
    }
  });

  it('负向对照：校验器真会拦——多一个未声明键、少一个 required 键都必须报违规', async () => {
    const h = await setup();
    try {
      const tool = toolOf(h, 'teamagents_pipeline_status');
      await createPipeline(h);
      const value = (await tool.execute({}, EXEC)) as Record<string, unknown>;
      const schema = tool.output!.schema;
      // 基线：合法结果通过（证明前面用例不是空转）
      expect(schemaProblems(schema, value, 'pipeline_status')).toEqual([]);

      // ① 多一个 schema 未声明的键（additionalProperties:false 面）：校验器必须点名该键
      const withExtra = { ...value, unexpectedKey: true };
      const extraProblems = schemaProblems(schema, withExtra, 'pipeline_status');
      expect(extraProblems.some((problem) => problem.includes('unexpectedKey'))).toBe(true);
      expect(() => expectConformsToOutputSchema(tool, withExtra)).toThrow(/unexpectedKey/);

      // ② 少一个 required 键（oneOf：未声明分支 required=['enabled']）：必须报「缺少 required 键 enabled」
      const missingRequired: Record<string, unknown> = { ...value };
      delete missingRequired.enabled;
      const missingProblems = schemaProblems(schema, missingRequired, 'pipeline_status');
      expect(missingProblems.some((problem) => problem.includes('缺少 required 键 enabled'))).toBe(true);
      expect(() => expectConformsToOutputSchema(tool, missingRequired)).toThrow(/缺少 required 键 enabled/);

      // ③ 类型不符同样拦（degraded 是 boolean）：脏值必须报类型违规
      const payloadTasks = value.tasks as Array<Record<string, unknown>>;
      const wrongTyped = { ...value, tasks: [{ ...payloadTasks[0]!, degraded: 'yes' }] };
      expect(schemaProblems(schema, wrongTyped, 'pipeline_status').some((problem) => problem.includes('类型应为 boolean'))).toBe(true);

      // ④ M14-3 修复轮 2：恒存在字段进 required 后，「已声明」分支缺 taskCount / taskLimit /
      // tasks[].degraded 都必须被点名（递归校验器 + 显式断言两层都红）
      for (const key of ['taskCount', 'taskLimit']) {
        const missingCount: Record<string, unknown> = { ...value };
        delete missingCount[key];
        const problemsOf = schemaProblems(schema, missingCount, 'pipeline_status');
        expect(problemsOf.some((problem) => problem.includes(`缺少 required 键 ${key}`)), key).toBe(true);
        expect(() => expectConformsToOutputSchema(tool, missingCount), key).toThrow(new RegExp(key));
      }
      const taskWithoutDegraded = { ...payloadTasks[0] } as Record<string, unknown>;
      delete taskWithoutDegraded.degraded;
      const missingDegraded = { ...value, tasks: [taskWithoutDegraded] };
      const degradedProblems = schemaProblems(schema, missingDegraded, 'pipeline_status');
      expect(degradedProblems.some((problem) => problem.includes('缺少 required 键 degraded'))).toBe(true);
      expect(() => expectConformsToOutputSchema(tool, missingDegraded)).toThrow(/degraded/);
    } finally {
      h.dispose();
    }
  });
});
