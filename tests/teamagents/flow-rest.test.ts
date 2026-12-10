// 流程 REST 契约守门（M28-3 / v1.14，开发案 §6.3 + §6.4 + §13 `flow-rest.test.ts` 行）：
// `/sessions/:id/flow-run` 的 GET 与 POST 四 action（start / decide / stop + decide 走默认出口的 note）、
// `/sessions/:id` 的 `flow` 字段（flow 房与 plain 房各一）、`graphOk=false` 的降级读，
// 以及 404（未知会话）/ 405（方法不对）/ 400（坏 JSON、引擎三段式）出口。
// 真路由直测：真 host（临时 TEAMAGENTS_HOME）+ fake ctx 服务（不真拉 Agent）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FlowEdge, FlowGraph, FlowNode } from '../../plugins/teamagents/src/db.js';
import { onMemberSettled, type FlowDeps } from '../../plugins/teamagents/src/flow.js';
import { apply } from '../../plugins/teamagents/src/host.js';
import { closeDatabase, openDatabase } from '../../plugins/teamagents/src/sqlite.js';

interface Mounted {
  handler: (req: unknown, res: unknown) => Promise<void>;
  dispose: () => void;
  sessionQuery: { value: unknown };
  agents: Map<string, { id: string }>;
  /** fake subagents 服务（改 interrupt / startActivation 行为用，M28-3 修复轮的 stop 预检） */
  subagents: {
    startActivation: (spec: { name?: string }) => Promise<{ childId: string; name: string; messageId: string }>;
    prompt: () => Promise<{ messageId: string }>;
    interrupt?: (targetSessionId: string) => void;
  };
  agentInterrupts: string[];
}

function mountHost(): Mounted {
  const disposers: Array<() => void> = [];
  let handler: Mounted['handler'] | null = null;
  const sessionQuery: { value: unknown } = { value: undefined };
  const agents = new Map<string, { id: string }>();
  const agentInterrupts: string[] = [];
  let starts = 0;
  const subagents: Mounted['subagents'] = {
    async startActivation(spec: { name?: string }) {
      starts += 1;
      return { childId: `child-host-${starts}`, name: spec.name ?? 'member', messageId: `m-${starts}` };
    },
    async prompt() {
      return { messageId: 'm-prompt' };
    },
    interrupt(targetSessionId: string) {
      agentInterrupts.push(targetSessionId);
    },
  };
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
    tools: { register: () => () => {} },
    agents: {
      get: (id: string) => agents.get(id),
      list: () => [...agents.values()],
    },
    subagents,
    on: () => () => {},
    get(name: string) {
      if (name === 'sessionQuery') return sessionQuery.value;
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
    sessionQuery,
    agents,
    subagents,
    agentInterrupts,
  };
}

/** fake sessionQuery：ids 全部是「存在且空白」的会话；未知会话抛 NOT_FOUND */
function blankSessions(...ids: string[]): { listEvents: (id: string) => Promise<Array<{ type: string }>> } {
  return {
    async listEvents(id: string) {
      if (!ids.includes(id)) {
        const error = new Error(`session "${id}" not found`) as Error & { code: string };
        error.code = 'SESSION_QUERY_SESSION_NOT_FOUND';
        throw error;
      }
      return [];
    },
  };
}

