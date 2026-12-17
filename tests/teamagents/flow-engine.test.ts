// 流程运行引擎守门（M28-2 / v1.14，开发案 §13 `flow-engine.test.ts` 行 + §4.1–4.7 + §5）：
// - 纯逻辑：resolveBranch / nextNode / deriveStatus（不碰 DB）；
// - 引擎：start / 并行派发 / 部分与全部结算 / 单出边自动前进 / 多出边 waiting_branch /
//   decide 命中 key 与 label / 未知 key 走默认 + note / reason 落播报 / decision 节点等待 /
//   keepSession 重置与保留 / end 收尾 / stop / 回边 loopCount 与 visitCounts / 坏图 paused /
//   重复结算幂等 / 不解析 FLOW_BRANCH；
// - 闸门：五种放行与拒绝路径 + 坏图放行只播报一次（含 dispatchToMember 集成）。
// 纯逻辑直测：内存 node:sqlite + 真实 MIGRATIONS + fake 派发/中断（不真拉 Agent）。
import { describe, expect, it } from 'vitest';
import {
  createRole,
  migrateSchema,
  createTeam,
  clearMemberSession,
  type FlowEdge,
  type FlowGraph,
  type FlowNode,
  type FlowNodeType,
  type IdGen,
} from '../../plugins/teamagents/src/db.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import {
  enableRoom,
  insertRoomMessage,
  loadDispatchRoom,
  type RoomEnableDeps,
} from '../../plugins/teamagents/src/rooms.js';
import { applySubagentEnd } from '../../plugins/teamagents/src/member-status.js';
import { DispatchError, deliverToMember, dispatchToMember } from '../../plugins/teamagents/src/dispatch.js';
import {
  DEFAULT_BRANCH_KEY,
  FlowError,
  decideFlow,
  deriveStatus,
  flowDispatchGate,
  flowSnapshot,
  nextNode,
  onMemberSettled,
  readFlowState,
  resetFlowAnnouncements,
  retryFlow,
  resolveBranch,
  startFlow,
  stopFlow,
  type FlowDeps,
  type FlowRun,
} from '../../plugins/teamagents/src/flow.js';

// ---- 造图小工具（纯字面量，便于逐条读） ------------------------------------------------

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

function edge(id: string, from: string, to: string, branchKey: string = DEFAULT_BRANCH_KEY, extra: Partial<FlowEdge> = {}): FlowEdge {
  // 默认出口固定 branchKey='default' 且 isDefault=true（I3/I5：每个非 end 节点恰一条默认边）
  return { id, from, to, branchKey, isDefault: branchKey === DEFAULT_BRANCH_KEY, ...extra };
}

// ---- 内存库 / 假时钟 / 假派发 ----------------------------------------------------------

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
    roleId: () => `role-${(n += 1)}`,
    teamId: () => `team-${(n += 1)}`,
    // 单调递增的 ISO 时间：outputs 的 ts >= nodeStartedAt 与计时断言都依赖它
    now: () => `2026-12-10T00:00:${String((tick += 1)).padStart(2, '0')}.000Z`,
  };
}

interface DispatchCall {
  roomId: string;
  roleId: string;
  roleName: string;
  task: string;
}

interface FakeFlow {
  deps: FlowDeps;
  calls: DispatchCall[];
  interrupts: Array<{ roomId: string; roleId: string }>;
  /** 派发时同步抛错的角色（引擎必须记为 failed 结算） */
  failSync: Set<string>;
  /** 派发返回 rejected Promise 的角色（.catch 记为 failed 结算） */
  failAsync: Set<string>;
  /** 中断同步抛错的角色（引擎必须落播报但仍重置/推进） */
  failInterrupt: Set<string>;
  /** 中断返回 rejected Promise 的角色（异步分支必须收敛到同一条播报） */
  failInterruptAsync: Set<string>;
}

/** 成员子会话 id：按角色固定，结算钩子反查用它（同一角色重拉 = 同一 id，测试够用） */
function childIdOf(roleId: string): string {
  return `child-${roleId}`;
}

/**
 * 假派发：记录调用形状，并模拟真实派发成功后落库（child_session_id + running），
 * 这样 applySubagentEnd / onMemberSettled 的反查链路与生产一致。
 */
function fakeFlow(db: NodeSqliteDb, gen: IdGen): FakeFlow {
  const fake: FakeFlow = {
    calls: [],
    interrupts: [],
    failSync: new Set(),
    failAsync: new Set(),
    failInterrupt: new Set(),
    failInterruptAsync: new Set(),
    deps: { db, now: () => gen.now() },
  };
  fake.deps = {
    db,
    now: () => gen.now(),
    dispatch: (input) => {
      fake.calls.push({ roomId: input.roomId, roleId: input.roleId, roleName: input.roleName, task: input.task });
      if (fake.failSync.has(input.roleId)) throw new Error(`同步派发失败：${input.roleName}`);
      if (fake.failAsync.has(input.roleId)) return Promise.reject(new Error(`异步派发失败：${input.roleName}`));
      db.prepare(
        "UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = 'running' WHERE room_id = ? AND role_id = ?",
      ).run(childIdOf(input.roleId), input.roleName, input.roomId, input.roleId);
      return undefined;
    },
    interrupt: (input) => {
      fake.interrupts.push({ roomId: input.roomId, roleId: input.roleId });
      if (fake.failInterrupt.has(input.roleId)) throw new Error(`中断通道异常：${input.roleId}`);
      if (fake.failInterruptAsync.has(input.roleId)) return Promise.reject(new Error(`中断通道异步异常：${input.roleId}`));
    },
  };
  return fake;
}

interface Fixture {
  db: NodeSqliteDb;
  gen: IdGen;
  flow: FakeFlow;
  roomId: string;
  roleIds: Record<string, string>;
}

const ROOM_ID = 'room-flow-1';

/**
 * 建房间：角色 → flow 组（图由 build 用真实 roleId 造）→ enableRoom 快照整图。
 * `roleNames` 决定建哪些角色；`build` 返回的图必须通过校验（createTeam 会跑 validateFlowGraph）。
 */
async function seedFlowRoom(
  build: (roleIds: Record<string, string>) => FlowGraph,
  roleNames: readonly string[] = ['开发', '审查'],
): Promise<Fixture> {
  const db = openMemoryDb();
  const gen = makeIdGen();
  const roleIds: Record<string, string> = {};
  for (const name of roleNames) roleIds[name] = createRole(db, { name, description: `${name}的职责`, prompt: `你是${name}。` }, gen).id;
  const team = createTeam(db, { name: '常规任务开发组', kind: 'flow', graph: build(roleIds) }, gen);
  await enableRoom(
    db,
    { sessionId: ROOM_ID, teamId: team.id },
    { sessionCheck: async () => ({ exists: true, blank: true }), gen } satisfies RoomEnableDeps,
  );
  return { db, gen, flow: fakeFlow(db, gen), roomId: ROOM_ID, roleIds };
}

/** 普通任务组房间（手选角色开启 = flow_graph 空） */
async function seedPlainRoom(): Promise<Fixture> {
  const db = openMemoryDb();
  const gen = makeIdGen();
  const dev = createRole(db, { name: '开发', description: '写代码' }, gen).id;
  const review = createRole(db, { name: '审查', description: '审代码' }, gen).id;
  await enableRoom(
    db,
    { sessionId: ROOM_ID, roleIds: [dev, review] },
    { sessionCheck: async () => ({ exists: true, blank: true }), gen } satisfies RoomEnableDeps,
  );
  return { db, gen, flow: fakeFlow(db, gen), roomId: ROOM_ID, roleIds: { 开发: dev, 审查: review } };
}

// ---- 断言小工具 -------------------------------------------------------------------------

/** 系统播报（按房内 seq 顺序） */
function systemTexts(db: NodeSqliteDb, roomId: string): string[] {
  return (db.prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq ASC").all(roomId) as Array<{
    content: string;
  }>).map((row) => row.content);
}

/** 成员行状态（keepSession 断言的唯一事实源） */
function memberRow(db: NodeSqliteDb, roomId: string, roleId: string): { childSessionId: string | null; memberStatus: string } {
  const member = loadDispatchRoom(db, roomId)?.members.find((entry) => entry.roleId === roleId);
  if (member === undefined) throw new Error(`名册里没有 ${roleId}`);
  return { childSessionId: member.childSessionId, memberStatus: member.memberStatus };
}

/** 结算一个成员：先走真实状态机（applySubagentEnd），再触发流程结算钩子——与 host.ts 同序 */
function settle(fixture: Fixture, roleId: string, ok = true): void {
  applySubagentEnd(fixture.db, { id: childIdOf(roleId), stopReason: ok ? 'completed' : 'error' }, fixture.gen.now());
  onMemberSettled(fixture.flow.deps, { roomId: fixture.roomId, roleId, ok });
}

/** 三段式断言（summary/hint/state 都非空，且含指定关键词） */
function expectFlowError(run: () => unknown, code: string, ...phrases: string[]): FlowError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(FlowError);
    const flowError = error as FlowError;
    expect(flowError.code).toBe(code);
    for (const field of ['summary', 'hint', 'state']) {
      expect((flowError as unknown as Record<string, string>)[field]?.length ?? 0).toBeGreaterThan(0);
    }
    const all = `${flowError.summary}\n${flowError.hint}\n${flowError.state}`;
    for (const phrase of phrases) expect(all).toContain(phrase);
    return flowError;
  }
  throw new Error(`应当抛出 FlowError(${code})`);
}

/** 异步失败结算要等一拍微任务（引擎不 await 派发） */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** 当前节点的角色 id 列表 */
function pendingOf(fixture: Fixture): string[] {
  return readFlowState(fixture.db, fixture.roomId)?.pending ?? [];
}

// ---- 常用图 ----------------------------------------------------------------------------

