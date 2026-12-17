// 流程运行工具守门（M28-3 / v1.14，开发案 §6.2 + §13 `flow-tools.test.ts` 行）：
// `teamagents_flow_run` 的注册形状（when / schema）、四个 action 的成功回执（status / start /
// decide / stop + note）、以及 §6.2 错误码的三段式回执（room-not-enabled / not-flow-room /
// graph-invalid / run-active / run-idle / task-required / run-not-waiting / interrupt-unavailable /
// interrupt-failed；branch-unknown 不报错、只给 note）。
// 真行为直测：内存 node:sqlite + 真实迁移/分组/房间/流程引擎；subagents 给假件（不真拉 Agent）。
import { describe, expect, it } from 'vitest';
import {
  createRole,
  createTeam,
  migrateSchema,
  type FlowEdge,
  type FlowGraph,
  type FlowNode,
  type FlowNodeType,
  type IdGen,
} from '../../plugins/teamagents/src/db.js';
import {
  type SubagentActivationLike,
  type SubagentPromptRequestLike,
  type SubagentStartSpec,
  type SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';
import { onMemberSettled, readFlowState, type FlowDeps } from '../../plugins/teamagents/src/flow.js';
import { renderMemberCharter } from '../../plugins/teamagents/src/charter.js';
import { registerConfigTools } from '../../plugins/teamagents/src/config-tools.js';
import { enableRoom, loadLeadRoom } from '../../plugins/teamagents/src/rooms.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { registerLeadTools, type LeadToolsDeps } from '../../plugins/teamagents/src/tools.js';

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
  interrupts: string[];
  /** 活性对账的输入（M14：只认 kind:'child' + activity） */
  descendants: Array<{ kind: 'child'; id: string; activity: 'running' | 'inactive' }>;
}

/**
 * 假 subagents：`interrupt` 是可选成员（`undefined` = 宿主组合缺中断通道 → 工具的
 * `interrupt-unavailable` 预检）；`interruptThrows` = 通道同步抛错（→ `interrupt-failed`）。
 */
function fakeSubagents(options: { withInterrupt?: boolean; interruptThrows?: boolean } = {}): FakeSubagents {
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    interrupts: [],
    descendants: [],
    async startActivation(spec: SubagentStartSpec): Promise<SubagentActivationLike> {
      fake.starts.push(spec);
      return { childId: `child-dev-${fake.starts.length}`, name: spec.name ?? 'Dev' };
    },
    async prompt(request: SubagentPromptRequestLike): Promise<{ messageId?: unknown }> {
      fake.prompts.push(request);
      return { messageId: `msg-${fake.prompts.length}` };
    },
    // 依赖 this 的对象方法（M14 P0 纪律：解构裸调用会 TypeError）——对账只读这里
    async listDescendants(this: FakeSubagents): Promise<readonly unknown[]> {
      return this.descendants;
    },
  };
  if (options.withInterrupt !== false) {
    fake.interrupt = (targetSessionId: string): void => {
      fake.interrupts.push(targetSessionId);
      if (options.interruptThrows === true) throw new Error('宿主中断通道异常');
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
    now: () => `2026-12-10T00:00:${String((tick += 1)).padStart(2, '0')}.000Z`,
  };
}

// ---- 造图（§3.2 校验必须通过：start 1 个 / end 1 个 / 每节点恰 1 条默认边） ---------------

function node(
  id: string,
  type: FlowNodeType,
  title: string,
  prompt = '',
  roles: Array<{ roleId: string; keepSession?: boolean }> = [],
): FlowNode {
  return {
    id,
    type,
    title,
    prompt,
    roles: roles.map((role) => ({ roleId: role.roleId, keepSession: role.keepSession === true })),
    position: { x: 0, y: 0 },
  };
}

function edge(id: string, from: string, to: string, branchKey: string, extra: Partial<FlowEdge> = {}): FlowEdge {
  return { id, from, to, branchKey, isDefault: branchKey === 'default', ...extra };
}

/**
 * 开发 → 判断；判断 pass → 结束，default（未知/空分支）→ 回开发（回边，only 用于测 note）。
 * 出边：n1/n2 各 1 条默认；n3 两条（pass 非默认带说明 + default 默认）——正好覆盖校验与 decide 两条路径。
 */
function buildGraph(devRoleId: string): FlowGraph {
  return {
    nodes: [
      node('n1', 'start', '开始'),
      node('n2', 'agent', '代码开发', '读需求实现它，产出改动与自测结论。', [{ roleId: devRoleId }]),
      node('n3', 'decision', '判断', '读本步产出，判断这一轮能不能收尾。'),
      node('n4', 'end', '结束'),
    ],
    edges: [
      edge('e1', 'n1', 'n2', 'default'),
      edge('e2', 'n2', 'n3', 'default'),
      edge('e3', 'n3', 'n4', 'pass', { label: '通过', description: '自测全绿' }),
      edge('e4', 'n3', 'n2', 'default', { description: '还有问题要改' }),
    ],
  };
}

const ROOM_ID = 'session-flow-tool';
const STRANGER = 'session-stranger';

interface Harness {
  db: NodeSqliteDb;
  gen: IdGen;
  fake: FakeSubagents;
  tools: RegisteredTool[];
  devRoleId: string;
  dispose: () => void;
}

