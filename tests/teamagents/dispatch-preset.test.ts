// 派发透传 Agent preset 守门（M9 / D35-D36，设计 §20.2 / §20.5）：拉起路径把角色快照的
// `agentPreset` 原样交给 `startActivation`（未绑定 = 不传键，绝不传空串）；宿主侧 preset
// 参考失败（`agent-preset/not-found` / `PRESET_UNAVAILABLE` / `agent-preset/invalid`）映射
// 成三段式 `agent-preset`（summary=错在哪、hint=配置页重选/继承 Lead/重启 DSH、state=名册+
// 当前绑定）；单任务（task）成员每次**新**子会话仍带同一 preset（装备稳定；M24 / D80 起本轮内
// 走 prompt 复用，不重拉也就无需重传）。会话策略只能由预分组设置（角色库已无 lifecycle）。
// 纯逻辑直测：内存 node:sqlite + fake subagents 服务（设计 §14「不真拉 Agent」）。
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

const PRESET = 'cordis';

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

/** fake subagents：记录调用形状；可注入 startActivation / prompt 的失败 */
interface FakeSubagents extends SubagentsService {
  starts: SubagentStartSpec[];
  prompts: Array<{ request: SubagentPromptRequestLike; signal: AbortSignal | undefined }>;
  failStartWith: unknown;
  failStartTimes: number;
  failPromptWith: unknown;
}

