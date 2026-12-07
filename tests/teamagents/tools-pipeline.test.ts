// M12 / T3 工具层守门：teamagents_pipeline_create / _status / _control 与 Lead 章程流水线段。
// 真行为直测（不 mock theater）：内存 node:sqlite + 真实迁移 + 真实房间/流水线数据层；
// subagents 给假件（不真拉 Agent）——契约逐字段对齐 pipeline-api-contract.md §1/§2/§6。
import { describe, expect, it } from 'vitest';
import { createRole, createTeam, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
import type {
  SubagentActivationLike,
  SubagentPromptRequestLike,
  SubagentStartSpec,
  SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';
import {
  getActiveRoomTask,
  getRoomTask,
  listRoomTasks,
  loadPipeline,
  setPipelineStatus,
  updateRoomTask,
  type RoomTask,
} from '../../plugins/teamagents/src/pipeline-tasks.js';
import { enableRoom, loadLeadRoom } from '../../plugins/teamagents/src/rooms.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { registerLeadTools, type LeadToolsDeps } from '../../plugins/teamagents/src/tools.js';
import { renderLeadCharter } from '../../plugins/teamagents/src/charter.js';

interface RegisteredTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  output?: { schema?: Record<string, unknown> };
  execute: (args: unknown, exec: unknown) => Promise<unknown>;
  when: (context: { agent?: { id?: unknown } }) => boolean;
}

interface FakeSubagents extends SubagentsService {
  starts: SubagentStartSpec[];
  prompts: SubagentPromptRequestLike[];
  interrupts: Array<{ targetSessionId: string; authority: unknown }>;
}

function fakeSubagents(options: { interruptError?: Error; startError?: Error } = {}): FakeSubagents {
  let n = 0;
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    interrupts: [],
    async startActivation(spec: SubagentStartSpec): Promise<SubagentActivationLike> {
      if (options.startError !== undefined) throw options.startError;
      fake.starts.push(spec);
      n += 1;
      return { childId: `child-${n}`, name: spec.name ?? `child-${n}`, messageId: `m-${n}` };
    },
    async prompt(request: SubagentPromptRequestLike): Promise<{ messageId?: unknown }> {
      fake.prompts.push(request);
      return { messageId: `mp-${fake.prompts.length}` };
    },
    interrupt(targetSessionId: string, authority: { kind: 'user' }): void {
      // P0 回归闸门（修复轮 3）：只经 this 访问记录——宿主 subagents.interrupt 实现读
      // this.manager，依赖方法调用绑定 this；实现若解构裸调用，这里 TypeError 使用例红。
      this.interrupts.push({ targetSessionId, authority });
      if (options.interruptError !== undefined) throw options.interruptError;
    },
  };
  return fake;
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

interface Harness {
  db: NodeSqliteDb;
  gen: ReturnType<typeof makeGen>;
  subagents: FakeSubagents;
  tools: RegisteredTool[];
  refreshCalls: string[];
  roleIds: Record<string, string>;
  dispose: () => void;
}

const ROOM = 'session-lead';

async function setup(options: { interrupt?: boolean; interruptError?: Error; startError?: Error; leadOnline?: boolean } = {}): Promise<Harness> {
  const db = new NodeSqliteDb(':memory:');
  migrateSchema(db);
  const gen = makeGen();
  // M24 / D80：角色库不再有 lifecycle——单任务只是预分组里的会话策略，enable 时固化进房间快照。
  const dev = createRole(db, { name: 'Dev', description: '写代码' }, gen);
  const reviewer = createRole(db, { name: 'Reviewer', description: '审查实现' }, gen);
  const publisher = createRole(db, { name: 'Publisher', description: '推送部署' }, gen);
  const architect = createRole(db, { name: 'Architect', description: '把关方案' }, gen);
  const team = createTeam(
    db,
    {
      name: '流水线工具组',
      members: [
        { roleId: dev.id, lifecycle: 'task' },
        { roleId: reviewer.id, lifecycle: 'task' },
        { roleId: publisher.id, lifecycle: 'resident' },
        { roleId: architect.id, lifecycle: 'resident' },
      ],
    },
    gen,
  );
  await enableRoom(
    db,
    { sessionId: ROOM, teamId: team.id },
    { sessionCheck: async () => ({ exists: true, blank: true }), gen },
  );
  const subagents = fakeSubagents({ interruptError: options.interruptError, startError: options.startError });
  if (options.interrupt === false) delete (subagents as { interrupt?: unknown }).interrupt;
  const refreshCalls: string[] = [];
  let req = 0;
  const deps: LeadToolsDeps = {
    openDb: () => db,
    gen,
    subagents,
    requestId: () => `req-${++req}`,
    leadAgentOf: (sessionId: string) => (options.leadOnline === false ? undefined : sessionId === ROOM ? { id: sessionId } : undefined),
    refreshCharter: (sessionId: string) => refreshCalls.push(sessionId),
  };
  const mounted = mountTools(deps);
  return { db, gen, subagents, tools: mounted.tools, refreshCalls, roleIds: { Dev: dev.id, Reviewer: reviewer.id, Publisher: publisher.id, Architect: architect.id }, dispose: mounted.dispose };
}

function toolOf(h: Harness, name: string): RegisteredTool {
  const tool = h.tools.find((entry) => entry.name === name);
  if (tool === undefined) throw new Error(`工具 ${name} 未注册`);
  return tool;
}

const EXEC = { agent: { id: ROOM, marker: 'live-lead' }, signal: new AbortController().signal };

/** 工具错误断言：抛错且 message 是三段式（summary/hint/state 三行） */
async function expectToolError(promise: Promise<unknown>, ...phrases: string[]): Promise<Error> {
  const error = await promise.then(
    () => new Error('应当抛错'),
    (e: unknown) => e as Error,
  );
  expect(error.message).not.toBe('应当抛错');
  expect(error.message.split('\n')).toHaveLength(3);
  for (const phrase of phrases) expect(error.message).toContain(phrase);
  return error;
}

function baseArgs(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    stages: [
      { id: 'dev', role: 'Dev', kind: 'work' },
      { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
      { id: 'push', role: 'Publisher', kind: 'work' },
    ],
    tasks: [{ title: '实现登录接口', detail: '验收：登录成功 + 密码错误提示' }, { title: '实现登出' }],
    ...overrides,
  };
}

async function createPipeline(h: Harness, overrides: Record<string, unknown> = {}): Promise<any> {
  return toolOf(h, 'teamagents_pipeline_create').execute(baseArgs(overrides), EXEC);
}

async function control(h: Harness, body: Record<string, unknown>): Promise<any> {
  return toolOf(h, 'teamagents_pipeline_control').execute(body, EXEC);
}

function activeTask(h: Harness): RoomTask {
  const task = getActiveRoomTask(h.db, ROOM);
  if (task === undefined) throw new Error('没有 active 任务');
  return task;
}

function patchTask(h: Harness, patch: Parameters<typeof updateRoomTask>[0]['patch']): void {
  const task = activeTask(h);
  updateRoomTask(h.db, { roomId: ROOM, taskId: task.taskId, patch, now: h.gen.tick() });
}

function memberRow(h: Harness, name: string): { child_session_id: string | null; member_status: string; dispatch_count: number } {
  return h.db
    .prepare('SELECT child_session_id, member_status, dispatch_count FROM room_members WHERE room_id = ? AND role_id = ?')
    .get(ROOM, h.roleIds[name]!) as { child_session_id: string | null; member_status: string; dispatch_count: number };
}

/** 把 active 任务挪到常驻阶段 push，并按给定状态铺成员行（模拟 sticky 阶段的 idle/error/在跑） */
function seedStickyStage(h: Harness, status: 'idle' | 'error' | 'running'): void {
  const task = activeTask(h);
  const stageStatus = status === 'running' ? 'running' : status === 'error' ? 'error' : 'pending';
  updateRoomTask(h.db, {
    roomId: ROOM,
    taskId: task.taskId,
    patch: { stage: 'push', stageStatus, stageChild: status === 'running' ? 'child-old' : null },
    now: h.gen.tick(),
  });
  h.db
    .prepare("UPDATE room_members SET child_session_id = 'child-old', child_name = 'publisher', member_status = ?, dispatch_count = 1 WHERE room_id = ? AND role_id = ?")
    .run(status, ROOM, h.roleIds.Publisher);
}

function systemContents(h: Harness, kind = 'system'): string[] {
  return (
    h.db.prepare('SELECT content FROM room_messages WHERE room_id = ? AND kind = ? ORDER BY seq ASC').all(ROOM, kind) as Array<{ content: string }>
  ).map((row) => row.content);
}

describe('流水线工具注册与 when 可见性（M12 / D54）', () => {
  it('注册四件流水线工具；when = isRoomLead（Lead 可见，陌生会话/无身份不可见）', async () => {
    const h = await setup();
    for (const name of ['teamagents_pipeline_create', 'teamagents_pipeline_status', 'teamagents_pipeline_control', 'teamagents_reset_team']) {
      const tool = toolOf(h, name);
      expect(tool.description).toContain('用法');
      expect((tool.parameters as { type?: string }).type).toBe('object');
      expect(tool.when({ agent: { id: ROOM } })).toBe(true);
      expect(tool.when({ agent: { id: 'session-stranger' } })).toBe(false);
      expect(tool.when({ agent: undefined })).toBe(false);
    }
    h.dispose();
  });

  it('库不可用时 when 降级不可见（安全侧）', async () => {
    const deps: LeadToolsDeps = {
      openDb: () => {
        throw new Error('db down');
      },
      gen: makeGen(),
      subagents: fakeSubagents(),
      requestId: () => 'req',
    };
    const mounted = mountTools(deps);
    const pipelines = mounted.tools.filter((tool) => tool.name.startsWith('teamagents_pipeline_') || tool.name === 'teamagents_reset_team');
    expect(pipelines).toHaveLength(4);
    expect(pipelines.every((tool) => tool.when({ agent: { id: ROOM } }) === false)).toBe(true);
    mounted.dispose();
  });
});

describe('teamagents_pipeline_create', () => {
  it('成功：建定义 + 任务队列 + 首阶段在调用内派发（parent = exec.agent）；回执形状契约', async () => {
    const h = await setup();
    const result = (await createPipeline(h)) as { ok: boolean; stages: number; tasks: number; pipelineStatus: string; activeTask: Record<string, unknown> };
    expect(Object.keys(result).sort()).toEqual(['activeTask', 'ok', 'pipelineStatus', 'stages', 'tasks']);
    expect(result.ok).toBe(true);
    expect(result.stages).toBe(3);
    expect(result.tasks).toBe(2);
    expect(result.pipelineStatus).toBe('running');
    expect(result.activeTask).toMatchObject({ seq: 1, title: '实现登录接口', stage: 'dev', stageStatus: 'running', status: 'active' });
    expect(typeof result.activeTask.taskId).toBe('string');

    // 首阶段派发：parent 就是调用者 live Lead（不是 leadAgentOf 的兜底）
    expect(h.subagents.starts).toHaveLength(1);
    expect(h.subagents.starts[0]!.parent).toBe(EXEC.agent);
    expect(h.subagents.starts[0]!.label).toBe('写代码'); // 成员描述作为子代理 label（deliverToMember 口径）
    const tasks = listRoomTasks(h.db, ROOM);
    expect(tasks).toHaveLength(2);
    expect(tasks[0]!).toMatchObject({ seq: 1, status: 'active', stage: 'dev', stageStatus: 'running', attempts: 1 });
    expect(tasks[0]!.stageChild).toBe('child-1');
    expect(tasks[1]!).toMatchObject({ seq: 2, status: 'queued' });
    // create 后重挂 Lead 章程（流水线段按新定义渲染）
    expect(h.refreshCalls).toEqual([ROOM]);
    h.dispose();
  });

  it('quiet 派发：pipeline 派发不落「已入群」（D55），只落「阶段开始」播报', async () => {
    const h = await setup();
    await createPipeline(h);
    const contents = systemContents(h);
    expect(contents.some((content) => content.includes('已入群'))).toBe(false);
    expect(contents.some((content) => content.includes('dev 阶段开始'))).toBe(true);
    h.dispose();
  });

  it('已声明流水线的房间再次 create → 三段式（提示先 teardown）', async () => {
    const h = await setup();
    await createPipeline(h);
    await expectToolError(createPipeline(h), '已声明开发流水线', 'teardown');
    h.dispose();
  });

  it('校验矩阵：全部三段式且不落流水线（T1 readPipelineCreateInput）', async () => {
    const h = await setup();
    const cases: Array<[string, Record<string, unknown>]> = [
      ['缺 stages', { tasks: [{ title: 'a' }] }],
      ['缺 tasks', { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }] }],
      ['stages 非数组', { stages: 'dev', tasks: [{ title: 'a' }] }],
      ['stages 空', { stages: [], tasks: [{ title: 'a' }] }],
      ['stages 超过 6 段', { stages: Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, role: 'Dev', kind: i === 0 ? 'work' : 'gate' })), tasks: [{ title: 'a' }] }],
      ['阶段 id 非法', { stages: [{ id: 'Dev-1', role: 'Dev', kind: 'work' }], tasks: [{ title: 'a' }] }],
      ['阶段 id 重复', { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }, { id: 'dev', role: 'Reviewer', kind: 'gate' }], tasks: [{ title: 'a' }] }],
      ['角色不在名册', { stages: [{ id: 'dev', role: 'Nobody', kind: 'work' }], tasks: [{ title: 'a' }] }],
      ['首段不是 work', { stages: [{ id: 'review', role: 'Reviewer', kind: 'gate' }], tasks: [{ title: 'a' }] }],
      ['failTo 未声明', { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }, { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'nope' }], tasks: [{ title: 'a' }] }],
      ['failTo 指向 gate', { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }, { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'review' }], tasks: [{ title: 'a' }] }],
      ['tasks 空', { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], tasks: [] }],
      ['tasks 超过 50', { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], tasks: Array.from({ length: 51 }, () => ({ title: 'a' })) }],
      ['title 空', { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], tasks: [{ title: '  ' }] }],
      ['title 超长', { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], tasks: [{ title: 'x'.repeat(81) }] }],
      ['detail 超长', { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], tasks: [{ title: 'a', detail: 'x'.repeat(4001) }] }],
      ['detail 超行', { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], tasks: [{ title: 'a', detail: 'x\n'.repeat(31) }] }],
      ['autoAdvance 非布尔', { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], tasks: [{ title: 'a' }], autoAdvance: 'yes' }],
      ['maxAttempts 越界', { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], tasks: [{ title: 'a' }], maxAttempts: 6 }],
      ['maxAttempts 非整数', { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], tasks: [{ title: 'a' }], maxAttempts: 1.5 }],
      ['请求体不是对象', {}],
    ];
    for (const [label, args] of cases) {
      const error = await expectToolError(toolOf(h, 'teamagents_pipeline_create').execute(args, EXEC), );
      expect(error.message, label).not.toContain('应当');
      // 三段式：最后一行是 state（不是第一段）
      expect(error.message.split('\n')[2]!.length, label).toBeGreaterThan(0);
    }
    expect(loadPipeline(h.db, ROOM)!.definition).toBeNull();
    expect(h.subagents.starts).toHaveLength(0);
    h.dispose();
  });

  it('manual 模式（autoAdvance=false）：首段不派发（等 advance），回执带诊断原因', async () => {
    const h = await setup();
    const result = (await createPipeline(h, { autoAdvance: false })) as { dispatched?: boolean; dispatchReason?: string };
    expect(result.dispatched).toBe(false);
    expect(result.dispatchReason).toBe('manual-mode');
    expect(h.subagents.starts).toHaveLength(0);
    expect(activeTask(h)).toMatchObject({ stage: 'dev', stageStatus: 'pending' });
    // Lead 用 advance 派发同一 dispatchStage（manual:true）
    const advanced = await control(h, { action: 'advance' });
    expect(advanced.ok).toBe(true);
    expect(h.subagents.starts).toHaveLength(1);
    expect(activeTask(h).stageStatus).toBe('running');
    h.dispose();
  });

  it('非房间会话 / 无身份 → 三段式拒绝', async () => {
    const h = await setup();
    await expectToolError(toolOf(h, 'teamagents_pipeline_create').execute(baseArgs(), { agent: { id: 'session-stranger' } }), '未开启');
    await expectToolError(toolOf(h, 'teamagents_pipeline_create').execute(baseArgs(), {}), '无法识别调用者会话');
    h.dispose();
  });
});