/** G1：start → 开发 → 审查 → end，全是单出边（自动前进） */
function graphSerial(roleIds: Record<string, string>): FlowGraph {
  return {
    nodes: [
      node('s1', 'start', '开始'),
      node('n1', 'agent', '代码开发', '实现功能并自测通过。', [{ roleId: roleIds['开发']! }] ),
      node('n2', 'agent', '代码审查', '审查实现并给出结论。', [{ roleId: roleIds['审查']!, keepSession: true }]),
      node('e1', 'end', '结束'),
    ],
    edges: [edge('e1', 's1', 'n1'), edge('e2', 'n1', 'n2'), edge('e3', 'n2', 'e1')],
  };
}

/** G2：start → 单节点（开发 + 审查并行）→ end */
function graphParallel(roleIds: Record<string, string>): FlowGraph {
  return {
    nodes: [
      node('s1', 'start', '开始'),
      node('n1', 'agent', '并行开发', '开发并审查，一起给出结论。', [
        { roleId: roleIds['开发']! },
        { roleId: roleIds['审查']!, keepSession: true },
      ]),
      node('e1', 'end', '结束'),
    ],
    edges: [edge('e1', 's1', 'n1'), edge('e2', 'n1', 'e1')],
  };
}

/** G3：start → 开发（单出口）→ 判断节点（pass / default 两条出口）→ 审查 / end
 *  v1.14.7 起 Agent 节点恰 1 条出口，分叉只能挂在判断节点上。 */
function graphBranch(roleIds: Record<string, string>): FlowGraph {
  return {
    nodes: [
      node('s1', 'start', '开始'),
      node('n1', 'agent', '代码开发', '实现功能并自测。', [{ roleId: roleIds['开发']! }]),
      node('d1', 'decision', '要不要放行', '读开发产出：测试全绿且无 Critical 就走 pass，否则走默认。'),
      node('n2', 'agent', '代码审查', '审查实现。', [{ roleId: roleIds['审查']! }]),
      node('e1', 'end', '结束'),
    ],
    edges: [
      edge('e1', 's1', 'n1'),
      edge('e2', 'n1', 'd1'),
      edge('e3', 'd1', 'n2', 'pass', { label: '通过', description: '测试全绿、无 Critical' }),
      edge('e4', 'd1', 'e1', DEFAULT_BRANCH_KEY, { description: '还有未解决的问题' }),
      edge('e5', 'n2', 'e1'),
    ],
  };
}

/** G4：start → 开发（保留会话）→ 审查 → 判断节点（默认回 end，fail 回开发 = 回边） */
function graphLoop(roleIds: Record<string, string>): FlowGraph {
  return {
    nodes: [
      node('s1', 'start', '开始'),
      node('n1', 'agent', '代码开发', '改代码。', [{ roleId: roleIds['开发']!, keepSession: true }]),
      node('n2', 'agent', '代码审查', '审查代码。', [{ roleId: roleIds['审查']! }]),
      node('d1', 'decision', '审查结论', '审查通过走默认，仍有问题走 fail 打回开发。'),
      node('e1', 'end', '结束'),
    ],
    edges: [
      edge('e1', 's1', 'n1'),
      edge('e2', 'n1', 'n2'),
      edge('e3', 'n2', 'd1'),
      edge('e4', 'd1', 'e1'),
      edge('e5', 'd1', 'n1', 'fail', { label: '不通过', description: '仍有问题，打回开发' }),
    ],
  };
}

/** G5：start → decision → 开发 / end（判断节点不派发角色） */
function graphDecision(roleIds: Record<string, string>): FlowGraph {
  return {
    nodes: [
      node('s1', 'start', '开始'),
      node('d1', 'decision', '要不要继续', '读需求，判断这一轮要不要开工。'),
      node('n1', 'agent', '代码开发', '实现功能。', [{ roleId: roleIds['开发']! }]),
      node('e1', 'end', '结束'),
    ],
    edges: [
      edge('e1', 's1', 'd1'),
      edge('e2', 'd1', 'n1', 'go', { label: '开工', description: '需求明确，可以开工' }),
      edge('e3', 'd1', 'e1', DEFAULT_BRANCH_KEY, { description: '需求不清或无需开工' }),
      edge('e4', 'n1', 'e1'),
    ],
  };
}

// =========================================================================================
// 纯逻辑（不碰 DB）
// =========================================================================================

const PURE_ROLES = { 开发: 'r-dev', 审查: 'r-review' };

describe('纯逻辑：resolveBranch', () => {
  it('命中 branchKey / 命中 label / 空与 default 走默认 / 未知 key 落默认 / 无默认边返回 null', () => {
    const graph = graphBranch(PURE_ROLES);
    expect(resolveBranch(graph, 'd1', 'pass')).toMatchObject({ matched: 'key', edge: { id: 'e3' } });
    expect(resolveBranch(graph, 'd1', '通过')).toMatchObject({ matched: 'label', edge: { id: 'e3' } });
    expect(resolveBranch(graph, 'd1', '')).toMatchObject({ matched: 'default', edge: { id: 'e4' } });
    expect(resolveBranch(graph, 'd1', 'default')).toMatchObject({ matched: 'default', edge: { id: 'e4' } });
    expect(resolveBranch(graph, 'd1', 'nope')).toMatchObject({ matched: 'fallback-default', edge: { id: 'e4' } });
    // 修复轮 F11：**不**忽略大小写——`Pass` 不是 key 也不是 label → 走默认出口（行为可预期）
    expect(resolveBranch(graph, 'd1', 'Pass')).toMatchObject({ matched: 'fallback-default', edge: { id: 'e4' } });
    // 同源 pass / PASS 可共存时也各自精确命中（不互相顶替）
    const twins: FlowGraph = {
      nodes: graph.nodes,
      edges: [...graph.edges.filter((entry) => entry.id !== 'e3'), edge('upper', 'd1', 'n2', 'PASS', { description: '大写键' })],
    };
    expect(resolveBranch(twins, 'd1', 'pass')).toMatchObject({ matched: 'fallback-default', edge: { id: 'e4' } });
    expect(resolveBranch(twins, 'd1', 'PASS')).toMatchObject({ matched: 'key', edge: { id: 'upper' } });
    expect(resolveBranch(twins, 'd1', 'Pass')).toMatchObject({ matched: 'fallback-default', edge: { id: 'e4' } });
    // 去掉默认边 → 未知 key 无出口（坏图 → paused）
    const noDefault: FlowGraph = { nodes: graph.nodes, edges: graph.edges.filter((entry) => entry.id !== 'e4') };
    expect(resolveBranch(noDefault, 'd1', 'nope')).toEqual({ edge: null, matched: 'none' });
  });
});

describe('纯逻辑：nextNode', () => {
  it('沿分支走；不传分支走默认出口；悬空边 / 无出口按失败返回', () => {
    const graph = graphBranch(PURE_ROLES);
    expect(nextNode(graph, 'd1', 'pass')).toMatchObject({ ok: true, node: { id: 'n2' } });
    expect(nextNode(graph, 'd1', null)).toMatchObject({ ok: true, node: { id: 'e1' } });
    expect(nextNode(graph, 'd1')).toMatchObject({ ok: true, node: { id: 'e1' } });
    expect(nextNode(graph, 'missing')).toEqual({ ok: false, reason: 'node-not-found' });
    const dangling: FlowGraph = {
      nodes: [node('s1', 'start', '开始'), node('n1', 'agent', '开发', 'p', [{ roleId: 'r-dev' }])],
      edges: [edge('e1', 's1', 'n1'), edge('e2', 'n1', 'nope')],
    };
    expect(nextNode(dangling, 'n1')).toEqual({ ok: false, reason: 'dangling-edge' });
    const noOutlet: FlowGraph = { nodes: [node('s1', 'start', '开始')], edges: [] };
    expect(nextNode(noOutlet, 's1')).toEqual({ ok: false, reason: 'no-edge' });
  });
});

describe('纯逻辑：deriveStatus', () => {
  const graph = graphParallel(PURE_ROLES);

  function runOf(patch: Partial<FlowRun>): FlowRun {
    return {
      version: 1,
      task: 't',
      status: 'running',
      nodeId: 'n1',
      nodeStartedAt: '2026-12-10T00:00:01.000Z',
      startedAt: '2026-12-10T00:00:00.000Z',
      endedAt: null,
      endReason: null,
      tasks: {},
      pending: [],
      settled: [],
      failed: [],
      failedNodes: [],
      visitCounts: {},
      visitOrder: [],
      loopCount: 0,
      branchKeys: null,
      branch: null,
      pauseReason: null,
      ...patch,
    };
  }

  it('无 run = idle；图解析不出来 = paused；ended 是终态（坏图也不改）；其余原样返回', () => {
    expect(deriveStatus(null, graph)).toBe('idle');
    expect(deriveStatus(runOf({ status: 'running' }), graph)).toBe('running');
    expect(deriveStatus(runOf({ status: 'running' }), null)).toBe('paused');
    expect(deriveStatus(runOf({ status: 'running', nodeId: 'nope' }), graph)).toBe('paused');
    expect(deriveStatus(runOf({ status: 'ended', endReason: 'end-node' }), null)).toBe('ended');
    expect(deriveStatus(runOf({ status: 'waiting_branch', branchKeys: ['pass'] }), graph)).toBe('waiting_branch');
  });

  // M28-7：`retrying` 是八态里唯一由引擎派生的状态（存储态仍写 running，不落库）
  it('running 且当前节点 visitCounts > 1 → retrying；首次进入仍是 running；ended 优先', () => {
    expect(deriveStatus(runOf({ status: 'running', visitCounts: { n1: 1 } }), graph)).toBe('running');
    expect(deriveStatus(runOf({ status: 'running', visitCounts: {} }), graph)).toBe('running');
    expect(deriveStatus(runOf({ status: 'running', visitCounts: { n1: 2 } }), graph)).toBe('retrying');
    expect(deriveStatus(runOf({ status: 'running', visitCounts: { n1: 9 } }), graph)).toBe('retrying');
    // 计数记在别的节点上不影响当前节点第一次进入
    expect(deriveStatus(runOf({ status: 'running', visitCounts: { n1: 1, e1: 3 } }), graph)).toBe('running');
    // ended 是终态：计数再多也不派生 retrying；坏图仍优先 paused
    expect(deriveStatus(runOf({ status: 'ended', visitCounts: { n1: 5 } }), graph)).toBe('ended');
    expect(deriveStatus(runOf({ status: 'running', visitCounts: { n1: 2 } }), null)).toBe('paused');
  });
});

