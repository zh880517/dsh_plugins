// 一次性（task）成员状态机守门（M8 / D29-D30，设计 §19.1）：subagent/end(completed) 按角色
// 生命周期分叉——task → ended（退场）+ system「<名> 已完成任务并退场」，可再投递（下一轮新
// 子会话）；resident → idle + system「<名> 已完成当前任务」（M3-1 现状）。生命周期来自成员
// 快照（parseMemberSnapshot：v4 之前写入的旧快照回填 resident，不迁移历史快照）。
// 纯逻辑直测：内存 node:sqlite；幂等与「反查未命中零开销」口径一并钉死。
import { describe, expect, it } from 'vitest';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { createRole, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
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

/** 建单成员房间：lifecycle 缺省 = resident（与角色库缺省一致） */
async function seed(lifecycle?: 'resident' | 'task'): Promise<Seeded> {
  const db = openMemoryDb();
  const gen = makeIdGen();
  const role = createRole(db, { name: 'Dev', description: '写代码', ...(lifecycle === undefined ? {} : { lifecycle }) }, gen);
  await enableRoom(db, { sessionId: 'room-1', roleIds: [role.id] }, ALWAYS);
  return { db, roomId: 'room-1', roleId: role.id };
}

function setChild(seeded: Seeded, child: string, status: string): void {
  seeded.db
    .prepare('UPDATE room_members SET child_session_id = ?, member_status = ? WHERE room_id = ? AND role_id = ?')
    .run(child, status, seeded.roomId, seeded.roleId);
}

function memberStatus(seeded: Seeded): string {
  return (seeded.db.prepare('SELECT member_status FROM room_members WHERE room_id = ? AND role_id = ?').get(seeded.roomId, seeded.roleId) as { member_status: string }).member_status;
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

describe('completed 按生命周期分叉', () => {
  it('task + completed → ended（退场）+ system「<名> 已完成任务并退场」', async () => {
    const seeded = await seed('task');
    expect(snapshotLifecycle(seeded)).toBe('task'); // enable 时固化进快照
    setChild(seeded, 'child-1', 'running');

    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'completed' }, 't1')).toBe('updated');
    expect(memberStatus(seeded)).toBe('ended'); // 退场终态（不是 idle）
    expect(systemMessages(seeded)).toEqual(['群聊已开启，共 1 名成员', 'Dev 已完成任务并退场']);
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

  it('幂等：task 重复 completed（已是 ended）→ ignored，退场消息只落一条', async () => {
    const seeded = await seed('task');
    setChild(seeded, 'child-1', 'running');

    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'completed' }, 't1')).toBe('updated');
    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'completed' }, 't2')).toBe('ignored');
    expect(memberStatus(seeded)).toBe('ended');
    expect(systemMessages(seeded).filter((content) => content.includes('退场'))).toHaveLength(1);
    seeded.db.close();
  });

  it('旧快照（v4 之前无 lifecycle 字段）→ 回填 resident：completed 仍回 idle', async () => {
    const seeded = await seed('task');
    dropSnapshotLifecycle(seeded); // 模拟旧房间：快照没有 lifecycle
    setChild(seeded, 'child-1', 'running');

    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'completed' }, 't1')).toBe('updated');
    expect(memberStatus(seeded)).toBe('idle'); // 旧房间语义就是常驻成员
    expect(systemMessages(seeded).at(-1)).toBe('Dev 已完成当前任务');
    seeded.db.close();
  });
});

describe('task 的其它 stopReason（映射不变，仅 completed 分叉）', () => {
  it('aborted → ended（无 system 消息）', async () => {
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
