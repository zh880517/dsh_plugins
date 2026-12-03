// M13 总审收尾 F5：分组级生命周期覆盖 → enable 成员快照 → 流水线阶段 `fresh` 派生 端到端守门。
//
// 证明链路：team_members.lifecycle（分组组覆盖）→ enableRoom 快照（生效值）→
// pipeline-api.buildPipelineSnapshot 的 stage.fresh（读 DispatchRoom.members[].lifecycle，
// 不是角色库 roles.lifecycle）。因此同一角色在不同分组里的相反覆盖会让流水线阶段的
// fresh/spawn 语义相反——这是 M13「分组级会话策略」对流水线生效的核心证据。
//
// 纯逻辑直测：内存 node:sqlite（真数据层）+ 假 subagents（不真拉 Agent），与 pipeline.test.ts 同纪律。
import { describe, expect, it } from 'vitest';
import { createRole, createTeam, getRole, migrateSchema, updateRole, type IdGen } from '../../plugins/teamagents/src/db.js';
import { enableRoom, type RoomEnableDeps } from '../../plugins/teamagents/src/rooms.js';
import { buildPipelineSnapshot, createPipelineForRoom } from '../../plugins/teamagents/src/pipeline-api.js';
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

/** 建组 + enable + 声明流水线（create 会派发首阶段，消费假 subagents），返回 fresh 投影 */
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
  const snapshot = buildPipelineSnapshot(db, sessionId);
  if (!snapshot.enabled) throw new Error(`房间 ${sessionId} 的流水线未声明`);
  return snapshot.pipeline.stages.map((stage) => [stage.role, stage.fresh]);
}

describe('分组覆盖 → enable 快照 → pipeline stage fresh 派生（F5）', () => {
  it('同一分组角色在 A/B 两个分组的相反覆盖 → 两个房间的 fresh 相反（读快照，不读角色库默认）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    // 角色库默认：Dev=resident、Reviewer=task（与下面 A 组覆盖完全相反）
    const dev = createRole(db, { name: 'Dev' }, gen);
    const reviewer = createRole(db, { name: 'Reviewer', lifecycle: 'task' }, gen);

    // A 组：Dev 覆盖 task（fresh）、Reviewer 覆盖 resident（sticky）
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

    // A 房间：fresh=[Dev:true, Reviewer:false]
    expect(await roomFreshOf(db, deps, teamA.id, 'room-f5-a')).toEqual([
      ['Dev', true],
      ['Reviewer', false],
    ]);
    // B 房间（同一角色、相反覆盖）：fresh 完全翻转
    expect(await roomFreshOf(db, deps, teamB.id, 'room-f5-b')).toEqual([
      ['Dev', false],
      ['Reviewer', true],
    ]);

    // create 的首阶段确实经假 subagents 派发（两个房间各一次 startActivation；label 为角色描述或名）
    expect(fake.starts).toHaveLength(2);
    expect(fake.starts.map((spec) => spec.label)).toEqual(['Dev', 'Dev']);

    // 证伪「fresh 读角色库」：角色库默认恰好是 A 房间的反面；若 fresh 读角色库，A 的结果会是
    // [false,true] 而不是上面的 [true,false]。
    expect(getRole(db, dev.id)?.lifecycle).toBe('resident');
    expect(getRole(db, reviewer.id)?.lifecycle).toBe('task');
    db.close();
  });

  it('enable 后角色库默认改变不影响既有房间的 fresh（D3 快照语义）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const dev = createRole(db, { name: 'Dev' }, gen); // resident
    const reviewer = createRole(db, { name: 'Reviewer' }, gen); // resident
    const team = createTeam(
      db,
      {
        name: '快照组',
        members: [
          { roleId: dev.id, lifecycle: 'task' }, // 分组覆盖成 fresh
          { roleId: reviewer.id }, // 跟随角色库：resident → sticky
        ],
      },
      gen,
    );
    const fake = fakeSubagents();
    const deps = depsOf(db, fake);
    expect(await roomFreshOf(db, deps, team.id, 'room-f5-snapshot')).toEqual([
      ['Dev', true],
      ['Reviewer', false],
    ]);

    // enable 后把「跟随角色」的 Reviewer 角色库默认改成 task（若 fresh 读角色库会变 true）
    updateRole(db, reviewer.id, { lifecycle: 'task' }, gen);
    const snapshot = buildPipelineSnapshot(db, 'room-f5-snapshot');
    if (!snapshot.enabled) throw new Error('流水线未声明');
    expect(snapshot.pipeline.stages.map((stage) => [stage.role, stage.fresh])).toEqual([
      ['Dev', true],
      ['Reviewer', false],
    ]);
    db.close();
  });
});