// =========================================================================================
// 引擎：入口与前检
// =========================================================================================

describe('引擎前检（三段式）', () => {
  it('普通任务组 / 空 task / 未开启 / 坏图 / 重复 start 各自三段式拒绝', async () => {
    const plain = await seedPlainRoom();
    expectFlowError(() => startFlow(plain.flow.deps, { roomId: plain.roomId, task: '做点事' }), 'not-flow-room', '普通任务组');
    expect(flowSnapshot(plain.db, plain.roomId)).toEqual({ kind: 'plain' });

    const serial = await seedFlowRoom(graphSerial);
    expectFlowError(() => startFlow(serial.flow.deps, { roomId: serial.roomId, task: '   ' }), 'task-required', 'task');
    expectFlowError(() => startFlow(serial.flow.deps, { roomId: 'room-missing', task: '做点事' }), 'room-not-enabled');

    // 坏图：直接把房间快照改成不可解析的 JSON（开房后的脏数据）
    const broken = await seedFlowRoom(graphSerial);
    broken.db.prepare('UPDATE rooms SET flow_graph = ? WHERE id = ?').run('{ not json', broken.roomId);
    expectFlowError(() => startFlow(broken.flow.deps, { roomId: broken.roomId, task: '做点事' }), 'graph-invalid');
  });

  it('已有进行中 run → run-active；ended 之后可以再 start（覆盖旧记录）', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '第一轮' });
    expectFlowError(() => startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '第二轮' }), 'run-active', '第一轮');

    // 结算完两个角色 → 走到 end（ended）→ 再 start 允许，run 记录被覆盖
    settle(fixture, fixture.roleIds['开发']!);
    settle(fixture, fixture.roleIds['审查']!);
    expect(readFlowState(fixture.db, fixture.roomId)?.status).toBe('ended');
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '第二轮' });
    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.task).toBe('第二轮');
    expect(run.status).toBe('running');
    expect(run.endedAt).toBeNull();
    expect(run.endReason).toBeNull();
  });

  it('stop / decide 在无 run 时给 run-idle', async () => {
    const fixture = await seedFlowRoom(graphSerial);
    expectFlowError(() => stopFlow(fixture.flow.deps, { roomId: fixture.roomId }), 'run-idle');
    expectFlowError(() => decideFlow(fixture.flow.deps, { roomId: fixture.roomId, branch: 'pass' }), 'run-idle');
  });
});

// =========================================================================================
// 引擎：start / 并行派发 / 结算
// =========================================================================================

describe('start 与并行派发', () => {
  it('start 进入 start 的后继，并把节点 prompt 注入每个角色的派发任务', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    const snapshot = startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });

    // 进入的是 start 的后继（不是 start 本身）
    expect(snapshot.kind).toBe('flow');
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    expect(snapshot.nodeId).toBe('n1');
    expect(snapshot.nodeTitle).toBe('并行开发');
    expect(snapshot.nodeIndex).toBe(2); // graph.nodes 下标 + 1
    expect(snapshot.nodeCount).toBe(3);
    expect(snapshot.nodeStatus).toBe('running');
    expect(snapshot.nodePrompt).toBe('开发并审查，一起给出结论。');
    expect(snapshot.task).toBe('做登录页');
    expect(snapshot.startedAt).not.toBeNull();
    expect(snapshot.pending).toBe(false);
    // §41：start 本身不会被进入（visitCounts 没它），视图额外给出 startNodeId 供轨道展示已执行
    expect(snapshot.startNodeId).toBe('s1');

    // 每个角色一次 dispatch，任务文本 = prompt + 标题 + 出口说明
    expect(fixture.flow.calls).toHaveLength(2);
    for (const call of fixture.flow.calls) {
      expect(call.roomId).toBe(fixture.roomId);
      expect(call.task).toContain('开发并审查，一起给出结论。');
      expect(call.task).toContain('节点：并行开发');
      expect(call.task).toContain('本步有 1 条出口');
      expect(call.task).toContain('走哪条出口由 Lead 判断');
    }
    expect(fixture.flow.calls.map((call) => call.roleName).sort()).toEqual(['审查', '开发']);

    // pending 齐全（并行派发的真正依据）
    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect([...run.pending].sort()).toEqual([fixture.roleIds['开发']!, fixture.roleIds['审查']!].sort());
    expect(run.settled).toEqual([]);
    expect(run.failed).toEqual([]);
    expect(run.visitOrder).toEqual(['n1']);
    expect(run.visitCounts).toEqual({ n1: 1 });
    expect(run.tasks['n1']).toContain('开发并审查，一起给出结论。');
    expect(memberRow(fixture.db, fixture.roomId, fixture.roleIds['开发']!).memberStatus).toBe('running');

    // 播报「进入第 1 步」
    expect(systemTexts(fixture.db, fixture.roomId).some((text) => text.includes('进入第 1 步 · 并行开发'))).toBe(true);
  });

  it('部分结算只缩小 pending（节点未完成，状态仍 running）', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;

    settle(fixture, dev);
    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('running');
    expect(run.pending).toEqual([review]);
    expect(run.settled).toEqual([dev]);
    expect(run.failed).toEqual([]);
    expect(run.nodeId).toBe('n1');
    expect(memberRow(fixture.db, fixture.roomId, dev).memberStatus).toBe('idle');
    expect(memberRow(fixture.db, fixture.roomId, review).memberStatus).toBe('running');
  });

  it('全部结算且单出边 → 自动前进到下一节点并派发它的角色（不需要 Lead 操作）', async () => {
    const fixture = await seedFlowRoom(graphSerial);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;

    settle(fixture, dev);
    const run = readFlowState(fixture.db, fixture.roomId)!;
    // 自动前进：当前节点变成 n2，pending 换成 n2 的角色，dispatch 已再次触发
    expect(run.nodeId).toBe('n2');
    expect(run.status).toBe('running');
    expect(run.pending).toEqual([review]);
    expect(run.visitCounts).toEqual({ n1: 1, n2: 1 });
    expect(run.visitOrder).toEqual(['n1', 'n2']);
    expect(fixture.flow.calls.at(-1)?.roleId).toBe(review);
    expect(fixture.flow.calls.at(-1)?.task).toContain('审查实现并给出结论。');
    // 离开 n1：开发 keepSession=false 重置；n2 的审查 keepSession=true 尚未离开
    expect(memberRow(fixture.db, fixture.roomId, dev)).toEqual({ childSessionId: null, memberStatus: 'reset' });

    settle(fixture, review);
    expect(readFlowState(fixture.db, fixture.roomId)?.status).toBe('ended');
  });

  it('成员失败不会推进：节点进入失败暂停并给出原因（v1.16 / W1）', async () => {
    const fixture = await seedFlowRoom(graphBranch);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    const dev = fixture.roleIds['开发']!;
    settle(fixture, dev, false);
    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('paused');
    expect(run.pauseKind).toBe('member-failure');
    expect(run.pending).toEqual([]);
    expect(run.nodeId).toBe('n1');
    expect(run.failed).toEqual([dev]);
    expect(run.settled).toEqual([]); // 失败角色只进 failed，不再同时进 settled
    expect(run.failedNodes).toEqual(['n1']);
    expect(run.pauseReason).toContain('节点「代码开发」');
    expect(run.pauseReason).toContain('开发');
    // 成员行先按真实状态机落到 error，离开节点时再被 keepSession=false 重置
    expect(systemTexts(fixture.db, fixture.roomId).some((text) => text.includes('执行出错'))).toBe(true);
    expect(
      systemTexts(fixture.db, fixture.roomId).some(
        (text) => text.includes('流程已暂停') && text.includes('action:"retry"'),
      ),
    ).toBe(true);
  });

  it('全部结算且出边 > 1 → waiting_branch + 播报可选分支', async () => {
    const fixture = await seedFlowRoom(graphBranch);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    settle(fixture, fixture.roleIds['开发']!);

    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('waiting_branch');
    expect(run.pending).toEqual([]);
    expect(run.branchKeys).toEqual(['pass', 'default']);
    const snapshot = flowSnapshot(fixture.db, fixture.roomId);
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    expect(snapshot.nodeStatus).toBe('waiting_branch');
    expect(snapshot.pending).toBe(true);
    expect(snapshot.branches).toEqual([
      { key: 'pass', label: '通过', description: '测试全绿、无 Critical', isDefault: false },
      { key: 'default', label: null, description: '还有未解决的问题', isDefault: true },
    ]);
    // 判断节点进入即 waiting_branch：播报是「进入第 N 步 · 要不要放行 · 判断节点…等待 Lead 选择分支：…」
    const waiting = systemTexts(fixture.db, fixture.roomId).filter((text) => text.includes('等待 Lead 选择分支：'));
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toContain('pass');
    expect(waiting[0]).toContain('测试全绿、无 Critical');
    expect(waiting[0]).toContain('default（还有未解决的问题）（默认）');
  });

  it('status 回执含 nodePrompt 与 outputs（本节点内每角色最后一条，截断 2000 字）', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    const long = 'x'.repeat(2500);
    for (const [roleId, name, content] of [
      [dev, '开发', '第一版实现'],
      [dev, '开发', long],
      [review, '审查', '看过一遍'],
    ] as const) {
      insertRoomMessage(fixture.db, {
        roomId: fixture.roomId,
        kind: 'member',
        authorRoleId: roleId,
        authorName: name,
        content,
        ts: fixture.gen.now(),
        sourceSession: null,
        sourceSeq: null,
        meta: null,
      });
    }
    const snapshot = flowSnapshot(fixture.db, fixture.roomId);
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    expect(snapshot.nodePrompt).toBe('开发并审查，一起给出结论。');
    expect(snapshot.outputs).toHaveLength(2);
    const devOutput = snapshot.outputs.find((output) => output.roleName === '开发')!;
    expect(devOutput.content).toHaveLength(2000);
    expect(snapshot.outputs.find((output) => output.roleName === '审查')?.content).toBe('看过一遍');
    // roles 的 memberStatus 原样透出（这里把开发手工置成 reset，验证不会被映射成别的词）
    clearMemberSession(fixture.db, fixture.roomId, dev);
    const afterReset = flowSnapshot(fixture.db, fixture.roomId);
    if (afterReset.kind !== 'flow') throw new Error('unreachable');
    expect(afterReset.roles.find((role) => role.roleId === dev)?.memberStatus).toBe('reset');
  });

  it('重复结算幂等：pending 不含该角色的事件被忽略，不重复推进', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    const dev = fixture.roleIds['开发']!;
    settle(fixture, dev);
    const before = readFlowState(fixture.db, fixture.roomId)!;
    const callsBefore = fixture.flow.calls.length;
    onMemberSettled(fixture.flow.deps, { roomId: fixture.roomId, roleId: dev, ok: false });
    const after = readFlowState(fixture.db, fixture.roomId)!;
    expect(after.pending).toEqual(before.pending);
    expect(after.settled).toEqual(before.settled);
    expect(after.failed).toEqual(before.failed);
    expect(fixture.flow.calls.length).toBe(callsBefore);
  });

  it('派发失败（同步抛错 / Promise reject）记录错误文本，并在在跑成员结算后暂停（W1/W2）', async () => {
    const sync = await seedFlowRoom(graphParallel);
    const dev = sync.roleIds['开发']!;
    const review = sync.roleIds['审查']!;
    sync.flow.failSync.add(dev);
    startFlow(sync.flow.deps, { roomId: sync.roomId, task: '做登录页' });
    let run = readFlowState(sync.db, sync.roomId)!;
    expect(run.pending).toEqual([review]);
    expect(run.failed).toEqual([dev]);
    expect(run.status).toBe('running');
    expect(run.failures?.[0]).toMatchObject({ nodeId: 'n1', roleId: dev, kind: 'dispatch' });
    expect(run.failures?.[0]?.message).toContain('同步派发失败：开发');
    // 还有一个在跑成员：先等它结算，之后失败角色让节点明确暂停（不再静默推进）
    settle(sync, review);
    run = readFlowState(sync.db, sync.roomId)!;
    expect(run.status).toBe('paused');
    expect(run.pauseKind).toBe('member-failure');
    expect(run.pauseReason).toContain('派发失败');
    expect(run.pauseReason).toContain('同步派发失败：开发');

    const asyncFailed = await seedFlowRoom(graphParallel);
    const asyncDev = asyncFailed.roleIds['开发']!;
    const asyncReview = asyncFailed.roleIds['审查']!;
    asyncFailed.flow.failAsync.add(asyncDev);
    startFlow(asyncFailed.flow.deps, { roomId: asyncFailed.roomId, task: '做登录页' });
    expect(readFlowState(asyncFailed.db, asyncFailed.roomId)?.pending).toContain(asyncDev);
    await flush();
    let after = readFlowState(asyncFailed.db, asyncFailed.roomId)!;
    expect(after.pending).not.toContain(asyncDev);
    expect(after.failed).toContain(asyncDev);
    expect(after.failures?.[0]?.message).toContain('异步派发失败：开发');
    expect(after.status).toBe('running'); // 审查仍在跑
    settle(asyncFailed, asyncReview);
    after = readFlowState(asyncFailed.db, asyncFailed.roomId)!;
    expect(after.status).toBe('paused');
    expect(after.pauseReason).toContain('异步派发失败：开发');
  });

  it('不解析 FLOW_BRANCH：成员产出里写了分支标记也不影响走向', async () => {
    const fixture = await seedFlowRoom(graphBranch);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    insertRoomMessage(fixture.db, {
      roomId: fixture.roomId,
      kind: 'member',
      authorRoleId: fixture.roleIds['开发']!,
      authorName: '开发',
      content: '实现完成。\nFLOW_BRANCH: pass',
      ts: fixture.gen.now(),
      sourceSession: null,
      sourceSeq: null,
      meta: null,
    });
    settle(fixture, fixture.roleIds['开发']!);
    const run = readFlowState(fixture.db, fixture.roomId)!;
    // 仍然是「等待 Lead 选择分支」，没有按 FLOW_BRANCH 自动走 pass（开发节点自动前进到判断节点 d1）
    expect(run.status).toBe('waiting_branch');
    expect(run.nodeId).toBe('d1');
    // n1 只有一条默认出口，自动前进记的是 default；成员文本里的 FLOW_BRANCH: pass 没有被解析
    expect(run.branch).toBe('default');
    expect(run.branchKeys).toEqual(['pass', 'default']);
  });
});

