// M26 / D82–D84 开发循环守门（设计 §33）：纯逻辑直测，内存 node:sqlite + 注入的
// sessionCheck / IdGen / subagents 假件——不碰 TEAMAGENTS_HOME，不碰宿主。
//
// 覆盖：
// ① `loop_start`——未启用流程 / 未开启房间 / task 空 / 已在循环中三段式；成功置 active +
//    写 loop_task + system 播报（回到库里的真实行，不只看回执）；
// ② 方案审阅门（requireReview）——无批准拒；`approvePlan` 签发后放行并消费该任务；
//    清单外 / 已消费拒；重复签发覆盖旧记录（Lead 调 `teamagents_plan_approve` 被工具层拒绝
//    的用例在 tools.test.ts：成员 vs Lead 的可见性与身份校验）；
// ③ `loop_end`——流程角色（按名册名字匹配、**只算非 resident 的 task 流程角色**）重置为
//    not_started 且 child/name/计数/写域清零；常驻角色零改动（即便被勾进流程角色——跨轮复用），
//    在跑的先 interrupt；未 active / 中断通道不可用 / 中断失败三段式且状态不动；播报完成态；
// ④ `flowDispatchRejection` 纯函数——未启用放行 / 常驻角色永远放行（含同时是流程角色）/
//    非 resident 的流程角色仅在 active 循环放行 / 非流程非常驻拒。
import { describe, expect, it } from 'vitest';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { createRole, createTeam, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
import {
  RoomError,
  enableRoom,
  loadRoomFlow,
  parsePlanReview,
  updateRoomFlow,
  type RoomEnableDeps,
  type RoomFlowState,
} from '../../plugins/teamagents/src/rooms.js';
import {
  LoopError,
  approvePlan,
  endLoop,
  flowDispatchRejection,
  startLoop,
  type LoopDeps,
} from '../../plugins/teamagents/src/loop.js';

function openMemoryDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

/** 确定性 id/时钟：按调用序号生成，断言可复现（同一用例里多次 seed 也保证 id 全库唯一） */
let genSeq = 0;

function makeIdGen(): IdGen {
  const scope = (genSeq += 1);
  let n = 0;
  let tick = 0;
  return {
    roleId: () => `role-${scope}-${(n += 1)}`,
    teamId: () => `team-${scope}-${(n += 1)}`,
    now: () => `2026-12-08T00:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

const ALWAYS: RoomEnableDeps = {
  sessionCheck: async () => ({ exists: true, blank: true }),
  gen: makeIdGen(),
};

/** 断言 LoopError 三段式齐备（summary/hint/state 都非空、默认 400） */
function expectLoopError(error: unknown, code: string): LoopError {
  expect(error).toBeInstanceOf(LoopError);
  const loopError = error as LoopError;
  expect(loopError.code).toBe(code);
  expect(loopError.summary.length).toBeGreaterThan(0);
  expect(loopError.hint.length).toBeGreaterThan(0);
  expect(loopError.state.length).toBeGreaterThan(0);
  expect(loopError.message).toBe(loopError.summary);
  expect(loopError.status).toBe(400);
  return loopError;
}

/** 同步取错助手（startLoop / endLoop / approvePlan 都是同步函数） */
function catchError(fn: () => unknown): unknown {
  try {
    fn();
    return new Error('应当抛错');
  } catch (error) {
    return error;
  }
}

interface MemberRow {
  role_id: string;
  snapshot: string;
  child_session_id: string | null;
  child_name: string | null;
  member_status: string;
  dispatch_count: number;
  write_scopes: string;
}

function memberRow(db: NodeSqliteDb, roomId: string, name: string): MemberRow {
  const rows = db
    .prepare(
      'SELECT role_id, snapshot, child_session_id, child_name, member_status, dispatch_count, write_scopes FROM room_members WHERE room_id = ?',
    )
    .all(roomId) as MemberRow[];
  const row = rows.find((entry) => (JSON.parse(entry.snapshot) as { name?: string }).name === name);
  if (row === undefined) throw new Error(`名册里没有 ${name}`);
  return row;
}

/** 成员行置「在跑」：child + 名字 + 计数 + 写域都写满，验证 endLoop 全部清零 */
function markRunning(db: NodeSqliteDb, roomId: string, name: string, childId: string): void {
  const row = memberRow(db, roomId, name);
  db.prepare(
    "UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = 'running', dispatch_count = 3, write_scopes = '[\"src\"]' WHERE room_id = ? AND role_id = ?",
  ).run(childId, name.toLowerCase(), roomId, row.role_id);
}

/** 最近一条 system 播报（真行为断言：播报文案也是契约） */
function lastSystem(db: NodeSqliteDb, roomId: string): string {
  const row = db
    .prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq DESC LIMIT 1")
    .get(roomId) as { content: string } | undefined;
  if (row === undefined) throw new Error('没有 system 播报');
  return row.content;
}

function roomLoopRow(db: NodeSqliteDb, roomId: string): { loop_state: string; loop_task: string; plan_review: string } {
  return db.prepare('SELECT loop_state, loop_task, plan_review FROM rooms WHERE id = ?').get(roomId) as {
    loop_state: string;
    loop_task: string;
    plan_review: string;
  };
}

interface Seeded {
  roomId: string;
  gen: IdGen;
  roles: { dev: string; qa: string; planner: string };
}

/** 角色名全库唯一（NOCASE UNIQUE）：同一用例里开多个房间时用序号区分，不影响流程语义 */
let seedSeq = 0;

/**
 * 开一个带流程声明的房间（M26 / D82）：流程角色 = 流程开发/测试（task），常驻 = 任务规划（resident）。
 * `flow: false` 用来造「未启用流程」的对照组（分组 flowTemplate 为 null）。
 */
async function seedRoom(
  db: NodeSqliteDb,
  options: { roomId?: string; requireReview?: boolean; flow?: boolean } = {},
): Promise<Seeded> {
  const gen = makeIdGen();
  const suffix = (seedSeq += 1);
  const dev = createRole(db, { name: `流程开发${suffix}`, description: '写代码' }, gen);
  const qa = createRole(db, { name: `测试${suffix}`, description: '跑测试' }, gen);
  const planner = createRole(db, { name: `任务规划${suffix}`, description: '审方案' }, gen);
  const roomId = options.roomId ?? `s-loop-${suffix}`;
  const flowEnabled = options.flow ?? true;
  const team = createTeam(
    db,
    {
      name: `循环组-${suffix}`,
      flowTemplate: flowEnabled ? { roles: [dev.name, qa.name], requireReview: options.requireReview ?? false } : null,
      members: [
        { roleId: dev.id, lifecycle: 'task' },
        { roleId: qa.id, lifecycle: 'task' },
        { roleId: planner.id, lifecycle: 'resident' },
      ],
    },
    gen,
  );
  await enableRoom(db, { sessionId: roomId, teamId: team.id }, ALWAYS);
  return { roomId, gen, roles: { dev: dev.name, qa: qa.name, planner: planner.name } };
}

// ————————————————————————— ① loop_start —————————————————————————

describe('loop_start（M26 / D83）', () => {
  it('未开启房间 → room-not-enabled；未启用流程 → flow-disabled（状态零改动）', async () => {
    const db = openMemoryDb();
    try {
      const gen = makeIdGen();
      expectLoopError(catchError(() => startLoop(db, { roomId: 's-none', task: 'T1', gen })), 'room-not-enabled');

      // 对照组：按无流程分组开房（flowTemplate: null）→ flow_decl ''，不能进循环
      const plain = await seedRoom(db, { roomId: 's-plain', flow: false });
      const error = expectLoopError(catchError(() => startLoop(db, { roomId: plain.roomId, task: 'T1', gen: plain.gen })), 'flow-disabled');
      expect(error.hint).toContain('flowTemplate');
      expect(roomLoopRow(db, plain.roomId)).toEqual({ loop_state: 'idle', loop_task: '', plan_review: '' });
      // 未启用流程的房间也没有 flow 状态可读（零值）
      expect(loadRoomFlow(db, plain.roomId)).toEqual({
        enabled: false,
        roles: [],
        requireReview: false,
        loopState: 'idle',
        loopTask: '',
        planReview: null,
      });
    } finally {
      db.close();
    }
  });

  it('空闲 → 成功：置 active + 写 loop_task（trim）+ 播报流程角色；回执带 roles/requireReview', async () => {
    const db = openMemoryDb();
    try {
      const { roomId, gen, roles } = await seedRoom(db);
      const result = startLoop(db, { roomId, task: '  T5 Web 控制台  ', gen });
      expect(result).toEqual({
        ok: true,
        task: 'T5 Web 控制台',
        roles: [roles.dev, roles.qa],
        requireReview: false,
      });
      // 库里真实状态（不光看回执）
      expect(roomLoopRow(db, roomId)).toEqual({ loop_state: 'active', loop_task: 'T5 Web 控制台', plan_review: '' });
      expect(loadRoomFlow(db, roomId)).toMatchObject({ enabled: true, loopState: 'active', loopTask: 'T5 Web 控制台' });
      // system 播报（任务 + 流程角色）
      expect(lastSystem(db, roomId)).toBe(`任务「T5 Web 控制台」进入开发循环（流程角色：${roles.dev}、${roles.qa}）`);
    } finally {
      db.close();
    }
  });

  it('已在循环中再 start → loop-active（换任务也一样），不覆盖当前任务状态', async () => {
    const db = openMemoryDb();
    try {
      const { roomId, gen } = await seedRoom(db);
      startLoop(db, { roomId, task: 'T1', gen });
      const error = expectLoopError(catchError(() => startLoop(db, { roomId, task: 'T2', gen })), 'loop-active');
      expect(error.summary).toContain('T1');
      expect(error.hint).toContain('teamagents_loop action:end');
      expect(roomLoopRow(db, roomId)).toMatchObject({ loop_state: 'active', loop_task: 'T1' });
    } finally {
      db.close();
    }
  });

  it('task 为空 / 纯空白 → task-required（门禁在审批之前，不产生任何写入）', async () => {
    const db = openMemoryDb();
    try {
      const { roomId, gen } = await seedRoom(db, { requireReview: true });
      for (const task of ['', '   ', '\n\t']) {
        expectLoopError(catchError(() => startLoop(db, { roomId, task, gen })), 'task-required');
      }
      expect(roomLoopRow(db, roomId)).toEqual({ loop_state: 'idle', loop_task: '', plan_review: '' });
    } finally {
      db.close();
    }
  });
});

// ————————————————————————— ② 方案审阅门 —————————————————————————

describe('方案审阅门（M26 / D84）：requireReview', () => {
  it('无批准记录 → review-required；approvePlan 签发后放行并消费该任务（consumed 落库）', async () => {
    const db = openMemoryDb();
    try {
      const { roomId, gen, roles } = await seedRoom(db, { requireReview: true });
      const missing = expectLoopError(catchError(() => startLoop(db, { roomId, task: 'T1', gen })), 'review-required');
      expect(missing.hint).toContain('teamagents_plan_approve');
      expect(roomLoopRow(db, roomId)).toEqual({ loop_state: 'idle', loop_task: '', plan_review: '' });

      // 任务规划签发：方案路径 + 本批任务清单 + system 播报
      const approved = approvePlan(db, {
        roomId,
        planPath: '/repo/docs/plan.md',
        tasks: ['T1', 'T2', 'T1', '  '],
        approvedBy: roles.planner,
        gen,
      });
      expect(approved).toMatchObject({ ok: true, planPath: '/repo/docs/plan.md', tasks: ['T1', 'T2'] });
      expect(typeof approved.approvedAt).toBe('string');
      expect(lastSystem(db, roomId)).toBe(`方案审阅已批准（${roles.planner}）：/repo/docs/plan.md，覆盖任务：T1、T2`);
      const review = parsePlanReview(roomLoopRow(db, roomId).plan_review);
      expect(review).toEqual({
        planPath: '/repo/docs/plan.md',
        tasks: ['T1', 'T2'],
        approvedAt: approved.approvedAt,
        approvedBy: roles.planner,
        consumed: [],
      });

      // 批准覆盖 T1 → 放行；消费记录与循环状态同事务落库
      const started = startLoop(db, { roomId, task: 'T1', gen });
      expect(started).toMatchObject({ ok: true, task: 'T1', requireReview: true });
      expect(roomLoopRow(db, roomId)).toMatchObject({ loop_state: 'active', loop_task: 'T1' });
      expect(parsePlanReview(roomLoopRow(db, roomId).plan_review)?.consumed).toEqual(['T1']);
    } finally {
      db.close();
    }
  });

  it('清单外 → review-task-missing；同一 task 只能进一次（end 后再 start → review-task-consumed）', async () => {
    const db = openMemoryDb();
    try {
      const { roomId, gen, roles } = await seedRoom(db, { requireReview: true });
      approvePlan(db, { roomId, planPath: '/plan.md', tasks: ['T1', 'T2'], approvedBy: roles.planner, gen });

      const outOfList = expectLoopError(catchError(() => startLoop(db, { roomId, task: 'T3', gen })), 'review-task-missing');
      expect(outOfList.summary).toContain('T3');
      expect(outOfList.hint).toContain('T1、T2');

      startLoop(db, { roomId, task: 'T1', gen });
      // 先结束循环（T1 已消费的记录仍在 plan_review 里）
      endLoop(db, { gen }, { roomId, verdict: 'done' });
      expect(roomLoopRow(db, roomId)).toMatchObject({ loop_state: 'idle', loop_task: '' });

      const consumed = expectLoopError(catchError(() => startLoop(db, { roomId, task: 'T1', gen })), 'review-task-consumed');
      expect(consumed.hint).toContain('重新审阅批准');
      // 拒后仍是空闲（没有半进入）
      expect(roomLoopRow(db, roomId)).toMatchObject({ loop_state: 'idle', loop_task: '' });
      // 清单里另一个未消费任务仍可进入 → 说明消费是按任务粒度，不是整单作废
      expect(startLoop(db, { roomId, task: 'T2', gen })).toMatchObject({ ok: true, task: 'T2' });
      expect(parsePlanReview(roomLoopRow(db, roomId).plan_review)?.consumed).toEqual(['T1', 'T2']);
    } finally {
      db.close();
    }
  });

  it('重复签发：覆盖旧记录（tasks / consumed 全部重置），播报也随之更新', async () => {
    const db = openMemoryDb();
    try {
      const { roomId, gen, roles } = await seedRoom(db, { requireReview: true });
      approvePlan(db, { roomId, planPath: '/v1.md', tasks: ['T1'], approvedBy: roles.planner, gen });
      startLoop(db, { roomId, task: 'T1', gen });
      endLoop(db, { gen }, { roomId, verdict: 'done' });
      expect(parsePlanReview(roomLoopRow(db, roomId).plan_review)?.consumed).toEqual(['T1']);

      // 新一轮审阅：旧批准（含消费记录）整条被替换
      approvePlan(db, { roomId, planPath: '/v2.md', tasks: ['T1'], approvedBy: roles.planner, gen });
      expect(parsePlanReview(roomLoopRow(db, roomId).plan_review)).toMatchObject({
        planPath: '/v2.md',
        tasks: ['T1'],
        consumed: [],
      });
      // 旧消费记录已清 → 同一任务可以再次进入
      expect(startLoop(db, { roomId, task: 'T1', gen })).toMatchObject({ ok: true, task: 'T1' });
    } finally {
      db.close();
    }
  });

  it('approvePlan 参数与门禁：未开启房间 / 未启用流程 / 空方案路径 / 空任务清单 → 三段式', async () => {
    const db = openMemoryDb();
    try {
      const gen = makeIdGen();
      expectLoopError(
        catchError(() => approvePlan(db, { roomId: 's-none', planPath: '/p.md', tasks: ['T1'], approvedBy: '任务规划', gen })),
        'room-not-enabled',
      );

      const plain = await seedRoom(db, { roomId: 's-plain', flow: false });
      expectLoopError(
        catchError(() => approvePlan(db, { roomId: plain.roomId, planPath: '/p.md', tasks: ['T1'], approvedBy: '任务规划', gen })),
        'flow-disabled',
      );

      const flowRoom = await seedRoom(db, { roomId: 's-approve', requireReview: true });
      expectLoopError(
        catchError(() => approvePlan(db, { roomId: flowRoom.roomId, planPath: '   ', tasks: ['T1'], approvedBy: '任务规划', gen })),
        'task-required',
      );
      const emptyTasks = expectLoopError(
        catchError(() => approvePlan(db, { roomId: flowRoom.roomId, planPath: '/p.md', tasks: ['  ', ''], approvedBy: '任务规划', gen })),
        'task-required',
      );
      expect(emptyTasks.summary).toContain('任务清单');
      // 全部拒绝：不写 plan_review
      expect(roomLoopRow(db, flowRoom.roomId).plan_review).toBe('');
    } finally {
      db.close();
    }
  });

  it('requireReview=false：不需要批准，plan_review 保持空（旧行为不变）', async () => {
    const db = openMemoryDb();
    try {
      const { roomId, gen } = await seedRoom(db, { requireReview: false });
      expect(startLoop(db, { roomId, task: 'T1', gen })).toMatchObject({ ok: true, requireReview: false });
      expect(roomLoopRow(db, roomId)).toEqual({ loop_state: 'active', loop_task: 'T1', plan_review: '' });
    } finally {
      db.close();
    }
  });
});

// ————————————————————————— ③ loop_end —————————————————————————

describe('loop_end（M26 / D83）：重置流程角色', () => {
  /** 把流程角色都弄成「有簿记」，常驻角色也留一份对照 */
  function seedBookkeeping(db: NodeSqliteDb, seeded: Seeded): void {
    markRunning(db, seeded.roomId, seeded.roles.dev, 'child-dev');
    const qa = memberRow(db, seeded.roomId, seeded.roles.qa);
    db.prepare(
      "UPDATE room_members SET child_session_id = 'child-qa', child_name = '测试', member_status = 'idle', dispatch_count = 2, write_scopes = '[\"tests\"]' WHERE room_id = ? AND role_id = ?",
    ).run(seeded.roomId, qa.role_id);
    const planner = memberRow(db, seeded.roomId, seeded.roles.planner);
    db.prepare(
      "UPDATE room_members SET child_session_id = 'child-planner', child_name = '任务规划', member_status = 'idle', dispatch_count = 5 WHERE room_id = ? AND role_id = ?",
    ).run(seeded.roomId, planner.role_id);
  }

  it('结束循环：流程角色全部回 not_started 且 child/name/计数/写域清零；常驻角色零改动；播报完成态', async () => {
    const db = openMemoryDb();
    try {
      const seeded = await seedRoom(db);
      startLoop(db, { roomId: seeded.roomId, task: 'T1', gen: seeded.gen });
      seedBookkeeping(db, seeded);

      const interrupts: Array<{ target: string; authority: unknown }> = [];
      const deps: LoopDeps = {
        gen: seeded.gen,
        subagents: { interrupt: (target, authority) => interrupts.push({ target, authority }) },
      };
      const ended = endLoop(db, deps, { roomId: seeded.roomId, verdict: 'done', summary: '验收通过' });

      expect(ended).toMatchObject({ ok: true, verdict: 'done', reset: 2, interrupted: 1 });
      expect(typeof ended.systemSeq).toBe('number');
      // 在跑的先中断（不静默丢弃运行），且按 user 权限中断
      expect(interrupts).toEqual([{ target: 'child-dev', authority: { kind: 'user' } }]);

      // 流程角色（按名册名字匹配）全部重置——包括当前只是 idle 的「测试」
      for (const name of [seeded.roles.dev, seeded.roles.qa]) {
        expect(memberRow(db, seeded.roomId, name)).toMatchObject({
          child_session_id: null,
          child_name: null,
          member_status: 'not_started',
          dispatch_count: 0,
          write_scopes: '[]',
        });
      }
      // 常驻角色不动（child/状态/计数原样）
      expect(memberRow(db, seeded.roomId, seeded.roles.planner)).toMatchObject({
        child_session_id: 'child-planner',
        child_name: '任务规划',
        member_status: 'idle',
        dispatch_count: 5,
      });
      // 循环状态回 idle + 播报（完成态 + 重置数量）
      expect(roomLoopRow(db, seeded.roomId)).toEqual({ loop_state: 'idle', loop_task: '', plan_review: '' });
      expect(lastSystem(db, seeded.roomId)).toBe('循环结束（完成）：验收通过；2 个流程角色已重置');
    } finally {
      db.close();
    }
  });

  it('verdict=failed 也重置流程角色；播报是「未完成」；summary 省略时不拼冒号尾巴', async () => {
    const db = openMemoryDb();
    try {
      const seeded = await seedRoom(db);
      startLoop(db, { roomId: seeded.roomId, task: 'T1', gen: seeded.gen });
      const ended = endLoop(db, { gen: seeded.gen }, { roomId: seeded.roomId, verdict: 'failed' });
      expect(ended).toMatchObject({ ok: true, verdict: 'failed', reset: 2, interrupted: 0 });
      expect(lastSystem(db, seeded.roomId)).toBe('循环结束（未完成）；2 个流程角色已重置');
      expect(memberRow(db, seeded.roomId, seeded.roles.dev).member_status).toBe('not_started');
    } finally {
      db.close();
    }
  });

  it('未在循环 → loop-idle（不重置、不播报）；未开启房间 / 未启用流程 → 各自三段式', async () => {
    const db = openMemoryDb();
    try {
      const gen = makeIdGen();
      expectLoopError(catchError(() => endLoop(db, { gen }, { roomId: 's-none', verdict: 'done' })), 'room-not-enabled');

      const plain = await seedRoom(db, { roomId: 's-plain', flow: false });
      expectLoopError(catchError(() => endLoop(db, { gen }, { roomId: plain.roomId, verdict: 'done' })), 'flow-disabled');

      const seeded = await seedRoom(db);
      markRunning(db, seeded.roomId, seeded.roles.dev, 'child-dev');
      const idle = expectLoopError(catchError(() => endLoop(db, { gen }, { roomId: seeded.roomId, verdict: 'done' })), 'loop-idle');
      expect(idle.hint).toContain('teamagents_loop action:status');
      // 拒绝时不动任何人：在跑的仍 running、child 仍在
      expect(memberRow(db, seeded.roomId, seeded.roles.dev)).toMatchObject({
        child_session_id: 'child-dev',
        member_status: 'running',
      });
      expect(db.prepare('SELECT COUNT(*) AS n FROM room_messages WHERE room_id = ?').get(seeded.roomId)).toEqual({ n: 1 }); // 只有 enable 的播报
    } finally {
      db.close();
    }
  });

  it('有在跑成员但宿主无 interrupt 通道 → interrupt-unavailable，循环保持 active（状态不改）', async () => {
    const db = openMemoryDb();
    try {
      const seeded = await seedRoom(db);
      startLoop(db, { roomId: seeded.roomId, task: 'T1', gen: seeded.gen });
      markRunning(db, seeded.roomId, seeded.roles.dev, 'child-dev');

      // deps 不带 subagents（或 interrupt 不是函数）都算通道不可用
      for (const deps of [{ gen: seeded.gen }, { gen: seeded.gen, subagents: {} }] as LoopDeps[]) {
        const error = expectLoopError(catchError(() => endLoop(db, deps, { roomId: seeded.roomId, verdict: 'done' })), 'interrupt-unavailable');
        expect(error.hint).toContain('subagents.interrupt');
      }
      // 状态零改动：仍 active、成员仍 running、child 仍在
      expect(roomLoopRow(db, seeded.roomId)).toMatchObject({ loop_state: 'active', loop_task: 'T1' });
      expect(memberRow(db, seeded.roomId, seeded.roles.dev)).toMatchObject({
        child_session_id: 'child-dev',
        member_status: 'running',
      });
    } finally {
      db.close();
    }
  });

  it('interrupt 抛错 → interrupt-failed 三段式（已发的指令不回滚，循环仍 active）', async () => {
    const db = openMemoryDb();
    try {
      const seeded = await seedRoom(db);
      startLoop(db, { roomId: seeded.roomId, task: 'T1', gen: seeded.gen });
      markRunning(db, seeded.roomId, seeded.roles.dev, 'child-dev');
      const error = expectLoopError(
        catchError(() =>
          endLoop(
            db,
            {
              gen: seeded.gen,
              subagents: {
                interrupt: () => {
                  throw new Error('宿主忙');
                },
              },
            },
            { roomId: seeded.roomId, verdict: 'done' },
          ),
        ),
        'interrupt-failed',
      );
      expect(error.summary).toContain('宿主忙');
      expect(roomLoopRow(db, seeded.roomId)).toMatchObject({ loop_state: 'active' });
    } finally {
      db.close();
    }
  });

  // D83 修订（lead 2026-12-08）：常驻角色跨轮存在，即便被勾进流程角色也不在出循环时被重置/中断
  it('流程角色里的常驻成员不被重置、不被中断，reset 计数只算 task 流程角色', async () => {
    const db = openMemoryDb();
    try {
      const seeded = await seedRoom(db);
      // 把常驻「任务规划」也勾进房间流程角色（循环外可改）
      updateRoomFlow(db, {
        roomId: seeded.roomId,
        enabled: true,
        roles: [seeded.roles.dev, seeded.roles.qa, seeded.roles.planner],
        requireReview: false,
      });
      startLoop(db, { roomId: seeded.roomId, task: 'T1', gen: seeded.gen });
      markRunning(db, seeded.roomId, seeded.roles.dev, 'child-dev');
      markRunning(db, seeded.roomId, seeded.roles.planner, 'child-planner-running');

      const interrupts: string[] = [];
      const ended = endLoop(
        db,
        { gen: seeded.gen, subagents: { interrupt: (target) => interrupts.push(target) } },
        { roomId: seeded.roomId, verdict: 'done' },
      );
      // 只中断要重置的 task 流程角色；常驻流程角色即使在跑也不被打断
      expect(interrupts).toEqual(['child-dev']);
      expect(ended).toMatchObject({ reset: 2, interrupted: 1 });
      // 常驻角色行零改动（child/状态/计数都保留）——跨轮复用
      expect(memberRow(db, seeded.roomId, seeded.roles.planner)).toMatchObject({
        child_session_id: 'child-planner-running',
        member_status: 'running',
        dispatch_count: 3,
      });
      // 播报里的数量同样只算被重置的那些
      expect(lastSystem(db, seeded.roomId)).toBe('循环结束（完成）；2 个流程角色已重置');
    } finally {
      db.close();
    }
  });
});

// ————————————————————————— ④ 派发闸门纯函数 —————————————————————————

describe('flowDispatchRejection（M26 / D83）：循环内派发闸门', () => {
  const base: RoomFlowState = {
    enabled: true,
    roles: ['流程开发'],
    requireReview: false,
    loopState: 'idle',
    loopTask: '',
    planReview: null,
  };

  it('未启用流程 → 一律放行（旧行为不变）', () => {
    const flow: RoomFlowState = { ...base, enabled: false, roles: [] };
    expect(flowDispatchRejection(flow, { name: '流程开发', lifecycle: 'task' })).toBeNull();
    expect(flowDispatchRejection(flow, { name: '路人', lifecycle: 'task' })).toBeNull();
  });

  it('流程角色 idle → 拒绝（提示先 loop_start）；active → 放行', () => {
    const idle = flowDispatchRejection(base, { name: '流程开发', lifecycle: 'task' });
    expect(idle).not.toBeNull();
    expect(idle!.summary).toContain('流程角色');
    expect(idle!.summary).toContain('没有进行中的循环');
    expect(idle!.hint).toContain('teamagents_loop action:start');

    expect(flowDispatchRejection({ ...base, loopState: 'active', loopTask: 'T1' }, { name: '流程开发', lifecycle: 'task' })).toBeNull();
  });

  it('非流程角色：常驻放行；任务型（非常驻）拒绝（避免绕过流程）', () => {
    expect(flowDispatchRejection(base, { name: '任务规划', lifecycle: 'resident' })).toBeNull();
    const rejected = flowDispatchRejection(base, { name: '自由开发', lifecycle: 'task' });
    expect(rejected).not.toBeNull();
    expect(rejected!.summary).toContain('既不是流程角色');
    expect(rejected!.hint).toContain('流程开发');
  });

  it('常驻角色永远放行：即便它同时被勾进流程角色、且循环未开始（跨轮职责不受循环边界拦）', () => {
    // 顺序即口径：未启用 → 放行；resident → 放行；再看是不是流程角色
    expect(flowDispatchRejection(base, { name: '流程开发', lifecycle: 'resident' })).toBeNull();
    const withResident = { ...base, roles: ['流程开发', '任务规划'] };
    expect(flowDispatchRejection(withResident, { name: '任务规划', lifecycle: 'resident' })).toBeNull();
    // 对照：同名角色若是 task（非 resident）且循环未开始 → 仍拒
    expect(flowDispatchRejection(withResident, { name: '任务规划', lifecycle: 'task' })?.summary).toContain('流程角色');
  });

  it('流程角色名匹配不区分大小写（与名册/@ 解析同口径）', () => {
    const flow: RoomFlowState = { ...base, roles: ['FlowDev'] };
    expect(flowDispatchRejection({ ...flow, loopState: 'active' }, { name: 'flowdev', lifecycle: 'task' })).toBeNull();
    expect(flowDispatchRejection(flow, { name: 'FLOWDEV', lifecycle: 'task' })?.summary).toContain('流程角色');
  });
});

// ————————————————————————— 房间级流程设置（纯逻辑面） —————————————————————————

describe('updateRoomFlow（M26 / D82）：房间级流程设置', () => {
  it('启用 / 关闭：关闭时清成零值（flow 未启用），再次启用按新角色集合', async () => {
    const db = openMemoryDb();
    try {
      const seeded = await seedRoom(db, { requireReview: true });
      // 循环外可改：换成只含「测试」的声明
      const changed = updateRoomFlow(db, { roomId: seeded.roomId, enabled: true, roles: [seeded.roles.qa], requireReview: false });
      expect(changed).toEqual({
        enabled: true,
        roles: [seeded.roles.qa],
        requireReview: false,
        loopState: 'idle',
        loopTask: '',
        planReview: null,
      });

      const off = updateRoomFlow(db, { roomId: seeded.roomId, enabled: false, roles: [], requireReview: true });
      expect(off).toEqual({ enabled: false, roles: [], requireReview: false, loopState: 'idle', loopTask: '', planReview: null });
      expect(db.prepare('SELECT flow_decl FROM rooms WHERE id = ?').get(seeded.roomId)).toEqual({ flow_decl: '' });
    } finally {
      db.close();
    }
  });

  it('循环中改流程 → RoomError loop-active；名册缺角色 → flow-role-missing；空角色 → roles-empty', async () => {
    const db = openMemoryDb();
    try {
      const seeded = await seedRoom(db);
      // 循环外：角色不在名册 → flow-role-missing（先于任何写入）
      const missing = catchError(() =>
        updateRoomFlow(db, { roomId: seeded.roomId, enabled: true, roles: ['名册外角色'], requireReview: false }),
      );
      expect(missing).toBeInstanceOf(RoomError);
      expect((missing as RoomError).code).toBe('flow-role-missing');
      expect((missing as RoomError).summary).toContain('名册外角色');

      // 循环中：任何修改（含关闭）先被 loop-active 拒
      startLoop(db, { roomId: seeded.roomId, task: 'T1', gen: seeded.gen });
      const active = catchError(() => updateRoomFlow(db, { roomId: seeded.roomId, enabled: false, roles: [], requireReview: false }));
      expect(active).toBeInstanceOf(RoomError);
      expect((active as RoomError).code).toBe('loop-active');

      // 结束循环后才能改；空角色启用被拒
      endLoop(db, { gen: seeded.gen }, { roomId: seeded.roomId, verdict: 'done' });
      const empty = catchError(() => updateRoomFlow(db, { roomId: seeded.roomId, enabled: true, roles: ['  '], requireReview: false }));
      expect((empty as RoomError).code).toBe('roles-empty');

      const notRoom = catchError(() => updateRoomFlow(db, { roomId: 's-none', enabled: true, roles: ['测试'], requireReview: false }));
      expect((notRoom as RoomError).code).toBe('room-not-enabled');
    } finally {
      db.close();
    }
  });
});
