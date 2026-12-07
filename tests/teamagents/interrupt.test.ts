// 成员中断服务守门（M4-1，设计 §13.2 + §4.3 状态机）：running → 宿主 interrupt + ended +
// system「已停止」；error → 无 live 执行，直接回收 ended；idle/not_started/ended → 三段式
// 不可停；非名册 roleId → 非预期失败；中断通道抛错 → 三段式且状态不动（事务纪律）；
// 已 ended 再停 = 竞态下的不可停（幂等语义）。
import { describe, expect, it } from 'vitest';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { createRole, createTeam, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
import { enableRoom, RoomError, type RoomEnableDeps } from '../../plugins/teamagents/src/rooms.js';
import {
  describeInterruptError,
  interruptMember,
  InterruptError,
} from '../../plugins/teamagents/src/interrupt.js';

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
    now: () => `2026-12-02T00:00:0${(tick += 1)}.000Z`,
  };
}

const ALWAYS: RoomEnableDeps = {
  sessionCheck: async () => ({ exists: true, blank: true }),
  gen: makeIdGen(),
};

async function seedRoom(db: NodeSqliteDb): Promise<{ roomId: string; devRoleId: string; archRoleId: string }> {
  const gen = makeIdGen();
  const dev = createRole(db, { name: 'Dev', description: '写代码', prompt: '你是开发。' }, gen);
  const arch = createRole(db, { name: 'Architect', description: '把关' }, gen);
  const roomId = 'session-lead';
  await enableRoom(db, { sessionId: roomId, teamId: undefined, roleIds: [dev.id, arch.id] }, ALWAYS);
  return { roomId, devRoleId: dev.id, archRoleId: arch.id };
}

function setMember(db: NodeSqliteDb, roomId: string, roleId: string, childSessionId: string, status: string): void {
  db.prepare('UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = ? WHERE room_id = ? AND role_id = ?').run(
    childSessionId,
    childSessionId,
    status,
    roomId,
    roleId,
  );
}

function memberStatus(db: NodeSqliteDb, roomId: string, roleId: string): string {
  return (db.prepare('SELECT member_status FROM room_members WHERE room_id = ? AND role_id = ?').get(roomId, roleId) as { member_status: string })
    .member_status;
}

function systemMessages(db: NodeSqliteDb, roomId: string): string[] {
  return (db.prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq ASC").all(roomId) as Array<{ content: string }>).map(
    (row) => row.content,
  );
}