// =========================================================================================
// 引擎：并发队列 maxParallel（v1.16 / W3）与失败原因（W2）
// =========================================================================================

describe('并发队列 maxParallel（v1.16 / W3）', () => {
  const NAMES = ['一', '二', '三', '四', '五'] as const;

  function fiveRoleGraph(ids: Record<string, string>, maxParallel?: number): FlowGraph {
    const agent = node(
      'n1',
      'agent',
      '五角色并行',
      '五个角色一起做。',
      NAMES.map((name) => ({ roleId: ids[name]! })),
    );
    if (maxParallel !== undefined) agent.maxParallel = maxParallel;
    return {
      nodes: [node('s1', 'start', '开始'), agent, node('e1', 'end', '结束')],
      edges: [edge('e1', 's1', 'n1'), edge('e2', 'n1', 'e1')],
    };
  }

  function seedFive(maxParallel?: number): Promise<Fixture> {
    return seedFlowRoom((ids) => fiveRoleGraph(ids, maxParallel), NAMES);
  }

  function idsOf(fixture: Fixture): string[] {
    return NAMES.map((name) => fixture.roleIds[name]!);
  }

  it('缺省 maxParallel=2：5 角色节点同时最多 2 个在跑，成功后按声明顺序补位', async () => {
    const fixture = await seedFive();
    const ids = idsOf(fixture);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '五角色并行任务' });
    expect(fixture.flow.calls.map((call) => call.roleId)).toEqual(ids.slice(0, 2));
    let run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.pending).toEqual([ids[0]!, ids[1]!]);
    expect(run.queued).toEqual(ids.slice(2));
    expect(run.status).toBe('running');

    settle(fixture, ids[0]!);
    run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.pending).toEqual([ids[1]!, ids[2]!]);
    expect(run.queued).toEqual(ids.slice(3));
    expect(fixture.flow.calls.map((call) => call.roleId)).toEqual(ids.slice(0, 3));
    expect(run.settled).toEqual([ids[0]!]);

    settle(fixture, ids[1]!);
    run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.pending).toEqual([ids[2]!, ids[3]!]);
    expect(run.queued).toEqual([ids[4]!]);

    settle(fixture, ids[2]!);
    run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.pending).toEqual([ids[3]!, ids[4]!]);
    expect(run.queued).toEqual([]);

    settle(fixture, ids[3]!);
    settle(fixture, ids[4]!);
    expect(readFlowState(fixture.db, fixture.roomId)?.status).toBe('ended');
    expect(fixture.flow.calls).toHaveLength(5);
    expect(new Set(fixture.flow.calls.map((call) => call.roleId))).toEqual(new Set(ids));
  });

  it('maxParallel=3：一次派发 3 个，剩余 2 个排队', async () => {
    const fixture = await seedFive(3);
    const ids = idsOf(fixture);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '三并发' });
    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.pending).toEqual([ids[0]!, ids[1]!, ids[2]!]);
    expect(run.queued).toEqual([ids[3]!, ids[4]!]);
    expect(fixture.flow.calls.map((call) => call.roleId)).toEqual(ids.slice(0, 3));
  });

  it('失败后停止派发队列；retry 只重派失败 + 排队，已成功角色不重派', async () => {
    const fixture = await seedFive();
    const ids = idsOf(fixture);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '失败后停止队列' });
    settle(fixture, ids[0]!, false);
    let run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('running'); // 二仍在跑
    expect(run.pending).toEqual([ids[1]!]);
    expect(run.failed).toEqual([ids[0]!]);
    expect(run.queued).toEqual(ids.slice(2));
    expect(fixture.flow.calls).toHaveLength(2); // 失败后不再从队列派发

    settle(fixture, ids[1]!);
    run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('paused');
    expect(run.pauseKind).toBe('member-failure');
    expect(run.pending).toEqual([]);
    expect(run.failed).toEqual([ids[0]!]);
    expect(run.queued).toEqual(ids.slice(2));
    expect(run.pauseReason).toContain('另有 3 个角色排队未派发');
    expect(fixture.flow.calls).toHaveLength(2);

    const beforeRetry = readFlowState(fixture.db, fixture.roomId)!;
    retryFlow(fixture.flow.deps, { roomId: fixture.roomId });
    run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('running');
    expect(run.pending).toEqual([ids[0]!, ids[2]!]);
    expect(run.queued).toEqual([ids[3]!, ids[4]!]);
    expect(run.settled).toEqual([ids[1]!]); // 已成功的二不重派
    expect(run.failed).toEqual([]);
    expect(run.visitCounts).toEqual(beforeRetry.visitCounts);
    expect(fixture.flow.calls.map((call) => call.roleId)).toEqual([ids[0]!, ids[1]!, ids[0]!, ids[2]!]);

    settle(fixture, ids[0]!);
    settle(fixture, ids[2]!);
    settle(fixture, ids[3]!);
    settle(fixture, ids[4]!);
    expect(readFlowState(fixture.db, fixture.roomId)?.status).toBe('ended');
  });

  it('stop 清空 queued：只中断已派发角色，队列不残留', async () => {
    const fixture = await seedFive();
    const ids = idsOf(fixture);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '停止清队列' });
    const snapshot = stopFlow(fixture.flow.deps, { roomId: fixture.roomId });
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('ended');
    expect(run.pending).toEqual([]);
    expect(run.queued).toEqual([]);
    expect(snapshot.endReason).toBe('stopped');
    expect(fixture.flow.interrupts.map((entry) => entry.roleId)).toEqual(ids.slice(0, 2));
  });
});

