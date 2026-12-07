// M12 / T3 REST 路由守门：GET /pipeline、POST /pipeline/control、POST /rebuild、POST /reset-team
// （契约 pipeline-api-contract.md §1–§4）。fake ctx 捕获 webServer handler + fake subagents/agents；
// TEAMAGENTS_HOME 重定向到临时目录（真 node:sqlite 连接，绝不污染真实 home）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apply } from '../../plugins/teamagents/src/host.js';
import { createRole, createTeam, type IdGen } from '../../plugins/teamagents/src/db.js';
import {
  createPipeline,
  getActiveRoomTask,
  getRoomTask,
  loadPipeline,
  setPipelineStatus,
  updateRoomTask,
} from '../../plugins/teamagents/src/pipeline-tasks.js';
import { enableRoom } from '../../plugins/teamagents/src/rooms.js';
import { closeDatabase, openDatabase, type NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import type { PipelineDefinition } from '../../plugins/teamagents/src/validation.js';

interface FakeAgent {
  id: string;
  sections: Array<{ input: { name: string; order: number; text: string }; disposed: boolean }>;
  ctx: unknown;
}

interface Mounted {
  handler: (req: unknown, res: unknown) => Promise<void>;
  dispose: () => void;
  agents: Map<string, FakeAgent>;
  listeners: Map<string, Array<(...args: unknown[]) => void>>;
  subagentStarts: Array<{ parent?: unknown }>;
  subagentPrompts: unknown[];
  subagentInterrupts: Array<{ targetSessionId: string; authority: unknown }>;
}

/** fake live Agent：章程挂载走 agent.ctx（systemPrompt.section / on / effect） */
function fakeAgent(id: string): FakeAgent {
  const sections: FakeAgent['sections'] = [];
  return {
    id,
    sections,
    ctx: {
      effect(fn: () => unknown): () => void {
        const inner = fn() as () => void;
        return inner;
      },
      on(_event: string, _handler: unknown) {
        return () => {};
      },
      systemPrompt: {
        section(input: { name: string; order: number; text: string }) {
          const record = { input, disposed: false };
          sections.push(record);
          return () => {
            record.disposed = true;
          };
        },
        getSectionOrder() {
          return 600;
        },
      },
    },
  };
}

function mountHost(options: { interruptError?: Error } = {}): Mounted {
  const disposers: Array<() => void> = [];
  let handler: Mounted['handler'] | null = null;
  const agents = new Map<string, FakeAgent>();
  const subagentStarts: Array<{ parent?: unknown }> = [];
  const subagentPrompts: unknown[] = [];
  const subagentInterrupts: Mounted['subagentInterrupts'] = [];
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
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
    subagents: {
      // P0 回归闸门（修复轮 3）：interrupt 是依赖 this 的对象方法（宿主实现读 this.manager）；
      // 实现若解构裸调用会在生产炸，这里同步硬化以使用例变红。
      subagentInterrupts,
      async startActivation(spec: { parent?: unknown; name?: string }) {
        subagentStarts.push(spec);
        return { childId: `child-host-${subagentStarts.length}`, name: spec.name ?? 'child', messageId: 'm' };
      },
      async prompt(request: unknown) {
        subagentPrompts.push(request);
        return { messageId: 'mp' };
      },
      interrupt(targetSessionId: string, authority: unknown) {
        this.subagentInterrupts.push({ targetSessionId, authority });
        if (options.interruptError !== undefined) throw options.interruptError;
      },
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return () => {};
    },
    get: () => undefined,
  };
  apply(ctx);
  if (handler === null) throw new Error('host 没有注册路由');
  return {
    handler,
    dispose: () => {
      for (const dispose of disposers.reverse()) dispose();
    },
    agents,
    listeners,
    subagentStarts,
    subagentPrompts,
    subagentInterrupts,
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
  setHeader: (name: string, value: string | number) => void;
  end: (chunk?: string | Buffer) => void;
  text: string;
} {
  const out = {
    statusCode: 0,
    text: '',
    setHeader() {},
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) out.text += chunk.toString();
    },
  };
  return out;
}

async function call(host: Mounted, method: string, url: string, body?: unknown): Promise<{ status: number; json: any }> {
  const res = fakeRes();
  await host.handler(fakeReq(method, url, body), res);
  return { status: res.statusCode, json: JSON.parse(res.text) as any };
}

