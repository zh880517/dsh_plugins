// M24 / D80：流水线阶段视图 `fresh` 改由**成员行**派生（不再是角色/分组生命周期）。
//
// 派生口径（pipeline-api.ts freshNextDispatch）：`childSessionId === null` 或
// `member_status ∈ {not_started, ended}` → fresh=true（下一次派发会拉起新会话，渲染 ○/●）；
// idle / running / error → fresh=false（下一次派发复用同一子会话，渲染 sticky ◇/◆）。
//
// 分组级会话策略仍然重要（决定 enable 快照的 lifecycle 与退场时机），但它**不再参与 fresh 派生**；
// 本文件同时守住两件事：
// 1. team_members.lifecycle（分组覆盖）→ enableRoom 快照（生效值）——同一角色在两个分组的相反
//    覆盖让房间快照相反，但两个房间的 fresh 完全相同（证明 fresh 不读生命周期）；
// 2. fresh 只跟着成员行状态走：not_started/ended/无 child → fresh；idle/running/error → sticky。
//
// 纯逻辑直测：内存 node:sqlite（真数据层）+ 假 subagents（不真拉 Agent），与 pipeline.test.ts 同纪律。
import { describe, expect, it } from 'vitest';
import { createRole, createTeam, migrateSchema, updateTeam, type IdGen } from '../../plugins/teamagents/src/db.js';
import { enableRoom, type RoomEnableDeps } from '../../plugins/teamagents/src/rooms.js';
import { createPipeline, listRoomTasks } from '../../plugins/teamagents/src/pipeline-tasks.js';
import {
  buildPipelineSnapshot,
  createPipelineForRoom,
  type PipelineDefinition,
} from '../../plugins/teamagents/src/pipeline-api.js';
import type { PipelineDeps } from '../../plugins/teamagents/src/pipeline.js';
import type {
  SubagentActivationLike,
  SubagentPromptRequestLike,
  SubagentStartSpec,
  SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';

function openMemoryDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

/** 确定性 id/时钟：按调用序号生成，断言可复现 */
function makeIdGen(): IdGen {
  let n = 0;
  let tick = 0;
  return {
    roleId: () => `role-f5-${(n += 1)}`,
    teamId: () => `team-f5-${(n += 1)}`,
    now: () => `2026-12-03T01:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

/** enable 的会话核验假件：任意会话都存在且空白 */
const ALWAYS: RoomEnableDeps = {
  sessionCheck: async () => ({ exists: true, blank: true }),
  gen: makeIdGen(),
};

interface FakeSubagents extends SubagentsService {
  starts: SubagentStartSpec[];
  prompts: Array<{ request: SubagentPromptRequestLike; signal: AbortSignal | undefined }>;
}

function fakeSubagents(): FakeSubagents {
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    async startActivation(spec: SubagentStartSpec): Promise<SubagentActivationLike> {
      fake.starts.push(spec);
      return { childId: `child-f5-${fake.starts.length}`, name: spec.name ?? `child-f5-${fake.starts.length}` };
    },
    async prompt(request: SubagentPromptRequestLike, signal: AbortSignal | undefined) {
      fake.prompts.push({ request, signal });
      return { messageId: `msg-f5-${fake.prompts.length}` };
    },
  };
  return fake;
}

function depsOf(db: NodeSqliteDb, subagents: FakeSubagents): PipelineDeps {
  let request = 0;
  return {
    openDb: () => db,
    gen: makeIdGen(),
    subagents,
    requestId: () => `req-f5-${(request += 1)}`,
    leadAgentOf: () => ({ id: 'lead-f5' }),
  };
}

/** 两段流水线：dev(work) → review(gate)；阶段角色取『Dev』『Reviewer』 */
const STAGES = [
  { id: 'dev', role: 'Dev', kind: 'work' as const },
  { id: 'review', role: 'Reviewer', kind: 'gate' as const, failTo: 'dev' },
];

const DEFINITION: PipelineDefinition = { stages: STAGES, autoAdvance: true, maxAttempts: 3 };

/** enable + create（会派发首阶段，消费假 subagents）→ fresh 投影 */
async function roomFreshOf(
  db: NodeSqliteDb,
  deps: PipelineDeps,
  teamId: string,
  sessionId: string,
): Promise<Array<[string, boolean]>> {
  await enableRoom(db, { sessionId, teamId }, ALWAYS);
  await createPipelineForRoom(deps, {
    roomId: sessionId,
    body: { stages: STAGES, tasks: [{ title: 'M13 覆盖验证', detail: '验证 fresh 派生' }] },
    parent: { id: sessionId },
  });
  return freshOf(db, sessionId);
}

/** 房间阶段 fresh 投影（[role, fresh]） */
function freshOf(db: NodeSqliteDb, sessionId: string): Array<[string, boolean]> {
  const snapshot = buildPipelineSnapshot(db, sessionId);
  if (!snapshot.enabled) throw new Error(`房间 ${sessionId} 的流水线未声明`);
  return snapshot.pipeline.stages.map((stage) => [stage.role, stage.fresh]);
}

/** 房间成员快照的 [名, 会话策略]（enableRoom 固化的生效值，名册顺序） */
function roomLifecycleOf(db: NodeSqliteDb, sessionId: string): Array<[string, string]> {
  const rows = db
    .prepare('SELECT snapshot FROM room_members WHERE room_id = ? ORDER BY rowid ASC')
    .all(sessionId) as Array<{ snapshot: string }>;
  return rows.map((row) => {
    const snapshot = JSON.parse(row.snapshot) as { name?: string; lifecycle?: string };
    return [snapshot.name ?? '', snapshot.lifecycle ?? ''];
  });
}

/** 直接铺成员行（模拟派发/结算/退场之后的状态；fresh 派生只看这一行的两列） */
function setMemberRow(
  db: NodeSqliteDb,
  sessionId: string,
  roleId: string,
  patch: { status: string; child: string | null },
): void {
  db.prepare('UPDATE room_members SET member_status = ?, child_session_id = ? WHERE room_id = ? AND role_id = ?').run(
    patch.status,
    patch.child,
    sessionId,
    roleId,
  );
}

/** 数据层声明流水线（不派发，成员行保持 enable 后的原样） */
function seedPipeline(db: NodeSqliteDb, sessionId: string): void {
  let taskSeq = 0;
  let tick = 0;
  createPipeline(db, {
    roomId: sessionId,
    definition: DEFINITION,
    tasks: [{ title: '状态矩阵验证', detail: 'fresh 只看成员行' }],
    gen: {
      taskId: () => `task-f5-${(taskSeq += 1)}`,
      now: () => `2026-12-03T02:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
    },
  });
  expect(listRoomTasks(db, sessionId)).toHaveLength(1);
}

