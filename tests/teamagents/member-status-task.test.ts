// 单任务（task）成员状态机守门（M8 / D29-D30；M24 / D80 改写，设计 §31）：subagent/end(completed)
// 对两种会话策略**都回 idle**——单任务成员的会话在本轮任务内保持可续投（可被反复派发、上下文不丢），
// `ended`（退场）只由「本轮结束」（流水线任务结算 / reset_team）触发，不是每跑完一次就退场。
// 播报按策略区分措辞：task = 「<名> 已完成本轮这一步（会话保留到本轮结束）」；
// resident = 「<名> 已完成当前任务」。aborted → ended；error/max-tokens/refusal/未知 → error。
// 会话策略来自成员快照（parseMemberSnapshot：v4 之前写入的旧快照回填 resident，不迁移历史快照）；
// 造单任务成员只能走预分组（角色库已无 lifecycle 字段，M24 / D80）。
// 纯逻辑直测：内存 node:sqlite；幂等口径一并钉死。
import { describe, expect, it } from 'vitest';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { createRole, createTeam, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
import { enableRoom, type RoomEnableDeps } from '../../plugins/teamagents/src/rooms.js';
import { applySubagentEnd, applySubagentStart } from '../../plugins/teamagents/src/member-status.js';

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

interface Seeded {
  db: NodeSqliteDb;
  roomId: string;
  roleId: string;
}

/**
 * 建单成员房间。会话策略只能由预分组设定（M24 / D80）：resident 用手选 roleIds 开启（缺省常驻），
 * task 用「分组里给该成员设 lifecycle:'task'」再按分组开启。
 */
async function seed(lifecycle?: 'resident' | 'task'): Promise<Seeded> {
  const db = openMemoryDb();
  const gen = makeIdGen();
  const role = createRole(db, { name: 'Dev', description: '写代码' }, gen);
  if (lifecycle === 'task') {
    const team = createTeam(db, { name: '单任务组', members: [{ roleId: role.id, lifecycle: 'task' }] }, gen);
    await enableRoom(db, { sessionId: 'room-1', teamId: team.id }, ALWAYS);
  } else {
    await enableRoom(db, { sessionId: 'room-1', roleIds: [role.id] }, ALWAYS);
  }
  return { db, roomId: 'room-1', roleId: role.id };
}

function setChild(seeded: Seeded, child: string, status: string): void {
  seeded.db
    .prepare('UPDATE room_members SET child_session_id = ?, member_status = ? WHERE room_id = ? AND role_id = ?')
    .run(child, status, seeded.roomId, seeded.roleId);
}

function memberRow(seeded: Seeded): { member_status: string; child_session_id: string | null } {
  return seeded.db
    .prepare('SELECT member_status, child_session_id FROM room_members WHERE room_id = ? AND role_id = ?')
    .get(seeded.roomId, seeded.roleId) as { member_status: string; child_session_id: string | null };
}

function memberStatus(seeded: Seeded): string {
  return memberRow(seeded).member_status;
}

function snapshotLifecycle(seeded: Seeded): unknown {
  const row = seeded.db.prepare('SELECT snapshot FROM room_members WHERE room_id = ? AND role_id = ?').get(seeded.roomId, seeded.roleId) as { snapshot: string };
  return (JSON.parse(row.snapshot) as { lifecycle?: unknown }).lifecycle;
}

/** 把成员快照改成 v4 之前的历史形态（无 lifecycle 字段，模拟升级上来的旧房间） */
function dropSnapshotLifecycle(seeded: Seeded): void {
  const row = seeded.db.prepare('SELECT snapshot FROM room_members WHERE room_id = ? AND role_id = ?').get(seeded.roomId, seeded.roleId) as { snapshot: string };
  const parsed = JSON.parse(row.snapshot) as Record<string, unknown>;
  delete parsed.lifecycle;
  seeded.db
    .prepare('UPDATE room_members SET snapshot = ? WHERE room_id = ? AND role_id = ?')
    .run(JSON.stringify(parsed), seeded.roomId, seeded.roleId);
}

function systemMessages(seeded: Seeded): string[] {
  return (
    seeded.db
      .prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq ASC")
      .all(seeded.roomId) as Array<{ content: string }>
  ).map((row) => row.content);
}

describe('completed 对两种会话策略都回 idle（M24 / D80）', () => {
  it('task + completed → idle（不退场）+ system「<名> 已完成本轮这一步（会话保留到本轮结束）」', async () => {
    const seeded = await seed('task');
    expect(snapshotLifecycle(seeded)).toBe('task'); // enable 时固化进快照
    setChild(seeded, 'child-1', 'running');

    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'completed' }, 't1')).toBe('updated');
    expect(memberStatus(seeded)).toBe('idle'); // 会话保留到本轮结束，不是 ended
    expect(memberRow(seeded).child_session_id).toBe('child-1'); // 子会话引用不丢，下一派可复用
    expect(systemMessages(seeded)).toEqual(['群聊已开启，共 1 名成员', 'Dev 已完成本轮这一步（会话保留到本轮结束）']);
    seeded.db.close();
  });

  it('resident（缺省）+ completed → idle + system「<名> 已完成当前任务」（M3-1 现状不变）', async () => {
    const seeded = await seed();
    expect(snapshotLifecycle(seeded)).toBe('resident');
    setChild(seeded, 'child-1', 'running');

    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'completed' }, 't1')).toBe('updated');
    expect(memberStatus(seeded)).toBe('idle');
    expect(systemMessages(seeded)).toEqual(['群聊已开启，共 1 名成员', 'Dev 已完成当前任务']);
    seeded.db.close();
  });

  it('幂等：task 重复 completed（已是 idle）→ ignored，播报只落一条', async () => {
    const seeded = await seed('task');
    setChild(seeded, 'child-1', 'running');

    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'completed' }, 't1')).toBe('updated');
    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'completed' }, 't2')).toBe('ignored');
    expect(memberStatus(seeded)).toBe('idle');
    expect(systemMessages(seeded).filter((content) => content.includes('本轮这一步'))).toHaveLength(1);
    seeded.db.close();
  });

  it('旧快照（v4 之前无 lifecycle 字段）→ 回填 resident：completed 用「已完成当前任务」文案', async () => {
    const seeded = await seed('task');
    dropSnapshotLifecycle(seeded); // 模拟旧房间：快照没有 lifecycle
    setChild(seeded, 'child-1', 'running');

    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'completed' }, 't1')).toBe('updated');
    expect(memberStatus(seeded)).toBe('idle'); // 旧房间语义就是常驻成员
    expect(systemMessages(seeded).at(-1)).toBe('Dev 已完成当前任务');
    seeded.db.close();
  });
});