function expectSelfHealing(response: { status: number; json: any }, status: number): any {
  expect(response.status).toBe(status);
  const { summary, hint, state } = response.json.error;
  expect(typeof summary).toBe('string');
  expect(summary.length).toBeGreaterThan(0);
  expect(typeof hint).toBe('string');
  expect(hint.length).toBeGreaterThan(0);
  expect(typeof state).toBe('string');
  expect(state.length).toBeGreaterThan(0);
  expect(Object.keys(response.json.error).sort()).toEqual(['hint', 'state', 'summary']);
  return response.json;
}

let home: string;
let seq = 0;
const gen: IdGen & { tick(): string } = (() => {
  let n = 0;
  return {
    roleId: () => `role-${++n}`,
    teamId: () => `team-${++n}`,
    now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, n++)).toISOString(),
    tick: () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++n)).toISOString(),
  };
})();
let roles: { Dev: string; Reviewer: string; Publisher: string };
let teamId: string;

const DEFINITION: PipelineDefinition = {
  stages: [
    { id: 'dev', role: 'Dev', kind: 'work' },
    { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
    { id: 'push', role: 'Publisher', kind: 'work' },
  ],
  autoAdvance: true,
  maxAttempts: 3,
};

beforeAll(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-pipeline-routes-'));
  process.env.TEAMAGENTS_HOME = home;
  const db = openDatabase();
  // M24 / D80：角色库没有 lifecycle——单任务只是分组里的会话策略（Dev/Reviewer 单任务、
  // Publisher 常驻），enable 时固化进房间快照。房间统一按这个分组开启。
  const dev = createRole(db, { name: 'Dev', description: '写代码' }, gen);
  const reviewer = createRole(db, { name: 'Reviewer', description: '审查实现' }, gen);
  const publisher = createRole(db, { name: 'Publisher', description: '推送部署' }, gen);
  roles = { Dev: dev.id, Reviewer: reviewer.id, Publisher: publisher.id };
  teamId = createTeam(
    db,
    {
      name: 'REST 路由组',
      members: [
        { roleId: dev.id, lifecycle: 'task' },
        { roleId: reviewer.id, lifecycle: 'task' },
        { roleId: publisher.id, lifecycle: 'resident' },
      ],
    },
    gen,
  ).id;
});

afterAll(() => {
  closeDatabase();
  delete process.env.TEAMAGENTS_HOME;
  fs.rmSync(home, { recursive: true, force: true });
});

/** 新建一个房间（每用例独立 session，避免用例间数据串扰） */
async function seedRoom(db: NodeSqliteDb): Promise<string> {
  const sessionId = `session-route-${++seq}`;
  await enableRoom(
    db,
    { sessionId, teamId },
    { sessionCheck: async () => ({ exists: true, blank: true }), gen },
  );
  return sessionId;
}

/** 数据层直接声明流水线（REST 不提供 create；控制/展示面才是被测对象） */
function seedPipeline(db: NodeSqliteDb, sessionId: string, overrides: Partial<PipelineDefinition> = {}): void {
  let taskSeq = 0;
  createPipeline(db, {
    roomId: sessionId,
    definition: { ...DEFINITION, ...overrides },
    tasks: [{ title: '实现登录接口', detail: '验收口径' }, { title: '实现登出' }],
    gen: { taskId: () => `task-${sessionId}-${++taskSeq}`, now: () => gen.tick() },
  });
}

function setMember(db: NodeSqliteDb, sessionId: string, roleId: string, patch: { status?: string; child?: string | null; count?: number }): void {
  db.prepare('UPDATE room_members SET member_status = COALESCE(?, member_status), child_session_id = ?, child_name = ?, dispatch_count = COALESCE(?, dispatch_count) WHERE room_id = ? AND role_id = ?').run(
    patch.status ?? null,
    patch.child === undefined ? null : patch.child,
    patch.child === undefined ? null : patch.child,
    patch.count ?? null,
    sessionId,
    roleId,
  );
}

function memberRow(db: NodeSqliteDb, sessionId: string, roleId: string): { member_status: string; child_session_id: string | null; dispatch_count: number } {
  return db
    .prepare('SELECT member_status, child_session_id, dispatch_count FROM room_members WHERE room_id = ? AND role_id = ?')
    .get(sessionId, roleId) as { member_status: string; child_session_id: string | null; dispatch_count: number };
}