describe('teamagents_pipeline_status（契约 §6 逐字段）', () => {
  it('未声明流水线：只 `{enabled:false}`（不要多余键）', async () => {
    const h = await setup();
    const payload = await toolOf(h, 'teamagents_pipeline_status').execute({}, EXEC);
    expect(payload).toEqual({ enabled: false });
    h.dispose();
  });

  it('已声明：enabled/pipeline（fresh 由成员行派生 + failTo:null）/pipelineStatus/progress/tasks/activeHandoff', async () => {
    const h = await setup();
    await createPipeline(h);
    const payload = (await toolOf(h, 'teamagents_pipeline_status').execute({}, EXEC)) as any;
    // M14 / D64：状态视图新增 taskCount/taskLimit；无 degraded 任务不带 degradedHint（最小追加）
    expect(Object.keys(payload).sort()).toEqual([
      'activeHandoff',
      'enabled',
      'pipeline',
      'pipelineStatus',
      'progress',
      'taskCount',
      'taskLimit',
      'tasks',
    ]);
    expect(payload.taskCount).toBe(2);
    expect(payload.taskLimit).toBe(200);
    expect(payload.enabled).toBe(true);
    expect(payload.pipeline.autoAdvance).toBe(true);
    expect(payload.pipeline.maxAttempts).toBe(3);
    // M24 / D80：fresh 由成员行派生——create 已把 dev 拉起（running + child-1）→ sticky(false)；
    // review/push 还没被拉起（not_started + 无 child）→ 下一次派发会新开会话 = fresh(true)。
    expect(memberRow(h, 'Dev')).toMatchObject({ member_status: 'running', child_session_id: 'child-1' });
    expect(memberRow(h, 'Reviewer')).toMatchObject({ member_status: 'not_started', child_session_id: null });
    expect(memberRow(h, 'Publisher')).toMatchObject({ member_status: 'not_started', child_session_id: null });
    expect(payload.pipeline.stages.map((stage: any) => [stage.id, stage.fresh, stage.failTo])).toEqual([
      ['dev', false, null],
      ['review', true, 'dev'],
      ['push', true, null],
    ]);
    expect(payload.pipelineStatus).toBe('running');
    expect(payload.progress).toEqual({ total: 2, done: 0, activeSeq: 1 });
    expect(payload.tasks).toHaveLength(2);
    expect(Object.keys(payload.tasks[0]).sort()).toEqual([
      'artifactCount', 'attempts', 'degraded', 'handoffFirstLine', 'seq', 'stage', 'stageStatus', 'status', 'taskId', 'title',
    ]);
    expect(payload.tasks[0]).toMatchObject({
      seq: 1,
      title: '实现登录接口',
      stage: 'dev',
      stageStatus: 'running',
      attempts: 1,
      status: 'active',
      artifactCount: 0,
      handoffFirstLine: '',
    });
    expect(payload.tasks[1]).toMatchObject({ seq: 2, status: 'queued' });
    expect(payload.activeHandoff).toBe('');
    h.dispose();
  });

  it('handoff 首行截 80；产物计数 = artifacts 长度；activeHandoff ≤10 行', async () => {
    const h = await setup();
    await createPipeline(h);
    const longFirst = `review 阶段判定不通过：${'x'.repeat(120)}`;
    const handoff = `${longFirst}\n第2行\n第3行\n第4行\n第5行\n第6行\n第7行\n第8行\n第9行\n第10行\n第11行\n第12行`;
    patchTask(h, { handoff, artifacts: ['/tmp/a.md', '/tmp/b.md'] });
    const payload = (await toolOf(h, 'teamagents_pipeline_status').execute({}, EXEC)) as any;
    expect(payload.tasks[0].handoffFirstLine).toHaveLength(80);
    expect(payload.tasks[0].handoffFirstLine.startsWith('review 阶段判定不通过：')).toBe(true);
    expect(payload.tasks[0].artifactCount).toBe(2);
    const lines = payload.activeHandoff.split('\n');
    expect(lines).toHaveLength(10);
    expect(lines[0]).toBe(longFirst);
    h.dispose();
  });

  it('paused 状态如实返回；非房间会话 → 三段式拒绝（execute 二次校验调用者）', async () => {
    const h = await setup();
    await createPipeline(h);
    setPipelineStatus(h.db, ROOM, 'paused');
    const payload = (await toolOf(h, 'teamagents_pipeline_status').execute({}, EXEC)) as any;
    expect(payload.pipelineStatus).toBe('paused');
    await expectToolError(toolOf(h, 'teamagents_pipeline_status').execute({}, { agent: { id: 'session-stranger' } }), '未开启');
    h.dispose();
  });
});