describe('interruptMember：running / error 收口到 ended', () => {
  it('running → subagents.interrupt(child, {kind:user}) + ended + system「已停止」+ 回执', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    setMember(db, room.roomId, room.devRoleId, 'child-dev', 'running');
    const interrupts: Array<{ targetSessionId: string; authority: unknown }> = [];
    const result = interruptMember(
      db,
      { sessionId: room.roomId, roleId: room.devRoleId },
      {
        gen: makeIdGen(),
        subagents: {
          interrupt(targetSessionId, authority) {
            interrupts.push({ targetSessionId, authority });
          },
        },
      },
    );
    expect(interrupts).toEqual([{ targetSessionId: 'child-dev', authority: { kind: 'user' } }]);
    expect(result).toEqual({ ok: true, member: { name: 'Dev', status: 'ended' } });
    expect(memberStatus(db, room.roomId, room.devRoleId)).toBe('ended');
    expect(systemMessages(db, room.roomId)).toContain('Dev 已停止');
    // 状态机 aborted→ended 随后到达：见 ended 即 ignored（幂等，不重复落消息）
    const before = systemMessages(db, room.roomId).length;
    const { applySubagentEnd } = await import('../../plugins/teamagents/src/member-status.js');
    expect(applySubagentEnd(db, { id: 'child-dev', stopReason: 'aborted' }, '2026-12-02T00:00:09.000Z')).toBe('ignored');
    expect(systemMessages(db, room.roomId)).toHaveLength(before);
  });

  it('error → 不调用 interrupt（无 live 执行），直接回收 ended + system', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    setMember(db, room.roomId, room.devRoleId, 'child-dev', 'error');
    const interrupts: string[] = [];
    const result = interruptMember(
      db,
      { sessionId: room.roomId, roleId: room.devRoleId },
      { gen: makeIdGen(), subagents: { interrupt: (id) => { interrupts.push(id); } } },
    );
    expect(result.ok).toBe(true);
    expect(interrupts).toEqual([]);
    expect(memberStatus(db, room.roomId, room.devRoleId)).toBe('ended');
    expect(systemMessages(db, room.roomId)).toContain('Dev 已停止');
  });

  it('【M5】running 但宿主中断通道缺失 → interrupt-failed 三段式，不假成功置 ended', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    setMember(db, room.roomId, room.devRoleId, 'child-dev', 'running');
    const before = systemMessages(db, room.roomId).length;
    const error = await Promise.resolve()
      .then(() => interruptMember(db, { sessionId: room.roomId, roleId: room.devRoleId }, { gen: makeIdGen() }))
      .then(
        () => {
          throw new Error('应当抛错');
        },
        (e: unknown) => e,
      );
    expect(error).toBeInstanceOf(InterruptError);
    expect((error as InterruptError).code).toBe('interrupt-failed');
    expect((error as InterruptError).summary).toContain('中断通道不可用');
    expect(memberStatus(db, room.roomId, room.devRoleId)).toBe('running'); // 状态未动
    expect(systemMessages(db, room.roomId)).toHaveLength(before); // 不落「已停止」
  });

  it('idle / not_started / ended → InterruptError member-not-stoppable（状态不动）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    for (const status of ['idle', 'not_started', 'ended'] as const) {
      setMember(db, room.roomId, room.devRoleId, status === 'not_started' ? '' : 'child-dev', status);
      const error = await Promise.resolve()
        .then(() => interruptMember(db, { sessionId: room.roomId, roleId: room.devRoleId }, { gen: makeIdGen() }))
        .then(
          () => {
            throw new Error('应当抛错');
          },
          (e: unknown) => e,
        );
      expect(error).toBeInstanceOf(InterruptError);
      expect((error as InterruptError).code).toBe('member-not-stoppable');
      const triple = describeInterruptError(error as InterruptError);
      expect(triple.summary).toContain('不可停止');
      expect(triple.hint.length).toBeGreaterThan(0);
      expect(triple.state.length).toBeGreaterThan(0);
      expect(memberStatus(db, room.roomId, room.devRoleId)).toBe(status);
    }
  });

  it('非名册 roleId → member-not-found；房间未开启 → RoomError', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const notFound = await Promise.resolve()
      .then(() => interruptMember(db, { sessionId: room.roomId, roleId: 'role-missing' }, { gen: makeIdGen() }))
      .then(
        () => {
          throw new Error('应当抛错');
        },
        (e: unknown) => e,
      );
    expect(notFound).toBeInstanceOf(InterruptError);
    expect((notFound as InterruptError).code).toBe('member-not-found');

    const noRoom = await Promise.resolve()
      .then(() => interruptMember(db, { sessionId: 'session-none', roleId: room.devRoleId }, { gen: makeIdGen() }))
      .then(
        () => {
          throw new Error('应当抛错');
        },
        (e: unknown) => e,
      );
    expect(noRoom).toBeInstanceOf(RoomError);
    expect((noRoom as RoomError).code).toBe('room-not-enabled');
  });

  it('中断通道抛错 → interrupt-failed 三段式且状态/消息不动（事务前失败）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    setMember(db, room.roomId, room.devRoleId, 'child-dev', 'running');
    const before = systemMessages(db, room.roomId).length;
    const error = await Promise.resolve()
      .then(() =>
        interruptMember(
          db,
          { sessionId: room.roomId, roleId: room.devRoleId },
          {
            gen: makeIdGen(),
            subagents: {
              interrupt() {
                throw new Error('gateway exploded');
              },
            },
          },
        ),
      )
      .then(
        () => {
          throw new Error('应当抛错');
        },
        (e: unknown) => e,
      );
    expect(error).toBeInstanceOf(InterruptError);
    expect((error as InterruptError).code).toBe('interrupt-failed');
    expect((error as InterruptError).hint).toContain('稍后重试');
    expect(memberStatus(db, room.roomId, room.devRoleId)).toBe('running');
    expect(systemMessages(db, room.roomId)).toHaveLength(before);
  });

  it('竞态：已 ended 再停 → 不可停（不会二次落消息）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    setMember(db, room.roomId, room.devRoleId, 'child-dev', 'running');
    interruptMember(
      db,
      { sessionId: room.roomId, roleId: room.devRoleId },
      { gen: makeIdGen(), subagents: { interrupt: () => undefined } },
    );
    const before = systemMessages(db, room.roomId).length;
    const error = await Promise.resolve()
      .then(() => interruptMember(db, { sessionId: room.roomId, roleId: room.devRoleId }, { gen: makeIdGen() }))
      .then(
        () => {
          throw new Error('应当抛错');
        },
        (e: unknown) => e,
      );
    expect((error as InterruptError).code).toBe('member-not-stoppable');
    expect(systemMessages(db, room.roomId)).toHaveLength(before);
  });
});

