// 单任务（task）成员投递矩阵守门（M8 / D29-D30；M24 / D80 改写，设计 §31）：会话策略不再改变
// 复用规则——resident 与 task **共用同一条**（child 在群且状态非 not_started/ended → prompt 复用，
// 否则 startActivation 拉起）；两者差别只在退场时机：task 在本轮任务结束（流水线结算 /
// reset_team）时置 ended，本轮内可被反复派发、上下文不丢。completed 回 idle（见
// member-status-task.test.ts），因此「completed 后再派」= prompt 复用同一 child，而不是新会话。
// dispatch 对 running 成员的三段式文案专表「本轮任务」；state 段的 ended 按策略分「已退场」/
// 「已结束」。会话策略只能由预分组设置（角色库已无 lifecycle，M24 / D80）。
// 纯逻辑直测：内存 node:sqlite + fake subagents 服务（设计 §14「不真拉 Agent」）。
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { createRole, createTeam, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
import { enableRoom, loadDispatchRoom, type RoomEnableDeps } from '../../plugins/teamagents/src/rooms.js';
import {
  DispatchError,
  deliverToMember,
  dispatchToMember,
  type DispatchDeps,
  type SubagentPromptRequestLike,
  type SubagentStartSpec,
  type SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';
import { applySubagentEnd } from '../../plugins/teamagents/src/member-status.js';
import {
  createPreStepRouter,
  type PreStepMessage,
  type PreStepRouteDeps,
} from '../../plugins/teamagents/src/route.js';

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
    now: () => `2026-12-02T00:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

const ALWAYS: RoomEnableDeps = {
  sessionCheck: async () => ({ exists: true, blank: true }),
  gen: makeIdGen(),
};

/** fake subagents：记录拉起/投递形状（childId 按拉起序铸造 = 每次新子会话的新 id） */
interface FakeSubagents extends SubagentsService {
  starts: SubagentStartSpec[];
  prompts: Array<{ request: SubagentPromptRequestLike; signal: AbortSignal | undefined }>;
  failPromptWith: unknown;
}

function fakeSubagents(): FakeSubagents {
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    failPromptWith: undefined,
    async startActivation(spec) {
      fake.starts.push(spec);
      return { childId: `child-${fake.starts.length}`, name: spec.name ?? `child-${fake.starts.length}`, messageId: `msg-${fake.starts.length}` };
    },
    async prompt(request, signal) {
      fake.prompts.push({ request, signal });
      if (fake.failPromptWith !== undefined) throw fake.failPromptWith;
      return { messageId: `msg-p-${fake.prompts.length}` };
    },
  };
  return fake;
}

interface Seeded {
  db: NodeSqliteDb;
  roomId: string;
  /** 单任务成员（预分组里 lifecycle='task'） */
  taskRoleId: string;
  /** 常驻成员（缺省 resident） */
  devRoleId: string;
}

/**
 * 建房间：Tasker（task）+ Dev（resident 缺省），两名成员 not_started。
 * 会话策略走预分组（M24 / D80：角色库不再有 lifecycle）；手选 roleIds 开启 = 全员常驻。
 */
async function seedTaskRoom(): Promise<Seeded> {
  const db = openMemoryDb();
  const gen = makeIdGen();
  const tasker = createRole(db, { name: 'Tasker', description: '单任务干活', prompt: '你是任务型成员。' }, gen);
  const dev = createRole(db, { name: 'Dev', description: '常驻开发' }, gen);
  const team = createTeam(
    db,
    { name: '混合阵容', members: [{ roleId: tasker.id, lifecycle: 'task' }, { roleId: dev.id, lifecycle: 'resident' }] },
    gen,
  );
  const roomId = 'room-task';
  await enableRoom(db, { sessionId: roomId, teamId: team.id }, ALWAYS);
  return { db, roomId, taskRoleId: tasker.id, devRoleId: dev.id };
}

function depsOf(subagents: FakeSubagents): DispatchDeps {
  let n = 0;
  return { subagents, gen: makeIdGen(), requestId: () => `req-${(n += 1)}` };
}

function dispatch(seeded: Seeded, subagents: FakeSubagents, input: Partial<Parameters<typeof dispatchToMember>[1]> = {}) {
  return dispatchToMember(
    seeded.db,
    { sessionId: seeded.roomId, role: 'Tasker', task: '跑一次任务', parent: { id: seeded.roomId }, ...input },
    depsOf(subagents),
  );
}

/** DispatchError 断言：code + 三段式关键词（summary/hint/state 拼串匹配） */
function expectDispatchError(promise: Promise<unknown>, code: string, ...phrases: string[]): Promise<DispatchError> {
  return promise.then(
    () => {
      throw new Error('应当抛错');
    },
    (error: unknown) => {
      expect(error).toBeInstanceOf(DispatchError);
      const dispatchError = error as DispatchError;
      expect(dispatchError.code).toBe(code);
      const triple = `${dispatchError.summary}${dispatchError.hint}${dispatchError.state}`;
      for (const phrase of phrases) expect(triple).toContain(phrase);
      return dispatchError;
    },
  );
}

interface MemberRow {
  child_session_id: string | null;
  child_name: string | null;
  member_status: string;
  dispatch_count: number;
}

function memberRow(seeded: Seeded, roleId: string): MemberRow {
  return seeded.db
    .prepare('SELECT child_session_id, child_name, member_status, dispatch_count FROM room_members WHERE room_id = ? AND role_id = ?')
    .get(seeded.roomId, roleId) as MemberRow;
}

/** 把成员行改成在群态（running/idle/error/ended 需要 child_session_id） */
function setMember(seeded: Seeded, roleId: string, childSessionId: string, status: string): void {
  seeded.db
    .prepare('UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = ? WHERE room_id = ? AND role_id = ?')
    .run(childSessionId, childSessionId, status, seeded.roomId, roleId);
}

function systemMessages(seeded: Seeded): string[] {
  return (
    seeded.db
      .prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq ASC")
      .all(seeded.roomId) as Array<{ content: string }>
  ).map((row) => row.content);
}

describe('单任务成员：dispatch 通道（Lead 派发）', () => {
  it('task + not_started → startActivation 新子会话（prompt 不调用），child/状态/计数落库', async () => {
    const seeded = await seedTaskRoom();
    const subagents = fakeSubagents();
    const result = await dispatch(seeded, subagents, { task: '跑一次任务' });

    expect(subagents.starts).toHaveLength(1);
    expect(subagents.prompts).toHaveLength(0); // 不复用（首次）
    const spec = subagents.starts[0]!;
    expect(spec.name).toBe('tasker'); // slug = 角色名小写
    expect(spec.prompt[0]!.text).toContain('[Lead 派发的任务]\n跑一次任务');

    expect(memberRow(seeded, seeded.taskRoleId)).toMatchObject({
      child_session_id: 'child-1',
      member_status: 'running',
      dispatch_count: 1,
    });
    expect(result.member).toEqual({ name: 'Tasker', status: 'running', childSessionId: 'child-1' });
    seeded.db.close();
  });

  it('task + running → 三段式 member-running（文案专表「本轮任务」，不重复拉起/投递）', async () => {
    const seeded = await seedTaskRoom();
    setMember(seeded, seeded.taskRoleId, 'child-1', 'running');
    const subagents = fakeSubagents();

    const error = await expectDispatchError(dispatch(seeded, subagents), 'member-running', '正在执行本轮任务');
    expect(error.hint).toContain('这一轮结束'); // 「等这一轮结束」而非「等它退场」
    expect(error.hint).toContain('不等它退场');
    expect(error.state).toContain('Tasker（工作中）'); // M24 / D80 中文状态标签

    expect(subagents.starts).toHaveLength(0);
    expect(subagents.prompts).toHaveLength(0);
    expect(memberRow(seeded, seeded.taskRoleId)).toMatchObject({ child_session_id: 'child-1', member_status: 'running', dispatch_count: 0 });
    seeded.db.close();
  });

  it('task + completed（回 idle）→ 再次 dispatch 走 prompt 复用同一 child（本轮内上下文保留）', async () => {
    const seeded = await seedTaskRoom();
    const subagents = fakeSubagents();

    const first = await dispatch(seeded, subagents, { task: '第一个任务' });
    expect(first.member.childSessionId).toBe('child-1');

    // 宿主 subagent/end(completed) → 单任务成员回 idle（会话保留到本轮结束），不退场
    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'completed' }, 't-end')).toBe('updated');
    expect(memberRow(seeded, seeded.taskRoleId).member_status).toBe('idle');
    expect(systemMessages(seeded)).toContain('Tasker 已完成本轮这一步（会话保留到本轮结束）');

    const second = await dispatch(seeded, subagents, { task: '第二个任务' });
    expect(second.member.childSessionId).toBe('child-1'); // 同一子会话（本轮内复用）
    expect(subagents.starts).toHaveLength(1); // 没有再拉起
    expect(subagents.prompts).toHaveLength(1);
    expect(subagents.prompts[0]!.request.childSessionId).toBe('child-1');
    expect(subagents.prompts[0]!.request.delivery).toBe('queue');

    expect(memberRow(seeded, seeded.taskRoleId)).toMatchObject({
      child_session_id: 'child-1', // 退场前不改 child
      child_name: 'tasker', // 名字不重铸（没有新子会话）
      member_status: 'running',
      dispatch_count: 2,
    });
    seeded.db.close();
  });

  it('task + error → 复用出错的 child（本轮内可重试，不再新开子会话）', async () => {
    const seeded = await seedTaskRoom();
    setMember(seeded, seeded.taskRoleId, 'child-old', 'error');
    const subagents = fakeSubagents();

    const result = await dispatch(seeded, subagents);
    expect(subagents.starts).toHaveLength(0);
    expect(subagents.prompts).toHaveLength(1);
    expect(subagents.prompts[0]!.request.childSessionId).toBe('child-old');
    expect(result.member).toEqual({ name: 'Tasker', status: 'running', childSessionId: 'child-old' });
    expect(memberRow(seeded, seeded.taskRoleId)).toMatchObject({ child_session_id: 'child-old', member_status: 'running', dispatch_count: 1 });
    seeded.db.close();
  });

  it('task + 残留 idle → 复用同一 child（本轮内上下文保留，不再「每次都新会话」）', async () => {
    const seeded = await seedTaskRoom();
    setMember(seeded, seeded.taskRoleId, 'child-old', 'idle');
    const subagents = fakeSubagents();

    const result = await dispatch(seeded, subagents);
    expect(subagents.starts).toHaveLength(0);
    expect(subagents.prompts).toHaveLength(1);
    expect(subagents.prompts[0]!.request.childSessionId).toBe('child-old');
    expect(result.member.childSessionId).toBe('child-old');
    seeded.db.close();
  });

  it('task + ended（本轮结束退场）→ 下一轮派发拉起新子会话（ended 重拉 = 新 childId）', async () => {
    const seeded = await seedTaskRoom();
    setMember(seeded, seeded.taskRoleId, 'child-old', 'ended');
    const subagents = fakeSubagents();

    const result = await dispatch(seeded, subagents);
    expect(subagents.starts).toHaveLength(1);
    expect(subagents.prompts).toHaveLength(0); // 已退场的 child 不复用
    expect(result.member.childSessionId).toBe('child-1');
    expect(memberRow(seeded, seeded.taskRoleId)).toMatchObject({ child_session_id: 'child-1', member_status: 'running', dispatch_count: 1 });
    seeded.db.close();
  });

  it('dispatch 错误的 state 段按生命周期标注：task + ended →「已退场」，resident + ended →「已结束」', async () => {
    const seeded = await seedTaskRoom();
    setMember(seeded, seeded.taskRoleId, 'child-t', 'ended');
    setMember(seeded, seeded.devRoleId, 'child-d', 'ended');
    const subagents = fakeSubagents();

    const error = await expectDispatchError(dispatch(seeded, subagents, { role: 'Nobody' }), 'member-not-found', '名册里没有角色');
    expect(error.state).toContain('Tasker（已退场）');
    expect(error.state).toContain('Dev（已结束）');
    seeded.db.close();
  });
});

describe('deliverToMember 的通道回执（mode 打真实行为）', () => {
  function deliveryOf(seeded: Seeded) {
    const room = loadDispatchRoom(seeded.db, seeded.roomId)!;
    const member = room.members.find((entry) => entry.roleId === seeded.taskRoleId)!;
    return {
      room,
      member,
      spawnTask: '派发正文',
      promptText: '复用正文',
      parent: {},
      signal: new AbortController().signal,
    };
  }

  it('task + idle（本轮内已完成过）→ mode:prompt 复用同一 child', async () => {
    const seeded = await seedTaskRoom();
    setMember(seeded, seeded.taskRoleId, 'child-1', 'idle');
    const subagents = fakeSubagents();

    const receipt = await deliverToMember(seeded.db, deliveryOf(seeded), { subagents, gen: makeIdGen(), requestId: () => 'req-mode' });
    expect(receipt).toMatchObject({ mode: 'prompt', childSessionId: 'child-1', seq: null });
    expect(subagents.starts).toHaveLength(0);
    expect(subagents.prompts).toHaveLength(1);
    seeded.db.close();
  });

  it('task + ended（本轮已结束）→ mode:spawn 拉起新子会话', async () => {
    const seeded = await seedTaskRoom();
    setMember(seeded, seeded.taskRoleId, 'child-old', 'ended');
    const subagents = fakeSubagents();

    const receipt = await deliverToMember(seeded.db, deliveryOf(seeded), { subagents, gen: makeIdGen(), requestId: () => 'req-mode' });
    expect(receipt).toMatchObject({ mode: 'spawn', childSessionId: 'child-1' });
    expect(subagents.starts).toHaveLength(1);
    expect(subagents.prompts).toHaveLength(0);
    seeded.db.close();
  });
});

describe('单任务成员：用户 @ 路由（pre-step，同一张投递矩阵）', () => {
  /** 造一条真实用户消息（宿主 UserMessage 形状） */
  function userMessage(id: string, text: string): PreStepMessage {
    return { id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } };
  }

  function routerOf(seeded: Seeded, subagents: FakeSubagents) {
    const deps: PreStepRouteDeps = {
      openDb: () => seeded.db,
      delivery: { subagents, gen: makeIdGen(), requestId: () => 'req-route' },
    };
    return createPreStepRouter(deps);
  }

  async function routeOnce(seeded: Seeded, subagents: FakeSubagents, text: string): Promise<void> {
    const messages = [userMessage('m1', text)];
    await routerOf(seeded, subagents)({ agent: { id: seeded.roomId }, messages, signal: new AbortController().signal }, async () => ({
      kind: 'enter',
      messages,
    }));
  }

  it('task + running → @ 走 subagents.prompt 复用同一 child（排入当前 run，不新开子会话）', async () => {
    const seeded = await seedTaskRoom();
    setMember(seeded, seeded.taskRoleId, 'child-1', 'running');
    const subagents = fakeSubagents();

    await routeOnce(seeded, subagents, '@Tasker 继续把这步做完');

    expect(subagents.starts).toHaveLength(0); // 不新开子会话
    expect(subagents.prompts).toHaveLength(1);
    expect(subagents.prompts[0]!.request.childSessionId).toBe('child-1'); // 同一 child
    expect(subagents.prompts[0]!.request.delivery).toBe('queue');
    expect(subagents.prompts[0]!.request.content[0]!.text).toContain('@Tasker 继续把这步做完');
    expect(memberRow(seeded, seeded.taskRoleId)).toMatchObject({ child_session_id: 'child-1', member_status: 'running', dispatch_count: 1 });
    seeded.db.close();
  });

  it('task + ended（已退场）→ @ 拉起新子会话（不复用已退场的 child）', async () => {
    const seeded = await seedTaskRoom();
    setMember(seeded, seeded.taskRoleId, 'child-old', 'ended');
    const subagents = fakeSubagents();

    await routeOnce(seeded, subagents, '@Tasker 这是新任务');

    expect(subagents.prompts).toHaveLength(0);
    expect(subagents.starts).toHaveLength(1);
    expect(memberRow(seeded, seeded.taskRoleId)).toMatchObject({ child_session_id: 'child-1', member_status: 'running', dispatch_count: 1 });
    seeded.db.close();
  });
});

describe('resident 行为完全不变（M8 回归）', () => {
  it('resident + idle → prompt 复用同一 child；resident + ended → 新子会话', async () => {
    const seeded = await seedTaskRoom();
    const subagents = fakeSubagents();

    setMember(seeded, seeded.devRoleId, 'child-9', 'idle');
    await dispatch(seeded, subagents, { role: 'Dev', task: '继续写' });
    expect(subagents.prompts).toHaveLength(1);
    expect(subagents.prompts[0]!.request.childSessionId).toBe('child-9');
    expect(subagents.starts).toHaveLength(0);

    setMember(seeded, seeded.devRoleId, 'child-9', 'ended');
    await dispatch(seeded, subagents, { role: 'Dev', task: '重来一次' });
    expect(subagents.starts).toHaveLength(1); // ended 重拉（resident 现状不变）
    expect(subagents.prompts).toHaveLength(1);
    expect(memberRow(seeded, seeded.devRoleId)).toMatchObject({ child_session_id: 'child-1', member_status: 'running', dispatch_count: 2 });
    seeded.db.close();
  });
});

// ---- M8 补充：lead 定向气泡的产物 artifacts（§19.3 / D34）+ prompt 失败的 task 文案 ----------

const SCRATCH = 'C:\\Users\\dev\\project\\.teamagents\\room-art';

describe('lead 定向气泡 meta.artifacts（§19.3 / D34）', () => {
  it('task/context 里的产物路径并入 lead 气泡 meta（相对路径归一；to_role 语义不变）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const tasker = createRole(db, { name: 'Tasker', description: '单任务干活' }, gen);
    const team = createTeam(db, { name: '单任务组', members: [{ roleId: tasker.id, lifecycle: 'task' }] }, gen);
    await enableRoom(db, { sessionId: 'room-art', teamId: team.id, scratchDir: SCRATCH }, ALWAYS);
    const subagents = fakeSubagents();

    await dispatchToMember(
      db,
      {
        sessionId: 'room-art',
        role: 'Tasker',
        task: `把 ${SCRATCH}\\in\\data.json 处理成报告`,
        context: '报告写到 .teamagents/room-art/out/report.md，前一步的日志见 .teamagents/room-art/in/step1.log',
        parent: { id: 'room-art' },
      },
      depsOf(subagents),
    );

    const bubble = db.prepare("SELECT content, meta FROM room_messages WHERE room_id = 'room-art' AND kind = 'lead'").get() as {
      content: string;
      meta: string;
    };
    expect(bubble.content).toBe('@Tasker 把 C:\\Users\\dev\\project\\.teamagents\\room-art\\in\\data.json 处理成报告');
    // task + context 的产物路径都算，去重保序（正文出现顺序）；相对路径归一到临时目录
    expect(JSON.parse(bubble.meta)).toEqual({
      to_role: 'Tasker',
      artifacts: [
        `${SCRATCH}\\in\\data.json`,
        path.join(SCRATCH, 'out', 'report.md'),
        path.join(SCRATCH, 'in', 'step1.log'),
      ],
    });
    db.close();
  });
});

describe('prompt 通道失败（task 成员，来自 @ / mention）', () => {
  it('三段式 hint 用「本轮内可复用 / 等回空闲再派 / 本轮结束换会话」，不再说「等它退场后新开子会话」', async () => {
    const seeded = await seedTaskRoom();
    setMember(seeded, seeded.taskRoleId, 'child-1', 'running');
    const subagents = fakeSubagents();
    subagents.failPromptWith = Object.assign(new Error('cold resume unavailable'), { code: 'subagent/delivery-unavailable' });
    const room = loadDispatchRoom(seeded.db, seeded.roomId)!;
    const member = room.members.find((entry) => entry.roleId === seeded.taskRoleId)!;

    const error = await expectDispatchError(
      deliverToMember(
        seeded.db,
        { room, member, spawnTask: 't', promptText: 't', parent: {}, signal: new AbortController().signal },
        { subagents, gen: makeIdGen(), requestId: () => 'req-fail' },
      ),
      'subagent-failed',
      '单任务成员的会话在本轮内可复用',
      '等它回空闲后重新派发',
      '本轮结束（reset_team）',
      'rebuild',
    );
    expect(error.hint).not.toContain('每次派发都是新的子会话');
    expect(memberRow(seeded, seeded.taskRoleId)).toMatchObject({ child_session_id: 'child-1', member_status: 'running', dispatch_count: 0 });
    seeded.db.close();
  });
});