describe('分组会话策略 → enable 快照，但 fresh 由成员行派生（M24 / D80）', () => {
  it('同一角色在两个分组的相反策略 → 房间快照相反、fresh 完全相同（fresh 不读 lifecycle）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const dev = createRole(db, { name: 'Dev' }, gen);
    const reviewer = createRole(db, { name: 'Reviewer' }, gen);

    // A 组：Dev 单任务、Reviewer 常驻
    const teamA = createTeam(
      db,
      {
        name: 'F5-A组',
        members: [
          { roleId: dev.id, lifecycle: 'task' },
          { roleId: reviewer.id, lifecycle: 'resident' },
        ],
      },
      gen,
    );
    // B 组：完全相反
    const teamB = createTeam(
      db,
      {
        name: 'F5-B组',
        members: [
          { roleId: dev.id, lifecycle: 'resident' },
          { roleId: reviewer.id, lifecycle: 'task' },
        ],
      },
      gen,
    );

    const fake = fakeSubagents();
    const deps = depsOf(db, fake);

    // 两个房间的 fresh 一致：create 已把 Dev 拉起（running + child → sticky=false），
    // Reviewer 还没入群（not_started / 无 child → fresh=true）。
    expect(await roomFreshOf(db, deps, teamA.id, 'room-f5-a')).toEqual([
      ['Dev', false],
      ['Reviewer', true],
    ]);
    expect(await roomFreshOf(db, deps, teamB.id, 'room-f5-b')).toEqual([
      ['Dev', false],
      ['Reviewer', true],
    ]);

    // 分组覆盖本身照旧固化进房间成员快照（决定退场时机，与 fresh 是两件事）
    expect(roomLifecycleOf(db, 'room-f5-a')).toEqual([
      ['Dev', 'task'],
      ['Reviewer', 'resident'],
    ]);
    expect(roomLifecycleOf(db, 'room-f5-b')).toEqual([
      ['Dev', 'resident'],
      ['Reviewer', 'task'],
    ]);

    // 首阶段确实各派发一次（fresh 派生不改变派发行为）
    expect(fake.starts).toHaveLength(2);
    expect(fake.starts.map((spec) => spec.label)).toEqual(['Dev', 'Dev']);
    db.close();
  });

  it('fresh 随成员行迁移：not_started / ended / 无 child → true；idle / running / error → false', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const dev = createRole(db, { name: 'Dev' }, gen);
    const reviewer = createRole(db, { name: 'Reviewer' }, gen);
    const team = createTeam(
      db,
      {
        name: '状态矩阵组',
        members: [
          { roleId: dev.id, lifecycle: 'task' },
          { roleId: reviewer.id },
        ],
      },
      gen,
    );
    const sessionId = 'room-f5-states';
    await enableRoom(db, { sessionId, teamId: team.id }, ALWAYS);
    seedPipeline(db, sessionId);

    // enable 之后全员未激活（not_started、无 child）：两个阶段都是 fresh
    expect(freshOf(db, sessionId)).toEqual([
      ['Dev', true],
      ['Reviewer', true],
    ]);

    // running + child（正在跑）→ 下一次派发复用该会话 = sticky
    setMemberRow(db, sessionId, dev.id, { status: 'running', child: 'child-dev' });
    expect(freshOf(db, sessionId)).toEqual([
      ['Dev', false],
      ['Reviewer', true],
    ]);

    // idle + child（本轮已跑完一步，会话保留）→ 仍可复用 = sticky
    setMemberRow(db, sessionId, dev.id, { status: 'idle', child: 'child-dev' });
    expect(freshOf(db, sessionId)).toEqual([
      ['Dev', false],
      ['Reviewer', true],
    ]);

    // error + child（可重试同一会话）→ sticky
    setMemberRow(db, sessionId, dev.id, { status: 'error', child: 'child-dev' });
    expect(freshOf(db, sessionId)).toEqual([
      ['Dev', false],
      ['Reviewer', true],
    ]);

    // ended（本轮退场）→ 下一次派发新会话 = fresh
    setMemberRow(db, sessionId, dev.id, { status: 'ended', child: 'child-dev' });
    expect(freshOf(db, sessionId)).toEqual([
      ['Dev', true],
      ['Reviewer', true],
    ]);

    // idle 但 child 已被清掉（自愈兜底）→ 无会话可复用 = fresh
    setMemberRow(db, sessionId, dev.id, { status: 'idle', child: null });
    expect(freshOf(db, sessionId)).toEqual([
      ['Dev', true],
      ['Reviewer', true],
    ]);
    db.close();
  });

  it('enable 后改分组覆盖不影响既有房间的成员快照与 fresh（D3 快照语义）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const dev = createRole(db, { name: 'Dev' }, gen);
    const reviewer = createRole(db, { name: 'Reviewer' }, gen);
    const team = createTeam(
      db,
      {
        name: '快照组',
        members: [
          { roleId: dev.id, lifecycle: 'task' }, // 分组覆盖成单任务
          { roleId: reviewer.id }, // 未覆盖 = 常驻
        ],
      },
      gen,
    );
    const fake = fakeSubagents();
    const deps = depsOf(db, fake);
    expect(await roomFreshOf(db, deps, team.id, 'room-f5-snapshot')).toEqual([
      ['Dev', false],
      ['Reviewer', true],
    ]);
    expect(roomLifecycleOf(db, 'room-f5-snapshot')).toEqual([
      ['Dev', 'task'],
      ['Reviewer', 'resident'],
    ]);

    // enable 之后把两个成员的分组策略整个翻转（若房间读分组实时值，快照与 fresh 都会变）
    updateTeam(
      db,
      team.id,
      {
        members: [
          { roleId: dev.id, lifecycle: 'resident' },
          { roleId: reviewer.id, lifecycle: 'task' },
        ],
      },
      gen,
    );
    expect(roomLifecycleOf(db, 'room-f5-snapshot')).toEqual([
      ['Dev', 'task'],
      ['Reviewer', 'resident'],
    ]);
    expect(freshOf(db, 'room-f5-snapshot')).toEqual([
      ['Dev', false],
      ['Reviewer', true],
    ]);
    db.close();
  });
});