function fakeReq(method: string, url: string, body?: unknown, raw?: string): unknown {
  const chunks = raw !== undefined ? [Buffer.from(raw)] : body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const stream = Readable.from(chunks) as unknown as {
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
  text: string;
  setHeader: (name: string, value: string | number) => void;
  end: (chunk?: string | Buffer) => void;
} {
  const out = {
    statusCode: 0,
    text: '',
    setHeader: () => {},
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
  raw?: string,
): Promise<{ status: number; json: any }> {
  const res = fakeRes();
  await mounted.handler(fakeReq(method, url, body, raw), res);
  return { status: res.statusCode, json: JSON.parse(res.text) as any };
}

/** 三段式错误结构断言：{ error: { summary, hint, state } } 且三段非空 */
function expectSelfHealing(response: { status: number; json: any }, status: number): any {
  expect(response.status).toBe(status);
  const { summary, hint, state } = response.json.error;
  for (const part of [summary, hint, state]) {
    expect(typeof part).toBe('string');
    expect(part.length).toBeGreaterThan(0);
  }
  expect(Object.keys(response.json.error).sort()).toEqual(['hint', 'state', 'summary']);
  return response.json.error;
}

// ---- 图 fixture：开始 → 代码开发 → 判断（pass → 结束 / default → 回开发） ----------------

function node(
  id: string,
  type: FlowNode['type'],
  title: string,
  prompt = '',
  roles: FlowNode['roles'] = [],
): FlowNode {
  return { id, type, title, prompt, roles, position: { x: 0, y: 0 } };
}

function edge(id: string, from: string, to: string, branchKey: string, extra: Partial<FlowEdge> = {}): FlowEdge {
  return { id, from, to, branchKey, isDefault: branchKey === 'default', ...extra };
}

function buildGraph(roleId: string): FlowGraph {
  return {
    nodes: [
      node('n1', 'start', '开始'),
      node('n2', 'agent', '代码开发', '读需求实现它，产出改动与自测结论。', [{ roleId, keepSession: false }]),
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

let mounted: Mounted;
let home: string;
const FLOW_ROOM = 'sess-flow-rest';
const PLAIN_ROOM = 'sess-plain-rest';
let devRoleId = '';
let flowTeamId = '';

/** 测试侧结算（等价宿主的 subagent/end → onMemberSettled；派发模拟真实落库） */
function settleIn(roomId: string, roleId: string, ok = true): void {
  const flowDeps: FlowDeps = {
    db: openDatabase(),
    now: () => new Date().toISOString(),
    dispatch: (input) => {
      openDatabase()
        .prepare("UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = 'running' WHERE room_id = ? AND role_id = ?")
        .run(`child-${input.roleId}`, input.roleName, input.roomId, input.roleId);
    },
    interrupt: () => {},
  };
  onMemberSettled(flowDeps, { roomId, roleId, ok });
}

/** 主流程房间的结算（多数用例只关心这一间） */
function settle(roleId: string, ok = true): void {
  settleIn(FLOW_ROOM, roleId, ok);
}

async function startFlowRun(task = '把登录页做出来'): Promise<any> {
  const { status, json } = await call(mounted, 'POST', `/teamagents/sessions/${FLOW_ROOM}/flow-run`, {
    action: 'start',
    task,
  });
  expect(status).toBe(200);
  return json.flow;
}

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-flow-rest-'));
  process.env.TEAMAGENTS_HOME = home;
  mounted = mountHost();

  // 角色 + flow 组 + 两个房间（flow / plain）
  const dev = (await call(mounted, 'POST', '/teamagents/roles', { name: 'Dev', description: '写代码' })).json.role;
  devRoleId = dev.id;
  const flowTeam = (
    await call(mounted, 'POST', '/teamagents/teams', {
      name: '常规任务开发组',
      kind: 'flow',
      graph: buildGraph(dev.id),
    })
  ).json.team;
  flowTeamId = flowTeam.id;
  mounted.sessionQuery.value = blankSessions(FLOW_ROOM, PLAIN_ROOM);
  mounted.agents.set(FLOW_ROOM, { id: FLOW_ROOM });
  mounted.agents.set(PLAIN_ROOM, { id: PLAIN_ROOM });
  const enabledFlow = await call(mounted, 'POST', `/teamagents/sessions/${FLOW_ROOM}/enable`, { teamId: flowTeam.id });
  expect(enabledFlow.status).toBe(200);
  const enabledPlain = await call(mounted, 'POST', `/teamagents/sessions/${PLAIN_ROOM}/enable`, { roleIds: [dev.id] });
  expect(enabledPlain.status).toBe(200);
});

afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0)); // 放掉在飞派发链再关库
  mounted.dispose();
  closeDatabase();
  delete process.env.TEAMAGENTS_HOME;
  fs.rmSync(home, { recursive: true, force: true });
});