describe('失败原因（v1.16 / W2）与 retry 前置（W1）', () => {
  it('失败详情写入 failures 与 pauseReason：角色名 + 原因摘要随暂停透出', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '失败原因' });
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    onMemberSettled(fixture.flow.deps, {
      roomId: fixture.roomId,
      roleId: dev,
      ok: false,
      reason: '未知 agentPreset role-doc-reader',
      kind: 'member',
    });
    let run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('running'); // 审查仍在跑，先记录原因
    expect(run.failures?.[0]).toMatchObject({
      nodeId: 'n1',
      roleId: dev,
      roleName: '开发',
      kind: 'member',
      message: '未知 agentPreset role-doc-reader',
    });
    settle(fixture, review);
    run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('paused');
    expect(run.pauseReason).toContain('节点「并行开发」');
    expect(run.pauseReason).toContain('开发（未知 agentPreset role-doc-reader）');
  });

  it('无错误文本时不伪造：使用保守占位（真实 stopReason 由宿主传入）', async () => {
    const fixture = await seedFlowRoom(graphBranch);
    const dev = fixture.roleIds['开发']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '无原因' });
    settle(fixture, dev, false);
    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.failures?.[0]?.message).toBe('成员执行失败（未返回错误原因）');
    expect(run.pauseReason).toContain('成员执行失败（未返回错误原因）');
  });

  it('retry 前置：未暂停 / 结构暂停 / 旧 run（无 pauseKind）都 retry-unavailable 三段式', async () => {
    const running = await seedFlowRoom(graphParallel);
    startFlow(running.flow.deps, { roomId: running.roomId, task: '未暂停' });
    expectFlowError(() => retryFlow(running.flow.deps, { roomId: running.roomId }), 'retry-unavailable', '不在暂停态');

    const graphPaused = await seedFlowRoom(graphParallel);
    startFlow(graphPaused.flow.deps, { roomId: graphPaused.roomId, task: '结构暂停' });
    const other: FlowGraph = {
      nodes: [node('s9', 'start', '开始'), node('e9', 'end', '结束')],
      edges: [edge('x1', 's9', 'e9')],
    };
    graphPaused.db
      .prepare('UPDATE rooms SET flow_graph = ? WHERE id = ?')
      .run(JSON.stringify(other), graphPaused.roomId);
    settle(graphPaused, graphPaused.roleIds['开发']!);
    settle(graphPaused, graphPaused.roleIds['审查']!);
    const paused = readFlowState(graphPaused.db, graphPaused.roomId)!;
    expect(paused.status).toBe('paused');
    expect(paused.pauseKind).toBe('graph');
    expectFlowError(() => retryFlow(graphPaused.flow.deps, { roomId: graphPaused.roomId }), 'retry-unavailable', '结构');

    const legacy = await seedFlowRoom(graphParallel);
    startFlow(legacy.flow.deps, { roomId: legacy.roomId, task: '旧 run' });
    const raw = readFlowState(legacy.db, legacy.roomId)!;
    raw.status = 'paused';
    raw.pending = [];
    raw.failed = [legacy.roleIds['开发']!];
    raw.queued = [];
    delete raw.pauseKind;
    legacy.db
      .prepare('UPDATE rooms SET flow_run = ? WHERE id = ?')
      .run(JSON.stringify(raw), legacy.roomId);
    expectFlowError(() => retryFlow(legacy.flow.deps, { roomId: legacy.roomId }), 'retry-unavailable', '旧版本');
  });
});

// =========================================================================================
// 引擎：decide
// =========================================================================================

describe('decide（Lead 判断分支）', () => {
  it('命中 branchKey → 走该边并播报选择', async () => {
    const fixture = await seedFlowRoom(graphBranch);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    settle(fixture, fixture.roleIds['开发']!);

    const snapshot = decideFlow(fixture.flow.deps, { roomId: fixture.roomId, branch: 'pass' });
    expect(snapshot.kind).toBe('flow');
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    expect(snapshot.nodeId).toBe('n2');
    expect(snapshot.nodeTitle).toBe('代码审查');
    expect(snapshot.nodeStatus).toBe('running');
    expect(snapshot.note).toBeUndefined();
    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.branch).toBe('pass');
    expect(run.pending).toEqual([fixture.roleIds['审查']!]);
    expect(fixture.flow.calls.at(-1)?.task).toContain('审查实现。');
    expect(systemTexts(fixture.db, fixture.roomId).some((text) => text.includes('Lead 选择分支：pass → 代码审查'))).toBe(true);
  });

  it('命中 label（显示文案也算命中）→ 走 label 所在的边', async () => {
    const fixture = await seedFlowRoom(graphBranch);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    settle(fixture, fixture.roleIds['开发']!);
    const snapshot = decideFlow(fixture.flow.deps, { roomId: fixture.roomId, branch: '通过' });
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    expect(snapshot.nodeId).toBe('n2');
    expect(readFlowState(fixture.db, fixture.roomId)?.branch).toBe('pass');
  });

  it('未知 key / 空 / default → 走默认出口 + 回执 note（不报错、不暂停）', async () => {
    for (const branch of ['nope', '', 'default']) {
      const fixture = await seedFlowRoom(graphBranch);
      startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
      settle(fixture, fixture.roleIds['开发']!);
      const snapshot = decideFlow(fixture.flow.deps, { roomId: fixture.roomId, branch });
      if (snapshot.kind !== 'flow') throw new Error('unreachable');
      expect(snapshot.note, `branch=${branch}`).toBeTruthy();
      expect(snapshot.note).toContain('已走默认出口「default」');
      const run = readFlowState(fixture.db, fixture.roomId)!;
      expect(run.status).toBe('ended');
      expect(run.endReason).toBe('end-node');
      expect(run.branch).toBe('default');
    }
  });

  it('reason 落 system 播报；非 waiting_branch 的 decide 三段式拒绝', async () => {
    const fixture = await seedFlowRoom(graphBranch);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    // 还在 running（角色未结算）→ run-not-waiting
    expectFlowError(() => decideFlow(fixture.flow.deps, { roomId: fixture.roomId, branch: 'pass' }), 'run-not-waiting', '执行中');
    settle(fixture, fixture.roleIds['开发']!);
    decideFlow(fixture.flow.deps, { roomId: fixture.roomId, branch: 'pass', reason: '测试全绿' });
    const line = systemTexts(fixture.db, fixture.roomId).find((text) => text.startsWith('Lead 选择分支：pass'));
    expect(line).toContain('原因：测试全绿');
  });

  it('decision 节点：进入即 waiting_branch，不派发角色', async () => {
    const fixture = await seedFlowRoom(graphDecision);
    const snapshot = startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '要不要开工' });
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    expect(snapshot.nodeId).toBe('d1');
    expect(snapshot.nodePrompt).toBe('读需求，判断这一轮要不要开工。');
    expect(snapshot.nodeStatus).toBe('waiting_branch');
    expect(snapshot.branches.map((branch) => branch.key)).toEqual(['go', 'default']);
    expect(fixture.flow.calls).toEqual([]);
    expect(readFlowState(fixture.db, fixture.roomId)?.tasks['d1']).toContain('判断节点');

    decideFlow(fixture.flow.deps, { roomId: fixture.roomId, branch: 'go' });
    expect(fixture.flow.calls.map((call) => call.roleName)).toEqual(['开发']);
    expect(readFlowState(fixture.db, fixture.roomId)?.nodeId).toBe('n1');
  });
});

// =========================================================================================
// 引擎：keepSession / end / stop / 回边
// =========================================================================================

describe('keepSession（离开节点时重置或保留）', () => {
  it('keepSession=false 重置（child 清空 + reset），true 保留（仍 idle 且 child 在）', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    settle(fixture, dev);
    settle(fixture, review);

    expect(readFlowState(fixture.db, fixture.roomId)?.status).toBe('ended');
    expect(memberRow(fixture.db, fixture.roomId, dev)).toEqual({ childSessionId: null, memberStatus: 'reset' });
    expect(memberRow(fixture.db, fixture.roomId, review)).toEqual({ childSessionId: childIdOf(review), memberStatus: 'idle' });
  });

  it('未绑定本节点的角色不动（离开 n1 只处理 n1 绑定的角色）', async () => {
    const fixture = await seedFlowRoom(graphBranch);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    // 先让审查有一条会话（模拟它之前在别的节点跑过；本轮 n1 只绑开发）
    fixture.db.prepare(
      "UPDATE room_members SET child_session_id = ?, member_status = 'idle' WHERE room_id = ? AND role_id = ?",
    ).run(childIdOf(review), fixture.roomId, review);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    settle(fixture, dev); // n1 → waiting_branch
    decideFlow(fixture.flow.deps, { roomId: fixture.roomId, branch: 'default' }); // 走默认出口 → end
    expect(readFlowState(fixture.db, fixture.roomId)?.status).toBe('ended');
    expect(memberRow(fixture.db, fixture.roomId, review)).toEqual({ childSessionId: childIdOf(review), memberStatus: 'idle' });
    expect(memberRow(fixture.db, fixture.roomId, dev)).toEqual({ childSessionId: null, memberStatus: 'reset' });
  });
});