async function setup(
  options: {
    kind?: 'plain' | 'flow';
    subagents?: Parameters<typeof fakeSubagents>[0];
    /** W2：预检用 preset 清单（缺省不注入 → 跳过 preset 存在性检查） */
    presets?: { available: boolean; presets: Array<{ id: string; broken?: string }> };
  } = {},
): Promise<Harness> {
  const db = openMemoryDb();
  const gen = makeGen();
  const dev = createRole(db, { name: 'Dev', description: '写代码', prompt: '你是写代码的。' }, gen);
  const reviewer = createRole(db, { name: 'Reviewer', description: '审查' }, gen);
  if ((options.kind ?? 'flow') === 'flow') {
    const team = createTeam(db, { name: '常规任务开发组', kind: 'flow', graph: buildGraph(dev.id) }, gen);
    await enableRoom(
      db,
      { sessionId: ROOM_ID, teamId: team.id },
      { sessionCheck: async () => ({ exists: true, blank: true }), gen },
    );
  } else {
    await enableRoom(
      db,
      { sessionId: ROOM_ID, roleIds: [dev.id, reviewer.id] },
      { sessionCheck: async () => ({ exists: true, blank: true }), gen },
    );
  }
  const fake = fakeSubagents(options.subagents ?? {});
  const tools: RegisteredTool[] = [];
  const ctx = {
    tools: {
      register(definition: Omit<RegisteredTool, 'when'>, registration: { when: RegisteredTool['when'] }): () => void {
        tools.push({ ...definition, when: registration.when });
        return () => {};
      },
    },
  };
  const deps: LeadToolsDeps = {
    openDb: () => db,
    gen,
    subagents: fake,
    requestId: () => `req-${fake.starts.length + 1}`,
    leadAgentOf: (sessionId: string) => (sessionId === ROOM_ID ? { id: sessionId } : undefined),
    ...(options.presets === undefined ? {} : { listPresets: async () => options.presets! }),
  };
  const dispose = registerLeadTools(ctx as never, deps);
  return { db, gen, fake, tools, devRoleId: dev.id, dispose };
}

function toolOf(harness: Harness, name: string): RegisteredTool {
  const tool = harness.tools.find((entry) => entry.name === name);
  if (tool === undefined) throw new Error(`工具 ${name} 未注册`);
  return tool;
}

const EXEC = { agent: { id: ROOM_ID }, signal: new AbortController().signal };

interface FlowReceipt {
  ok: boolean;
  action: string;
  flow?: Record<string, unknown>;
  note?: string;
  warnings?: string[];
  error?: { code: string; summary: string; hint: string; state: string };
}

async function run(harness: Harness, args: Record<string, unknown>): Promise<FlowReceipt> {
  const receipt = (await toolOf(harness, 'teamagents_flow_run').execute(args, EXEC)) as FlowReceipt;
  // 引擎的派发是 fire-and-forget（async 通道）：等一轮宏任务让它落库，断言与收尾才稳定
  await flushAsync();
  return receipt;
}

/** 等一轮宏任务（派发链的 await 全部走微任务，setTimeout 0 足以排空） */
function flushAsync(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** 收尾：先放掉在飞的派发链再关库（否则会冒出 "database is not open" 的 unhandled rejection） */
async function teardown(harness: Harness): Promise<void> {
  await flushAsync();
  harness.dispose();
  harness.db.close();
}

/**
 * 测试侧结算（等价宿主的 subagent/end → onMemberSettled）：派发模拟真实落库（child + running），
 * 这样后续 decide 走回边再进 agent 节点时不会因为没有 dispatch 能力被记成失败结算。
 */
function settle(harness: Harness, roleId: string): void {
  const deps: FlowDeps = {
    db: harness.db,
    now: () => harness.gen.now(),
    dispatch: (input) => {
      harness.db
        .prepare("UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = 'running' WHERE room_id = ? AND role_id = ?")
        .run(`child-${input.roleId}`, input.roleName, input.roomId, input.roleId);
    },
    interrupt: () => {},
  };
  onMemberSettled(deps, { roomId: ROOM_ID, roleId, ok: true });
}

/** 测试侧失败结算（等价宿主 subagent/end(error) → 成员行 error + onMemberSettled(ok=false)） */
function failSettle(harness: Harness, roleId: string, reason = '模型或传输失败（stopReason=error）'): void {
  harness.db
    .prepare("UPDATE room_members SET member_status = 'error' WHERE room_id = ? AND role_id = ?")
    .run(ROOM_ID, roleId);
  const deps: FlowDeps = {
    db: harness.db,
    now: () => harness.gen.now(),
    dispatch: () => {},
    interrupt: () => {},
  };
  onMemberSettled(deps, { roomId: ROOM_ID, roleId, ok: false, reason, kind: 'member' });
}

/** 三段式错误回执断言：code 命中 + 三段非空 */
function expectFailure(receipt: FlowReceipt, code: string): NonNullable<FlowReceipt['error']> {
  expect(receipt.ok).toBe(false);
  const error = receipt.error!;
  expect(error.code).toBe(code);
  for (const part of [error.summary, error.hint, error.state]) {
    expect(typeof part).toBe('string');
    expect(part.length).toBeGreaterThan(0);
  }
  expect(Object.keys(error).sort()).toEqual(['code', 'hint', 'state', 'summary']);
  return error;
}

/** 系统播报正文（按房内 seq 顺序） */
function systemTexts(db: NodeSqliteDb): string[] {
  return (
    db.prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq ASC").all(ROOM_ID) as Array<{
      content: string;
    }>
  ).map((row) => row.content);
}

// ---- 用例 -------------------------------------------------------------------------------