describe('GET /teamagents/sessions/:id/pipeline（契约 §1）', () => {
  it('未声明流水线 / 未知会话 → 恒 200 `{enabled:false}`（只这一个键）', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      expect(await call(host, 'GET', `/teamagents/sessions/${roomId}/pipeline`)).toEqual({ status: 200, json: { enabled: false } });
      expect(await call(host, 'GET', '/teamagents/sessions/session-unknown/pipeline')).toEqual({ status: 200, json: { enabled: false } });
    } finally {
      host.dispose();
    }
  });

  it('已声明：pipeline（fresh 由成员行派生 + failTo:null）/pipelineStatus/progress/tasks 逐字段', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      seedPipeline(db, roomId);
      const response = await call(host, 'GET', `/teamagents/sessions/${roomId}/pipeline`);
      expect(response.status).toBe(200);
      const body = response.json;
      // M14 / D64：视图新增 taskCount/taskLimit（最小追加，其余键不变）
      expect(Object.keys(body).sort()).toEqual([
        'enabled',
        'pipeline',
        'pipelineStatus',
        'progress',
        'taskCount',
        'taskLimit',
        'tasks',
      ]);
      expect(body.taskCount).toBe(2);
      expect(body.taskLimit).toBe(200);
      expect(body.enabled).toBe(true);
      expect(body.pipeline.autoAdvance).toBe(true);
      expect(body.pipeline.maxAttempts).toBe(3);
      // M24 / D80：fresh 由成员行派生（不再由角色/分组的 lifecycle 派生）。seedPipeline 走数据层
      // createPipeline、不派发 → 全员 not_started + 无 child → 每个阶段下一次派发都会新开会话 = fresh。
      expect(memberRow(db, roomId, roles.Dev)).toMatchObject({ member_status: 'not_started', child_session_id: null });
      expect(memberRow(db, roomId, roles.Reviewer)).toMatchObject({ member_status: 'not_started', child_session_id: null });
      expect(memberRow(db, roomId, roles.Publisher)).toMatchObject({ member_status: 'not_started', child_session_id: null });
      expect(body.pipeline.stages).toEqual([
        { id: 'dev', role: 'Dev', kind: 'work', fresh: true, failTo: null },
        { id: 'review', role: 'Reviewer', kind: 'gate', fresh: true, failTo: 'dev' },
        { id: 'push', role: 'Publisher', kind: 'work', fresh: true, failTo: null },
      ]);
      // 同一房间：把三个成员行铺成「有可复用会话」→ 三个阶段同时翻成 sticky(false)；
      // 再把 dev 置 ended → 只有 dev 翻回 fresh。证明 fresh 跟着成员行走，且单任务是每阶段粒度。
      setMember(db, roomId, roles.Dev, { status: 'running', child: 'child-dev' });
      setMember(db, roomId, roles.Reviewer, { status: 'idle', child: 'child-rev' });
      setMember(db, roomId, roles.Publisher, { status: 'error', child: 'child-pub' });
      const sticky = await call(host, 'GET', `/teamagents/sessions/${roomId}/pipeline`);
      expect(sticky.json.pipeline.stages.map((stage: { id: string; fresh: boolean }) => [stage.id, stage.fresh])).toEqual([
        ['dev', false],
        ['review', false],
        ['push', false],
      ]);
      setMember(db, roomId, roles.Dev, { status: 'ended', child: 'child-dev' });
      const retired = await call(host, 'GET', `/teamagents/sessions/${roomId}/pipeline`);
      expect(retired.json.pipeline.stages.map((stage: { id: string; fresh: boolean }) => [stage.id, stage.fresh])).toEqual([
        ['dev', true],
        ['review', false],
        ['push', false],
      ]);
      expect(body.pipelineStatus).toBe('running');
      expect(body.progress).toEqual({ total: 2, done: 0, activeSeq: 1 });
      expect(body.tasks).toHaveLength(2);
      expect(body.tasks[0]).toMatchObject({
        seq: 1,
        title: '实现登录接口',
        stage: 'dev',
        stageStatus: 'pending',
        attempts: 0,
        status: 'active',
        artifactCount: 0,
        handoffFirstLine: '',
      });
      expect(typeof body.tasks[0].taskId).toBe('string');
      expect(body.tasks[1]).toMatchObject({ seq: 2, status: 'queued' });
    } finally {
      host.dispose();
    }
  });

  it('handoff 首行截 80 + 产物计数（契约 §1.2 字段规则）', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      seedPipeline(db, roomId);
      const task = getActiveRoomTask(db, roomId)!;
      updateRoomTask(db, {
        roomId,
        taskId: task.taskId,
        patch: { handoff: `${'x'.repeat(100)}\n第二行`, artifacts: ['/tmp/a.md', '/tmp/b.md', '/tmp/c.md'] },
        now: gen.tick(),
      });
      const response = await call(host, 'GET', `/teamagents/sessions/${roomId}/pipeline`);
      expect(response.json.tasks[0].handoffFirstLine).toHaveLength(80);
      expect(response.json.tasks[0].artifactCount).toBe(3);
    } finally {
      host.dispose();
    }
  });

  it('已声明但无 active 任务：progress.activeSeq 为 null（契约 §1.2）', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      seedPipeline(db, roomId);
      db.prepare("UPDATE room_tasks SET status = 'cancelled' WHERE room_id = ?").run(roomId);
      const response = await call(host, 'GET', `/teamagents/sessions/${roomId}/pipeline`);
      expect(response.json.progress).toEqual({ total: 2, done: 0, activeSeq: null });
      expect(response.json.tasks.every((task: { status: string }) => task.status === 'cancelled')).toBe(true);
    } finally {
      host.dispose();
    }
  });

  it('方法与路径：POST /pipeline → 405；GET /pipeline/control → 405', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      expect((await call(host, 'POST', `/teamagents/sessions/${roomId}/pipeline`, {})).status).toBe(405);
      const controlGet = await call(host, 'GET', `/teamagents/sessions/${roomId}/pipeline/control`);
      expectSelfHealing(controlGet, 405);
    } finally {
      host.dispose();
    }
  });
});