describe('end 节点收尾', () => {
  it('到 end → ended / end-node / endedAt，播报「流程结束 · 经过 N 个节点」，记录保留', async () => {
    const fixture = await seedFlowRoom(graphSerial);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    settle(fixture, fixture.roleIds['开发']!);
    settle(fixture, fixture.roleIds['审查']!);

    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('ended');
    expect(run.endReason).toBe('end-node');
    expect(run.nodeId).toBe('e1');
    expect(run.endedAt).not.toBeNull();
    expect(run.visitOrder).toEqual(['n1', 'n2', 'e1']);
    expect(run.pending).toEqual([]);
    const texts = systemTexts(fixture.db, fixture.roomId);
    expect(texts.some((text) => text === '流程结束 · 经过 3 个节点')).toBe(true);

    const snapshot = flowSnapshot(fixture.db, fixture.roomId);
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    expect(snapshot.nodeStatus).toBe('ended');
    expect(snapshot.endReason).toBe('end-node');
    expect(snapshot.nodeTitle).toBe('结束');
    expect(snapshot.branchKeys).toBeUndefined();
    expect(snapshot.pending).toBe(false);
    // ended 是终态但记录保留：再读仍是 ended
    expect(readFlowState(fixture.db, fixture.roomId)?.status).toBe('ended');
  });
});

describe('stop', () => {
  it('pending 角色一律中断 + 重置（keepSession=true 也一样），endReason=stopped', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    expect(memberRow(fixture.db, fixture.roomId, review).memberStatus).toBe('running');

    const snapshot = stopFlow(fixture.flow.deps, { roomId: fixture.roomId });
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    expect(snapshot.nodeStatus).toBe('ended');
    expect(snapshot.endReason).toBe('stopped');
    expect(snapshot.pending).toBe(false);

    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('ended');
    expect(run.pending).toEqual([]);
    expect(run.endedAt).not.toBeNull();
    // 两个角色都在 pending 里：即使审查 keepSession=true 也被中断 + 重置
    expect(fixture.flow.interrupts.map((call) => call.roleId).sort()).toEqual([dev, review].sort());
    expect(memberRow(fixture.db, fixture.roomId, dev)).toEqual({ childSessionId: null, memberStatus: 'reset' });
    expect(memberRow(fixture.db, fixture.roomId, review)).toEqual({ childSessionId: null, memberStatus: 'reset' });
    expect(systemTexts(fixture.db, fixture.roomId).some((text) => text.startsWith('流程已停止'))).toBe(true);

    // 已停止再 stop → run-idle（没有可停止的运行）
    expectFlowError(() => stopFlow(fixture.flow.deps, { roomId: fixture.roomId }), 'run-idle', '已经结束');
  });
});

describe('回边（不限次数）', () => {
  it('走回边 → loopCount+1、visitCounts 累加、visitOrder 去重', async () => {
    const fixture = await seedFlowRoom(graphLoop);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '迭代登录页' });
    // 首次进入 n1：存储态 running，visitCounts=1 → 状态条 running（不派生 retrying）
    const first = flowSnapshot(fixture.db, fixture.roomId);
    expect(first.kind === 'flow' ? first.nodeStatus : null).toBe('running');
    settle(fixture, dev); // n1 → n2
    settle(fixture, review); // n2 → waiting_branch
    expect(readFlowState(fixture.db, fixture.roomId)?.status).toBe('waiting_branch');

    decideFlow(fixture.flow.deps, { roomId: fixture.roomId, branch: 'fail' });
    let run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.nodeId).toBe('n1');
    expect(run.status).toBe('running');
    expect(run.loopCount).toBe(1);
    expect(run.visitCounts).toEqual({ n1: 2, n2: 1, d1: 1 });
    expect(run.visitOrder).toEqual(['n1', 'n2', 'd1']);
    expect(run.pending).toEqual([dev]);
    // M28-7：同一节点第二次进入（回边）→ 引擎派生 retrying；存储态仍是 running
    const retryView = flowSnapshot(fixture.db, fixture.roomId);
    expect(retryView.kind === 'flow' ? retryView.nodeStatus : null).toBe('retrying');
    expect(readFlowState(fixture.db, fixture.roomId)?.status).toBe('running');
    // 审查 keepSession=false → 打回时已重置
    expect(memberRow(fixture.db, fixture.roomId, review)).toEqual({ childSessionId: null, memberStatus: 'reset' });

    // 再走一轮 → 第二次回边
    settle(fixture, dev);
    settle(fixture, review);
    decideFlow(fixture.flow.deps, { roomId: fixture.roomId, branch: '不通过' });
    run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.loopCount).toBe(2);
    expect(run.visitCounts).toEqual({ n1: 3, n2: 2, d1: 2 });
    // 默认出口收尾
    settle(fixture, dev);
    settle(fixture, review);
    decideFlow(fixture.flow.deps, { roomId: fixture.roomId, branch: 'default' });
    run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('ended');
    expect(run.endReason).toBe('end-node');
    expect(systemTexts(fixture.db, fixture.roomId)).toContain('流程结束 · 经过 4 个节点');
  });
});

describe('暂停原因 pauseReason（M28-7 / §9.2 paused tooltip）', () => {
  it('坏图暂停时写入原因摘要并随快照透出；旧 run 缺字段读成 null', async () => {
    const fixture = await seedFlowRoom(graphSerial);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    expect(readFlowState(fixture.db, fixture.roomId)?.pauseReason ?? null).toBeNull();

    fixture.db.prepare('UPDATE rooms SET flow_graph = ? WHERE id = ?').run('{ not json', fixture.roomId);
    settle(fixture, fixture.roleIds['开发']!);
    const paused = readFlowState(fixture.db, fixture.roomId)!;
    expect(paused.status).toBe('paused');
    expect(typeof paused.pauseReason).toBe('string');
    expect(paused.pauseReason).toContain('无法解析');
    const view = flowSnapshot(fixture.db, fixture.roomId);
    expect(view.kind === 'flow' ? view.pauseReason : null).toBe(paused.pauseReason);
  });

  it('旧 run（M28-6 形状，无 pauseReason/failedNodes）读成 null / []，start 时清空', async () => {
    const fixture = await seedFlowRoom(graphSerial);
    // 手工写一条旧形状的 ended run：没有两个新字段
    fixture.db.prepare('UPDATE rooms SET flow_run = ? WHERE id = ?').run(
      JSON.stringify({
        version: 1,
        task: '上一轮',
        status: 'ended',
        nodeId: 'e1',
        nodeStartedAt: '2026-12-10T00:00:02.000Z',
        startedAt: '2026-12-10T00:00:00.000Z',
        endedAt: '2026-12-10T00:00:03.000Z',
        endReason: 'stopped',
        tasks: {},
        pending: [],
        settled: [],
        failed: [],
        visitCounts: { n1: 1 },
        visitOrder: ['n1', 'n2', 'e1'],
        loopCount: 0,
        branchKeys: null,
        branch: null,
      }),
      fixture.roomId,
    );
    const legacy = readFlowState(fixture.db, fixture.roomId)!;
    expect(legacy.pauseReason).toBeNull();
    expect(legacy.failedNodes).toEqual([]);
    expect(legacy.queued).toEqual([]);
    expect(legacy.pauseKind).toBeNull();
    expect(legacy.failures).toEqual([]);

    // ended 可以再 start：新 run 把这两个字段归零（上一轮的暂停原因不带到下一轮）
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '第二轮' });
    const fresh = readFlowState(fixture.db, fixture.roomId)!;
    expect(fresh.pauseReason).toBeNull();
    expect(fresh.failedNodes).toEqual([]);
    expect(fresh.queued).toEqual([]);
    expect(fresh.pauseKind).toBeNull();
    expect(fresh.failures).toEqual([]);
  });
});

describe('历史失败节点 failedNodes（M28-7 / §9.4 轨道 `!`）', () => {
  it('失败记当前节点并随暂停可见；retry 成功后移除当前节点；下一节点失败只记新节点；start 清空', async () => {
    const fixture = await seedFlowRoom(graphSerial);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    expect(readFlowState(fixture.db, fixture.roomId)!.failedNodes).toEqual([]);

    settle(fixture, dev, false); // n1 失败 → 暂停（不前进）
    const pausedN1 = readFlowState(fixture.db, fixture.roomId)!;
    expect(pausedN1.status).toBe('paused');
    expect(pausedN1.failed).toEqual([dev]);
    expect(pausedN1.failedNodes).toEqual(['n1']);
    // 客户端契约字段：快照透出（暂停期间 `!` 可见）
    const view = flowSnapshot(fixture.db, fixture.roomId);
    expect(view.kind === 'flow' ? view.failedNodes : null).toEqual(['n1']);

    // retry 只重派失败角色，成功后从 failedNodes 移除当前节点（n1），然后推进到 n2
    retryFlow(fixture.flow.deps, { roomId: fixture.roomId });
    const retried = readFlowState(fixture.db, fixture.roomId)!;
    expect(retried.status).toBe('running');
    expect(retried.pending).toEqual([dev]);
    expect(retried.failedNodes).toEqual([]);
    expect(retried.visitCounts).toEqual({ n1: 1 });
    settle(fixture, dev);
    const afterN1 = readFlowState(fixture.db, fixture.roomId)!;
    expect(afterN1.nodeId).toBe('n2');
    expect(afterN1.failed).toEqual([]);
    expect(afterN1.failedNodes).toEqual([]);

    settle(fixture, review, false); // n2 失败 → 暂停，只记 n2（n1 已通过 retry 成功移除）
    const pausedN2 = readFlowState(fixture.db, fixture.roomId)!;
    expect(pausedN2.status).toBe('paused');
    expect(pausedN2.failedNodes).toEqual(['n2']);
    retryFlow(fixture.flow.deps, { roomId: fixture.roomId });
    settle(fixture, review);
    const ended = readFlowState(fixture.db, fixture.roomId)!;
    expect(ended.status).toBe('ended');
    expect(ended.failedNodes).toEqual([]);

    // 新 start 清空历史（新 run 从头记录）
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '第二轮' });
    expect(readFlowState(fixture.db, fixture.roomId)!.failedNodes).toEqual([]);
  });

  it('同一节点内多个角色失败只记一条（去重）', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '并行做登录页' });
    settle(fixture, dev, false);
    settle(fixture, review, false);
    const run = readFlowState(fixture.db, fixture.roomId)!;
    // 两个角色都失败：角色各记一间，节点 id 只记一条并保持暂停（不再静默推进）
    expect(run.status).toBe('paused');
    expect(run.failed).toEqual([dev, review]);
    expect(run.failedNodes).toEqual(['n1']);
  });
});

