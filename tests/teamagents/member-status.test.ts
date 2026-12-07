// 成员状态机守门（M3-1，设计 §4.3/§8.2）：subagent/start|end 事件 → room_members.member_status
// + system 消息。payload 形状按宿主源码核实（SubagentRunInfo.id 即子会话 id；end 的
// stopReason 词表 completed/aborted/error/max-tokens/refusal）。纯逻辑直测：内存
// node:sqlite；「反查未命中零开销」与幂等口径一并钉死。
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
  devRoleId: string;
}

async function seed(): Promise<Seeded> {
  const db = openMemoryDb();
  const gen = makeIdGen();
  const dev = createRole(db, { name: 'Dev', description: '写代码' }, gen);
  await enableRoom(db, { sessionId: 'room-1', roleIds: [dev.id] }, ALWAYS);
  return { db, roomId: 'room-1', devRoleId: dev.id };
}

function setChild(seeded: Seeded, child: string, status: string): void {
  seeded.db
    .prepare('UPDATE room_members SET child_session_id = ?, member_status = ? WHERE room_id = ? AND role_id = ?')
    .run(child, status, seeded.roomId, seeded.devRoleId);
}

function memberStatus(seeded: Seeded): string {
  return (seeded.db.prepare('SELECT member_status FROM room_members WHERE room_id = ? AND role_id = ?').get(seeded.roomId, seeded.devRoleId) as { member_status: string }).member_status;
}

function systemMessages(seeded: Seeded): string[] {
  return (seeded.db
    .prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq ASC")
    .all(seeded.roomId) as Array<{ content: string }>).map((row) => row.content);
}

describe('subagent/start → running', () => {
  it('反查命中 → running；再收一次（已 running）幂等 ignored', async () => {
    const seeded = await seed();
    setChild(seeded, 'child-1', 'idle');
    expect(applySubagentStart(seeded.db, { id: 'child-1' })).toBe('updated');
    expect(memberStatus(seeded)).toBe('running');
    // dispatch 拉起时已置 running：start 事件到达不重复写
    expect(applySubagentStart(seeded.db, { id: 'child-1' })).toBe('ignored');
    expect(memberStatus(seeded)).toBe('running');
    seeded.db.close();
  });

  it('反查未命中（非本插件子代理）→ 零开销 ignored', async () => {
    const seeded = await seed();
    setChild(seeded, 'child-1', 'idle');
    expect(applySubagentStart(seeded.db, { id: 'child-other' })).toBe('ignored');
    expect(memberStatus(seeded)).toBe('idle'); // 未被误动
    expect(applySubagentStart(seeded.db, { id: 42 })).toBe('ignored'); // 形态异常
    expect(applySubagentStart(seeded.db, { id: '' })).toBe('ignored');
    seeded.db.close();
  });

  it('重拉后旧 child 的迟到事件不覆盖新 child 行（WHERE child_session_id 守卫）', async () => {
    const seeded = await seed();
    setChild(seeded, 'child-new', 'running');
    expect(applySubagentStart(seeded.db, { id: 'child-old' })).toBe('ignored');
    expect(memberStatus(seeded)).toBe('running');
    expect(applySubagentEnd(seeded.db, { id: 'child-old', stopReason: 'completed' }, 't')).toBe('ignored');
    expect(memberStatus(seeded)).toBe('running');
    expect(systemMessages(seeded)).toHaveLength(1); // 只有 enable 消息
    seeded.db.close();
  });
});