describe('POST /teamagents/sessions/:id/pipeline/control（契约 §2）', () => {
  it('pause / resume：回执形状 + 闸门落库；resume 走 kick 派发', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      seedPipeline(db, roomId);
      host.agents.set(roomId, fakeAgent(roomId));

      const paused = await call(host, 'POST', `/teamagents/sessions/${roomId}/pipeline/control`, { action: 'pause' });
      expect(paused).toEqual({ status: 200, json: { ok: true, action: 'pause', pipelineStatus: 'paused' } });
      expect(loadPipeline(db, roomId)!.status).toBe('paused');
      expect((await call(host, 'GET', `/teamagents/sessions/${roomId}/pipeline`)).json.pipelineStatus).toBe('paused');

      const resumed = await call(host, 'POST', `/teamagents/sessions/${roomId}/pipeline/control`, { action: 'resume' });
      expect(resumed).toEqual({ status: 200, json: { ok: true, action: 'resume', pipelineStatus: 'running' } });
      expect(host.subagentStarts).toHaveLength(1); // resume 的 kick 派发 pending 阶段
      expect(getActiveRoomTask(db, roomId)!.stageStatus).toBe('running');
    } finally {
      host.dispose();
    }
  });

  it('skip：任务 cancelled（回执带 task 子形）+ 队列继续下一条', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      seedPipeline(db, roomId);
      host.agents.set(roomId, fakeAgent(roomId));
      const task = getActiveRoomTask(db, roomId)!;
      const response = await call(host, 'POST', `/teamagents/sessions/${roomId}/pipeline/control`, { action: 'skip', taskId: task.taskId });
      expect(response.status).toBe(200);
      expect(response.json).toMatchObject({ ok: true, action: 'skip', pipelineStatus: 'running' });
      expect(response.json.task).toEqual({ taskId: task.taskId, seq: 1, stage: 'dev', stageStatus: 'pending', status: 'cancelled' });
      expect(getRoomTask(db, roomId, task.taskId)!.status).toBe('cancelled');
      expect(getActiveRoomTask(db, roomId)!.seq).toBe(2);
      expect(host.subagentStarts).toHaveLength(1); // 下一条已派发
    } finally {
      host.dispose();
    }
  });

  it('teardown：缺 confirm → 400 三段式；confirm → 200 removedTasks，此后 GET 为 {enabled:false}', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      seedPipeline(db, roomId);
      expectSelfHealing(await call(host, 'POST', `/teamagents/sessions/${roomId}/pipeline/control`, { action: 'teardown' }), 400);
      const torn = await call(host, 'POST', `/teamagents/sessions/${roomId}/pipeline/control`, { action: 'teardown', confirm: true });
      expect(torn.status).toBe(200);
      expect(torn.json).toMatchObject({ ok: true, action: 'teardown', removedTasks: 2 });
      expect(loadPipeline(db, roomId)!.definition).toBeNull();
      expect(await call(host, 'GET', `/teamagents/sessions/${roomId}/pipeline`)).toEqual({ status: 200, json: { enabled: false } });
    } finally {
      host.dispose();
    }
  });

  it('advance（manual 模式）：REST 驱动派发；Lead 不在线时回 dispatched:false/dispatchReason（M2/O10）', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      seedPipeline(db, roomId, { autoAdvance: false });
      host.agents.set(roomId, fakeAgent(roomId));
      const advanced = await call(host, 'POST', `/teamagents/sessions/${roomId}/pipeline/control`, { action: 'advance' });
      expect(advanced.status).toBe(200);
      expect(advanced.json).toMatchObject({ ok: true, action: 'advance', pipelineStatus: 'running' });
      expect(advanced.json.dispatched).toBeUndefined(); // 真正派发时不带诊断键
      expect(host.subagentStarts).toHaveLength(1);
      expect(getActiveRoomTask(db, roomId)!.stageStatus).toBe('running');
    } finally {
      host.dispose();
    }

    const offline = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      seedPipeline(db, roomId, { autoAdvance: false });
      const advanced = await call(offline, 'POST', `/teamagents/sessions/${roomId}/pipeline/control`, { action: 'advance' });
      expect(advanced.status).toBe(200);
      expect(advanced.json).toMatchObject({ ok: true, action: 'advance', pipelineStatus: 'running', dispatched: false });
      expect(advanced.json.dispatchReason).toBe('lead-offline');
      expect(offline.subagentStarts).toHaveLength(0);
    } finally {
      offline.dispose();
    }
  });

  it('teardown：REST 侧拆除后同样重挂 Lead 章程（流水线段消失，M10）', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      // manual 流水线：agent/created 的 kick 不自动派发，active 阶段保持 pending 以便 teardown
      seedPipeline(db, roomId, { autoAdvance: false });
      const agent = fakeAgent(roomId);
      host.agents.set(roomId, agent);
      // 先经 agent/created 挂上带流水线的章程
      host.listeners.get('agent/created')![0]!({ agent });
      expect(agent.sections.at(-1)!.input.text).toContain('已声明开发流水线');
      const torn = await call(host, 'POST', `/teamagents/sessions/${roomId}/pipeline/control`, { action: 'teardown', confirm: true });
      expect(torn.status).toBe(200);
      expect(loadPipeline(db, roomId)!.definition).toBeNull();
      expect(agent.sections).toHaveLength(2); // 旧段 dispose + 新段重挂
      expect(agent.sections.at(-1)!.input.text).not.toContain('已声明开发流水线');
    } finally {
      host.dispose();
    }
  });

  it('错误分支：非法 action / 非对象体 / 未声明流水线 / 未开启房间 → 400 三段式', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      expectSelfHealing(await call(host, 'POST', `/teamagents/sessions/${roomId}/pipeline/control`, { action: 'explode' }), 400);
      expectSelfHealing(await call(host, 'POST', `/teamagents/sessions/${roomId}/pipeline/control`, []), 400);
      expectSelfHealing(await call(host, 'POST', `/teamagents/sessions/${roomId}/pipeline/control`, { action: 'pause' }), 400);
      expectSelfHealing(await call(host, 'POST', '/teamagents/sessions/session-unknown/pipeline/control', { action: 'pause' }), 400);
    } finally {
      host.dispose();
    }
  });

  it('running 卡死 retry：宿主 interrupt 被调用 + 新子会话派发', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      seedPipeline(db, roomId);
      host.agents.set(roomId, fakeAgent(roomId));
      const task = getActiveRoomTask(db, roomId)!;
      // 合成在跑：task running + 成员行 running 同 child
      updateRoomTask(db, { roomId, taskId: task.taskId, patch: { stageStatus: 'running', stageChild: 'child-live' }, now: gen.tick() });
      db.prepare("UPDATE room_members SET child_session_id = 'child-live', member_status = 'running', dispatch_count = 1 WHERE room_id = ? AND role_id = ?").run(roomId, roles.Dev);
      const response = await call(host, 'POST', `/teamagents/sessions/${roomId}/pipeline/control`, { action: 'retry', taskId: task.taskId });
      expect(response.status).toBe(200);
      expect(host.subagentInterrupts).toEqual([{ targetSessionId: 'child-live', authority: { kind: 'user' } }]);
      expect(host.subagentStarts).toHaveLength(1);
      expect(getActiveRoomTask(db, roomId)!.stageChild).toBe('child-host-1');
    } finally {
      host.dispose();
    }
  });
});