describe('坏图', () => {
  it('结算时图快照不可解析 → paused + 「流程不可用」，不再推进（后续结算被忽略）', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    fixture.db.prepare('UPDATE rooms SET flow_graph = ? WHERE id = ?').run('{ broken', fixture.roomId);
    settle(fixture, dev);
    settle(fixture, review);

    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('paused');
    expect(run.endReason).toBeNull();
    expect(run.nodeId).toBe('n1');
    expect(systemTexts(fixture.db, fixture.roomId).some((text) => text.startsWith('流程不可用：'))).toBe(true);
    const snapshot = flowSnapshot(fixture.db, fixture.roomId);
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    expect(snapshot.graphOk).toBe(false);
    expect(snapshot.graphError).toContain('无法解析');
    expect(snapshot.nodeStatus).toBe('paused');

    // 不再推进：再来一次结算事件也不动（pending 已空）
    onMemberSettled(fixture.flow.deps, { roomId: fixture.roomId, roleId: dev, ok: true });
    expect(readFlowState(fixture.db, fixture.roomId)?.status).toBe('paused');
  });

  it('脏图 + 同步派发失败叠加回边：失败立即暂停，不再无限递归（v1.16 / W1）', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    // 换成「两个 agent 节点互相回边」的脏图（形状可解析、校验不通过；引擎只按结构推进）
    const cycle: FlowGraph = {
      nodes: [node('n1', 'agent', '甲', 'p1', [{ roleId: dev }]), node('n2', 'agent', '乙', 'p2', [{ roleId: dev }])],
      edges: [edge('c1', 'n1', 'n2'), edge('c2', 'n2', 'n1')],
    };
    fixture.db.prepare('UPDATE rooms SET flow_graph = ? WHERE id = ?').run(JSON.stringify(cycle), fixture.roomId);
    fixture.flow.failSync.add(dev);
    // 两个角色结算 → 完成 n1 → 进入 n2 → 派发同步失败 → 嵌套结算直接失败暂停（不再循环推进）
    settle(fixture, dev);
    settle(fixture, review);
    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('paused');
    expect(run.pauseKind).toBe('member-failure');
    expect(run.pending).toEqual([]); // F3：暂停即清空 pending
    expect(run.pauseReason).toContain('派发失败');
    expect(systemTexts(fixture.db, fixture.roomId).some((text) => text.startsWith('流程不可用：同步推进次数异常'))).toBe(false);
  });

  it('已 paused 的 run 不会被迟到结算推进（F3）：状态检查幂等忽略，不动 visitCounts/visitOrder', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    const callsAfterStart = fixture.flow.calls.length;
    // 构造「paused + 残留 pending」的脏状态（旧版本写库 / 护栏触发前的中间态）
    const dirty = readFlowState(fixture.db, fixture.roomId)!;
    dirty.status = 'paused';
    dirty.pending = [dev, review];
    fixture.db.prepare('UPDATE rooms SET flow_run = ? WHERE id = ?').run(JSON.stringify(dirty), fixture.roomId);
    const before = { visitCounts: { ...dirty.visitCounts }, visitOrder: [...dirty.visitOrder], nodeId: dirty.nodeId };

    // 迟到结算（成功与失败各一条）：一律幂等忽略
    onMemberSettled(fixture.flow.deps, { roomId: fixture.roomId, roleId: dev, ok: true });
    onMemberSettled(fixture.flow.deps, { roomId: fixture.roomId, roleId: review, ok: false });

    const after = readFlowState(fixture.db, fixture.roomId)!;
    expect(after.status).toBe('paused');
    expect(after.pending).toEqual([dev, review]); // 早退：引擎不改写
    expect(after.visitCounts).toEqual(before.visitCounts);
    expect(after.visitOrder).toEqual(before.visitOrder);
    expect(after.nodeId).toBe(before.nodeId);
    expect(after.failed).toEqual([]);
    expect(fixture.flow.calls.length).toBe(callsAfterStart); // 没有再派发
  });
});

// =========================================================================================
// 中断失败（M28-2 修复轮 F6：只落播报，不改控制流）
// =========================================================================================

describe('中断失败', () => {
  it('stop 时中断失败落播报，但仍重置并 ended/stopped', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    fixture.flow.failInterrupt.add(dev);

    const snapshot = stopFlow(fixture.flow.deps, { roomId: fixture.roomId });
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    expect(snapshot.nodeStatus).toBe('ended');
    expect(snapshot.endReason).toBe('stopped');
    // 控制流不受影响：簿记照样收口 + 两个角色都重置
    expect(readFlowState(fixture.db, fixture.roomId)?.pending).toEqual([]);
    expect(memberRow(fixture.db, fixture.roomId, dev)).toEqual({ childSessionId: null, memberStatus: 'reset' });
    expect(memberRow(fixture.db, fixture.roomId, review)).toEqual({ childSessionId: null, memberStatus: 'reset' });

    const texts = systemTexts(fixture.db, fixture.roomId);
    const failure = texts.find((text) => text.startsWith('中断成员「开发」失败：'));
    expect(failure).toContain('中断通道异常');
    expect(failure).toContain('已按重置处理，但该子会话可能仍在运行');
    expect(texts.some((text) => text.includes('中断成员「审查」失败'))).toBe(false);
  });

  it('离开节点时中断失败也落播报，但节点照样推进', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    settle(fixture, dev);
    // 模拟迟到的 subagent/start：开发行又变回 running，离开节点时会被判「在跑」
    fixture.db
      .prepare("UPDATE room_members SET member_status = 'running' WHERE room_id = ? AND role_id = ?")
      .run(fixture.roomId, dev);
    fixture.flow.failInterrupt.add(dev);

    settle(fixture, review); // 全部结算 → 离开节点（中断抛错）→ end
    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('ended');
    expect(systemTexts(fixture.db, fixture.roomId).some((text) => text.startsWith('中断成员「开发」失败：'))).toBe(true);
    expect(memberRow(fixture.db, fixture.roomId, dev)).toEqual({ childSessionId: null, memberStatus: 'reset' });
  });

  it('中断返回 rejected Promise 时收敛到同一条播报（只一条），重置与推进照旧', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    fixture.flow.failInterruptAsync.add(dev);

    const snapshot = stopFlow(fixture.flow.deps, { roomId: fixture.roomId });
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    expect(snapshot.endReason).toBe('stopped');
    // 异步 reject 在微任务里落：等一拍后仍只一条「中断成员…失败」播报
    await flush();
    const failures = () => systemTexts(fixture.db, fixture.roomId).filter((text) => text.startsWith('中断成员「开发」失败：'));
    expect(failures()).toHaveLength(1);
    expect(failures()[0]).toContain('中断通道异步异常');
    // 与同步抛错收敛到同一文案尾段
    expect(failures()[0]).toContain('已按重置处理，但该子会话可能仍在运行');
    // 控制流不受影响：簿记收口 + 两个角色都重置
    expect(readFlowState(fixture.db, fixture.roomId)?.status).toBe('ended');
    expect(memberRow(fixture.db, fixture.roomId, dev)).toEqual({ childSessionId: null, memberStatus: 'reset' });
    expect(memberRow(fixture.db, fixture.roomId, review)).toEqual({ childSessionId: null, memberStatus: 'reset' });
    expect(fixture.flow.interrupts.map((call) => call.roleId).sort()).toEqual([dev, review].sort());
  });
});

// =========================================================================================
// 图在运行中变坏（M28-2 修复轮：decide/stop 只要求「可解析」，不跑 validateFlowGraph）
// =========================================================================================

