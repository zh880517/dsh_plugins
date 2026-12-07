// 投影器守门（M2-2，设计 §8.3 矩阵全表）：内存 node:sqlite 直测 foldEvent——合成
// 事件逐行驱动，断言 room_messages 落库形状（kind/author/content/meta/去重键）与
// 跳过分支零污染。成员行（agent-message 兜底、成员 assistant、成员子会话压缩）用
// 伪造 child_session_id 驱动（M3 拉起后真实存在，逻辑就位即生效）。
// M8 追加（§19.3 / D34）：user/lead/member 三类投影消息的 meta 并入 artifacts（仅非空、
// 只认房间临时目录下的路径），system 不加；临时目录未就绪时 meta 形状与既有口径一致。
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { createRole, createTeam, migrateSchema, type IdGen, type SqlWriter } from '../../plugins/teamagents/src/db.js';
import { enableRoom, isRoomLocked, loadProjectionRoom } from '../../plugins/teamagents/src/rooms.js';
import { foldEvent, type FoldEvent } from '../../plugins/teamagents/src/project.js';

interface MessageRow {
  room_id: string;
  seq: number;
  kind: string;
  author_role_id: string | null;
  author_name: string;
  content: string;
  ts: string;
  source_session: string | null;
  source_seq: number | null;
  meta: string | null;
}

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
    now: () => `2026-12-01T00:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

const ALWAYS = {
  sessionCheck: async () => ({ exists: true, blank: true }),
  gen: makeIdGen(),
};

/** 建房间（Dev/Architect 两成员）并给两个成员伪造子会话 id（M3 起真实存在） */
async function seedRoom(
  db: NodeSqliteDb,
  scratchDir?: string,
): Promise<{ roomId: string; devRoleId: string; archRoleId: string; childDev: string; childArch: string }> {
  const gen = makeIdGen();
  const dev = createRole(db, { name: 'Dev', description: '写代码', color: 'green' }, gen);
  const arch = createRole(db, { name: 'Architect', description: '把关', color: 'violet' }, gen);
  const roomId = 'room-1';
  await enableRoom(db, { sessionId: roomId, roleIds: [dev.id, arch.id], scratchDir }, ALWAYS);
  const childDev = 'child-dev';
  const childArch = 'child-arch';
  db.prepare('UPDATE room_members SET child_session_id = ? WHERE room_id = ? AND role_id = ?').run(childDev, roomId, dev.id);
  db.prepare('UPDATE room_members SET child_session_id = ? WHERE room_id = ? AND role_id = ?').run(childArch, roomId, arch.id);
  return { roomId, devRoleId: dev.id, archRoleId: arch.id, childDev, childArch };
}

/** D58 用：resident + task 各一的房间（M24 / D80 起压缩提示对**全体成员**都追加「建议 rebuild」） */
async function seedLifecycleRoom(db: NodeSqliteDb): Promise<{ roomId: string; residentChild: string; taskChild: string }> {
  const gen = makeIdGen();
  const resident = createRole(db, { name: 'Resident', description: '常驻' }, gen);
  const task = createRole(db, { name: 'Tasker', description: '单任务' }, gen);
  // 会话策略只能由预分组设置（M24 / D80：角色库已无 lifecycle）
  const team = createTeam(
    db,
    { name: '混合阵容', members: [{ roleId: resident.id, lifecycle: 'resident' }, { roleId: task.id, lifecycle: 'task' }] },
    gen,
  );
  const roomId = 'room-life';
  await enableRoom(db, { sessionId: roomId, teamId: team.id }, ALWAYS);
  db.prepare('UPDATE room_members SET child_session_id = ? WHERE room_id = ? AND role_id = ?').run('child-res', roomId, resident.id);
  db.prepare('UPDATE room_members SET child_session_id = ? WHERE room_id = ? AND role_id = ?').run('child-task', roomId, task.id);
  return { roomId, residentChild: 'child-res', taskChild: 'child-task' };
}

function rows(db: NodeSqliteDb, roomId: string): MessageRow[] {  return db
    .prepare(
      'SELECT room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta FROM room_messages WHERE room_id = ? ORDER BY seq ASC',
    )
    .all(roomId) as MessageRow[];
}

const BASE_TIME = 1700000000000;

/** 合成事件（宿主 SessionEvent 形状：type/seq/time/data[±surfaceOp]） */
function ev(type: string, seq: number, data: unknown, surfaceOp?: unknown): FoldEvent {
  const event: FoldEvent & { surfaceOp?: unknown } = { type, seq, time: BASE_TIME + seq, data };
  if (surfaceOp !== undefined) event.surfaceOp = surfaceOp as FoldEvent['surfaceOp'];
  return event as FoldEvent;
}

/** user/message 事件体（content + source） */
function userMessage(source: unknown, text: string): unknown {
  return { content: [{ type: 'text', text }], source };
}

/** assistant/message 事件体的最小子集（message.content + stream） */
function assistantMessage(text: string): unknown {
  return { turn: 1, step: 1, message: { content: [{ type: 'text', text }], source: { kind: 'model', provider: 'p', model: 'm' } }, stream: [] };
}

describe('§8.3 矩阵：Lead 会话行', () => {
  it('user/message，source.kind=user/user-rpc/retry-rpc → kind=user + meta.mentions', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;

    const r1 = foldEvent(db, { sessionId: room0.roomId, event: ev('user/message', 5, userMessage({ kind: 'user' }, '@Dev 看看')), room });
    expect(r1).toMatchObject({ action: 'projected', kind: 'user', sourceSession: room0.roomId, sourceSeq: 5 });
    const r2 = foldEvent(db, { sessionId: room0.roomId, event: ev('user/message', 6, userMessage({ kind: 'user-rpc' }, '收到')), room });
    expect(r2).toMatchObject({ action: 'projected', kind: 'user' });
    const r3 = foldEvent(db, { sessionId: room0.roomId, event: ev('user/message', 7, userMessage({ kind: 'retry-rpc' }, '重试')), room });
    expect(r3).toMatchObject({ action: 'projected', kind: 'user' });

    const projected = rows(db, room0.roomId).filter((row) => row.kind === 'user');
    expect(projected).toHaveLength(3);
    expect(projected[0]).toMatchObject({ author_role_id: null, author_name: '用户', content: '@Dev 看看', source_session: room0.roomId, source_seq: 5 });
    expect(JSON.parse(projected[0]!.meta!)).toEqual({ mentions: ['Dev'] });
    expect(JSON.parse(projected[1]!.meta!)).toEqual({ mentions: [] });
    // ts 取事件自身时间（日志即事实源）
    expect(projected[0]!.ts).toBe(new Date(BASE_TIME + 5).toISOString());
    db.close();
  });

  it('A2：围栏/行内代码里的 @ 不进 meta.mentions；content 保留原文', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const text = '看这段：\n```\n@Dev\n```\n还有 `@Architect`，最后 @Dev 复核';
    const outcome = foldEvent(db, {
      sessionId: room0.roomId,
      event: ev('user/message', 6, userMessage({ kind: 'user' }, text)),
      room,
    });
    expect(outcome).toMatchObject({ action: 'projected', kind: 'user' });
    const row = rows(db, room0.roomId).find((entry) => entry.source_seq === 6)!;
    expect(row.content).toBe(text); // 群聊正文是原文（代码段照常展示）
    // 只认代码外的 @Dev：围栏里的 @Dev 与行内 `@Architect` 都不算提及（与展示同边界）
    expect(JSON.parse(row.meta!)).toEqual({ mentions: ['Dev'] });
    db.close();
  });

  it('user/message，source.kind=subagent-settled → 跳过（降噪去重）', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const before = rows(db, room0.roomId).length;
    const outcome = foldEvent(db, {
      sessionId: room0.roomId,
      event: ev('user/message', 8, userMessage({ kind: 'subagent-settled', form: 'notice', summary: '完成', senderSessionId: room0.childDev }, 'Background subagent dev finished.')),
      room,
    });
    expect(outcome).toEqual({ action: 'skipped' });
    expect(rows(db, room0.roomId)).toHaveLength(before);
    db.close();
  });

  it('user/message，source.kind=agent-message（sender=成员子会话）→ 兜底 kind=member + 剥 relay 前缀；未知 sender 跳过', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;

    const outcome = foldEvent(db, {
      sessionId: room0.roomId,
      event: ev('user/message', 9, {
        content: [
          { type: 'text', text: 'Agent dev sent a message: ' },
          { type: 'text', text: '任务完成了' },
        ],
        source: { kind: 'agent-message', form: 'relay', senderSessionId: room0.childDev },
      }),
      room,
    });
    expect(outcome).toMatchObject({ action: 'projected', kind: 'member', sourceSeq: 9 });
    const row = rows(db, room0.roomId).find((r) => r.source_seq === 9)!;
    // C2：成员→Lead 是定向投递 → meta.to_role='Lead'（气泡显示「→ @Lead」）
    expect(row).toMatchObject({ kind: 'member', author_role_id: room0.devRoleId, author_name: 'Dev', content: '任务完成了' });
    expect(JSON.parse(row.meta!)).toEqual({ to_role: 'Lead' });

    // 未知 sender（不在名册）：跳过，不猜作者
    const unknown = foldEvent(db, {
      sessionId: room0.roomId,
      event: ev('user/message', 10, userMessage({ kind: 'agent-message', form: 'relay', senderSessionId: 'child-stranger' }, '你好')),
      room,
    });
    expect(unknown).toEqual({ action: 'skipped' });
    db.close();
  });

  it('assistant/message → kind=lead；reasoning/多块只取 text', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const outcome = foldEvent(db, {
      sessionId: room0.roomId,
      event: ev('assistant/message', 11, {
        turn: 1,
        step: 1,
        message: {
          content: [
            { type: 'reasoning', text: '内心独白不进群' },
            { type: 'text', text: '第一行' },
            { type: 'text', text: '第二行' },
          ],
          source: { kind: 'model', provider: 'p', model: 'm' },
        },
        stream: [],
      }),
      room,
    });
    expect(outcome).toMatchObject({ action: 'projected', kind: 'lead', sourceSeq: 11 });
    const row = rows(db, room0.roomId).find((r) => r.source_seq === 11)!;
    expect(row).toMatchObject({ kind: 'lead', author_role_id: null, author_name: 'Lead', content: '第一行\n第二行', meta: null });
    db.close();
  });

  // M17（D73）：只有 reasoning + tool-call 的 step 在群里没有可渲染正文。旧实现照样落库，
  // 产生「只有署名、没有内容」的空气泡（v1.10.2 实测占该房间消息的 74%），并污染
  // room_context / roster.lastMessage。
  it('assistant/message 只含 reasoning + tool-call（无 text 块）→ skipped，不落空气泡', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const before = rows(db, room0.roomId).length;
    const outcome = foldEvent(db, {
      sessionId: room0.roomId,
      event: ev('assistant/message', 12, {
        turn: 1,
        step: 1,
        message: {
          content: [
            { type: 'reasoning', text: '我在想要不要先跑门禁' },
            { type: 'tool-call', id: 'call-1', name: 'pwsh', arguments: '{}' },
          ],
          source: { kind: 'model', provider: 'p', model: 'm' },
        },
        stream: [],
      }),
      room,
    });
    expect(outcome).toEqual({ action: 'skipped' });
    expect(rows(db, room0.roomId)).toHaveLength(before);
    db.close();
  });

  it('assistant/message 只含空白 text（" \\n "）→ skipped', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const before = rows(db, room0.roomId).length;
    const outcome = foldEvent(db, {
      sessionId: room0.roomId,
      event: ev('assistant/message', 13, {
        turn: 1,
        step: 1,
        message: { content: [{ type: 'text', text: '  \n ' }], source: { kind: 'model', provider: 'p', model: 'm' } },
        stream: [],
      }),
      room,
    });
    expect(outcome).toEqual({ action: 'skipped' });
    expect(rows(db, room0.roomId)).toHaveLength(before);
    db.close();
  });

  it('tool/call、tool/result、其余事件（request/header、system/message、assistant/attempt…）→ 跳过', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const before = rows(db, room0.roomId).length;
    const cases: Array<[string, unknown]> = [
      ['tool/call', { turn: 1, step: 1, callId: 'c1', name: 'read', arguments: '{}' }],
      ['tool/result', { turn: 1, step: 1, message: { role: 'tool', content: [], source: { kind: 'tool', callId: 'c1' }, toolCallId: 'c1' } }],
      ['request/header', { header: { config: {} }, reason: 'initial' }],
      ['request/context', { provider: 'p', model: 'm' }],
      ['system/message', { turn: 1, step: 1, message: { role: 'system', content: [], source: { kind: 'system-prompt' } } }],
      ['assistant/attempt', { turn: 1, step: 1, stream: [] }],
      ['turn/start', { turn: 1 }],
      ['step/start', { turn: 1, step: 1 }],
      ['step/end', { turn: 1, step: 1 }],
      ['session/end-seed', { inherited: true }],
      ['agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [] }],
      ['model/selection', { provider: 'p', model: 'm' }],
      ['plugin:teamagents/x', { anything: true }],
      ['future/unknown-type', { anything: true }],
    ];
    for (const [index, [type, data]] of cases.entries()) {
      expect(foldEvent(db, { sessionId: room0.roomId, event: ev(type, 100 + index, data), room })).toEqual({ action: 'skipped' });
    }
    expect(rows(db, room0.roomId)).toHaveLength(before);
    db.close();
  });
});

describe('§8.3 矩阵：成员子会话行（child_session_id 伪造，M3 落地即生效）', () => {
  it('user/message，agent-message（sender=Lead）→ 兜底 kind=lead + meta.to_role + 剥 relay 前缀', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const outcome = foldEvent(db, {
      sessionId: room0.childDev,
      event: ev('user/message', 20, {
        content: [
          { type: 'text', text: 'Agent lead sent a message: ' },
          { type: 'text', text: '请继续写' },
        ],
        source: { kind: 'agent-message', form: 'relay', senderSessionId: room0.roomId },
      }),
      room,
    });
    expect(outcome).toMatchObject({ action: 'projected', kind: 'lead', sourceSession: room0.childDev, sourceSeq: 20 });
    const row = rows(db, room0.roomId).find((r) => r.source_seq === 20 && r.source_session === room0.childDev)!;
    expect(row).toMatchObject({ kind: 'lead', author_role_id: null, author_name: 'Lead', content: '请继续写' });
    // to_role 用成员名（与 M3-1 dispatch 定向气泡同口径，Lead 拍板）
    expect(JSON.parse(row.meta!)).toEqual({ to_role: 'Dev' });
    db.close();
  });

  it('成员子会话其余 user/message（初始 prompt/@注入/派发注入）→ 跳过', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const before = rows(db, room0.roomId).length;
    // 初始 prompt（source.user，但来自子会话——dispatch 已落 lead 气泡）
    expect(foldEvent(db, { sessionId: room0.childDev, event: ev('user/message', 21, userMessage({ kind: 'user' }, '完成任务 X')), room })).toEqual({ action: 'skipped' });
    // 成员间 relay（sender 是另一个成员，M4 的 Host 中转路径）——本矩阵未定义，跳过
    expect(
      foldEvent(db, { sessionId: room0.childDev, event: ev('user/message', 22, userMessage({ kind: 'agent-message', form: 'relay', senderSessionId: room0.childArch }, '交给你')), room }),
    ).toEqual({ action: 'skipped' });
    expect(rows(db, room0.roomId)).toHaveLength(before);
    db.close();
  });

  it('assistant/message → kind=member，author 取角色快照（role_id/名）', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const outcome = foldEvent(db, { sessionId: room0.childArch, event: ev('assistant/message', 23, assistantMessage('方案已把关')), room });
    expect(outcome).toMatchObject({ action: 'projected', kind: 'member', sourceSession: room0.childArch, sourceSeq: 23 });
    const row = rows(db, room0.roomId).find((r) => r.source_seq === 23)!;
    expect(row).toMatchObject({ kind: 'member', author_role_id: room0.archRoleId, author_name: 'Architect', content: '方案已把关', meta: null });
    db.close();
  });

  it('成员子会话 assistant/message 只有 reasoning + tool-call → skipped（M17 同口径）', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const before = rows(db, room0.roomId).length;
    const outcome = foldEvent(db, {
      sessionId: room0.childArch,
      event: ev('assistant/message', 24, {
        turn: 1,
        step: 1,
        message: {
          content: [
            { type: 'reasoning', text: '先看一眼' },
            { type: 'tool-call', id: 'call-2', name: 'read', arguments: '{}' },
          ],
          source: { kind: 'model', provider: 'p', model: 'm' },
        },
        stream: [],
      }),
      room,
    });
    expect(outcome).toEqual({ action: 'skipped' });
    expect(rows(db, room0.roomId)).toHaveLength(before);
    db.close();
  });
});

describe('§8.3 矩阵：任一会话的系统事件行', () => {
  it('turn/end（error）→ system 消息含错误摘要；非 error 结束跳过', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;

    const outcome = foldEvent(db, {
      sessionId: room0.roomId,
      event: ev('turn/end', 30, { turn: 3, reason: { kind: 'error', error: { message: 'provider 5xx', code: 'PROVIDER_ERROR' } } }),
      room,
    });
    expect(outcome).toMatchObject({ action: 'projected', kind: 'system', sourceSeq: 30 });
    const row = rows(db, room0.roomId).find((r) => r.source_seq === 30)!;
    expect(row.kind).toBe('system');
    expect(row.author_name).toBe('TeamAgents');
    expect(row.content).toContain('Lead');
    expect(row.content).toContain('回合 3');
    expect(row.content).toContain('provider 5xx');

    // completed/aborted/max-tokens 结束不是错误，不投影
    for (const reason of [{ kind: 'completed' }, { kind: 'aborted', reason: { kind: 'user' } }, { kind: 'max-tokens' }]) {
      expect(foldEvent(db, { sessionId: room0.roomId, event: ev('turn/end', 31, { turn: 4, reason }), room })).toEqual({ action: 'skipped' });
    }
    db.close();
  });

  it('成员子会话 turn/end（error）→ system 消息以成员名起头', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    foldEvent(db, {
      sessionId: room0.childDev,
      event: ev('turn/end', 32, { turn: 1, reason: { kind: 'error', error: { message: 'boom' } } }),
      room,
    });
    const row = rows(db, room0.roomId).find((r) => r.source_seq === 32)!;
    expect(row.content).toContain('Dev');
    expect(row.content).toContain('boom');
    db.close();
  });

  it('compaction 序列：start/summary/replace 表面事件全跳过；end（无 error）落一条 system 压缩提示', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const before = rows(db, room0.roomId).length;

    const events: FoldEvent[] = [
      ev('compaction/start', 40, { compactionId: 'c1', turn: null }),
      ev('compaction/summary', 41, { compactionId: 'c1', summary: [{ type: 'text', text: '摘要' }], shadowedRange: { start: 1, end: 39 }, shadowedSeqs: [], shadowedTokenCount: 10, provider: 'p', model: 'm', llmStreamCall: true, rawOutput: [] }),
      // 压缩摘要的表面替换事件：user/message 带 replace surfaceOp → 跳过（不进群消息流）
      ev('user/message', 42, userMessage({ kind: 'user' }, '摘要正文'), { op: 'replace', startSeq: 1, endSeq: 39 }),
      ev('compaction/end', 43, { compactionId: 'c1', turn: null }),
    ];
    for (const event of events) {
      void foldEvent(db, { sessionId: room0.roomId, event, room });
    }
    const projected = rows(db, room0.roomId).slice(before);
    expect(projected).toHaveLength(1);
    expect(projected[0]).toMatchObject({ kind: 'system', author_name: 'TeamAgents', source_session: room0.roomId, source_seq: 43 });
    expect(projected[0]!.content).toBe('Lead 上下文已压缩（群聊记录不受影响）');
    db.close();
  });

  it('compaction/end 带 error（压缩失败，上下文未变）→ 纯跳过；prune 同为 compaction/* 跳过；成员压缩提示用成员名', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const before = rows(db, room0.roomId).length;
    expect(
      foldEvent(db, { sessionId: room0.roomId, event: ev('compaction/end', 44, { compactionId: 'c2', turn: null, error: 'summarize failed' }), room }),
    ).toEqual({ action: 'skipped' });
    expect(
      foldEvent(db, { sessionId: room0.roomId, event: ev('compaction/prune', 45, { shadowedRange: { start: 1, end: 5 }, shadowedSeqs: [], shadowedTokenCount: 3 }), room }),
    ).toEqual({ action: 'skipped' });
    // 成员子会话的压缩 end：一条以成员名起头的 system；Dev 是常驻（resident）成员 →
    // D58 追加「建议 rebuild」句（M24 / D80 起所有成员都追加，Lead 不追加，见下一条用例）
    const outcome = foldEvent(db, { sessionId: room0.childDev, event: ev('compaction/end', 46, { compactionId: 'c3', turn: null }), room });
    expect(outcome).toMatchObject({ action: 'projected', kind: 'system' });
    const row = rows(db, room0.roomId).find((r) => r.source_seq === 46)!;
    expect(row.content).toBe(
      'Dev 上下文已压缩（群聊记录不受影响）；建议 rebuild 换新会话以重装章程与技能面',
    );
    expect(rows(db, room0.roomId)).toHaveLength(before + 1);
    db.close();
  });

  it('M24 / D80：压缩提示对全体成员（resident 与 task）都追加建议 rebuild；Lead 保持既有文案', async () => {
    const db = openMemoryDb();
    const room0 = await seedLifecycleRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;

    // resident 成员：既有提示 + 同一行追加「建议 rebuild」句（R1-N1：system 气泡是居中 pill，
    // 不能靠 `\n` 换行，且「上下文已压缩」不重复）
    const resident = foldEvent(db, {
      sessionId: room0.residentChild,
      event: ev('compaction/end', 60, { compactionId: 'r1', turn: null }),
      room,
    });
    expect(resident).toMatchObject({ action: 'projected', kind: 'system' });
    const residentRow = rows(db, room0.roomId).find((r) => r.source_seq === 60)!;
    expect(residentRow.content).toBe(
      'Resident 上下文已压缩（群聊记录不受影响）；建议 rebuild 换新会话以重装章程与技能面',
    );
    expect(residentRow.content).not.toContain('\n');
    expect(residentRow.content.match(/上下文已压缩/g)).toHaveLength(1);

    // task 成员：本轮内同样复用会话（M24 / D80）→ 同样追加建议 rebuild，不再「本来就是新会话」
    const task = foldEvent(db, {
      sessionId: room0.taskChild,
      event: ev('compaction/end', 61, { compactionId: 't1', turn: null }),
      room,
    });
    expect(task).toMatchObject({ action: 'projected', kind: 'system' });
    const taskRow = rows(db, room0.roomId).find((r) => r.source_seq === 61)!;
    expect(taskRow.content).toBe('Tasker 上下文已压缩（群聊记录不受影响）；建议 rebuild 换新会话以重装章程与技能面');
    expect(taskRow.content.match(/上下文已压缩/g)).toHaveLength(1);
    expect(taskRow.content).not.toContain('\n');

    // Lead：不是成员会话，既有文案不变（不追加 rebuild）
    const lead = foldEvent(db, {
      sessionId: room0.roomId,
      event: ev('compaction/end', 62, { compactionId: 'l1', turn: null }),
      room,
    });
    expect(lead).toMatchObject({ action: 'projected', kind: 'system' });
    expect(rows(db, room0.roomId).find((r) => r.source_seq === 62)!.content).toBe('Lead 上下文已压缩（群聊记录不受影响）');
    db.close();
  });

  it('非 replace 的 surfaceOp（append）不拦截正常投影', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const outcome = foldEvent(db, {
      sessionId: room0.roomId,
      event: ev('user/message', 47, userMessage({ kind: 'user' }, '正常消息'), 'append'),
      room,
    });
    expect(outcome).toMatchObject({ action: 'projected', kind: 'user' });
    db.close();
  });
});

describe('去重键与幂等（决策 D）', () => {
  it('同 (source_session, source_seq) 二次折叠 → duplicate，零重复行', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const event = ev('user/message', 5, userMessage({ kind: 'user' }, '第一条'));
    expect(foldEvent(db, { sessionId: room0.roomId, event, room })).toMatchObject({ action: 'projected' });
    expect(foldEvent(db, { sessionId: room0.roomId, event, room })).toEqual({ action: 'duplicate' });
    expect(rows(db, room0.roomId).filter((r) => r.source_seq === 5)).toHaveLength(1);
    db.close();
  });

  it('压缩 system 消息同键幂等：live 与重放双跑零重复', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const events: FoldEvent[] = [
      ev('user/message', 5, userMessage({ kind: 'user' }, '聊天')),
      ev('assistant/message', 6, assistantMessage('回复')),
      ev('compaction/start', 7, { compactionId: 'c1', turn: null }),
      ev('compaction/summary', 8, { compactionId: 'c1', summary: [{ type: 'text', text: '摘要' }] }),
      ev('user/message', 9, userMessage({ kind: 'user' }, '摘要'), { op: 'replace', startSeq: 5, endSeq: 6 }),
      ev('compaction/end', 10, { compactionId: 'c1', turn: null }),
      ev('user/message', 11, userMessage({ kind: 'user' }, '继续聊')),
    ];
    // live 一遍 + 重放一遍：replace(9) 跳过、压缩只落一条，其余全靠去重键保持零重复
    for (const event of events) void foldEvent(db, { sessionId: room0.roomId, event, room });
    for (const event of events) void foldEvent(db, { sessionId: room0.roomId, event, room });
    const projected = rows(db, room0.roomId).filter((r) => r.source_session === room0.roomId);
    expect(projected.map((r) => r.source_seq)).toEqual([5, 6, 10, 11]);
    db.close();
  });

  it('插件自产消息（source NULL）不参与去重键：与投影行共存', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db); // enable 已落一条 source NULL 的 system 消息
    const room = loadProjectionRoom(db, room0.roomId)!;
    expect(foldEvent(db, { sessionId: room0.roomId, event: ev('user/message', 5, userMessage({ kind: 'user' }, 'x')), room })).toMatchObject({ action: 'projected' });
    const all = rows(db, room0.roomId);
    expect(all.filter((r) => r.source_session === null)).toHaveLength(1); // enable system
    expect(all.filter((r) => r.source_session === room0.roomId)).toHaveLength(1);
    db.close();
  });
});

describe('结构纪律', () => {
  it('事件形态异常（无 type/seq 越界/非对象）→ skipped 不抛错', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const before = rows(db, room0.roomId).length;
    const bad = [
      { seq: 5, data: {} },
      { type: 'user/message', seq: -1, data: userMessage({ kind: 'user' }, 'x') },
      { type: 'user/message', seq: 1.5, data: userMessage({ kind: 'user' }, 'x') },
      { type: 'user/message', seq: Number.MAX_SAFE_INTEGER * 2, data: userMessage({ kind: 'user' }, 'x') },
      { type: 'user/message', seq: 5 }, // 缺 data：source 取不到 → 跳过（不猜）
    ] as unknown as FoldEvent[];
    for (const event of bad) {
      expect(foldEvent(db, { sessionId: room0.roomId, event, room })).toEqual({ action: 'skipped' });
    }
    expect(foldEvent(db, { sessionId: room0.roomId, event: null as unknown as FoldEvent, room })).toEqual({ action: 'skipped' });
    expect(rows(db, room0.roomId)).toHaveLength(before);
    db.close();
  });

  it('来源会话不属于房间（既非 Lead 也非成员子会话）→ skipped', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    expect(
      foldEvent(db, { sessionId: 'session-stranger', event: ev('user/message', 5, userMessage({ kind: 'user' }, 'x')), room }),
    ).toEqual({ action: 'skipped' });
    db.close();
  });

  it('房间已删（disable 在重放对齐的 await 边界后落地）：事务内复查拒绝孤儿写入', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!; // 重放对齐 await 前读到的旧快照
    db.prepare('DELETE FROM room_messages WHERE room_id = ?').run(room0.roomId);
    db.prepare('DELETE FROM room_members WHERE room_id = ?').run(room0.roomId);
    db.prepare('DELETE FROM rooms WHERE id = ?').run(room0.roomId);
    const outcome = foldEvent(db, { sessionId: room0.roomId, event: ev('user/message', 50, userMessage({ kind: 'user' }, '迟到的')), room });
    expect(outcome).toEqual({ action: 'skipped' });
    expect(db.prepare('SELECT COUNT(*) AS n FROM room_messages').get()).toEqual({ n: 0 });
    db.close();
  });

  it('房内 seq 单调（MAX(seq)+1），投影消息顺带刷 rooms.last_activity', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const seqs: number[] = [];
    for (let seq = 5; seq <= 8; seq += 1) {
      const outcome = foldEvent(db, { sessionId: room0.roomId, event: ev('user/message', seq, userMessage({ kind: 'user' }, `m${seq}`)), room });
      expect(outcome.action).toBe('projected');
      seqs.push((outcome as { seq: number }).seq);
    }
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    const lastActivity = db.prepare('SELECT last_activity FROM rooms WHERE id = ?').get(room0.roomId) as { last_activity: string };
    expect(lastActivity.last_activity).toBe(new Date(BASE_TIME + 8).toISOString()); // 最后一条事件的时间
    db.close();
  });
});

// ---- M3-1 折入的两处 M2 延后加固（deferred-minors #16/#17） --------------------------

/** 代理 db：拦截 room_messages 的 INSERT 并抛指定错误（约束错误分流断言用） */
function insertBomb(db: NodeSqliteDb, code: string, message: string): SqlWriter {
  return {
    prepare(sql: string) {
      if (sql.startsWith('INSERT INTO room_messages')) {
        return {
          all: () => [],
          get: () => undefined,
          run: () => {
            const error = new Error(message) as Error & { code: string };
            error.code = code;
            throw error;
          },
        };
      }
      return db.prepare(sql);
    },
    exec: (sql: string) => db.exec(sql),
    userVersion: () => db.userVersion(),
    setUserVersion: (version: number) => db.setUserVersion(version),
    transaction: <T>(fn: () => T) => db.transaction(fn),
  };
}

describe('加固 ①（deferred #16）：畸形 content 归一 skipped', () => {
  it('user/message content 非数组 → skipped（不落空消息、不误锁房间）', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const before = rows(db, room0.roomId).length;
    for (const bad of ['纯字符串', null, { type: 'text' }, 42]) {
      const outcome = foldEvent(db, { sessionId: room0.roomId, event: ev('user/message', 9, { content: bad, source: { kind: 'user' } }), room });
      expect(outcome).toEqual({ action: 'skipped' });
    }
    expect(rows(db, room0.roomId)).toHaveLength(before); // 零污染
    expect(db.prepare("SELECT COUNT(*) AS n FROM room_messages WHERE room_id = ? AND kind = 'user'").get(room0.roomId)).toEqual({ n: 0 }); // 不锁房
    db.close();
  });

  it('user/message content 是空数组 / 只有图片块 → skipped（M17：空正文不锁房、不落空气泡）', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const before = db.prepare('SELECT last_activity FROM rooms WHERE id = ?').get(room0.roomId) as { last_activity: string };
    for (const content of [[], [{ type: 'image', mimeType: 'image/png' }], [{ type: 'text', text: '   ' }]]) {
      const outcome = foldEvent(db, {
        sessionId: room0.roomId,
        event: ev('user/message', 12, { content, source: { kind: 'user' } }),
        room,
      });
      expect(outcome).toEqual({ action: 'skipped' });
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM room_messages WHERE room_id = ? AND kind = 'user'").get(room0.roomId)).toEqual({ n: 0 });
    // 用例名承诺的两个副作用面：不锁房、不推进房间活跃时间
    expect(isRoomLocked(db, room0.roomId)).toBe(false);
    const after = db.prepare('SELECT last_activity FROM rooms WHERE id = ?').get(room0.roomId) as { last_activity: string };
    expect(after.last_activity).toBe(before.last_activity);
    db.close();
  });

  it('agent-message 只含 relay 前缀（剥完为空）→ skipped（M17 第 3/4 处守卫）', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    // Lead 会话：成员 → Lead 的原生 relay，正文只有前缀
    const leadOutcome = foldEvent(db, {
      sessionId: room0.roomId,
      event: ev('user/message', 30, {
        content: [{ type: 'text', text: 'Agent dev sent a message: ' }],
        source: { kind: 'agent-message', form: 'relay', senderSessionId: room0.childDev },
      }),
      room,
    });
    expect(leadOutcome).toEqual({ action: 'skipped' });
    // 成员子会话：Lead → 成员的 relay，正文只有前缀
    const memberOutcome = foldEvent(db, {
      sessionId: room0.childDev,
      event: ev('user/message', 31, {
        content: [{ type: 'text', text: 'Agent lead sent a message: ' }],
        source: { kind: 'agent-message', form: 'relay', senderSessionId: room0.roomId },
      }),
      room,
    });
    expect(memberOutcome).toEqual({ action: 'skipped' });
    expect(rows(db, room0.roomId)).toHaveLength(1); // 只有 enable 的 system 行
    db.close();
  });

  it('assistant/message content 非数组（或 message 缺失）→ skipped', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const before = rows(db, room0.roomId).length;
    const malformed = [
      { turn: 1, step: 1, message: { content: '字符串不是数组' }, stream: [] },
      { turn: 1, step: 1, message: {}, stream: [] },
      { turn: 1, step: 1, stream: [] },
    ];
    for (const data of malformed) {
      const leadOutcome = foldEvent(db, { sessionId: room0.roomId, event: ev('assistant/message', 10, data), room });
      expect(leadOutcome).toEqual({ action: 'skipped' });
      const memberOutcome = foldEvent(db, { sessionId: room0.childDev, event: ev('assistant/message', 11, data), room });
      expect(memberOutcome).toEqual({ action: 'skipped' });
    }
    expect(rows(db, room0.roomId)).toHaveLength(before);
    db.close();
  });
});

describe('加固 ②（deferred #17）：isUniqueViolation 精确匹配 SQLITE_CONSTRAINT_UNIQUE', () => {
  it('非 UNIQUE 约束错误不被吞：如实向上抛（不误报幂等命中）', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const bomb = insertBomb(db, 'SQLITE_CONSTRAINT_NOTNULL', 'NOT NULL constraint failed: room_messages.content');
    expect(() =>
      foldEvent(bomb, { sessionId: room0.roomId, event: ev('user/message', 20, userMessage({ kind: 'user' }, 'x')), room }),
    ).toThrow(/NOT NULL/);
    db.close();
  });

  it('SQLITE_CONSTRAINT_UNIQUE 仍归一 duplicate（并发兜底路径不变）', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const bomb = insertBomb(db, 'SQLITE_CONSTRAINT_UNIQUE', 'UNIQUE constraint failed: room_messages.source_session');
    const outcome = foldEvent(bomb, { sessionId: room0.roomId, event: ev('user/message', 21, userMessage({ kind: 'user' }, 'x')), room });
    expect(outcome).toEqual({ action: 'duplicate' });
    db.close();
  });
});

// ---- M8 产物识别：meta.artifacts（§19.3 / D34） ------------------------------------

const SCRATCH = 'C:\\Users\\dev\\project\\.teamagents\\room-1';

/** 从落库行读 meta（JSON.parse；null 原样返回） */
function metaOf(row: MessageRow): unknown {
  return row.meta === null ? null : JSON.parse(row.meta);
}

describe('M8 产物识别：meta.artifacts 并入三类投影消息', () => {
  it('Lead 会话用户消息：绝对路径并入 meta.artifacts，mentions 同对象保留', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db, SCRATCH);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const text = `@Dev 看下 ${SCRATCH}\\out\\report.md，顺便复核`;
    expect(foldEvent(db, { sessionId: room0.roomId, event: ev('user/message', 5, userMessage({ kind: 'user' }, text)), room })).toMatchObject({
      action: 'projected',
      kind: 'user',
    });
    const row = rows(db, room0.roomId).find((r) => r.source_seq === 5)!;
    expect(row.content).toBe(text); // 正文保留原文（含路径）
    expect(metaOf(row)).toEqual({ mentions: ['Dev'], artifacts: [`${SCRATCH}\\out\\report.md`] });
    db.close();
  });

  it('成员子会话 assistant 最终回复：正文里的产物路径 → kind=member + meta.artifacts（无 to_role）', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db, SCRATCH);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const text = ['已完成。', '', '产物路径：', `${SCRATCH}\\src\\login.ts`, '.teamagents/room-1/notes.md'].join('\n');
    const outcome = foldEvent(db, { sessionId: room0.childDev, event: ev('assistant/message', 23, assistantMessage(text)), room });
    expect(outcome).toMatchObject({ action: 'projected', kind: 'member', sourceSeq: 23 });
    const row = rows(db, room0.roomId).find((r) => r.source_seq === 23)!;
    expect(row).toMatchObject({ kind: 'member', author_name: 'Dev' });
    // 绝对 + 相对两种写法；相对归一到临时目录绝对路径
    expect(metaOf(row)).toEqual({
      artifacts: [`${SCRATCH}\\src\\login.ts`, path.join(SCRATCH, 'notes.md')],
    });
    db.close();
  });

  it('Lead 会话 assistant 输出带产物路径 → kind=lead + meta.artifacts', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db, SCRATCH);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const outcome = foldEvent(db, {
      sessionId: room0.roomId,
      event: ev('assistant/message', 24, assistantMessage(`汇总写好了：${SCRATCH}\\summary.md`)),
      room,
    });
    expect(outcome).toMatchObject({ action: 'projected', kind: 'lead' });
    const row = rows(db, room0.roomId).find((r) => r.source_seq === 24)!;
    expect(row).toMatchObject({ kind: 'lead', author_name: 'Lead' });
    expect(metaOf(row)).toEqual({ artifacts: [`${SCRATCH}\\summary.md`] });
    db.close();
  });

  it('成员→Lead relay 兜底（kind=member）与 Lead→成员兜底（kind=lead）：artifacts 与 to_role 合并', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db, SCRATCH);
    const room = loadProjectionRoom(db, room0.roomId)!;

    // 成员原生 send_message 给 Lead（kind=member，既有 to_role='Lead'）
    const memberRelay = {
      content: [
        { type: 'text', text: 'Agent dev sent a message: ' },
        { type: 'text', text: `中间产物在 ${SCRATCH}\\tmp\\step1.log` },
      ],
      source: { kind: 'agent-message', form: 'relay', senderSessionId: room0.childDev },
    };
    foldEvent(db, { sessionId: room0.roomId, event: ev('user/message', 25, memberRelay), room });
    const memberRow = rows(db, room0.roomId).find((r) => r.source_seq === 25)!;
    expect(metaOf(memberRow)).toEqual({ to_role: 'Lead', artifacts: [`${SCRATCH}\\tmp\\step1.log`] });

    // 成员子会话里 Lead 的 agent-message 兜底（kind=lead，既有 to_role=成员名）
    const leadRelay = {
      content: [
        { type: 'text', text: 'Agent lead sent a message: ' },
        { type: 'text', text: `接着读 ${SCRATCH}\\out\\step1.md` },
      ],
      source: { kind: 'agent-message', form: 'relay', senderSessionId: room0.roomId },
    };
    foldEvent(db, { sessionId: room0.childDev, event: ev('user/message', 26, leadRelay), room });
    const leadRow = rows(db, room0.roomId).find((r) => r.source_seq === 26 && r.source_session === room0.childDev)!;
    expect(metaOf(leadRow)).toEqual({ to_role: 'Dev', artifacts: [`${SCRATCH}\\out\\step1.md`] });
    db.close();
  });
});

describe('M8 产物识别：不误报 / 降级时 meta 形状不变', () => {
  it('代码块 / 行内代码里的路径不进 artifacts（与 @ 同口径），但正文保留原文', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db, SCRATCH);
    const room = loadProjectionRoom(db, room0.roomId)!;
    const text = ['示例：', '```', `${SCRATCH}\\example.md`, '```', `行内 \`${SCRATCH}\\inline.md\``, '都不是产物。'].join('\n');
    foldEvent(db, { sessionId: room0.roomId, event: ev('user/message', 30, userMessage({ kind: 'user' }, text)), room });
    const row = rows(db, room0.roomId).find((r) => r.source_seq === 30)!;
    expect(row.content).toBe(text);
    expect(metaOf(row)).toEqual({ mentions: [] }); // 无 artifacts 键，meta.mentions 口径不变
    db.close();
  });

  it('临时目录未就绪（scratchDir=null）：路径文本不产生 artifacts，用户消息 meta 仍是 {mentions:[]}', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db); // 不传 scratchDir → NULL（创建失败降级语义）
    const room = loadProjectionRoom(db, room0.roomId)!;
    foldEvent(db, { sessionId: room0.roomId, event: ev('user/message', 31, userMessage({ kind: 'user' }, `产物 ${SCRATCH}\\a.md`)), room });
    foldEvent(db, { sessionId: room0.childDev, event: ev('assistant/message', 32, assistantMessage(`产物 ${SCRATCH}\\a.md`)), room });
    const userRow = rows(db, room0.roomId).find((r) => r.source_seq === 31)!;
    const memberRow = rows(db, room0.roomId).find((r) => r.source_seq === 32)!;
    expect(metaOf(userRow)).toEqual({ mentions: [] });
    expect(memberRow.meta).toBeNull(); // assistant 无产物时仍写 null（空对象→null 语义）
    db.close();
  });

  it('非临时目录下的路径不算产物（D34：不做任意路径猜测）', async () => {
    const db = openMemoryDb();
    const room0 = await seedRoom(db, SCRATCH);
    const room = loadProjectionRoom(db, room0.roomId)!;
    foldEvent(db, {
      sessionId: room0.childArch,
      event: ev('assistant/message', 33, assistantMessage('参考 /tmp/other/a.md 与 D:\\work\\other\\b.md')),
      room,
    });
    const row = rows(db, room0.roomId).find((r) => r.source_seq === 33)!;
    expect(row.meta).toBeNull();
    db.close();
  });
});