describe('subagent/end → 状态机收口（stopReason 分派）', () => {
  it('completed → idle + system「<名> 已完成当前任务」；幂等（已 idle 再收 ignored）', async () => {
    const seeded = await seed();
    setChild(seeded, 'child-1', 'running');
    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'completed' }, 't1')).toBe('updated');
    expect(memberStatus(seeded)).toBe('idle');
    expect(systemMessages(seeded)).toEqual(['群聊已开启，共 1 名成员', 'Dev 已完成当前任务']);
    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'completed' }, 't2')).toBe('ignored');
    expect(systemMessages(seeded)).toHaveLength(2); // 不重复落
    seeded.db.close();
  });

  it('error → error + system 含错误摘要标签；详细摘要由 M2-2 turn/end(error) 投影承载', async () => {
    const seeded = await seed();
    setChild(seeded, 'child-1', 'running');
    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'error' }, 't1')).toBe('updated');
    expect(memberStatus(seeded)).toBe('error');
    expect(systemMessages(seeded).at(-1)).toBe('Dev 执行出错：模型或传输失败');
    seeded.db.close();
  });

  it('max-tokens / refusal → error + 对应语义标签（Lead 已批准的映射）', async () => {
    const seeded = await seed();
    setChild(seeded, 'child-1', 'running');
    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'max-tokens' }, 't1')).toBe('updated');
    expect(memberStatus(seeded)).toBe('error');
    expect(systemMessages(seeded).at(-1)).toBe('Dev 执行出错：达到输出上限');
    seeded.db.close();

    const seeded2 = await seed();
    setChild(seeded2, 'child-2', 'running');
    expect(applySubagentEnd(seeded2.db, { id: 'child-2', stopReason: 'refusal' }, 't1')).toBe('updated');
    expect(memberStatus(seeded2)).toBe('error');
    expect(systemMessages(seeded2).at(-1)).toBe('Dev 执行出错：拒绝了任务');
    seeded2.db.close();
  });

  it('aborted（=设计的 interrupted）→ ended，不发系统消息（M4 interrupt 接线时复用）', async () => {
    const seeded = await seed();
    setChild(seeded, 'child-1', 'running');
    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'aborted' }, 't1')).toBe('updated');
    expect(memberStatus(seeded)).toBe('ended');
    expect(systemMessages(seeded)).toEqual(['群聊已开启，共 1 名成员']); // 无新消息
    seeded.db.close();
  });

  it('未知 stopReason（merge-extensible 未来变体）→ error + 未知标签兜底', async () => {
    const seeded = await seed();
    setChild(seeded, 'child-1', 'running');
    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'future-variant' }, 't1')).toBe('updated');
    expect(memberStatus(seeded)).toBe('error');
    expect(systemMessages(seeded).at(-1)).toBe('Dev 执行出错：未知结束原因（future-variant）');
    seeded.db.close();
  });

  it('stopReason 缺失/非字符串 → 按未知处理（不抛错）', async () => {
    const seeded = await seed();
    setChild(seeded, 'child-1', 'running');
    expect(applySubagentEnd(seeded.db, { id: 'child-1' }, 't1')).toBe('updated');
    expect(memberStatus(seeded)).toBe('error');
    seeded.db.close();
  });

  it('反查未命中 → 零开销 ignored（不动库不发消息）', async () => {
    const seeded = await seed();
    setChild(seeded, 'child-1', 'running');
    expect(applySubagentEnd(seeded.db, { id: 'child-stranger', stopReason: 'completed' }, 't1')).toBe('ignored');
    expect(memberStatus(seeded)).toBe('running');
    expect(systemMessages(seeded)).toHaveLength(1);
    expect(applySubagentEnd(seeded.db, null, 't1')).toBe('ignored');
    seeded.db.close();
  });

  // M24 / D80（审查 F1）：`ended` 是本轮退场 / 用户停止 / rebuild 的终态。任何迟到事件
  //（尤其是错误族）都不能把它翻成 error——error + child 会被投递矩阵判为「可复用」，
  // 从而复活本应作废的旧会话，让 rebuild / 退场静默失效。
  it('ended 是终态：错误族 / 未知 / completed 的迟到 end 一律 ignored，不翻回 error 或 idle', async () => {
    const seeded = await seed();
    setChild(seeded, 'child-1', 'ended');
    for (const stopReason of ['error', 'max-tokens', 'refusal', 'unknown-variant', 'completed', 'aborted']) {
      expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason }, 't'), stopReason).toBe('ignored');
      expect(memberStatus(seeded), stopReason).toBe('ended');
    }
    expect(systemMessages(seeded)).toEqual(['群聊已开启，共 1 名成员']); // 不落任何新消息
    seeded.db.close();
  });

  // M24 / D80（审查 F2）：同一 child 排队的 start 在退场后到达时不能把行翻回 running——
  // 否则下一次派发会命中复用条件、用回已退场的会话。
  it('ended 是终态：同一 child 迟到的 subagent/start 不会把行翻回 running', async () => {
    const seeded = await seed();
    setChild(seeded, 'child-1', 'ended');
    expect(applySubagentStart(seeded.db, { id: 'child-1' })).toBe('ignored');
    expect(memberStatus(seeded)).toBe('ended');
    seeded.db.close();
  });
});