describe('teamagents_flow_run：注册形状（§6.2）', () => {
  it('注册为房间 Lead 工具；when = isRoomLead（陌生会话/无身份不可见）', async () => {
    const h = await setup();
    try {
      const tool = toolOf(h, 'teamagents_flow_run');
      expect(tool.description).toContain('用法');
      expect(tool.when({ agent: { id: ROOM_ID } })).toBe(true);
      expect(tool.when({ agent: { id: STRANGER } })).toBe(false);
      expect(tool.when({ agent: undefined })).toBe(false);
    } finally {
      await teardown(h);
    }
  });

  it('入参 schema：action 五值枚举 + task/branch/reason；输出 schema 覆盖成功/失败/warnings/retry 错误码', async () => {
    const h = await setup();
    try {
      const tool = toolOf(h, 'teamagents_flow_run');
      const params = tool.parameters as { properties: Record<string, { enum?: string[] }>; required: string[] };
      expect(Object.keys(params.properties).sort()).toEqual(['action', 'branch', 'reason', 'task']);
      expect(params.properties.action?.enum).toEqual(['status', 'start', 'decide', 'stop', 'retry']);
      expect(params.required).toEqual(['action']);
      const schema = tool.output?.schema as {
        properties: Record<string, { properties?: { code?: { enum?: string[] } } }>;
        required: string[];
      };
      expect(Object.keys(schema.properties).sort()).toEqual(['action', 'error', 'flow', 'note', 'ok', 'warnings']);
      expect(schema.required).toEqual(['ok']);
      expect(schema.properties.error?.properties?.code?.enum).toContain('retry-unavailable');
    } finally {
      await teardown(h);
    }
  });
});

describe('teamagents_flow_run：五个 action 的成功回执（§6.2 / v1.16）', () => {
  it('status：未开始时 flow 视图为 flow 房间 + 未开始（idle / nodeId=null）', async () => {
    const h = await setup();
    try {
      const receipt = await run(h, { action: 'status' });
      expect(receipt.ok).toBe(true);
      expect(receipt.action).toBe('status');
      expect(receipt.flow).toMatchObject({
        kind: 'flow',
        groupName: '常规任务开发组',
        graphOk: true,
        nodeId: null,
        nodeTitle: null,
        nodeIndex: 0,
        nodeCount: 4,
        nodeStatus: 'idle',
        startedAt: null,
        pending: false,
      });
    } finally {
      await teardown(h);
    }
  });

  it('start：进入第一个 agent 节点（派发 + 提示词注入 + 出口/角色/任务齐备）', async () => {
    const h = await setup();
    try {
      const receipt = await run(h, { action: 'start', task: '把登录页做出来' });
      expect(receipt.ok).toBe(true);
      expect(receipt.action).toBe('start');
      expect(receipt.note).toBeUndefined();
      expect(receipt.flow).toMatchObject({
        kind: 'flow',
        nodeId: 'n2',
        nodeTitle: '代码开发',
        nodeIndex: 2,
        nodeCount: 4,
        nodeStatus: 'running',
        nodePrompt: '读需求实现它，产出改动与自测结论。',
        task: '把登录页做出来',
        pending: false,
      });
      const flow = receipt.flow as { roles: Array<Record<string, unknown>>; branches: Array<Record<string, unknown>> };
      // 派发是异步的：回执里的 memberStatus 是「派发前」的瞬时值（matchObject 不钉它），
      // 落库结果另有断言（fake.starts / pending / room_members）
      expect(flow.roles).toHaveLength(1);
      expect(flow.roles[0]).toMatchObject({ roleId: h.devRoleId, name: 'Dev', keepSession: false });
      expect(flow.branches).toEqual([{ key: 'default', label: null, description: null, isDefault: true }]);
      // 引擎真的经 dispatchToMember 拉起了成员（不是空派发）
      expect(h.fake.starts).toHaveLength(1);
      expect(readFlowState(h.db, ROOM_ID)?.pending).toEqual([h.devRoleId]);
      expect(
        (h.db.prepare('SELECT member_status FROM room_members WHERE room_id = ? AND role_id = ?').get(ROOM_ID, h.devRoleId) as {
          member_status: string;
        }).member_status,
      ).toBe('running');
    } finally {
      await teardown(h);
    }
  });

  it('decide：结算后进入等待分支；命中 key → 结束节点（reason 落播报）', async () => {
    const h = await setup();
    try {
      await run(h, { action: 'start', task: '把登录页做出来' });
      settle(h, h.devRoleId);

      const waiting = await run(h, { action: 'status' });
      expect(waiting.flow).toMatchObject({ nodeStatus: 'waiting_branch', pending: true, nodeId: 'n3' });
      expect((waiting.flow as { branches: Array<{ key: string }> }).branches.map((branch) => branch.key)).toEqual([
        'pass',
        'default',
      ]);

      const decided = await run(h, { action: 'decide', branch: 'pass', reason: '自测全绿，收尾' });
      expect(decided.ok).toBe(true);
      expect(decided.action).toBe('decide');
      expect(decided.note).toBeUndefined();
      expect(decided.flow).toMatchObject({ nodeStatus: 'ended', endReason: 'end-node', nodeIndex: 4, nodeTitle: '结束' });
      const texts = systemTexts(h.db);
      expect(texts.some((text) => text.includes('Lead 选择分支：pass') && text.includes('原因：自测全绿，收尾'))).toBe(true);
    } finally {
      await teardown(h);
    }
  });

  it('decide：未知分支不报错 → 走默认出口 + 回执 note（branch-unknown 不是错误）', async () => {
    const h = await setup();
    try {
      await run(h, { action: 'start', task: '把登录页做出来' });
      settle(h, h.devRoleId);

      const decided = await run(h, { action: 'decide', branch: '没这个出口' });
      expect(decided.ok).toBe(true);
      expect(typeof decided.note).toBe('string');
      expect(decided.note).toContain('默认出口');
      // default 边是回边 → 回到开发节点（loopCount 记 1）；第二次进入 = 引擎派生的 retrying
      expect(decided.flow).toMatchObject({ nodeId: 'n2', nodeStatus: 'retrying', loopCount: 1 });
    } finally {
      await teardown(h);
    }
  });

  it('stop：收口为 ended(stopped)，在跑成员被中断（interrupt 通道命中）', async () => {
    const h = await setup();
    try {
      await run(h, { action: 'start', task: '把登录页做出来' });
      const receipt = await run(h, { action: 'stop' });
      expect(receipt.ok).toBe(true);
      expect(receipt.action).toBe('stop');
      expect(receipt.flow).toMatchObject({ nodeStatus: 'ended', endReason: 'stopped', pending: false });
      expect(receipt.flow?.endedAt).not.toBeNull();
      expect(h.fake.interrupts).toHaveLength(1);
      expect(systemTexts(h.db).some((text) => text.includes('流程已停止'))).toBe(true);
    } finally {
      await teardown(h);
    }
  });

  it('retry：失败暂停后重派失败角色（不新建 run、不增加 visitCounts），error 成员复用会话', async () => {
    const h = await setup();
    try {
      expect((await run(h, { action: 'start', task: '把登录页做出来' })).ok).toBe(true);
      expect(h.fake.starts).toHaveLength(1);
      failSettle(h, h.devRoleId, '未知 agentPreset role-doc-reader');
      let state = readFlowState(h.db, ROOM_ID)!;
      expect(state).toMatchObject({
        status: 'paused',
        pauseKind: 'member-failure',
        nodeId: 'n2',
        pending: [],
        failed: [h.devRoleId],
        failedNodes: ['n2'],
        visitCounts: { n2: 1 },
      });
      expect(state.pauseReason).toContain('未知 agentPreset role-doc-reader');

      const retried = await run(h, { action: 'retry' });
      expect(retried.ok).toBe(true);
      expect(retried.action).toBe('retry');
      expect(retried.flow).toMatchObject({ nodeId: 'n2', nodeStatus: 'running' });
      state = readFlowState(h.db, ROOM_ID)!;
      expect(state.status).toBe('running');
      expect(state.pending).toEqual([h.devRoleId]);
      expect(state.failed).toEqual([]);
      expect(state.failedNodes).toEqual([]);
      expect(state.visitCounts).toEqual({ n2: 1 });
      expect(state.pauseKind).toBeNull();
      expect(state.pauseReason).toBeNull();
      // error 状态成员保留子会话：复用 prompt，不新开
      expect(h.fake.starts).toHaveLength(1);
      expect(h.fake.prompts).toHaveLength(1);

      settle(h, h.devRoleId);
      expect(readFlowState(h.db, ROOM_ID)?.status).toBe('waiting_branch');
    } finally {
      await teardown(h);
    }
  });

  it('retry-unavailable：未暂停时 retry 返回三段式错误回执（不改变 run）', async () => {
    const h = await setup();
    try {
      await run(h, { action: 'start', task: '把登录页做出来' });
      const error = expectFailure(await run(h, { action: 'retry' }), 'retry-unavailable');
      expect(error.summary).toContain('不在暂停态');
      expect(readFlowState(h.db, ROOM_ID)?.status).toBe('running');
    } finally {
      await teardown(h);
    }
  });
});