describe('POST /teamagents/sessions/:id/rebuild（契约 §3 / D58 流水线外通用面）', () => {
  it('常驻成员 idle → 200 {ok,roleId,childSessionId:null,memberStatus:"ended"}；行置 ended（保留旧 child）', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      setMember(db, roomId, roles.Publisher, { status: 'idle', child: 'child-pub', count: 4 });
      const response = await call(host, 'POST', `/teamagents/sessions/${roomId}/rebuild`, { roleId: roles.Publisher });
      expect(response.status).toBe(200);
      expect(response.json).toEqual({ ok: true, roleId: roles.Publisher, childSessionId: null, memberStatus: 'ended' });
      expect(memberRow(db, roomId, roles.Publisher)).toEqual({ member_status: 'ended', child_session_id: 'child-pub', dispatch_count: 4 });
      expect(host.subagentInterrupts).toHaveLength(0); // idle 无需 interrupt
    } finally {
      host.dispose();
    }
  });

  it('running 常驻成员 → 先 interrupt 再置 ended', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      setMember(db, roomId, roles.Publisher, { status: 'running', child: 'child-live' });
      const response = await call(host, 'POST', `/teamagents/sessions/${roomId}/rebuild`, { roleId: roles.Publisher });
      expect(response.status).toBe(200);
      expect(host.subagentInterrupts).toEqual([{ targetSessionId: 'child-live', authority: { kind: 'user' } }]);
      expect(memberRow(db, roomId, roles.Publisher).member_status).toBe('ended');
    } finally {
      host.dispose();
    }
  });

  it('interrupt 抛错 → 400 三段式（interrupt-failed），成员行未改动', async () => {
    const host = mountHost({ interruptError: new Error('中断通道炸了') });
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      setMember(db, roomId, roles.Publisher, { status: 'running', child: 'child-live' });
      const error = await expectSelfHealing(await call(host, 'POST', `/teamagents/sessions/${roomId}/rebuild`, { roleId: roles.Publisher }), 400);
      expect(error.error.summary).toContain('重建成员');
      expect(error.error.summary).toContain('中断通道炸了');
      expect(memberRow(db, roomId, roles.Publisher)).toMatchObject({ member_status: 'running', child_session_id: 'child-live' });
    } finally {
      host.dispose();
    }
  });

  it('not_started 幂等成功（不改行）；单任务成员同样可重建（member-is-task 已删）；未知 roleId → 404；缺 roleId/GET → 400/405', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      const idempotent = await call(host, 'POST', `/teamagents/sessions/${roomId}/rebuild`, { roleId: roles.Publisher });
      expect(idempotent.status).toBe(200);
      expect(idempotent.json).toMatchObject({ ok: true, roleId: roles.Publisher, childSessionId: null, memberStatus: 'not_started' });
      expect(memberRow(db, roomId, roles.Publisher).member_status).toBe('not_started');

      // M24 / D80：单任务成员（Dev）也有本轮可复用的会话，rebuild 不再 400——
      // not_started 时与其他成员一样幂等成功、不写行。
      const taskIdempotent = await call(host, 'POST', `/teamagents/sessions/${roomId}/rebuild`, { roleId: roles.Dev });
      expect(taskIdempotent.status).toBe(200);
      expect(taskIdempotent.json).toEqual({ ok: true, roleId: roles.Dev, childSessionId: null, memberStatus: 'not_started' });
      expect(memberRow(db, roomId, roles.Dev)).toMatchObject({ member_status: 'not_started', child_session_id: null });

      expectSelfHealing(await call(host, 'POST', `/teamagents/sessions/${roomId}/rebuild`, { roleId: 'role-nope' }), 404);
      expectSelfHealing(await call(host, 'POST', `/teamagents/sessions/${roomId}/rebuild`, {}), 400);
      expectSelfHealing(await call(host, 'GET', `/teamagents/sessions/${roomId}/rebuild`), 405);
    } finally {
      host.dispose();
    }
  });

  it('单任务成员 idle 有会话 → 200 收口 ended（保留旧 child），下次派发换新会话', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      setMember(db, roomId, roles.Dev, { status: 'idle', child: 'child-dev', count: 2 });
      const response = await call(host, 'POST', `/teamagents/sessions/${roomId}/rebuild`, { roleId: roles.Dev });
      expect(response.status).toBe(200);
      expect(response.json).toEqual({ ok: true, roleId: roles.Dev, childSessionId: null, memberStatus: 'ended' });
      expect(memberRow(db, roomId, roles.Dev)).toEqual({
        member_status: 'ended',
        child_session_id: 'child-dev',
        dispatch_count: 2,
      });
      expect(host.subagentInterrupts).toHaveLength(0); // idle 无需 interrupt
    } finally {
      host.dispose();
    }
  });
});