describe('teamagents_pipeline_control：七动作矩阵', () => {
  it('pause：置 paused、不打断在跑阶段；pause 回执无 task 键', async () => {
    const h = await setup();
    await createPipeline(h);
    const result = (await control(h, { action: 'pause' })) as any;
    expect(Object.keys(result).sort()).toEqual(['action', 'ok', 'pipelineStatus']);
    expect(result).toMatchObject({ ok: true, action: 'pause', pipelineStatus: 'paused' });
    expect(activeTask(h).stageStatus).toBe('running'); // 在跑阶段不打断
    expect(h.subagents.interrupts).toHaveLength(0);
    h.dispose();
  });

  it('resume：置 running + kick 派发 pending 阶段', async () => {
    const h = await setup();
    await createPipeline(h);
    await control(h, { action: 'pause' });
    patchTask(h, { stageStatus: 'pending', stageChild: null });
    const result = (await control(h, { action: 'resume' })) as any;
    expect(result).toMatchObject({ action: 'resume', pipelineStatus: 'running' });
    expect(activeTask(h).stageStatus).toBe('running');
    expect(h.subagents.starts.length + h.subagents.prompts.length).toBe(2);
    h.dispose();
  });

  it('skip（在跑任务）：先 interrupt + 行 ended，任务 cancelled，队列继续下一条并派发', async () => {
    const h = await setup();
    await createPipeline(h);
    const target = activeTask(h);
    const result = (await control(h, { action: 'skip', taskId: target.taskId })) as any;
    expect(result.ok).toBe(true);
    expect(result.task).toEqual({ taskId: target.taskId, seq: 1, stage: 'dev', stageStatus: 'running', status: 'cancelled' });
    expect(h.subagents.interrupts).toEqual([{ targetSessionId: 'child-1', authority: { kind: 'user' } }]);
    expect(getRoomTask(h.db, ROOM, target.taskId)!.status).toBe('cancelled');
    expect(activeTask(h)).toMatchObject({ seq: 2, stage: 'dev', status: 'active' });
    // 下一条已派发（Dev 行 ended → 新子会话）
    expect(h.subagents.starts).toHaveLength(2);
    expect(result.pipelineStatus).toBe('running');
    h.dispose();
  });

  it('skip 即「本轮结束」（M24）：本轮用过的单任务成员收尾为 ended 并播报，常驻成员不动', async () => {
    const h = await setup();
    // 只有一条任务：skip 后没有下一条会被激活，能直接观察成员行（有多条时下一条会立刻派发覆盖行）
    await createPipeline(h, { tasks: [{ title: '唯一任务' }] });
    const target = activeTask(h);
    // 造本轮状态：Dev 已跑完一步（idle，有 child）、Reviewer 也 idle；Publisher 是常驻，保持 idle
    h.db
      .prepare("UPDATE room_members SET child_session_id = 'child-dev', member_status = 'idle', dispatch_count = 1 WHERE room_id = ? AND role_id = ?")
      .run(ROOM, h.roleIds.Dev);
    h.db
      .prepare("UPDATE room_members SET child_session_id = 'child-rev', member_status = 'idle', dispatch_count = 1 WHERE room_id = ? AND role_id = ?")
      .run(ROOM, h.roleIds.Reviewer);
    h.db
      .prepare("UPDATE room_members SET child_session_id = 'child-pub', member_status = 'idle', dispatch_count = 1 WHERE room_id = ? AND role_id = ?")
      .run(ROOM, h.roleIds.Publisher);

    await control(h, { action: 'skip', taskId: target.taskId });

    expect(memberRow(h, 'Dev')).toMatchObject({ member_status: 'ended', child_session_id: 'child-dev' });
    expect(memberRow(h, 'Reviewer')).toMatchObject({ member_status: 'ended', child_session_id: 'child-rev' });
    expect(memberRow(h, 'Publisher')).toMatchObject({ member_status: 'idle', child_session_id: 'child-pub' }); // 常驻不动
    const systemContents = (h.db
      .prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq ASC")
      .all(ROOM) as Array<{ content: string }>).map((row) => row.content);
    expect(systemContents).toContain('流水线 · 本轮任务结束：Dev、Reviewer 已退场（下一轮重新拉起）');
    h.dispose();
  });

  it('skip 排队中的任务（queued）**不**收尾本轮成员（本轮还在继续，M24 审查 N1）', async () => {
    const h = await setup();
    await createPipeline(h); // tasks[0] active（dev 在跑），tasks[1] queued
    const queued = h.db
      .prepare("SELECT task_id, seq FROM room_tasks WHERE room_id = ? AND status = 'queued' ORDER BY seq ASC LIMIT 1")
      .get(ROOM) as { task_id: string; seq: number };
    // 本轮里 Dev 已经跑完一步（idle 有 child）：跳一条排队任务不该把它清场
    h.db
      .prepare("UPDATE room_members SET child_session_id = 'child-dev', member_status = 'idle', dispatch_count = 1 WHERE room_id = ? AND role_id = ?")
      .run(ROOM, h.roleIds.Dev);

    const result = (await control(h, { action: 'skip', taskId: queued.task_id })) as any;

    expect(result.task).toMatchObject({ taskId: queued.task_id, status: 'cancelled' });
    expect(activeTask(h)).toMatchObject({ seq: 1, status: 'active' }); // 本轮任务仍是第 1 条
    expect(memberRow(h, 'Dev')).toMatchObject({ member_status: 'idle', child_session_id: 'child-dev' });
    const systemContents = (h.db
      .prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq ASC")
      .all(ROOM) as Array<{ content: string }>).map((row) => row.content);
    expect(systemContents.some((content) => content.includes('本轮任务结束'))).toBe(false);
    h.dispose();
  });

  it('skip（failed 任务）：failed→cancelled 并激活下一条', async () => {
    const h = await setup();
    await createPipeline(h);
    const target = activeTask(h);
    h.db.prepare("UPDATE room_tasks SET status = 'failed', stage_status = 'failed' WHERE room_id = ? AND task_id = ?").run(ROOM, target.taskId);
    const result = (await control(h, { action: 'skip', taskId: target.taskId })) as any;
    expect(result.task.status).toBe('cancelled');
    expect(activeTask(h).seq).toBe(2);
    h.dispose();
  });

  it('skip 前置：passed/cancelled → 三段式；未知 taskId → 三段式', async () => {
    const h = await setup();
    await createPipeline(h);
    const task = activeTask(h);
    h.db.prepare("UPDATE room_tasks SET status = 'passed', stage_status = 'passed' WHERE room_id = ? AND task_id = ?").run(ROOM, task.taskId);
    await expectToolError(control(h, { action: 'skip', taskId: task.taskId }), '已通过');
    await expectToolError(control(h, { action: 'skip', taskId: 'task-nope' }), '不存在');
    await expectToolError(control(h, { action: 'skip' }), '需要 taskId');
    h.dispose();
  });

  it('retry（error 族）：当前阶段回 pending 重派；attempts 不变；副作用置 running', async () => {
    const h = await setup();
    await createPipeline(h);
    patchTask(h, { stageStatus: 'error', stageChild: null });
    const before = activeTask(h);
    expect(before.attempts).toBe(1);
    const result = (await control(h, { action: 'retry', taskId: before.taskId })) as any;
    expect(result.task.status).toBe('active');
    expect(activeTask(h).attempts).toBe(1); // error 族 retry 不耗 attempts（D49）
    expect(activeTask(h).stageStatus).toBe('running');
    // 合成态里成员行仍是 running（单任务成员 running 复用同一会话）——重派没换会话
    expect(h.subagents.prompts).toHaveLength(1);
    h.dispose();
  });

  it('retry（aborted）：回 pending 重派并置 running', async () => {
    const h = await setup();
    await createPipeline(h);
    patchTask(h, { stageStatus: 'aborted', stageChild: null });
    const result = (await control(h, { action: 'retry', taskId: activeTask(h).taskId })) as any;
    expect(result.pipelineStatus).toBe('running');
    expect(activeTask(h).stageStatus).toBe('running');
    h.dispose();
  });

  it('retry（running 卡死，D53）：interrupt + markMemberEnded 后重派新会话', async () => {
    const h = await setup();
    await createPipeline(h);
    const result = (await control(h, { action: 'retry', taskId: activeTask(h).taskId })) as any;
    expect(result.ok).toBe(true);
    expect(h.subagents.interrupts).toHaveLength(1);
    expect(h.subagents.interrupts[0]!.targetSessionId).toBe('child-1');
    // 行置 ended 后重派走 startActivation（新会话），再落库回 running + 新 child
    expect(activeTask(h).stageChild).toBe('child-2');
    h.dispose();
  });

  it('retry（failed 任务）：reopen 回首 work 段、attempts=1、置 running + kick', async () => {
    const h = await setup();
    await createPipeline(h);
    const task = activeTask(h);
    h.db.prepare("UPDATE room_tasks SET status = 'failed', stage_status = 'failed', attempts = 3 WHERE room_id = ? AND task_id = ?").run(ROOM, task.taskId);
    const result = (await control(h, { action: 'retry', taskId: task.taskId })) as any;
    expect(result.task).toMatchObject({ seq: 1, status: 'active', stage: 'dev' });
    const after = getRoomTask(h.db, ROOM, task.taskId)!;
    expect(after.attempts).toBe(1);
    expect(after.stageStatus).toBe('running');
    expect(result.pipelineStatus).toBe('running');
    h.dispose();
  });

  it('retry 前置：queued/passed/cancelled → 三段式；paused 下 retry 仍置 running（副作用列）', async () => {
    const h = await setup();
    await createPipeline(h);
    const first = activeTask(h);
    const queued = listRoomTasks(h.db, ROOM).find((task) => task.status === 'queued')!;
    await expectToolError(control(h, { action: 'retry', taskId: queued.taskId }), '尚未开始');
    setPipelineStatus(h.db, ROOM, 'paused');
    patchTask(h, { stageStatus: 'error', stageChild: null });
    const result = (await control(h, { action: 'retry', taskId: first.taskId })) as any;
    expect(result.pipelineStatus).toBe('running');
    h.dispose();
  });

  it('rebuild（单任务成员阶段，M24 起不再 400）：interrupt 在跑 + 行 ended + 原阶段回 pending + kick 新会话', async () => {
    const h = await setup();
    await createPipeline(h); // dev 是单任务成员，首段已派发在跑：child-1
    expect(memberRow(h, 'Dev')).toMatchObject({ member_status: 'running', child_session_id: 'child-1' });
    const task = activeTask(h);
    const result = (await control(h, { action: 'rebuild', taskId: task.taskId })) as any;
    expect(result.ok).toBe(true);
    expect(result.task).toMatchObject({ stage: 'dev', status: 'active' });
    // 在跑的阶段先 interrupt（fire-and-return），行收口 ended 后重派 = 全新子会话
    expect(h.subagents.interrupts).toEqual([{ targetSessionId: 'child-1', authority: { kind: 'user' } }]);
    expect(activeTask(h)).toMatchObject({ stage: 'dev', stageStatus: 'running', stageChild: 'child-2' });
    expect(memberRow(h, 'Dev')).toMatchObject({ member_status: 'running', child_session_id: 'child-2', dispatch_count: 2 });
    expect(result.pipelineStatus).toBe('running');
    h.dispose();
  });

  it('rebuild（sticky 阶段在跑）：interrupt + 行 ended + 原阶段回 pending + kick 全新子会话', async () => {
    const h = await setup();
    await createPipeline(h);
    const task = activeTask(h);
    // 把任务挪到常驻（sticky）阶段 push 并模拟在跑
    updateRoomTask(h.db, { roomId: ROOM, taskId: task.taskId, patch: { stage: 'push', stageStatus: 'running', stageChild: 'child-old' }, now: h.gen.tick() });
    h.db.prepare("UPDATE room_members SET child_session_id = 'child-old', child_name = 'publisher', member_status = 'running', dispatch_count = 1 WHERE room_id = ? AND role_id = ?").run(ROOM, h.roleIds.Publisher);
    const startsBefore = h.subagents.starts.length;
    const result = (await control(h, { action: 'rebuild', taskId: task.taskId })) as any;
    expect(result.ok).toBe(true);
    expect(result.task).toMatchObject({ stage: 'push', status: 'active' });
    expect(h.subagents.interrupts).toEqual([{ targetSessionId: 'child-old', authority: { kind: 'user' } }]);
    expect(h.subagents.starts.length).toBe(startsBefore + 1); // 行 ended 后重派 = 全新子会话
    expect(activeTask(h).stage).toBe('push');
    expect(activeTask(h).stageStatus).toBe('running');
    expect(activeTask(h).stageChild).not.toBe('child-old');
    expect(result.pipelineStatus).toBe('running');
    h.dispose();
  });

  // ---- I1 回归：rebuild 在非在跑 sticky 阶段也必须真换新会话（审查修复轮） ----------------
  it('rebuild（sticky idle，manual）：非在跑也 markMemberEnded；advance 后走 startActivation 新会话（I1）', async () => {
    const h = await setup();
    await createPipeline(h, { autoAdvance: false });
    seedStickyStage(h, 'idle');
    expect(memberRow(h, 'Publisher')).toMatchObject({ member_status: 'idle', child_session_id: 'child-old' });
    const result = (await control(h, { action: 'rebuild', taskId: activeTask(h).taskId })) as any;
    expect(result.ok).toBe(true);
    // manual：kick no-op，能直接观察到「行被收口 ended」——这是 I1 的修复点
    expect(h.subagents.interrupts).toHaveLength(0);
    expect(memberRow(h, 'Publisher')).toMatchObject({ member_status: 'ended', child_session_id: 'child-old' });
    expect(h.subagents.starts).toHaveLength(0);
    // advance 派发：resident 行 ended → startActivation（新 childId），绝不复用旧会话
    await control(h, { action: 'advance' });
    expect(h.subagents.starts).toHaveLength(1);
    expect(activeTask(h).stageChild).toBe('child-1');
    expect(memberRow(h, 'Publisher').child_session_id).toBe('child-1');
    h.dispose();
  });

  it('rebuild（sticky error，auto）：非在跑也收口 ended → 重派 spawn 全新子会话（I1）', async () => {
    const h = await setup();
    await createPipeline(h);
    seedStickyStage(h, 'error');
    const startsBefore = h.subagents.starts.length;
    const result = (await control(h, { action: 'rebuild', taskId: activeTask(h).taskId })) as any;
    expect(result.ok).toBe(true);
    expect(h.subagents.interrupts).toHaveLength(0); // error 没有在跑执行，无需 interrupt
    expect(h.subagents.starts.length).toBe(startsBefore + 1); // 必须以新会话重派
    expect(activeTask(h).stageChild).not.toBe('child-old');
    expect(memberRow(h, 'Publisher').child_session_id).toBe(activeTask(h).stageChild);
    expect(memberRow(h, 'Publisher').member_status).toBe('running');
    h.dispose();
  });

  it('rebuild 非在跑但成员正 running 于另一 child（ad-hoc）→ 先 interrupt 再收口，避免幽灵 run（N1）', async () => {
    const h = await setup();
    await createPipeline(h); // auto：Dev 首段在跑，starts=1
    // 任务停在 pending（阶段未派发/已失败回 pending），但常驻 Publisher 正 running 于 ad-hoc child
    const task = activeTask(h);
    updateRoomTask(h.db, {
      roomId: ROOM,
      taskId: task.taskId,
      patch: { stage: 'push', stageStatus: 'pending', stageChild: null },
      now: h.gen.tick(),
    });
    h.db
      .prepare("UPDATE room_members SET child_session_id = 'child-adhoc', child_name = 'publisher', member_status = 'running', dispatch_count = 2 WHERE room_id = ? AND role_id = ?")
      .run(ROOM, h.roleIds.Publisher);
    const startsBefore = h.subagents.starts.length;
    const result = (await control(h, { action: 'rebuild', taskId: task.taskId })) as any;
    expect(result.ok).toBe(true);
    // 幽灵 run 被 interrupt 止住（不是只把行置 ended 留它在跑）
    expect(h.subagents.interrupts).toEqual([{ targetSessionId: 'child-adhoc', authority: { kind: 'user' } }]);
    // 成员行收口 ended 后重派走 startActivation 新会话
    expect(h.subagents.starts.length).toBe(startsBefore + 1);
    expect(activeTask(h).stageChild).not.toBe('child-adhoc');
    expect(memberRow(h, 'Publisher').member_status).toBe('running');
    h.dispose();
  });

  it('control 的 kick 透传调用方 parent（M1）：agents.get 不可用时 retry/resume 仍能派发', async () => {
    const h = await setup({ leadOnline: false });
    await createPipeline(h); // create 显式传 exec.agent，首段已派发
    const task = activeTask(h);
    expect(task.stageStatus).toBe('running');

    // retry（error 族）→ 置 running 后 kick；agents.get 拿不到 Lead，但工具传了 exec.agent → 仍派发
    patchTask(h, { stageStatus: 'error', stageChild: null });
    const retried = (await control(h, { action: 'retry', taskId: task.taskId })) as any;
    expect(retried.ok).toBe(true);
    expect(activeTask(h).stageStatus).toBe('running'); // 派发成功（不是停在 pending）
    expect(h.subagents.prompts.length + h.subagents.starts.length).toBeGreaterThan(1);

    // resume 同理：paused → 置 running + kick（parent 来自 exec.agent）
    await control(h, { action: 'pause' });
    patchTask(h, { stageStatus: 'pending', stageChild: null });
    const resumed = (await control(h, { action: 'resume' })) as any;
    expect(resumed).toMatchObject({ action: 'resume', pipelineStatus: 'running' });
    expect(activeTask(h).stageStatus).toBe('running');
    h.dispose();
  });

  it('rebuild 前置：queued 任务 → task-not-active；阶段定义缺失 / 名册无阶段角色 → 通用三段式', async () => {
    const h = await setup();
    await createPipeline(h);
    const queued = listRoomTasks(h.db, ROOM).find((task) => task.status === 'queued')!;
    await expectToolError(control(h, { action: 'rebuild', taskId: queued.taskId }), '只有进行中任务');

    // 阶段定义缺失（task.stage 指向定义里不存在的段）
    h.db
      .prepare('UPDATE rooms SET pipeline = ? WHERE id = ?')
      .run(JSON.stringify({ stages: [{ id: 'deploy', role: 'Publisher', kind: 'work' }], autoAdvance: true, maxAttempts: 3 }), ROOM);
    await expectToolError(control(h, { action: 'rebuild', taskId: activeTask(h).taskId }), '不在流水线定义里');

    // 名册里没有阶段角色（定义存在但角色名不在快照）
    h.db
      .prepare('UPDATE rooms SET pipeline = ? WHERE id = ?')
      .run(JSON.stringify({ stages: [{ id: 'dev', role: 'Ghost', kind: 'work' }], autoAdvance: true, maxAttempts: 3 }), ROOM);
    await expectToolError(control(h, { action: 'rebuild', taskId: activeTask(h).taskId }), '名册里没有阶段角色');
    h.dispose();
  });

  it('retry 边界：passed/cancelled 任务与 stage-already-passed → 三段式', async () => {
    const h = await setup();
    await createPipeline(h);
    const task = activeTask(h);
    const queued = listRoomTasks(h.db, ROOM).find((entry) => entry.status === 'queued')!;
    h.db.prepare("UPDATE room_tasks SET status = 'passed', stage_status = 'passed' WHERE room_id = ? AND task_id = ?").run(ROOM, queued.taskId);
    await expectToolError(control(h, { action: 'retry', taskId: queued.taskId }), '已通过');
    h.db.prepare("UPDATE room_tasks SET status = 'cancelled' WHERE room_id = ? AND task_id = ?").run(ROOM, queued.taskId);
    await expectToolError(control(h, { action: 'retry', taskId: queued.taskId }), '已取消');
    patchTask(h, { stageStatus: 'passed' });
    await expectToolError(control(h, { action: 'retry', taskId: task.taskId }), '阶段已通过');
    h.dispose();
  });

  it('resume 前置 paused：running 时调用 resume → 三段式（契约 §2 前置不满足）', async () => {
    const h = await setup();
    await createPipeline(h);
    const error = await expectToolError(control(h, { action: 'resume' }), '没有暂停');
    expect(error.message).toContain('advance');
    h.dispose();
  });

  it('interrupt 失败：retry/skip 在跑阶段 → 三段式且台账未改动（interrupt-failed）', async () => {
    const h = await setup({ interruptError: new Error('宿主中断通道炸了') });
    await createPipeline(h);
    const task = activeTask(h);
    await expectToolError(control(h, { action: 'retry', taskId: task.taskId }), '停止阶段', '宿主中断通道炸了');
    expect(activeTask(h)).toMatchObject({ stageStatus: 'running', stageChild: 'child-1' });
    await expectToolError(control(h, { action: 'skip', taskId: task.taskId }), '停止阶段');
    expect(getRoomTask(h.db, ROOM, task.taskId)!.status).toBe('active'); // skip 事务未开始
    h.dispose();
  });

  it('advance 派发失败如实回报 dispatched:false + dispatchReason（不再恒 ok 无信息）', async () => {
    const h = await setup({ startError: new Error('spawn 失败') });
    await createPipeline(h, { autoAdvance: false });
    const result = (await control(h, { action: 'advance' })) as any;
    expect(result.ok).toBe(true);
    expect(result.dispatched).toBe(false);
    expect(result.dispatchReason).toBe('dispatch-error');
    expect(result.pipelineStatus).toBe('paused'); // dispatchStage 失败收口：stage error + 暂停
    h.dispose();
  });

  it('advance：paused → 三段式（先 resume）；无 pending 阶段 → 三段式；manual 模式派发当前段且无 task 键', async () => {
    const h = await setup({});
    await createPipeline(h, { autoAdvance: false });
    await control(h, { action: 'pause' });
    await expectToolError(control(h, { action: 'advance' }), '已暂停', 'resume');
    h.dispose();

    const h2 = await setup();
    await createPipeline(h2);
    await expectToolError(control(h2, { action: 'advance' }), '没有待派发的阶段');
    h2.dispose();

    const h3 = await setup();
    await createPipeline(h3, { autoAdvance: false });
    const result = (await control(h3, { action: 'advance' })) as any;
    expect(Object.keys(result).sort()).toEqual(['action', 'ok', 'pipelineStatus']);
    expect(result).toMatchObject({ ok: true, action: 'advance', pipelineStatus: 'running' });
    expect(h3.subagents.starts).toHaveLength(1);
    h3.dispose();
  });

  it('advance paused 的检查顺序：先 paused 判断再 pending 判断', async () => {
    const h = await setup();
    await createPipeline(h);
    await control(h, { action: 'pause' });
    await expectToolError(control(h, { action: 'advance' }), '已暂停');
    h.dispose();
  });

  it('teardown：缺 confirm → 三段式；在跑阶段 → 三段式；成功后定义与任务行删除、GET 语义 enabled:false', async () => {
    const h = await setup();
    await createPipeline(h);
    await expectToolError(control(h, { action: 'teardown' }), 'confirm');
    await expectToolError(control(h, { action: 'teardown', confirm: true }), '正在执行');
    // 换成 manual 流水线：首段 pending，teardown 可执行
    h.dispose();

    const h2 = await setup();
    await createPipeline(h2, { autoAdvance: false });
    const result = (await control(h2, { action: 'teardown', confirm: true })) as any;
    expect(result).toMatchObject({ ok: true, action: 'teardown', pipelineStatus: 'running', removedTasks: 2 });
    expect(loadPipeline(h2.db, ROOM)!.definition).toBeNull();
    expect(listRoomTasks(h2.db, ROOM)).toHaveLength(0);
    expect(h2.refreshCalls).toEqual([ROOM, ROOM]); // create + teardown 各重挂一次章程
    h2.dispose();
  });

  it('动作/请求体校验：非法 action、非对象体、未声明流水线、非房间 → 三段式', async () => {
    const h = await setup();
    await expectToolError(control(h, { action: 'explode' }), 'action 不合法');
    await expectToolError(control(h, [] as unknown as Record<string, unknown>), 'JSON 对象');
    await expectToolError(control(h, { action: 'pause' }), '还没有声明开发流水线');
    await expectToolError(toolOf(h, 'teamagents_pipeline_control').execute({ action: 'pause' }, { agent: { id: 'session-stranger' } }), '未开启');
    h.dispose();
  });

  it('manual 模式（autoAdvance=false）：skip/retry/rebuild 置 running 但不自动派发（等 advance）', async () => {
    const h = await setup();
    await createPipeline(h, { autoAdvance: false });
    expect(h.subagents.starts).toHaveLength(0);
    const first = activeTask(h);

    // retry pending：只修台账，不派发
    const retried = (await control(h, { action: 'retry', taskId: first.taskId })) as any;
    expect(retried.ok).toBe(true);
    expect(retried.pipelineStatus).toBe('running');
    expect(h.subagents.starts).toHaveLength(0);

    // skip：激活下一条但也不派发
    const skipped = (await control(h, { action: 'skip', taskId: first.taskId })) as any;
    expect(skipped.task.status).toBe('cancelled');
    expect(activeTask(h).status).toBe('active');
    expect(activeTask(h).stageStatus).toBe('pending');
    expect(h.subagents.starts).toHaveLength(0);

    // rebuild sticky（先把 current 段挪到 resident 阶段 push 并 pending）
    const second = activeTask(h);
    updateRoomTask(h.db, { roomId: ROOM, taskId: second.taskId, patch: { stage: 'push', stageStatus: 'pending' }, now: h.gen.tick() });
    const rebuilt = (await control(h, { action: 'rebuild', taskId: second.taskId })) as any;
    expect(rebuilt.ok).toBe(true);
    expect(h.subagents.starts).toHaveLength(0);
    expect(activeTask(h).stageStatus).toBe('pending');

    // resume 在 manual 下也只恢复闸门（kick 内部 manual-mode no-op）
    await control(h, { action: 'pause' });
    await control(h, { action: 'resume' });
    expect(h.subagents.starts).toHaveLength(0);

    // advance 才真的派发
    await control(h, { action: 'advance' });
    expect(h.subagents.starts).toHaveLength(1);
    h.dispose();
  });
});