function fakeSubagents(): FakeSubagents {
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    failStartWith: undefined,
    failStartTimes: 0,
    failPromptWith: undefined,
    async startActivation(spec) {
      fake.starts.push(spec);
      if (fake.failStartWith !== undefined && fake.failStartTimes > 0) {
        fake.failStartTimes -= 1;
        throw fake.failStartWith;
      }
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
  /** 绑了 preset 的常驻角色 */
  boundRoleId: string;
  /** 未绑 preset 的常驻角色 */
  plainRoleId: string;
  /** 绑了 preset 的单任务（task）角色 */
  taskRoleId: string;
}

/**
 * 建房间：Bound（agentPreset=cordis）+ Plain（未绑定）+ Tasker（task + cordis），
 * 三名成员 not_started —— 房间开启时 preset 进快照（D36：房间内稳定）。
 * 会话策略由预分组设定（M24 / D80：只有 Tasker 是 task，其余常驻）。
 */
async function seedPresetRoom(): Promise<Seeded> {
  const db = openMemoryDb();
  const gen = makeIdGen();
  const bound = createRole(db, { name: 'Bound', description: '绑了组合', prompt: '你是绑定组合的成员。', agentPreset: PRESET }, gen);
  const plain = createRole(db, { name: 'Plain', description: '继承组合' }, gen);
  const tasker = createRole(db, { name: 'Tasker', description: '单任务干活', agentPreset: PRESET }, gen);
  const team = createTeam(
    db,
    {
      name: 'preset 阵容',
      members: [
        { roleId: bound.id, lifecycle: 'resident' },
        { roleId: plain.id, lifecycle: '' },
        { roleId: tasker.id, lifecycle: 'task' },
      ],
    },
    gen,
  );
  await enableRoom(db, { sessionId: 'room-preset', teamId: team.id }, ALWAYS);
  return { db, boundRoleId: bound.id, plainRoleId: plain.id, taskRoleId: tasker.id };
}

function depsOf(subagents: FakeSubagents): DispatchDeps {
  let n = 0;
  return { subagents, gen: makeIdGen(), requestId: () => `req-${(n += 1)}` };
}

function dispatch(seeded: Seeded, subagents: FakeSubagents, input: Partial<Parameters<typeof dispatchToMember>[1]> = {}) {
  return dispatchToMember(
    seeded.db,
    { sessionId: 'room-preset', role: 'Bound', task: '干活', parent: { id: 'room-preset' }, ...input },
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
  member_status: string;
  dispatch_count: number;
}

function memberRow(seeded: Seeded, roleId: string): MemberRow {
  return seeded.db
    .prepare('SELECT child_session_id, member_status, dispatch_count FROM room_members WHERE room_id = ? AND role_id = ?')
    .get('room-preset', roleId) as MemberRow;
}

/** 宿主 typed 错误形状（RemoteError / SubagentError 都只靠 `.code` 判定） */
function remoteError(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

/** 把成员行改成在群态（复用通道需要 child_session_id） */
function setMember(seeded: Seeded, roleId: string, childSessionId: string, status: string): void {
  seeded.db
    .prepare('UPDATE room_members SET child_session_id = ?, member_status = ? WHERE room_id = ? AND role_id = ?')
    .run(childSessionId, status, 'room-preset', roleId);
}

describe('拉起路径：透传 agentPreset', () => {
  it('角色绑 agentPreset=cordis → startActivation spec 带 agentPreset: cordis', async () => {
    const seeded = await seedPresetRoom();
    const subagents = fakeSubagents();

    await dispatch(seeded, subagents);

    expect(subagents.starts).toHaveLength(1);
    const spec = subagents.starts[0]!;
    expect(spec.agentPreset).toBe(PRESET);
    expect(Object.hasOwn(spec, 'agentPreset')).toBe(true); // 是真的传了键，不是 undefined
    seeded.db.close();
  });

  it('未绑定 → spec 不含 agentPreset 键（绝不传空串：宿主不得把空串当成一次选择）', async () => {
    const seeded = await seedPresetRoom();
    const subagents = fakeSubagents();

    await dispatch(seeded, subagents, { role: 'Plain' });

    expect(subagents.starts).toHaveLength(1);
    expect('agentPreset' in subagents.starts[0]!).toBe(false);
    expect(subagents.starts[0]!.agentPreset).toBeUndefined();
    seeded.db.close();
  });

  it('撞名重试（DUPLICATE_AGENT_NAME）的每次尝试都带同一 preset', async () => {
    const seeded = await seedPresetRoom();
    const subagents = fakeSubagents();
    subagents.failStartWith = remoteError('agent name "bound" is already used', 'DUPLICATE_AGENT_NAME');
    subagents.failStartTimes = 1;

    await dispatch(seeded, subagents);

    expect(subagents.starts.map((spec) => spec.agentPreset)).toEqual([PRESET, PRESET]);
    seeded.db.close();
  });

  it('复用通道（idle）不重新拉起：不产生新的 startActivation spec', async () => {
    const seeded = await seedPresetRoom();
    setMember(seeded, seeded.boundRoleId, 'child-9', 'idle');
    const subagents = fakeSubagents();

    await dispatch(seeded, subagents);

    expect(subagents.prompts).toHaveLength(1); // 走 prompt 复用
    expect(subagents.prompts[0]!.request.childSessionId).toBe('child-9');
    expect(subagents.starts).toHaveLength(0); // 不重拉，preset 由既有子会话 header 保持（冷恢复归宿主）
    seeded.db.close();
  });
});

describe('单任务（task）成员：新子会话都带同一 preset，本轮内复用不重拉', () => {
  it('task + preset：首次拉起带 agentPreset；本轮内再派走 prompt 复用（不重拉）；本轮结束退场后新子会话仍带', async () => {
    const seeded = await seedPresetRoom();
    const subagents = fakeSubagents();

    const first = await dispatch(seeded, subagents, { role: 'Tasker', task: '第一个任务' });
    expect(first.member.childSessionId).toBe('child-1');
    expect(subagents.starts[0]!.agentPreset).toBe(PRESET);
    expect(subagents.prompts).toHaveLength(0);

    // 宿主 subagent/end(completed) → 单任务成员回 idle（会话保留到本轮结束）
    expect(applySubagentEnd(seeded.db, { id: 'child-1', stopReason: 'completed' }, 't-end')).toBe('updated');
    expect(memberRow(seeded, seeded.taskRoleId).member_status).toBe('idle');

    const second = await dispatch(seeded, subagents, { role: 'Tasker', task: '第二个任务' });
    expect(second.member.childSessionId).toBe('child-1'); // 本轮内复用同一子会话
    expect(subagents.starts).toHaveLength(1); // 不重拉 → preset 由既有子会话保持
    expect(subagents.prompts).toHaveLength(1);

    // 本轮结束（reset_team / 流水线结算）→ 行置 ended，下一轮派发拉起新子会话
    setMember(seeded, seeded.taskRoleId, 'child-1', 'ended');
    const third = await dispatch(seeded, subagents, { role: 'Tasker', task: '下一轮任务' });
    expect(third.member.childSessionId).toBe('child-2'); // 新会话
    expect(subagents.starts.map((spec) => spec.agentPreset)).toEqual([PRESET, PRESET]); // 装备稳定
    expect(subagents.prompts).toHaveLength(1);
    seeded.db.close();
  });

  it('@/mention 共用矩阵（deliverToMember 直测）：task + ended → 新子会话带 agentPreset', async () => {
    const seeded = await seedPresetRoom();
    setMember(seeded, seeded.taskRoleId, 'child-old', 'ended');
    const subagents = fakeSubagents();
    const room = loadDispatchRoom(seeded.db, 'room-preset')!;
    const member = room.members.find((entry) => entry.roleId === seeded.taskRoleId)!;

    await deliverToMember(
      seeded.db,
      { room, member, spawnTask: 't', promptText: '[群聊] Dev · Lead @你：t', parent: {}, signal: new AbortController().signal },
      { subagents, gen: makeIdGen(), requestId: () => 'req-route' },
    );

    expect(subagents.prompts).toHaveLength(0);
    expect(subagents.starts).toHaveLength(1);
    expect(subagents.starts[0]!.agentPreset).toBe(PRESET);
    seeded.db.close();
  });
});

describe('preset 校验失败 → 三段式 agent-preset', () => {
  it('agent-preset/not-found → summary 带角色名与 preset id，hint 给「继承 Lead」与 /presets，state 带当前绑定', async () => {
    const seeded = await seedPresetRoom();
    const subagents = fakeSubagents();
    subagents.failStartWith = remoteError('Unknown agent preset: cordis', 'agent-preset/not-found');
    subagents.failStartTimes = 99;

    const error = await expectDispatchError(
      dispatch(seeded, subagents),
      'agent-preset',
      `角色「Bound」绑定的 Agent preset「${PRESET}」不存在`, // summary
      '继承 Lead', // hint：可行动的降级路径
      'GET /teamagents/presets',
      `agentPreset=${PRESET}`, // state：当前绑定（照着实名改）
      'Bound（未激活）', // state：名册照旧（M24 / D80 中文标签）
    );
    // 三段式各自独立成立（不是只靠拼串碰巧包含）
    expect(error.summary).toContain(PRESET);
    expect(error.hint).toContain('继承 Lead');
    expect(error.state).toContain(`agentPreset=${PRESET}`);
    // 失败不落成员行、不发气泡/入群消息
    expect(memberRow(seeded, seeded.boundRoleId)).toMatchObject({ child_session_id: null, member_status: 'not_started', dispatch_count: 0 });
    seeded.db.close();
  });

  it('PRESET_UNAVAILABLE（宿主无 agentPresets 服务）→ 三段式 agent-preset', async () => {
    const seeded = await seedPresetRoom();
    const subagents = fakeSubagents();
    subagents.failStartWith = remoteError('selecting a child agent preset requires the agent-presets service', 'PRESET_UNAVAILABLE');
    subagents.failStartTimes = 99;

    const error = await expectDispatchError(
      dispatch(seeded, subagents),
      'agent-preset',
      'Agent preset 不可用', // summary（服务缺失）
      'agentPresets 服务',
      '继承 Lead', // hint
      `agentPreset=${PRESET}`, // state
    );
    expect(error.summary).toContain('Bound');
    expect(memberRow(seeded, seeded.boundRoleId).member_status).toBe('not_started');
    seeded.db.close();
  });

  it('agent-preset/invalid（preset 声明不可部署）→ 三段式 agent-preset', async () => {
    const seeded = await seedPresetRoom();
    const subagents = fakeSubagents();
    subagents.failStartWith = remoteError('agent preset "cordis" is broken: missing service', 'agent-preset/invalid');
    subagents.failStartTimes = 99;

    const error = await expectDispatchError(
      dispatch(seeded, subagents),
      'agent-preset',
      'Agent preset 不可用',
      'broken', // hint：GET /presets 的 broken 字段可查原因
      '继承 Lead',
      `agentPreset=${PRESET}`,
    );
    expect(error.hint).toContain('重启 DSH'); // preset 在 DSH 启动时装载
    seeded.db.close();
  });

  it('非 preset 错误仍走原映射（subagent-failed 带原始错误摘要）', async () => {
    const seeded = await seedPresetRoom();
    const subagents = fakeSubagents();
    subagents.failStartWith = remoteError('subagents service exploded', 'subagent/unavailable');
    subagents.failStartTimes = 99;

    await expectDispatchError(dispatch(seeded, subagents), 'subagent-failed', '拉起成员 Bound 失败', 'subagent/unavailable');
    seeded.db.close();
  });
});