describe('teamagents_flow_run：错误码三段式（§6.2）', () => {
  it('room-not-enabled：会话没有房间行（status / start 都走同一出口）', async () => {
    const h = await setup();
    try {
      const tool = toolOf(h, 'teamagents_flow_run');
      const status = (await tool.execute({ action: 'status' }, { agent: { id: STRANGER } })) as FlowReceipt;
      expectFailure(status, 'room-not-enabled');
      const start = (await tool.execute({ action: 'start', task: 'x' }, { agent: { id: STRANGER } })) as FlowReceipt;
      expectFailure(start, 'room-not-enabled');
    } finally {
      await teardown(h);
    }
  });

  it('not-flow-room：普通任务组房间', async () => {
    const h = await setup({ kind: 'plain' });
    try {
      const error = expectFailure(await run(h, { action: 'status' }), 'not-flow-room');
      expect(error.summary).toContain('普通任务组');
      expectFailure(await run(h, { action: 'start', task: 'x' }), 'not-flow-room');
    } finally {
      await teardown(h);
    }
  });

  it('graph-invalid：房间的流程图快照解析不出来（status 仍能读，start 拒绝）', async () => {
    const h = await setup();
    try {
      h.db.prepare("UPDATE rooms SET flow_graph = ? WHERE id = ?").run('{坏图', ROOM_ID);
      // status 是读视图：graphOk=false + graphError 摘要，不报错
      const status = await run(h, { action: 'status' });
      expect(status.ok).toBe(true);
      expect(status.flow).toMatchObject({ kind: 'flow', graphOk: false });
      expect(typeof status.flow?.graphError).toBe('string');
      // start 要图合法
      expectFailure(await run(h, { action: 'start', task: 'x' }), 'graph-invalid');
    } finally {
      await teardown(h);
    }
  });

  it('task-required：start 缺 / 空 / 超长 task', async () => {
    const h = await setup();
    try {
      expectFailure(await run(h, { action: 'start' }), 'task-required');
      expectFailure(await run(h, { action: 'start', task: '   ' }), 'task-required');
      const tooLong = expectFailure(await run(h, { action: 'start', task: 'x'.repeat(501) }), 'task-required');
      expect(tooLong.summary).toContain('500');
      expect(readFlowState(h.db, ROOM_ID)).toBeNull(); // 三连拒之后仍没有 run
    } finally {
      await teardown(h);
    }
  });

  it('run-active：已经在跑时再 start', async () => {
    const h = await setup();
    try {
      await run(h, { action: 'start', task: '第一轮' });
      const error = expectFailure(await run(h, { action: 'start', task: '第二轮' }), 'run-active');
      expect(error.state).toContain('2/4 步');
    } finally {
      await teardown(h);
    }
  });

  it('run-idle：还没 start 就 decide / stop', async () => {
    const h = await setup();
    try {
      expectFailure(await run(h, { action: 'decide', branch: 'pass' }), 'run-idle');
      expectFailure(await run(h, { action: 'stop' }), 'run-idle');
    } finally {
      await teardown(h);
    }
  });

  it('run-not-waiting：节点还在跑（未进入等待分支）就 decide', async () => {
    const h = await setup();
    try {
      await run(h, { action: 'start', task: '把登录页做出来' });
      const error = expectFailure(await run(h, { action: 'decide', branch: 'pass' }), 'run-not-waiting');
      expect(error.summary).toContain('执行中');
    } finally {
      await teardown(h);
    }
  });

  it('interrupt-unavailable：宿主组合缺 subagents.interrupt（工具层预检，流程未改动）', async () => {
    const h = await setup({ subagents: { withInterrupt: false } });
    try {
      await run(h, { action: 'start', task: '把登录页做出来' });
      const error = expectFailure(await run(h, { action: 'stop' }), 'interrupt-unavailable');
      expect(error.summary).toContain('subagents.interrupt');
      // 预检在引擎之前：run 仍在跑、成员没被重置
      expect(readFlowState(h.db, ROOM_ID)?.status).toBe('running');
    } finally {
      await teardown(h);
    }
  });

  it('interrupt-failed：中断通道同步抛错（流程已收口，但如实报中断失败）', async () => {
    const h = await setup({ subagents: { interruptThrows: true } });
    try {
      await run(h, { action: 'start', task: '把登录页做出来' });
      const error = expectFailure(await run(h, { action: 'stop' }), 'interrupt-failed');
      expect(error.summary).toContain('流程已停止');
      expect(error.summary).toContain('宿主中断通道异常');
      // 簿记仍按 stop 收口（引擎口径：中断成功与否不改控制流）
      expect(readFlowState(h.db, ROOM_ID)?.status).toBe('ended');
    } finally {
      await teardown(h);
    }
  });
});