describe('POST /teamagents/sessions/:id/reset-team（契约 §4 / D59）', () => {
  it('pipeline_status=running → 400 三段式（先 pause/teardown）', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      seedPipeline(db, roomId);
      const error = await expectSelfHealing(await call(host, 'POST', `/teamagents/sessions/${roomId}/reset-team`, {}), 400);
      expect(error.error.summary).toContain('正在自动推进');
      expect(memberRow(db, roomId, roles.Dev).dispatch_count).toBe(0);
    } finally {
      host.dispose();
    }
  });

  it('paused → 200 {ok,cleared,interrupted,systemSeq}；task 成员簿记清空、resident 不动、落收尾播报', async () => {
    const host = mountHost();
    try {
      const db = openDatabase();
      const roomId = await seedRoom(db);
      seedPipeline(db, roomId);
      setPipelineStatus(db, roomId, 'paused');
      // Dev 由数据层 create 留下 pending（未拉起）；合成 Review running / Publisher idle
      setMember(db, roomId, roles.Reviewer, { status: 'running', child: 'child-review', count: 3 });
      setMember(db, roomId, roles.Publisher, { status: 'idle', child: 'child-pub', count: 7 });
      const response = await call(host, 'POST', `/teamagents/sessions/${roomId}/reset-team`, {});
      expect(response.status).toBe(200);
      expect(Object.keys(response.json).sort()).toEqual(['cleared', 'interrupted', 'ok', 'systemSeq']);
      expect(response.json).toMatchObject({ ok: true, cleared: 2, interrupted: 1 });
      expect(typeof response.json.systemSeq).toBe('number');
      expect(memberRow(db, roomId, roles.Dev)).toEqual({ member_status: 'not_started', child_session_id: null, dispatch_count: 0 });
      expect(memberRow(db, roomId, roles.Reviewer)).toEqual({ member_status: 'not_started', child_session_id: null, dispatch_count: 0 });
      expect(memberRow(db, roomId, roles.Publisher)).toEqual({ member_status: 'idle', child_session_id: 'child-pub', dispatch_count: 7 });
      expect(host.subagentInterrupts).toEqual([{ targetSessionId: 'child-review', authority: { kind: 'user' } }]);
      const message = db
        .prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq DESC LIMIT 1")
        .get(roomId) as { content: string };
      // M24 / D80：reset_team = 「结束本轮」——文案与语义一起换（单任务成员收尾、下一轮拉起）
      expect(message.content).toBe('本轮结束：2 个单任务成员已收尾（1 个在跑已中断），下一轮 @/派发将拉起全新子代理');
    } finally {
      host.dispose();
    }
  });

  it('未知会话 → 400 三段式；GET → 405', async () => {
    const host = mountHost();
    try {
      expectSelfHealing(await call(host, 'POST', '/teamagents/sessions/session-unknown/reset-team', {}), 400);
      const db = openDatabase();
      const roomId = await seedRoom(db);
      expectSelfHealing(await call(host, 'GET', `/teamagents/sessions/${roomId}/reset-team`), 405);
    } finally {
      host.dispose();
    }
  });
});