describe('流水线工具错误出口（M6）', () => {
  it('DB 不可用 → 可自愈的「数据库暂不可用」三段式，而非泛化「插件内部错误」（四工具）', async () => {
    const deps: LeadToolsDeps = {
      openDb: () => {
        throw new Error('database is locked');
      },
      gen: makeGen(),
      subagents: fakeSubagents(),
      requestId: () => 'req',
    };
    const mounted = mountTools(deps);
    const cases: Array<[string, unknown]> = [
      ['teamagents_pipeline_create', baseArgs()],
      ['teamagents_pipeline_control', { action: 'pause' }],
      ['teamagents_pipeline_status', {}],
      ['teamagents_reset_team', {}],
    ];
    for (const [name, args] of cases) {
      const tool = mounted.tools.find((entry) => entry.name === name)!;
      const error = await expectToolError(tool.execute(args, EXEC), '数据库暂不可用', '稍后重试');
      expect(error.message).not.toContain('插件内部错误');
    }
    mounted.dispose();
  });
});

describe('Lead 章程流水线段（M12 / §22.8 末条）', () => {
  it('未声明流水线：章程不渲染流水线段（既有文案零变化）', async () => {
    const h = await setup();
    const room = loadLeadRoom(h.db, ROOM)!;
    expect(room.pipeline).toBeNull();
    const text = renderLeadCharter(room, room.members);
    expect(text).not.toContain('已声明开发流水线');
    h.dispose();
  });

  it('已声明：渲染「N 阶段 / M 任务，自动推进 开/关」+ status/control/rebuild 指引', async () => {
    const h = await setup();
    await createPipeline(h);
    const room = loadLeadRoom(h.db, ROOM)!;
    expect(room.pipeline).toEqual({ stages: 3, tasks: 2, autoAdvance: true });
    const text = renderLeadCharter(room, room.members);
    expect(text).toContain('本房间已声明开发流水线（3 阶段 / 2 任务，自动推进 开）');
    expect(text).toContain('teamagents_pipeline_status');
    expect(text).toContain('teamagents_pipeline_control');
    expect(text).toContain('rebuild');
    h.dispose();
  });

  it('manual 流水线：自动推进 关；teardown 后章程摘要消失', async () => {
    const h = await setup();
    await createPipeline(h, { autoAdvance: false });
    expect(renderLeadCharter(loadLeadRoom(h.db, ROOM)!, loadLeadRoom(h.db, ROOM)!.members)).toContain('自动推进 关');
    await control(h, { action: 'teardown', confirm: true });
    expect(loadLeadRoom(h.db, ROOM)!.pipeline).toBeNull();
    h.dispose();
  });
});