describe('teamagents_flow_run：参数校验与回执可 JSON 化', () => {
  it('未知 action → 三段式工具错误（throw，不是回执）', async () => {
    const h = await setup();
    try {
      await expect(run(h, { action: 'reboot' })).rejects.toThrow(/未知 action/);
    } finally {
      await teardown(h);
    }
  });

  it('成功回执可无损 JSON 化（宿主序列化前提）', async () => {
    const h = await setup();
    try {
      const receipt = await run(h, { action: 'start', task: '把登录页做出来' });
      expect(JSON.parse(JSON.stringify(receipt))).toEqual(receipt);
    } finally {
      await teardown(h);
    }
  });
});

describe('teamagents_flow_run：W2 配置预检 warnings', () => {
  it('开房快照与角色库/团队流程图不一致时 start/status 给出可读 warning，不自动改快照', async () => {
    const h = await setup({ presets: { available: true, presets: [{ id: 'other' }] } });
    try {
      // 1) 改角色库 agentPreset；房间名册快照仍是旧值
      h.db.prepare('UPDATE roles SET agent_preset = ? WHERE id = ?').run('new-preset', h.devRoleId);
      // 2) 改团队流程图；房间 flow_graph 快照仍是旧图
      const team = h.db.prepare('SELECT id, graph FROM teams LIMIT 1').get() as { id: string; graph: string };
      const graph = JSON.parse(team.graph) as { nodes: Array<{ id: string; title: string }> };
      graph.nodes.find((entry) => entry.id === 'n2')!.title = '代码开发（改）';
      h.db.prepare('UPDATE teams SET graph = ? WHERE id = ?').run(JSON.stringify(graph), team.id);

      const status = await run(h, { action: 'status' });
      expect(status.ok).toBe(true);
      expect(status.warnings).toBeInstanceOf(Array);
      const joined = status.warnings!.join('\n');
      expect(joined).toContain('开房快照');
      expect(joined).toContain('agentPreset=new-preset');
      expect(joined).toContain('流程图');
      expect(joined).toContain('不一致');

      const started = await run(h, { action: 'start', task: '做登录页' });
      expect(started.ok).toBe(true);
      expect(started.warnings?.join('\n')).toContain('开房快照');

      // 不自动改快照：房间名册仍是开房时的 agentPreset=''
      const snapshot = h.db
        .prepare('SELECT snapshot FROM room_members WHERE room_id = ? AND role_id = ?')
        .get(ROOM_ID, h.devRoleId) as { snapshot: string };
      expect((JSON.parse(snapshot.snapshot) as { agentPreset: string }).agentPreset).toBe('');
    } finally {
      await teardown(h);
    }
  });

  it('preset 清单可用时：名册快照绑定不存在 / 不可部署的 preset 都会给出 warning', async () => {
    const h = await setup({
      presets: { available: true, presets: [{ id: 'broken-preset', broken: '缺少依赖服务' }] },
    });
    try {
      const setSnapshotPreset = (preset: string): void => {
        const row = h.db
          .prepare('SELECT snapshot FROM room_members WHERE room_id = ? AND role_id = ?')
          .get(ROOM_ID, h.devRoleId) as { snapshot: string };
        const snapshot = JSON.parse(row.snapshot) as { agentPreset?: string };
        snapshot.agentPreset = preset;
        h.db
          .prepare('UPDATE room_members SET snapshot = ? WHERE room_id = ? AND role_id = ?')
          .run(JSON.stringify(snapshot), ROOM_ID, h.devRoleId);
      };

      setSnapshotPreset('role-doc-reader');
      let status = await run(h, { action: 'status' });
      expect(status.ok).toBe(true);
      expect(status.warnings?.join('\n')).toContain('Agent preset「role-doc-reader」在当前 DSH 中不存在');

      setSnapshotPreset('broken-preset');
      status = await run(h, { action: 'status' });
      expect(status.ok).toBe(true);
      expect(status.warnings?.join('\n')).toContain('当前不可部署');
      expect(status.warnings?.join('\n')).toContain('缺少依赖服务');
    } finally {
      await teardown(h);
    }
  });

  it('宿主未提供 preset 清单时不阻塞 status/start（跳过存在性检查，仅保留快照差异 warning）', async () => {
    const h = await setup();
    try {
      const row = h.db
        .prepare('SELECT snapshot FROM room_members WHERE room_id = ? AND role_id = ?')
        .get(ROOM_ID, h.devRoleId) as { snapshot: string };
      const snapshot = JSON.parse(row.snapshot) as { agentPreset?: string };
      snapshot.agentPreset = 'role-doc-reader';
      h.db
        .prepare('UPDATE room_members SET snapshot = ? WHERE room_id = ? AND role_id = ?')
        .run(JSON.stringify(snapshot), ROOM_ID, h.devRoleId);
      const status = await run(h, { action: 'status' });
      expect(status.ok).toBe(true);
      expect(status.warnings?.join('\n') ?? '').not.toContain('Agent preset「role-doc-reader」');
      const started = await run(h, { action: 'start', task: '做登录页' });
      expect(started.ok).toBe(true);
    } finally {
      await teardown(h);
    }
  });
});
// ---- 章程「流程位置」段（M28-3 / §6.5） --------------------------------------------------