describe('GET /teamagents/sessions/:id/flow-run（§6.3）', () => {
  it('未开始：flow 房间返回 flow 视图（kind=flow / nodeId=null / nodeStatus=idle），不带 note', async () => {
    const { status, json } = await call(mounted, 'GET', `/teamagents/sessions/${FLOW_ROOM}/flow-run`);
    expect(status).toBe(200);
    expect(json).toHaveProperty('flow');
    expect(json.note).toBeUndefined();
    expect(json.flow).toMatchObject({
      kind: 'flow',
      groupName: '常规任务开发组',
      graphOk: true,
      graphError: null,
      nodeId: null,
      nodeIndex: 0,
      nodeCount: 4,
      nodeStatus: 'idle',
      startedAt: null,
      pending: false,
      task: '',
    });
  });

  it('未知会话 / 未开启房间 → 404 三段式', async () => {
    const error = expectSelfHealing(await call(mounted, 'GET', '/teamagents/sessions/sess-nope/flow-run'), 404);
    expect(error.summary).toContain('sess-nope');
  });
});

describe('POST /teamagents/sessions/:id/flow-run：start / decide / stop（§6.3）', () => {
  it('start：进入第一个 agent 节点（提示词/出口/角色/任务齐备），响应是 {flow}（不带 note）', async () => {
    const flow = await startFlowRun('把登录页做出来');
    expect(flow).toMatchObject({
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
    expect(flow.roles[0]).toMatchObject({ roleId: devRoleId, name: 'Dev', keepSession: false });
    expect(flow.branches).toEqual([{ key: 'default', label: null, description: null, isDefault: true }]);
    expect(typeof flow.startedAt).toBe('string');
  });

  it('start 的错误出口：重复 start → 400 run-active；空 task → 400 task-required；坏 JSON → 400', async () => {
    const active = expectSelfHealing(
      await call(mounted, 'POST', `/teamagents/sessions/${FLOW_ROOM}/flow-run`, { action: 'start', task: '第二轮' }),
      400,
    );
    expect(active.summary).toContain('已在运行');

    const missingTask = expectSelfHealing(
      await call(mounted, 'POST', `/teamagents/sessions/${FLOW_ROOM}/flow-run`, { action: 'start' }),
      400,
    );
    expect(missingTask.summary).toContain('task');

    expectSelfHealing(await call(mounted, 'POST', `/teamagents/sessions/${FLOW_ROOM}/flow-run`, undefined, '{坏 JSON'), 400);
  });

  it('decide：节点还在跑时 → 400 run-not-waiting；结算后 GET → waiting_branch/pending', async () => {
    const notWaiting = expectSelfHealing(
      await call(mounted, 'POST', `/teamagents/sessions/${FLOW_ROOM}/flow-run`, { action: 'decide', branch: 'pass' }),
      400,
    );
    expect(notWaiting.summary).toContain('等待分支');

    settle(devRoleId);
    const { status, json } = await call(mounted, 'GET', `/teamagents/sessions/${FLOW_ROOM}/flow-run`);
    expect(status).toBe(200);
    expect(json.flow).toMatchObject({ nodeId: 'n3', nodeTitle: '判断', nodeStatus: 'waiting_branch', pending: true });
    expect(json.flow.branches.map((branch: { key: string }) => branch.key)).toEqual(['pass', 'default']);
  });

  it('decide 命中 key → 结束节点；reason 落播报', async () => {
    const { status, json } = await call(mounted, 'POST', `/teamagents/sessions/${FLOW_ROOM}/flow-run`, {
      action: 'decide',
      branch: 'pass',
      reason: '自测全绿，收尾',
    });
    expect(status).toBe(200);
    expect(json.note).toBeUndefined();
    expect(json.flow).toMatchObject({ nodeStatus: 'ended', endReason: 'end-node', nodeId: 'n4' });
    const texts = (
      openDatabase().prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system'").all(FLOW_ROOM) as Array<{
        content: string;
      }>
    ).map((row) => row.content);
    expect(texts.some((text) => text.includes('Lead 选择分支：pass') && text.includes('原因：自测全绿，收尾'))).toBe(true);
  });

  it('decide 未知分支 → 200 + note（走默认出口，不报错）', async () => {
    await startFlowRun('再来一轮');
    settle(devRoleId);
    const { status, json } = await call(mounted, 'POST', `/teamagents/sessions/${FLOW_ROOM}/flow-run`, {
      action: 'decide',
      branch: '不存在的出口',
    });
    expect(status).toBe(200);
    expect(typeof json.note).toBe('string');
    expect(json.note).toContain('默认出口');
    expect(json.flow.nodeId).toBe('n2'); // default 边是回边
  });

  it('stop：ended(stopped)；再 stop → 400 run-idle', async () => {
    const stopped = await call(mounted, 'POST', `/teamagents/sessions/${FLOW_ROOM}/flow-run`, { action: 'stop' });
    expect(stopped.status).toBe(200);
    expect(stopped.json.flow).toMatchObject({ nodeStatus: 'ended', endReason: 'stopped', pending: false });
    expect(typeof stopped.json.flow.endedAt).toBe('string');

    const idle = expectSelfHealing(
      await call(mounted, 'POST', `/teamagents/sessions/${FLOW_ROOM}/flow-run`, { action: 'stop' }),
      400,
    );
    expect(idle.summary).toContain('没有可停止');
  });

  it('未知 action → 400；方法不对 → 405', async () => {
    const bad = expectSelfHealing(
      await call(mounted, 'POST', `/teamagents/sessions/${FLOW_ROOM}/flow-run`, { action: 'reboot' }),
      400,
    );
    expect(bad.summary).toContain('未知 action');
    expectSelfHealing(await call(mounted, 'PUT', `/teamagents/sessions/${FLOW_ROOM}/flow-run`, { action: 'stop' }), 405);
  });

  it('未知会话 POST → 404 三段式（先判房间再读体）', async () => {
    expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-nope/flow-run', { action: 'stop' }), 404);
    // 未知会话 + 坏 JSON：404 优先（房间不存在时连请求体都不读）
    expectSelfHealing(await call(mounted, 'POST', '/teamagents/sessions/sess-nope/flow-run', undefined, '{坏'), 404);
  });
});

describe('GET /teamagents/sessions/:id 的 flow 字段（§6.4）', () => {
  it('flow 房间：flow.kind=flow + 轨道/角色/分支等字段同 flowSnapshot；普通房：{kind:"plain"}', async () => {
    const flowState = await call(mounted, 'GET', `/teamagents/sessions/${FLOW_ROOM}`);
    expect(flowState.status).toBe(200);
    expect(flowState.json.flow).toMatchObject({ kind: 'flow', nodeStatus: 'ended', endReason: 'stopped' });
    expect(flowState.json.flow.nodeOrder).toEqual([
      { id: 'n1', title: '开始' },
      { id: 'n2', title: '代码开发' },
      { id: 'n3', title: '判断' },
      { id: 'n4', title: '结束' },
    ]);

    const plainState = await call(mounted, 'GET', `/teamagents/sessions/${PLAIN_ROOM}`);
    expect(plainState.status).toBe(200);
    expect(plainState.json.flow).toEqual({ kind: 'plain' });
    expect(plainState.json.enabled).toBe(true);
    expect(plainState.json.roster).toHaveLength(1);
  });

  it('未开启的房间仍是两态契约 {enabled:false}（不因 flow 字段变成 404）', async () => {
    const { status, json } = await call(mounted, 'GET', '/teamagents/sessions/sess-never-enabled');
    expect(status).toBe(200);
    expect(json).toEqual({ enabled: false });
  });
});

describe('graphOk=false 的降级读（§6.4）', () => {
  it('房间图快照解析失败：flow-run 与房间状态都返回 graphOk=false + graphError 摘要（不抛错）', async () => {
    // 新房间：避免污染上面的 ended 记录
    const room = 'sess-flow-broken';
    mounted.sessionQuery.value = blankSessions(room);
    mounted.agents.set(room, { id: room });
    const db = openDatabase();
    db.prepare(
      "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity, flow_graph, flow_run) VALUES (?, NULL, '坏图组', 'active', ?, ?, ?, '')",
    ).run(room, '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z', '{不是图');

    const view = await call(mounted, 'GET', `/teamagents/sessions/${room}/flow-run`);
    expect(view.status).toBe(200);
    expect(view.json.flow).toMatchObject({ kind: 'flow', graphOk: false, nodeStatus: 'idle' });
    expect(typeof view.json.flow.graphError).toBe('string');
    expect(view.json.flow.graphError.length).toBeGreaterThan(0);

    const state = await call(mounted, 'GET', `/teamagents/sessions/${room}`);
    expect(state.status).toBe(200);
    expect(state.json.flow.graphOk).toBe(false);
  });
});

// ---- M28-3 修复轮：普通组 / 坏图 / 中断通道的对称出口 -------------------------------------

/** 直接落一间房（flow_graph 由调用方给；enabled 之外的字段用固定值） */
function seedFlowRoom(room: string, flowGraph: string): void {
  openDatabase()
    .prepare(
      "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity, flow_graph, flow_run) VALUES (?, NULL, '坏图组', 'active', ?, ?, ?, '')",
    )
    .run(room, '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z', flowGraph);
}

function flowRunOf(room: string): Record<string, unknown> {
  const row = openDatabase().prepare('SELECT flow_run FROM rooms WHERE id = ?').get(room) as { flow_run: string };
  return JSON.parse(row.flow_run) as Record<string, unknown>;
}

describe('POST /flow-run：普通组 / 坏图 / 中断通道的对称出口（M28-3 修复轮）', () => {
  it('普通任务组房间 start → 400 not-flow-room 三段式', async () => {
    const error = expectSelfHealing(
      await call(mounted, 'POST', `/teamagents/sessions/${PLAIN_ROOM}/flow-run`, { action: 'start', task: 'x' }),
      400,
    );
    expect(error.summary).toContain('普通任务组');
  });

  it('graph-invalid：图解析不出 / 图能解析但校验不过，start 都是 400 三段式', async () => {
    const unparsable = 'sess-flow-broken-parse';
    seedFlowRoom(unparsable, '{不是图');
    const broken = expectSelfHealing(
      await call(mounted, 'POST', `/teamagents/sessions/${unparsable}/flow-run`, { action: 'start', task: 'x' }),
      400,
    );
    expect(broken.summary).toContain('无法解析');

    const invalid = 'sess-flow-invalid-graph';
    // 形状合法但语义不合法：非 end 节点没有默认出口
    seedFlowRoom(
      invalid,
      JSON.stringify({
        nodes: [
          { id: 'n1', type: 'start', title: '开始', prompt: '', roles: [], position: { x: 0, y: 0 } },
          { id: 'n2', type: 'end', title: '结束', prompt: '', roles: [], position: { x: 0, y: 0 } },
        ],
        edges: [{ id: 'e1', from: 'n1', to: 'n2', branchKey: 'go' }],
      }),
    );
    const issues = expectSelfHealing(
      await call(mounted, 'POST', `/teamagents/sessions/${invalid}/flow-run`, { action: 'start', task: 'x' }),
      400,
    );
    expect(issues.summary).toContain('不合法');
    expect(issues.state).toContain('默认出口');
  });

  it('stop 的中断预检只在「未结束且有待结算成员」时生效：无 pending 正常停止，已结束报 run-idle', async () => {
    const room = 'sess-flow-stop-precheck';
    mounted.sessionQuery.value = blankSessions(room);
    mounted.agents.set(room, { id: room });
    const enabled = await call(mounted, 'POST', `/teamagents/sessions/${room}/enable`, { teamId: flowTeamId });
    expect(enabled.status).toBe(200);
    const started = await call(mounted, 'POST', `/teamagents/sessions/${room}/flow-run`, { action: 'start', task: '预检用例' });
    expect(started.status).toBe(200);

    const savedInterrupt = mounted.subagents.interrupt;
    try {
      // ① 有 pending + 没有中断通道 → interrupt-unavailable，且流程状态未动
      delete mounted.subagents.interrupt;
      const unavailable = expectSelfHealing(
        await call(mounted, 'POST', `/teamagents/sessions/${room}/flow-run`, { action: 'stop' }),
        400,
      );
      expect(unavailable.summary).toContain('subagents.interrupt');
      expect(flowRunOf(room).status).toBe('running');

      // ② 成员结算完（pending 空）+ 仍然没有中断通道 → 正常停止（不需要中断）
      settleIn(room, devRoleId);
      const stopped = await call(mounted, 'POST', `/teamagents/sessions/${room}/flow-run`, { action: 'stop' });
      expect(stopped.status).toBe(200);
      expect(stopped.json.flow).toMatchObject({ nodeStatus: 'ended', endReason: 'stopped' });

      // ③ 已结束再 stop → run-idle（不是 interrupt-unavailable）
      const idle = expectSelfHealing(
        await call(mounted, 'POST', `/teamagents/sessions/${room}/flow-run`, { action: 'stop' }),
        400,
      );
      expect(idle.summary).toContain('已经结束');
    } finally {
      mounted.subagents.interrupt = savedInterrupt;
    }
  });
});