describe('task 的其它 stopReason（映射不变，仅 completed 的播报措辞分叉）', () => {
  it('aborted → ended（无 system 消息）——退场之外的 ended 只来自中断', async () => {
    const seeded = await seed('task');
    setChild(seeded, 'child-1', 'running');
    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'aborted' }, 't1')).toBe('updated');
    expect(memberStatus(seeded)).toBe('ended');
    expect(systemMessages(seeded)).toEqual(['群聊已开启，共 1 名成员']);
    seeded.db.close();
  });

  it('error / max-tokens / refusal → error + system（带结束原因标签）', async () => {
    const seeded = await seed('task');
    setChild(seeded, 'child-1', 'running');
    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'error' }, 't1')).toBe('updated');
    expect(memberStatus(seeded)).toBe('error');
    expect(systemMessages(seeded).at(-1)).toBe('Dev 执行出错：模型或传输失败');
    seeded.db.close();
  });

  it('subagent/start（task 成员）→ running（幂等不变）', async () => {
    const seeded = await seed('task');
    setChild(seeded, 'child-1', 'idle');
    expect(applySubagentStart(seeded.db, { id: 'child-1' })).toBe('updated');
    expect(memberStatus(seeded)).toBe('running');
    expect(applySubagentStart(seeded.db, { id: 'child-1' })).toBe('ignored');
    seeded.db.close();
  });
});