describe('成员章程的「流程位置」段（§6.5）', () => {
  it('flow 房间 start 后拉起的成员章程带流程位置（第 i/N 步 / 提示词 / 角色 / 出口 / 说明）', async () => {
    const h = await setup();
    try {
      await run(h, { action: 'start', task: '把登录页做出来' });
      expect(h.fake.starts).toHaveLength(1);
      const prompt = h.fake.starts[0]!.prompt as ReadonlyArray<{ type: string; text: string }>;
      const text = prompt.map((part) => part.text).join('\n');
      expect(text).toContain('## 流程位置');
      expect(text).toContain('当前节点：第 2/4 步 · 代码开发（执行中）');
      expect(text).toContain('本步提示词：读需求实现它，产出改动与自测结论。');
      expect(text).toContain('本节点角色：Dev（离开即重置）');
      expect(text).toContain('出口：default → 判断（默认）');
      expect(text).toContain('说明：完成本步后如实汇报即可；走哪条由 Lead 读提示词与你们的产出决定。');
      // 段落在任务段之前（成员先读位置再读本次任务）
      expect(text.indexOf('## 流程位置')).toBeLessThan(text.indexOf('[Lead 派发的任务]'));
    } finally {
      await teardown(h);
    }
  });

  it('普通任务组房间：章程零注入流程位置段（升级前后逐字一致）', async () => {
    const h = await setup({ kind: 'plain' });
    try {
      const dispatch = (await toolOf(h, 'teamagents_dispatch').execute({ role: 'Dev', task: '写代码' }, EXEC)) as {
        ok: boolean;
      };
      expect(dispatch.ok).toBe(true);
      const prompt = h.fake.starts[0]!.prompt as ReadonlyArray<{ type: string; text: string }>;
      const text = prompt.map((part) => part.text).join('\n');
      expect(text).not.toContain('## 流程位置');
    } finally {
      await teardown(h);
    }
  });
});

// ---- teamagents_team 的 kind / graph / includeGraph（M28-3 / §6.1） ----------------------

/** teamagents_team 的最小挂载（与房间工具同库；exec 是非房间成员会话，D26 可见） */
interface ConfigHarness {
  db: NodeSqliteDb;
  gen: IdGen;
  tool: RegisteredTool;
  roleId: string;
}

async function setupConfig(): Promise<ConfigHarness> {
  const db = openMemoryDb();
  const gen = makeGen();
  const dev = createRole(db, { name: 'Dev', description: '写代码' }, gen);
  const tools: RegisteredTool[] = [];
  const ctx = {
    tools: {
      register(definition: Omit<RegisteredTool, 'when'>, registration: { when: RegisteredTool['when'] }): () => void {
        tools.push({ ...definition, when: registration.when });
        return () => {};
      },
    },
  };
  registerConfigTools(ctx as never, { openDb: () => db, gen });
  const tool = tools.find((entry) => entry.name === 'teamagents_team');
  if (tool === undefined) throw new Error('teamagents_team 未注册');
  return { db, gen, tool, roleId: dev.id };
}

const CONFIG_EXEC = { agent: { id: 'config-session' } };