// ---- M8：task 成员的停止语义与 state 文案（D30：ended = 退场；M24 / D80 收口） ---------------

describe('M8：单任务成员被停止后退场', () => {
  /** 捕获 InterruptError（三段式断言用） */
  async function catchInterrupt(promise: () => Promise<unknown> | unknown): Promise<InterruptError> {
    const error = await Promise.resolve()
      .then(() => promise())
      .then(
        () => {
          throw new Error('应当抛错');
        },
        (e: unknown) => e,
      );
    expect(error).toBeInstanceOf(InterruptError);
    return error as InterruptError;
  }

  it('task 成员停止 → ended + system「已停止」；再停（已退场）state 段写「已退场」，resident 仍「已结束」', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const tasker = createRole(db, { name: 'Tasker', description: '单任务干活' }, gen);
    const resident = createRole(db, { name: 'Helper', description: '常驻' }, gen);
    // 会话策略只能由预分组设置（M24 / D80：角色库已无 lifecycle）
    const team = createTeam(
      db,
      { name: '混合阵容', members: [{ roleId: tasker.id, lifecycle: 'task' }, { roleId: resident.id, lifecycle: 'resident' }] },
      gen,
    );
    const roomId = 'room-life';
    await enableRoom(db, { sessionId: roomId, teamId: team.id }, ALWAYS);
    setMember(db, roomId, tasker.id, 'child-task', 'running');

    const result = interruptMember(
      db,
      { sessionId: roomId, roleId: tasker.id },
      { gen: makeIdGen(), subagents: { interrupt: () => undefined } },
    );
    expect(result).toEqual({ ok: true, member: { name: 'Tasker', status: 'ended' } });
    expect(memberStatus(db, roomId, tasker.id)).toBe('ended'); // task 的 ended = 退场
    expect(systemMessages(db, roomId)).toContain('Tasker 已停止');

    // 再停（已退场）→ 不可停：summary 与 state 段按生命周期写「已退场」
    const taskError = await catchInterrupt(() =>
      interruptMember(db, { sessionId: roomId, roleId: tasker.id }, { gen: makeIdGen() }),
    );
    expect(taskError.code).toBe('member-not-stoppable');
    expect(taskError.summary).toContain('「已退场」');
    expect(taskError.state).toContain('Tasker（已退场）');

    // 常驻成员对照：ended 仍是「已结束」
    setMember(db, roomId, resident.id, 'child-helper', 'ended');
    const residentError = await catchInterrupt(() =>
      interruptMember(db, { sessionId: roomId, roleId: resident.id }, { gen: makeIdGen() }),
    );
    expect(residentError.state).toContain('Helper（已结束）');
    expect(residentError.state).toContain('Tasker（已退场）');
    db.close();
  });
});