describe('图在运行中变坏', () => {
  /** 停用一个角色：图仍然可解析，但 validateFlowGraph 会报 role-invalid（校验不通过） */
  function disableRole(fixture: Fixture, roleId: string): void {
    fixture.db.prepare('UPDATE roles SET enabled = 0 WHERE id = ?').run(roleId);
  }

  it('decide 仍能推进（不跑校验）；闸门口径不变：校验失败 → 放行 + 只播报一次', async () => {
    resetFlowAnnouncements();
    const fixture = await seedFlowRoom(graphBranch);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    settle(fixture, dev);
    expect(readFlowState(fixture.db, fixture.roomId)?.status).toBe('waiting_branch');

    disableRole(fixture, review);
    const invalid = flowSnapshot(fixture.db, fixture.roomId);
    if (invalid.kind !== 'flow') throw new Error('unreachable');
    expect(invalid.graphOk).toBe(false); // 图确实「校验不通过」
    expect(invalid.graphError).toContain('不合法');

    // §5 不变：校验失败 → 放行 + 一次性播报（节点外角色也放行）
    const gate = flowDispatchGate(fixture.db, fixture.roomId, review);
    expect(gate.allowed).toBe(true);
    if (!gate.allowed) throw new Error('unreachable');
    expect(gate.announce).toContain('流程不可用，按普通组继续');
    expect(flowDispatchGate(fixture.db, fixture.roomId, review)).toEqual({ allowed: true });

    // decide 只要求「可解析」：图校验不通过也不拦推进（否则 run 卡死在 waiting_branch）
    const snapshot = decideFlow(fixture.flow.deps, { roomId: fixture.roomId, branch: 'pass' });
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    expect(snapshot.nodeId).toBe('n2');
    expect(readFlowState(fixture.db, fixture.roomId)?.nodeId).toBe('n2');
  });

  it('stop 仍能 ended/stopped（图变坏不拦收尾）', async () => {
    const fixture = await seedFlowRoom(graphParallel);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    disableRole(fixture, dev);
    const before = flowSnapshot(fixture.db, fixture.roomId);
    if (before.kind !== 'flow') throw new Error('unreachable');
    expect(before.graphOk).toBe(false);

    const snapshot = stopFlow(fixture.flow.deps, { roomId: fixture.roomId });
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    expect(snapshot.nodeStatus).toBe('ended');
    expect(snapshot.endReason).toBe('stopped');
    const run = readFlowState(fixture.db, fixture.roomId)!;
    expect(run.status).toBe('ended');
    expect(run.pending).toEqual([]);
    expect(memberRow(fixture.db, fixture.roomId, review)).toEqual({ childSessionId: null, memberStatus: 'reset' });
  });

  it('图完全解析不出时 decide / stop 仍抛 graph-invalid（只放宽「校验不通过」）', async () => {
    const fixture = await seedFlowRoom(graphBranch);
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    settle(fixture, fixture.roleIds['开发']!);
    fixture.db.prepare('UPDATE rooms SET flow_graph = ? WHERE id = ?').run('{ broken', fixture.roomId);
    expectFlowError(() => decideFlow(fixture.flow.deps, { roomId: fixture.roomId, branch: 'pass' }), 'graph-invalid');
    expectFlowError(() => stopFlow(fixture.flow.deps, { roomId: fixture.roomId }), 'graph-invalid');
    // 图坏掉不改写运行态：run 仍停在 waiting_branch
    expect(readFlowState(fixture.db, fixture.roomId)?.status).toBe('waiting_branch');
  });
});

// =========================================================================================
// 派发闸门（§5）
// =========================================================================================

describe('派发闸门', () => {
  it('普通任务组 → 放行（无播报）', async () => {
    const plain = await seedPlainRoom();
    expect(flowDispatchGate(plain.db, plain.roomId, plain.roleIds['开发']!)).toEqual({ allowed: true });
  });

  it('流程组未开始 / 已结束 → 放行', async () => {
    const fixture = await seedFlowRoom(graphBranch);
    const review = fixture.roleIds['审查']!;
    expect(flowDispatchGate(fixture.db, fixture.roomId, review)).toEqual({ allowed: true });
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    settle(fixture, fixture.roleIds['开发']!);
    decideFlow(fixture.flow.deps, { roomId: fixture.roomId, branch: 'default' });
    expect(readFlowState(fixture.db, fixture.roomId)?.status).toBe('ended');
    expect(flowDispatchGate(fixture.db, fixture.roomId, review)).toEqual({ allowed: true });
  });

  it('当前节点绑定该角色 → 放行；节点外角色 → flow-locked 三段式', async () => {
    const fixture = await seedFlowRoom(graphBranch);
    const dev = fixture.roleIds['开发']!;
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' });
    expect(flowDispatchGate(fixture.db, fixture.roomId, dev)).toEqual({ allowed: true });
    const rejected = flowDispatchGate(fixture.db, fixture.roomId, review);
    expect(rejected.allowed).toBe(false);
    if (rejected.allowed) throw new Error('unreachable');
    expect(rejected.reason).toBe('flow-locked');
    expect(rejected.summary).toContain('流程锁定：当前节点「代码开发」只派发 开发');
    expect(rejected.hint).toContain('teamagents_flow_run');
    expect(rejected.hint).toContain('decide/stop');
    expect(rejected.state).toContain('当前第 2/5 步 · 代码开发 · 执行中');
    expect(rejected.state).toContain('房间：常规任务开发组（流程任务组）');

    // dispatchToMember 集成：闸门拒绝 → DispatchError('flow-locked')（三段式原样带出）
    const error = await dispatchToMember(
      fixture.db,
      { sessionId: fixture.roomId, role: '审查', task: '顺手看一下', parent: { id: fixture.roomId } },
      {
        subagents: { startActivation: async () => ({ childId: 'x', name: 'x' }), prompt: async () => ({}) },
        gen: fixture.gen,
        requestId: () => 'req-1',
      },
    ).then(
      () => {
        throw new Error('应当被闸门拒绝');
      },
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(DispatchError);
    expect((error as DispatchError).code).toBe('flow-locked');
    expect((error as DispatchError).state).toContain('当前第 2/5 步');
  });

  it('坏图 → 放行 + 每房间只播报一次「流程不可用，按普通组继续」', async () => {
    resetFlowAnnouncements();
    const fixture = await seedFlowRoom(graphBranch);
    const review = fixture.roleIds['审查']!;
    fixture.db.prepare('UPDATE rooms SET flow_graph = ? WHERE id = ?').run('{ broken', fixture.roomId);

    const first = flowDispatchGate(fixture.db, fixture.roomId, review);
    expect(first.allowed).toBe(true);
    if (!first.allowed) throw new Error('unreachable');
    expect(first.announce).toContain('流程不可用，按普通组继续');
    // 第二次：仍然放行，但不再带回播报（进程内 Set 去重）
    const second = flowDispatchGate(fixture.db, fixture.roomId, review);
    expect(second).toEqual({ allowed: true });

    // dispatchToMember 集成：播报真的落库了，且同一房间只一条（重置去重集合后重新计数）
    resetFlowAnnouncements();
    const subagents = {
      startActivation: async () => ({ childId: 'child-broken', name: 'broken' }),
      prompt: async () => ({}),
    };
    const dispatchDeps = { subagents, gen: fixture.gen, requestId: () => 'req-broken' };
    await dispatchToMember(fixture.db, { sessionId: fixture.roomId, role: '审查', task: '自由派发', parent: { id: fixture.roomId } }, dispatchDeps);
    await dispatchToMember(fixture.db, { sessionId: fixture.roomId, role: '开发', task: '再派一次', parent: { id: fixture.roomId } }, dispatchDeps);
    const announce = systemTexts(fixture.db, fixture.roomId).filter((text) => text.startsWith('流程不可用，按普通组继续'));
    expect(announce).toHaveLength(1);
  });

  it('用户 @ 直达不受闸门限制，但落一条「用户直呼（流程锁定中）」note（成员 @ 通道不落）', async () => {
    const fixture = await seedFlowRoom(graphBranch);
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' }); // 当前节点 n1 只绑开发
    const room = loadDispatchRoom(fixture.db, fixture.roomId)!;
    const member = room.members.find((entry) => entry.roleId === review)!;
    const subagents = {
      startActivation: async () => ({ childId: 'child-at', name: 'at' }),
      prompt: async () => ({}),
    };
    const delivery = {
      room,
      member,
      spawnTask: '用户 @ 你：看一眼',
      promptText: '[群聊] 常规任务开发组 · 用户 @你：看一眼',
      parent: { id: fixture.roomId },
      signal: new AbortController().signal,
      // channel 必填：真实用户 @ 通道（route.ts 的 pre-step 路由）显式声明
      channel: 'user' as const,
    };
    // 用户 @ 通道：投递成功（没被闸门拒绝）+ 落一条「用户直呼」note
    await deliverToMember(fixture.db, delivery, { subagents, gen: fixture.gen, requestId: () => 'req-at-1' });
    const notes = () => systemTexts(fixture.db, fixture.roomId).filter((text) => text.startsWith('用户直呼（流程锁定中）'));
    expect(notes()).toHaveLength(1);
    expect(notes()[0]).toContain('代码开发');
    // 成员 @ 通道（mention）：同样放行，但不落「用户直呼」note
    await deliverToMember(
      fixture.db,
      { ...delivery, room: loadDispatchRoom(fixture.db, fixture.roomId)!, channel: 'member' },
      { subagents, gen: fixture.gen, requestId: () => 'req-at-2' },
    );
    expect(notes()).toHaveLength(1);
  });

  it('运行态节点不在图里（防御态）→ 放行 + 专用播报，不复用坏图文案（F4）', async () => {
    resetFlowAnnouncements();
    const fixture = await seedFlowRoom(graphBranch);
    const review = fixture.roleIds['审查']!;
    startFlow(fixture.flow.deps, { roomId: fixture.roomId, task: '做登录页' }); // run 在 n1
    // 换成一个**合法**但不含 n1 的图（start→end）：图没坏，是运行态与图不一致
    const other: FlowGraph = {
      nodes: [node('s9', 'start', '开始'), node('e9', 'end', '结束')],
      edges: [edge('x1', 's9', 'e9')],
    };
    fixture.db.prepare('UPDATE rooms SET flow_graph = ? WHERE id = ?').run(JSON.stringify(other), fixture.roomId);
    const snapshot = flowSnapshot(fixture.db, fixture.roomId);
    if (snapshot.kind !== 'flow') throw new Error('unreachable');
    expect(snapshot.graphOk).toBe(true); // 图本身合法

    const gate = flowDispatchGate(fixture.db, fixture.roomId, review);
    expect(gate.allowed).toBe(true);
    if (!gate.allowed) throw new Error('unreachable');
    expect(gate.announce).toContain('流程状态与流程图不一致');
    expect(gate.announce).not.toContain('快照解析/校验未通过');
    expect(flowDispatchGate(fixture.db, fixture.roomId, review)).toEqual({ allowed: true });
  });
});