describe('teamagents_team：kind / graph / includeGraph / changed（§6.1）', () => {
  it('create flow：回执恒带图（kind=flow / hasGraph / usedByRooms=0）；list 默认不给图，includeGraph 才给', async () => {
    const h = await setupConfig();
    try {
      const created = (await h.tool.execute(
        { action: 'create', name: '流程组', kind: 'flow', graph: buildGraph(h.roleId) },
        CONFIG_EXEC,
      )) as { ok: boolean; team: Record<string, any> };
      expect(created.ok).toBe(true);
      expect(created.team).toMatchObject({
        kind: 'flow',
        storedKind: 'flow',
        hasGraph: true,
        graphError: null,
        usedByRooms: 0,
        memberCount: 1,
        // M28-3 修复轮：徽标「N 节点 · M 分支」的数据源
        nodeCount: 4,
        edgeCount: 4,
      });
      expect(created.team.graph.nodes).toHaveLength(4);

      const plainList = (await h.tool.execute({ action: 'list' }, CONFIG_EXEC)) as { teams: Array<Record<string, any>> };
      expect(plainList.teams[0]).toMatchObject({
        kind: 'flow',
        storedKind: 'flow',
        hasGraph: true,
        usedByRooms: 0,
        nodeCount: 4,
        edgeCount: 4,
      });
      expect(Object.hasOwn(plainList.teams[0]!, 'graph')).toBe(false);

      const full = (await h.tool.execute({ action: 'list', includeGraph: true }, CONFIG_EXEC)) as {
        teams: Array<Record<string, any>>;
      };
      expect(full.teams[0]!.graph.nodes.map((entry: { id: string }) => entry.id)).toEqual(['n1', 'n2', 'n3', 'n4']);
    } finally {
      h.db.close();
    }
  });

  it('update：同一份图重传（键顺序不同）不算改动；换图/改名才进 changed', async () => {
    const h = await setupConfig();
    try {
      const created = (await h.tool.execute(
        { action: 'create', name: '流程组', kind: 'flow', graph: buildGraph(h.roleId) },
        CONFIG_EXEC,
      )) as { team: Record<string, any> };
      const teamId = created.team.id as string;

      // 结构相同、键顺序不同的图（JSON 字符串不同）→ 结构比较认为无改动
      const reordered = buildGraph(h.roleId);
      const reorderedGraph = {
        edges: reordered.edges,
        nodes: reordered.nodes,
      };
      const same = (await h.tool.execute(
        { action: 'update', id: teamId, graph: reorderedGraph },
        CONFIG_EXEC,
      )) as { changed: string[] };
      expect(same.changed).toEqual([]);

      const renamed = (await h.tool.execute(
        { action: 'update', id: teamId, name: '流程组 2', graph: buildGraph(h.roleId) },
        CONFIG_EXEC,
      )) as { changed: string[] };
      expect(renamed.changed).toEqual(['name']);

      const graph = buildGraph(h.roleId);
      graph.nodes[1]!.title = '代码开发（改）';
      const changed = (await h.tool.execute({ action: 'update', id: teamId, graph }, CONFIG_EXEC)) as {
        changed: string[];
        team: Record<string, any>;
      };
      expect(changed.changed).toEqual(['graph']);
      expect(changed.team.hasGraph).toBe(true);
      expect(changed.team.graph.nodes[1].title).toBe('代码开发（改）');
    } finally {
      h.db.close();
    }
  });

  it('plain 组带 graph → 三段式拒绝；flow 组空图 → 三段式拒绝', async () => {
    const h = await setupConfig();
    try {
      const plain = await h.tool
        .execute({ action: 'create', name: '普通组', roleIds: [h.roleId] }, CONFIG_EXEC)
        .then(() => null, (error: Error) => error);
      expect(plain).toBeNull();

      const plainWithGraph = await h.tool
        .execute({ action: 'create', name: '混组', roleIds: [h.roleId], graph: buildGraph(h.roleId) }, CONFIG_EXEC)
        .then(() => null, (error: Error) => error);
      expect(plainWithGraph).toBeInstanceOf(Error);
      expect(plainWithGraph!.message).toContain('普通任务组不能带流程图');

      const emptyFlow = await h.tool
        .execute({ action: 'create', name: '空图组', kind: 'flow', graph: { nodes: [], edges: [] } }, CONFIG_EXEC)
        .then(() => null, (error: Error) => error);
      expect(emptyFlow).toBeInstanceOf(Error);
      expect(emptyFlow!.message).toContain('流程图');
    } finally {
      h.db.close();
    }
  });
});

// ---- teamagents_reconcile：流程结算兜底（M28-3 / §6.6） ----------------------------------

describe('teamagents_reconcile：流程失败兜底（§6.6 / v1.16 W1）', () => {
  it('pending 里已 ended 的成员按失败处理 → 流程暂停，retry 后可恢复；回执报数量且幂等', async () => {
    const h = await setup();
    try {
      await run(h, { action: 'start', task: '把登录页做出来' });
      // 模拟「成员被外部中断 / 漏 subagent/end 事件」：成员行已收口成 ended，但流程结算钩子没跑
      h.db
        .prepare("UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ?")
        .run(ROOM_ID, h.devRoleId);
      expect(readFlowState(h.db, ROOM_ID)?.pending).toEqual([h.devRoleId]);

      const reconcile = toolOf(h, 'teamagents_reconcile');
      const reconciled = (await reconcile.execute({}, EXEC)) as {
        ok: boolean;
        status: string;
        settledFlowMembers: number;
        failedFlowMembers: number;
        notice: string;
      };
      expect(reconciled.ok).toBe(true);
      expect(reconciled.status).toBe('ok');
      expect(reconciled.settledFlowMembers).toBe(0);
      expect(reconciled.failedFlowMembers).toBe(1);
      expect(reconciled.notice).toContain('流程已暂停');
      expect(reconciled.notice).toContain('retry');
      // 不再把失联/已结束成员当成功推进：节点在 n2 失败暂停，失败原因可见
      expect(readFlowState(h.db, ROOM_ID)).toMatchObject({
        nodeId: 'n2',
        status: 'paused',
        pauseKind: 'lost-members',
        pending: [],
        failed: [h.devRoleId],
        failedNodes: ['n2'],
      });
      expect(readFlowState(h.db, ROOM_ID)?.pauseReason).toContain('对账：成员失联/已结束');

      // retry：只重派失败角色，不新建 run、不增加 visitCounts
      const retried = await run(h, { action: 'retry' });
      expect(retried.ok).toBe(true);
      expect(retried.action).toBe('retry');
      expect(retried.flow).toMatchObject({ nodeId: 'n2', nodeStatus: 'running' });
      expect(readFlowState(h.db, ROOM_ID)).toMatchObject({
        nodeId: 'n2',
        status: 'running',
        pending: [h.devRoleId],
        failed: [],
        failedNodes: [],
        visitCounts: { n2: 1 },
      });
      expect(h.fake.starts).toHaveLength(2); // ended 成员重新拉起子会话
      expect(h.fake.prompts).toHaveLength(0);
      settle(h, h.devRoleId);
      expect(readFlowState(h.db, ROOM_ID)?.status).toBe('waiting_branch');

      // 幂等：再对账一次不重复结算
      const again = (await reconcile.execute({}, EXEC)) as { settledFlowMembers: number; failedFlowMembers: number };
      expect(again.settledFlowMembers).toBe(0);
      expect(again.failedFlowMembers).toBe(0);
    } finally {
      await teardown(h);
    }
  });

  it('普通任务组房间：对账结果 settledFlowMembers / failedFlowMembers 恒为 0（没有 flow_run）', async () => {
    const h = await setup({ kind: 'plain' });
    try {
      const result = (await toolOf(h, 'teamagents_reconcile').execute({}, EXEC)) as {
        settledFlowMembers: number;
        failedFlowMembers: number;
      };
      expect(result.settledFlowMembers).toBe(0);
      expect(result.failedFlowMembers).toBe(0);
    } finally {
      await teardown(h);
    }
  });
});

// ---- M28-3 修复轮：章程零注入 / stop 预检收窄 / 坏图组修复（changed 用原始列） -------------

describe('成员章程「流程位置」段：无 run 时零注入（M28-3 修复轮）', () => {
  it('flow 房未 start 就派发：章程与「不开流程」的基线逐字一致（不多空行）', async () => {
    const h = await setup();
    try {
      const dispatched = (await toolOf(h, 'teamagents_dispatch').execute({ role: 'Dev', task: '写代码' }, EXEC)) as {
        ok: boolean;
      };
      expect(dispatched.ok).toBe(true);
      const text = (h.fake.starts[0]!.prompt as ReadonlyArray<{ type: string; text: string }>)
        .map((part) => part.text)
        .join('\n');
      const room = loadLeadRoom(h.db, ROOM_ID)!;
      const member = room.members.find((entry) => entry.roleId === h.devRoleId)!;
      // 基线 = 同一房间/成员/任务走「无流程段」的章程（无 run → flowPosition 为 null → 零注入）
      expect(text).toBe(renderMemberCharter(room, member, '写代码'));
      expect(text).not.toContain('## 流程位置');
    } finally {
      await teardown(h);
    }
  });
});

describe('teamagents_flow_run stop：中断预检只在有待结算成员时生效（M28-3 修复轮）', () => {
  it('run 已结束时缺中断通道：报 run-idle（不是 interrupt-unavailable）', async () => {
    const h = await setup();
    try {
      await run(h, { action: 'start', task: '把登录页做出来' });
      expect((await run(h, { action: 'stop' })).ok).toBe(true);
      // 断掉中断通道：已结束的 run 不需要中断能力，应走引擎的 run-idle
      delete h.fake.interrupt;
      const error = expectFailure(await run(h, { action: 'stop' }), 'run-idle');
      expect(error.summary).toContain('已经结束');
    } finally {
      await teardown(h);
    }
  });

  it('待结算成员已结算完（等待分支、pending 空）时缺中断通道：正常停止', async () => {
    const h = await setup();
    try {
      await run(h, { action: 'start', task: '把登录页做出来' });
      settle(h, h.devRoleId); // 进入等待分支，pending 为空
      delete h.fake.interrupt;
      const stopped = await run(h, { action: 'stop' });
      expect(stopped.ok).toBe(true);
      expect(stopped.flow).toMatchObject({ nodeStatus: 'ended', endReason: 'stopped', pending: false });
    } finally {
      await teardown(h);
    }
  });
});

describe('坏图 flow 组修复：changed 不误报 kind（M28-3 修复轮）', () => {
  it('重传 kind:flow + 合法图 → changed 只有 graph；回执 storedKind=np.flow、graphError 归零、计数回填', async () => {
    const h = await setupConfig();
    try {
      const created = (await h.tool.execute(
        { action: 'create', name: '坏图修复组', kind: 'flow', graph: buildGraph(h.roleId) },
        CONFIG_EXEC,
      )) as { team: Record<string, any> };
      h.db.prepare('UPDATE teams SET graph = ? WHERE id = ?').run('{坏图', created.team.id);

      const broken = (await h.tool.execute({ action: 'list' }, CONFIG_EXEC)) as { teams: Array<Record<string, any>> };
      expect(broken.teams[0]).toMatchObject({ kind: 'plain', storedKind: 'flow', nodeCount: 0, edgeCount: 0 });
      expect(String(broken.teams[0]!.graphError).length).toBeGreaterThan(0);

      const repaired = (await h.tool.execute(
        { action: 'update', id: created.team.id, kind: 'flow', graph: buildGraph(h.roleId) },
        CONFIG_EXEC,
      )) as { changed: string[]; team: Record<string, any> };
      expect(repaired.changed).toEqual(['graph']);
      expect(repaired.team).toMatchObject({
        kind: 'flow',
        storedKind: 'flow',
        graphError: null,
        nodeCount: 4,
        edgeCount: 4,
      });
      expect(repaired.team.graph.nodes).toHaveLength(4);
    } finally {
      h.db.close();
    }
  });
});
