// 活性对账守门（M14 / D63，设计 §24.4 / §24.11）：reconcileRoom 的证据矩阵 + 流水线阶段
// 「只暂停不猜结论」 + deliverToMember / dispatchToMember / mention 各触发点的自动对账。
// M24 / D80：对账一律把卡住的 running 行置回 idle（resident 与 task 同口径）——对账不是用户
// 动作，不替用户做「本轮结束」的裁决；因此纠正后各通道都走 prompt 复用，而不是新开子会话。
// 纯逻辑直测：内存 node:sqlite + 真实迁移/房间/流水线数据层，subagents 给假件（不真拉 Agent）。
import { describe, expect, it } from 'vitest';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { createRole, createTeam, migrateSchema, type IdGen, type SqlWriter } from '../../plugins/teamagents/src/db.js';
import { enableRoom, loadDispatchRoom } from '../../plugins/teamagents/src/rooms.js';
import {
  createPipeline,
  getPipelineStatus,
  getRoomTask,
  updateRoomTask,
} from '../../plugins/teamagents/src/pipeline-tasks.js';
import {
  deliverToMember,
  dispatchToMember,
  DispatchError,
  type DispatchDeps,
  type MemberDeliveryDeps,
  type SubagentActivationLike,
  type SubagentPromptRequestLike,
  type SubagentStartSpec,
  type SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';
import { mentionInRoom, type MentionDeps } from '../../plugins/teamagents/src/mention.js';
import { reconcileRoom, type ReconcileDeps } from '../../plugins/teamagents/src/reconcile.js';

// ---- 内存库 / 假 subagents / 种子 ---------------------------------------------------

function openMemoryDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

function makeGen(): IdGen {
  let n = 0;
  let tick = 0;
  return {
    roleId: () => `role-t${(n += 1)}`,
    teamId: () => `team-t${(n += 1)}`,
    now: () => `2026-12-03T00:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

/** 宿主 listDescendants 的返回行（只造本插件会消费的三键；多余键应被忽略） */
type DescendantRow =
  | { kind: 'child'; id: string; activity: 'running' | 'inactive'; parentId?: string; depth?: number }
  | { kind: 'diagnostic'; id: string; reason: 'corrupt' | 'unsupported' | 'unavailable' };

interface FakeOptions {
  /** false = 不实现 listDescendants（旧宿主 / 测试假件）→ 对账 unavailable */
  withList?: boolean;
  descendants?: readonly DescendantRow[];
  listError?: unknown;
  /** true = 列举永久挂起（配合极短 timeoutMs 验证超时路径） */
  pendingList?: boolean;
  /** 列举进行中的副作用（模拟并发写库 / 调用方取消；在返回结果前调用） */
  onList?: () => void;
}

interface FakeSubagents extends SubagentsService {
  starts: SubagentStartSpec[];
  prompts: Array<{ request: SubagentPromptRequestLike; signal: AbortSignal | undefined }>;
  listCalls: Array<{ rootSessionId: string; signal: AbortSignal | undefined }>;
  /**
   * P0 回归闸门（修复轮 3）：listDescendants 是**对象方法**且只经 `this.state` 读状态——
   * 与宿主 Cordis service 一样依赖 `this`。若实现把方法解构出来裸调用，这里会 TypeError
   * （被对账吞成 unavailable），对应用例必红。
   */
  state: {
    descendants: readonly DescendantRow[];
    listError: unknown;
    pendingList: boolean;
    onList?: () => void;
  };
}

function fakeSubagents(options: FakeOptions = {}): FakeSubagents {
  let n = 0;
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    listCalls: [],
    state: {
      descendants: options.descendants ?? [],
      listError: options.listError,
      pendingList: options.pendingList === true,
      ...(options.onList === undefined ? {} : { onList: options.onList }),
    },
    async startActivation(spec: SubagentStartSpec): Promise<SubagentActivationLike> {
      fake.starts.push(spec);
      n += 1;
      return { childId: `child-new-${n}`, name: spec.name ?? `child-new-${n}` };
    },
    async prompt(request: SubagentPromptRequestLike, signal?: AbortSignal): Promise<{ messageId?: unknown }> {
      fake.prompts.push({ request, signal });
      return { messageId: `msg-${fake.prompts.length}` };
    },
  };
  if (options.withList !== false) {
    // 注意：function 而非 arrow——this 绑定 fake；node 只从 this.state 读（P0 闸门）。
    fake.listDescendants = async function (this: FakeSubagents, rootSessionId: string, signal?: AbortSignal): Promise<readonly unknown[]> {
      const state = this.state;
      this.listCalls.push({ rootSessionId, signal });
      if (state.listError !== undefined) throw state.listError;
      if (state.pendingList) return new Promise<never>(() => {});
      state.onList?.();
      return state.descendants;
    };
  }
  return fake;
}

interface Seeded {
  db: NodeSqliteDb;
  roomId: string;
  gen: IdGen;
  roles: { dev: string; architect: string; push: string };
}

const ROOM_ID = 'room-1';

/** Dev=单任务成员（task）/ Architect、Push=常驻成员（resident），按 role_id 顺序入册 */
async function seedRoom(options: { devLifecycle?: 'task' | 'resident' } = {}): Promise<Seeded> {
  const db = openMemoryDb();
  const gen = makeGen();
  const dev = createRole(db, { name: 'Dev', description: '写代码' }, gen);
  const architect = createRole(db, { name: 'Architect', description: '把关方案' }, gen);
  const push = createRole(db, { name: 'Push', description: '推送部署' }, gen);
  // 会话策略只能由预分组设置（M24 / D80：角色库已无 lifecycle）
  const team = createTeam(
    db,
    {
      name: '对账阵容',
      members: [
        { roleId: dev.id, lifecycle: options.devLifecycle ?? 'task' },
        { roleId: architect.id, lifecycle: 'resident' },
        { roleId: push.id, lifecycle: 'resident' },
      ],
    },
    gen,
  );
  await enableRoom(db, { sessionId: ROOM_ID, teamId: team.id }, { sessionCheck: async () => ({ exists: true, blank: true }), gen });
  return { db, roomId: ROOM_ID, gen, roles: { dev: dev.id, architect: architect.id, push: push.id } };
}

/** 直接摆成员行（模拟「曾拉起过、后来丢了 subagent/end 事件」的卡住态） */
function setMember(
  db: NodeSqliteDb,
  roomId: string,
  roleId: string,
  childSessionId: string | null,
  memberStatus: string,
  dispatchCount = 1,
): void {
  db.prepare(
    'UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = ?, dispatch_count = ?, joined_at = ? WHERE room_id = ? AND role_id = ?',
  ).run(
    childSessionId,
    childSessionId === null ? null : 'member-child',
    memberStatus,
    dispatchCount,
    childSessionId === null ? null : '2026-12-03T00:00:00.0001Z',
    roomId,
    roleId,
  );
}

function memberRow(
  db: NodeSqliteDb,
  roomId: string,
  roleId: string,
): { child_session_id: string | null; member_status: string; dispatch_count: number } {
  return db
    .prepare('SELECT child_session_id, member_status, dispatch_count FROM room_members WHERE room_id = ? AND role_id = ?')
    .get(roomId, roleId) as { child_session_id: string | null; member_status: string; dispatch_count: number };
}

function systemContents(db: NodeSqliteDb, roomId: string): string[] {
  return (
    db.prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq ASC").all(roomId) as Array<{
      content: string;
    }>
  ).map((row) => row.content);
}

/** 声明流水线并摆一条「阶段 running + stage_child」的 active 任务（模拟卡住的阶段） */
function seedRunningStage(db: NodeSqliteDb, roomId: string, gen: IdGen, stageChild: string): string {
  createPipeline(db, {
    roomId,
    definition: {
      stages: [
        { id: 'dev', role: 'Dev', kind: 'work' },
        { id: 'review', role: 'Architect', kind: 'gate', failTo: 'dev' },
      ],
      autoAdvance: true,
      maxAttempts: 3,
    },
    tasks: [{ title: '实现登录接口', detail: '验收口径' }],
    gen: { taskId: () => 'task-1', now: () => gen.now() },
  });
  const updated = updateRoomTask(db, {
    roomId,
    taskId: 'task-1',
    patch: { stageStatus: 'running', stageChild, attempts: 1 },
    now: gen.now(),
  });
  expect(updated).toBe(true);
  return 'task-1';
}

function depsOf(db: NodeSqliteDb, subagents: FakeSubagents): ReconcileDeps {
  return { openDb: () => db, gen: makeGen(), subagents };
}

// ---- 证据矩阵 -----------------------------------------------------------------------

describe('reconcileRoom：成员行按强证据收口（§24.4）', () => {
  it('resident / task running + child inactive → 都回 idle；各播报一条 system', async () => {
    const seeded = await seedRoom();
    const { db, roomId, roles } = seeded;
    setMember(db, roomId, roles.dev, 'child-dev', 'running');
    setMember(db, roomId, roles.architect, 'child-arch', 'running');
    const fake = fakeSubagents({
      descendants: [
        { kind: 'child', id: 'child-dev', activity: 'inactive' },
        { kind: 'child', id: 'child-arch', activity: 'inactive' },
        { kind: 'child', id: 'child-other', activity: 'running' },
      ],
    });

    const result = await reconcileRoom(depsOf(db, fake), roomId);

    expect(result).toEqual({
      status: 'ok',
      correctedMembers: 2,
      correctedStages: 0,
      correctedMemberNames: ['Dev', 'Architect'], // 名册顺序（role_id ASC）
      reason: '',
    });
    // M24 / D80：对账一律置 idle（resident 与 task 同口径）——对账不是用户动作，不能替用户
    // 做「本轮结束」的裁决，所以单任务成员也不在这里退场。
    expect(memberRow(db, roomId, roles.dev)).toMatchObject({ child_session_id: 'child-dev', member_status: 'idle' });
    expect(memberRow(db, roomId, roles.architect)).toMatchObject({ child_session_id: 'child-arch', member_status: 'idle' });
    // child 仍在但 activity=running 的成员不受影响（本用例里只有其它成员；Push 未激活）
    expect(memberRow(db, roomId, roles.push).member_status).toBe('not_started');
    // 播报文案逐字（含生命周期无分叉的统一说法）
    expect(systemContents(db, roomId)).toEqual([
      '群聊已开启，共 3 名成员',
      'Dev 已失联（对账纠正）：按结束处理',
      'Architect 已失联（对账纠正）：按结束处理',
    ]);
    // 一次列举、root=房间会话、带 AbortSignal（5s 超时通道）
    expect(fake.listCalls).toHaveLength(1);
    expect(fake.listCalls[0]!.rootSessionId).toBe(roomId);
    expect(fake.listCalls[0]!.signal).toBeInstanceOf(AbortSignal);

    // 幂等：再对账一次不再动作、不再播报
    const again = await reconcileRoom(depsOf(db, fake), roomId);
    expect(again).toEqual({ status: 'ok', correctedMembers: 0, correctedStages: 0, correctedMemberNames: [], reason: '' });
    expect(systemContents(db, roomId)).toHaveLength(3);
    expect(fake.listCalls).toHaveLength(2); // 每次触发 ≤1 次
    db.close();
  });

  it('child 不在列表（宿主明确省略缺失 Session）→ 不作证据、状态不动', async () => {
    const { db, roomId, roles } = await seedRoom();
    setMember(db, roomId, roles.dev, 'child-dev', 'running');
    const fake = fakeSubagents({ descendants: [] });

    const result = await reconcileRoom(depsOf(db, fake), roomId);

    expect(result).toMatchObject({ status: 'ok', correctedMembers: 0, correctedStages: 0 });
    expect(memberRow(db, roomId, roles.dev)).toMatchObject({ child_session_id: 'child-dev', member_status: 'running' });
    expect(systemContents(db, roomId)).toEqual(['群聊已开启，共 3 名成员']);
    db.close();
  });

  it('diagnostic 行、未知 activity 与坏 id 都不是活性证据（不猜、不崩）', async () => {
    const { db, roomId, roles } = await seedRoom();
    setMember(db, roomId, roles.dev, 'child-dev', 'running');
    const fake = fakeSubagents({
      descendants: [
        { kind: 'diagnostic', id: 'child-dev', reason: 'unavailable' },
        // 未知 activity：类型系统外（防旧/新宿主形态差异）按「不是证据」处理
        { kind: 'child', id: 'child-dev', activity: 'paused' } as unknown as DescendantRow,
        // M1 修复轮 2：kind=child 但 id 非字符串 / 空串 → 无法定位成员，同样不作证据
        { kind: 'child', id: 42, activity: 'inactive' } as unknown as DescendantRow,
        { kind: 'child', id: '', activity: 'inactive' } as unknown as DescendantRow,
      ],
    });

    const result = await reconcileRoom(depsOf(db, fake), roomId);

    expect(result.correctedMembers).toBe(0);
    expect(memberRow(db, roomId, roles.dev).member_status).toBe('running');
    db.close();
  });

  it('非 running 行不动作（idle 成员即使 child inactive 也不动）', async () => {
    const { db, roomId, roles } = await seedRoom();
    setMember(db, roomId, roles.architect, 'child-arch', 'idle');
    const fake = fakeSubagents({ descendants: [{ kind: 'child', id: 'child-arch', activity: 'inactive' }] });

    const result = await reconcileRoom(depsOf(db, fake), roomId);

    expect(result.correctedMembers).toBe(0);
    expect(memberRow(db, roomId, roles.architect).member_status).toBe('idle');
    expect(systemContents(db, roomId)).toHaveLength(1);
    db.close();
  });
});

describe('reconcileRoom：不可用一律零写入（§24.4）', () => {
  it('列举抛错 → unavailable + 零写入（成员行 / 消息 / 流水线闸门都不动）', async () => {
    const { db, roomId, gen, roles } = await seedRoom();
    setMember(db, roomId, roles.dev, 'child-dev', 'running');
    seedRunningStage(db, roomId, gen, 'child-pipe');
    const before = getRoomTask(db, roomId, 'task-1')!;
    const fake = fakeSubagents({ listError: Object.assign(new Error('catalog unreadable'), { code: 'SUBAGENT_CONTROL_PROJECTIONS_UNAVAILABLE' }) });

    const result = await reconcileRoom(depsOf(db, fake), roomId);

    expect(result.status).toBe('unavailable');
    expect(result.reason).toContain('列举子会话失败');
    expect(result.reason).toContain('catalog unreadable');
    expect(result.correctedMembers).toBe(0);
    expect(result.correctedStages).toBe(0);
    expect(memberRow(db, roomId, roles.dev).member_status).toBe('running');
    expect(getPipelineStatus(db, roomId)).toBe('running');
    expect(getRoomTask(db, roomId, 'task-1')).toEqual(before);
    expect(systemContents(db, roomId)).toEqual(['群聊已开启，共 3 名成员']);
    db.close();
  });

  it('服务缺失（假件未实现 listDescendants）→ unavailable + 零写入，不调用任何宿主方法', async () => {
    const { db, roomId, roles } = await seedRoom();
    setMember(db, roomId, roles.dev, 'child-dev', 'running');
    const fake = fakeSubagents({ withList: false });

    const result = await reconcileRoom(depsOf(db, fake), roomId);

    expect(result).toMatchObject({ status: 'unavailable', correctedMembers: 0, correctedStages: 0 });
    expect(result.reason).toContain('listDescendants');
    expect(memberRow(db, roomId, roles.dev).member_status).toBe('running');
    expect(systemContents(db, roomId)).toHaveLength(1);
    db.close();
  });

  it('列举超时（5s 口径可注入缩小）→ unavailable + 零写入', async () => {
    const { db, roomId, roles } = await seedRoom();
    setMember(db, roomId, roles.dev, 'child-dev', 'running');
    const fake = fakeSubagents({ pendingList: true });

    const result = await reconcileRoom(depsOf(db, fake), roomId, { timeoutMs: 5 });

    expect(result.status).toBe('unavailable');
    expect(result.reason).toContain('超时');
    expect(memberRow(db, roomId, roles.dev).member_status).toBe('running');
    expect(fake.listCalls).toHaveLength(1);
    expect(systemContents(db, roomId)).toHaveLength(1);
    db.close();
  });

  it('调用已取消 → unavailable 且根本不发起列举', async () => {
    const { db, roomId, roles } = await seedRoom();
    setMember(db, roomId, roles.dev, 'child-dev', 'running');
    const fake = fakeSubagents({ descendants: [{ kind: 'child', id: 'child-dev', activity: 'inactive' }] });
    const controller = new AbortController();
    controller.abort();

    const result = await reconcileRoom(depsOf(db, fake), roomId, { signal: controller.signal });

    expect(result).toMatchObject({ status: 'unavailable', correctedMembers: 0 });
    expect(result.reason).toContain('取消');
    expect(fake.listCalls).toHaveLength(0);
    expect(memberRow(db, roomId, roles.dev).member_status).toBe('running');
    db.close();
  });

  it('房间不存在 → RoomError(room-not-enabled)（与 dispatch 同口径）', async () => {
    const db = openMemoryDb();
    const fake = fakeSubagents({ descendants: [] });
    await expect(reconcileRoom(depsOf(db, fake), 'session-no-room')).rejects.toMatchObject({ code: 'room-not-enabled' });
    db.close();
  });
});

// ---- 流水线阶段对账 ----------------------------------------------------------------

describe('reconcileRoom：流水线阶段只暂停、不猜结论（§24.4 / D47）', () => {
  it('stage running + stage_child inactive → pipeline_status=paused + 播报；attempts/阶段字段/verdict 全不动', async () => {
    const { db, roomId, gen } = await seedRoom();
    seedRunningStage(db, roomId, gen, 'child-pipe');
    const fake = fakeSubagents({ descendants: [{ kind: 'child', id: 'child-pipe', activity: 'inactive' }] });

    const result = await reconcileRoom(depsOf(db, fake), roomId);

    expect(result).toMatchObject({ status: 'ok', correctedMembers: 0, correctedStages: 1 });
    expect(getPipelineStatus(db, roomId)).toBe('paused');
    // 「绝不猜 verdict」：台账保持结算前状态——active / running / 同一 stage_child / attempts 不变
    expect(getRoomTask(db, roomId, 'task-1')).toMatchObject({
      status: 'active',
      stage: 'dev',
      stageStatus: 'running',
      stageChild: 'child-pipe',
      attempts: 1,
      handoff: '',
      handoffPath: null,
      artifacts: [],
    });
    const messages = systemContents(db, roomId);
    expect(messages).toContain('dev 阶段的子会话已不在运行（对账纠正），流水线已暂停');
    // 没有任何「通过/失败」判定被写出来
    expect(messages.join('\n')).not.toContain('PIPELINE_VERDICT');
    expect(messages.join('\n')).not.toContain('阶段通过');

    // 幂等：闸门已 paused 时不再重复播报/计数（阶段台账等人工 retry/skip）
    const again = await reconcileRoom(depsOf(db, fake), roomId);
    expect(again).toMatchObject({ status: 'ok', correctedStages: 0 });
    expect(systemContents(db, roomId).filter((content) => content.includes('对账纠正'))).toHaveLength(1);
    db.close();
  });

  it('活动性仍是 running / 不在列表的 stage child → 不暂停', async () => {
    const { db, roomId, gen } = await seedRoom();
    seedRunningStage(db, roomId, gen, 'child-pipe');

    const running = fakeSubagents({ descendants: [{ kind: 'child', id: 'child-pipe', activity: 'running' }] });
    expect(await reconcileRoom(depsOf(db, running), roomId)).toMatchObject({ correctedStages: 0 });
    expect(getPipelineStatus(db, roomId)).toBe('running');

    const missing = fakeSubagents({ descendants: [] });
    expect(await reconcileRoom(depsOf(db, missing), roomId)).toMatchObject({ correctedStages: 0 });
    expect(getPipelineStatus(db, roomId)).toBe('running');
    db.close();
  });

  it('成员与阶段同一次对账各自纠正（同一事务；一次列举）', async () => {
    const { db, roomId, gen, roles } = await seedRoom();
    setMember(db, roomId, roles.dev, 'child-dev', 'running');
    seedRunningStage(db, roomId, gen, 'child-pipe');
    const fake = fakeSubagents({
      descendants: [
        { kind: 'child', id: 'child-dev', activity: 'inactive' },
        { kind: 'child', id: 'child-pipe', activity: 'inactive' },
      ],
    });

    const result = await reconcileRoom(depsOf(db, fake), roomId);

    expect(result).toMatchObject({ status: 'ok', correctedMembers: 1, correctedStages: 1 });
    expect(memberRow(db, roomId, roles.dev).member_status).toBe('idle'); // M24 / D80：对账一律回 idle
    expect(getPipelineStatus(db, roomId)).toBe('paused');
    expect(fake.listCalls).toHaveLength(1);
    expect(systemContents(db, roomId)).toEqual([
      '群聊已开启，共 3 名成员',
      'Dev 已失联（对账纠正）：按结束处理',
      'dev 阶段的子会话已不在运行（对账纠正），流水线已暂停',
    ]);
    db.close();
  });
});

// ---- 自动对账（deliverToMember 复用判定前，§24.4 触发点①） --------------------------

interface DeliveryHarness {
  db: NodeSqliteDb;
  roomId: string;
  room: NonNullable<ReturnType<typeof loadDispatchRoom>>;
  deps: MemberDeliveryDeps;
}

function deliveryHarness(seeded: Seeded, fake: FakeSubagents): DeliveryHarness {
  const room = loadDispatchRoom(seeded.db, seeded.roomId)!;
  return {
    db: seeded.db,
    roomId: seeded.roomId,
    room,
    deps: { subagents: fake, gen: makeGen(), requestId: () => 'req-1' },
  };
}

function deliver(h: DeliveryHarness, task: string) {
  const room = loadDispatchRoom(h.db, h.roomId)!;
  const member = room.members.find((entry) => entry.name === 'Dev') ?? room.members[0]!;
  return deliverToMember(
    h.db,
    {
      room,
      member,
      spawnTask: task,
      promptText: `[群聊] Lead @你：${task}`,
      parent: { id: h.roomId },
      signal: new AbortController().signal,
    },
    h.deps,
  );
}

describe('deliverToMember：复用判定前自动对账（§24.4 触发点①）', () => {
  it('单任务成员卡 running + child inactive → 对账回 idle 后走 prompt 复用（同一子会话，不新开）', async () => {
    const seeded = await seedRoom(); // Dev = task
    setMember(seeded.db, seeded.roomId, seeded.roles.dev, 'child-dev', 'running', 2);
    const fake = fakeSubagents({ descendants: [{ kind: 'child', id: 'child-dev', activity: 'inactive' }] });
    const h = deliveryHarness(seeded, fake);

    const receipt = await deliver(h, '本轮的下一个任务');

    expect(fake.listCalls).toHaveLength(1); // 只有对账这一次（复用路径不做撞名域预置）
    expect(receipt.mode).toBe('prompt'); // M24 / D80：task 本轮内复用同一会话
    expect(receipt.childSessionId).toBe('child-dev');
    expect(fake.prompts).toHaveLength(1);
    expect(fake.starts).toHaveLength(0);
    expect(memberRow(h.db, h.roomId, seeded.roles.dev)).toMatchObject({
      child_session_id: 'child-dev',
      member_status: 'running',
      dispatch_count: 3,
    });
    expect(systemContents(h.db, h.roomId)).toEqual([
      '群聊已开启，共 3 名成员',
      'Dev 已失联（对账纠正）：按结束处理',
    ]);
    h.db.close();
  });

  it('常驻成员卡 running + child inactive → 对账回 idle 后走复用（prompt 同一子会话）', async () => {
    const seeded = await seedRoom();
    setMember(seeded.db, seeded.roomId, seeded.roles.architect, 'child-arch', 'running', 2);
    const fake = fakeSubagents({ descendants: [{ kind: 'child', id: 'child-arch', activity: 'inactive' }] });
    const h = deliveryHarness(seeded, fake);

    const room = loadDispatchRoom(h.db, h.roomId)!;
    const member = room.members.find((entry) => entry.name === 'Architect')!;
    const receipt = await deliverToMember(
      h.db,
      {
        room,
        member,
        spawnTask: '继续评审',
        promptText: '[群聊] Lead @你：继续评审',
        parent: { id: h.roomId },
        signal: new AbortController().signal,
      },
      h.deps,
    );

    expect(fake.listCalls).toHaveLength(1);
    expect(receipt.mode).toBe('prompt');
    expect(receipt.childSessionId).toBe('child-arch');
    expect(fake.starts).toHaveLength(0);
    // 纠正播报在前，随后复用把行重新置 running（同一子会话续投）
    expect(systemContents(h.db, h.roomId)).toEqual(['群聊已开启，共 3 名成员', 'Architect 已失联（对账纠正）：按结束处理']);
    expect(memberRow(h.db, h.roomId, seeded.roles.architect)).toMatchObject({ member_status: 'running', dispatch_count: 3 });
    h.db.close();
  });

  it('对账不可用（服务缺失）→ 沿用旧矩阵：running 常驻成员照旧 queue 复用、零纠正播报', async () => {
    const seeded = await seedRoom();
    setMember(seeded.db, seeded.roomId, seeded.roles.architect, 'child-arch', 'running', 2);
    const fake = fakeSubagents({ withList: false });
    const h = deliveryHarness(seeded, fake);

    const room = loadDispatchRoom(h.db, h.roomId)!;
    const member = room.members.find((entry) => entry.name === 'Architect')!;
    const receipt = await deliverToMember(
      h.db,
      {
        room,
        member,
        spawnTask: '继续评审',
        promptText: '[群聊] Lead @你：继续评审',
        parent: { id: h.roomId },
        signal: new AbortController().signal,
      },
      h.deps,
    );

    expect(receipt.mode).toBe('prompt'); // v1.7.0 行为一字不变
    expect(receipt.childSessionId).toBe('child-arch');
    expect(fake.starts).toHaveLength(0);
    expect(systemContents(h.db, h.roomId)).toEqual(['群聊已开启，共 3 名成员']);
    h.db.close();
  });

  it('列举抛错 → 对账降级不阻断投递（旧矩阵继续，绝不让对账失败变成投递失败）', async () => {
    const seeded = await seedRoom();
    setMember(seeded.db, seeded.roomId, seeded.roles.architect, 'child-arch', 'running', 2);
    const fake = fakeSubagents({ listError: new Error('catalog boom') });
    const h = deliveryHarness(seeded, fake);

    const room = loadDispatchRoom(h.db, h.roomId)!;
    const member = room.members.find((entry) => entry.name === 'Architect')!;
    const receipt = await deliverToMember(
      h.db,
      { room, member, spawnTask: 't', promptText: '[群聊] t', parent: { id: h.roomId }, signal: new AbortController().signal },
      h.deps,
    );

    expect(receipt.mode).toBe('prompt');
    expect(fake.listCalls).toHaveLength(1);
    expect(systemContents(h.db, h.roomId)).toHaveLength(1);
    h.db.close();
  });

  it('目标行不是 running → 不触发任何列举（成本纪律：只在卡 running 时对账）', async () => {
    const seeded = await seedRoom();
    setMember(seeded.db, seeded.roomId, seeded.roles.architect, 'child-arch', 'idle', 2);
    const fake = fakeSubagents({ descendants: [{ kind: 'child', id: 'child-arch', activity: 'inactive' }] });
    const h = deliveryHarness(seeded, fake);

    const room = loadDispatchRoom(h.db, h.roomId)!;
    const member = room.members.find((entry) => entry.name === 'Architect')!;
    const receipt = await deliverToMember(
      h.db,
      { room, member, spawnTask: 't', promptText: '[群聊] t', parent: { id: h.roomId }, signal: new AbortController().signal },
      h.deps,
    );

    expect(receipt.mode).toBe('prompt');
    expect(fake.listCalls).toHaveLength(0);
    h.db.close();
  });
});

// ---- 修复轮 1：dispatch 拦截前对账（F1）+ 播报 meta（F2） --------------------------

function dispatchDepsOf(fake: FakeSubagents): DispatchDeps {
  return { subagents: fake, gen: makeGen(), requestId: () => 'req-1' };
}

/** DispatchError 断言：code 必中，三段式拼串包含给定关键词 */
async function expectDispatchError(promise: Promise<unknown>, code: string, ...phrases: string[]): Promise<DispatchError> {
  const settled = await promise.then(
    () => undefined,
    (e: unknown) => e as Error,
  );
  if (settled === undefined) throw new Error('应当抛错');
  expect(settled).toBeInstanceOf(DispatchError);
  const dispatchError = settled as DispatchError;
  expect(dispatchError.code).toBe(code);
  const triple = `${dispatchError.summary}${dispatchError.hint}${dispatchError.state}`;
  for (const phrase of phrases) expect(triple).toContain(phrase);
  return dispatchError;
}

describe('dispatchToMember：running 拦截前先对账（F1；§24.4 触发点②扩展）', () => {
  it('stale running（child inactive）→ task 成员对账回 idle 后继续派发：复用同一子会话、不再报 member-running', async () => {
    const seeded = await seedRoom(); // Dev = task
    setMember(seeded.db, seeded.roomId, seeded.roles.dev, 'child-dev', 'running', 1);
    const fake = fakeSubagents({ descendants: [{ kind: 'child', id: 'child-dev', activity: 'inactive' }] });

    const result = await dispatchToMember(
      seeded.db,
      { sessionId: seeded.roomId, role: 'Dev', task: '再派一次', parent: { id: seeded.roomId } },
      dispatchDepsOf(fake),
    );

    expect(fake.listCalls).toHaveLength(1); // 只有对账这一次（复用路径不做撞名域预置）
    expect(fake.starts).toHaveLength(0); // 行已回 idle → 走复用
    expect(fake.prompts).toHaveLength(1);
    expect(fake.prompts[0]!.request.childSessionId).toBe('child-dev');
    expect(result.member.childSessionId).toBe('child-dev');
    expect(memberRow(seeded.db, seeded.roomId, seeded.roles.dev)).toMatchObject({
      child_session_id: 'child-dev',
      member_status: 'running',
      dispatch_count: 2,
    });
    // 纠正播报在，派发正常完成（对账没有吞掉正常派发）
    expect(systemContents(seeded.db, seeded.roomId)).toContain('Dev 已失联（对账纠正）：按结束处理');
    expect(systemContents(seeded.db, seeded.roomId)).not.toContain('Dev 已入群'); // 复用不落入群
    seeded.db.close();
  });

  it('stale running（child inactive）→ resident 成员对账回 idle 后继续派发：复用同一子会话', async () => {
    const seeded = await seedRoom();
    setMember(seeded.db, seeded.roomId, seeded.roles.architect, 'child-arch', 'running', 1);
    const fake = fakeSubagents({ descendants: [{ kind: 'child', id: 'child-arch', activity: 'inactive' }] });

    const result = await dispatchToMember(
      seeded.db,
      { sessionId: seeded.roomId, role: 'Architect', task: '继续评审', parent: { id: seeded.roomId } },
      dispatchDepsOf(fake),
    );

    expect(fake.listCalls).toHaveLength(1);
    expect(fake.starts).toHaveLength(0);
    expect(fake.prompts).toHaveLength(1);
    expect(result.member.childSessionId).toBe('child-arch');
    expect(systemContents(seeded.db, seeded.roomId)).toContain('Architect 已失联（对账纠正）：按结束处理');
    seeded.db.close();
  });

  it('真 running（activity=running）→ 仍抛 member-running 三段式（单任务成员文案专表「本轮任务」）', async () => {
    const seeded = await seedRoom();
    setMember(seeded.db, seeded.roomId, seeded.roles.dev, 'child-dev', 'running', 1);
    const fake = fakeSubagents({ descendants: [{ kind: 'child', id: 'child-dev', activity: 'running' }] });

    const error = await expectDispatchError(
      dispatchToMember(
        seeded.db,
        { sessionId: seeded.roomId, role: 'Dev', task: 't', parent: { id: seeded.roomId } },
        dispatchDepsOf(fake),
      ),
      'member-running',
      // M24 / D80 单任务成员文案：等这一轮结束，不等退场
      '成员 Dev 正在执行本轮任务',
      '等它这一轮结束（完成通知会发到群里）后再派；它的会话在本轮内保持不变，不等它退场——退场只发生在本轮任务结束时。',
    );
    expect(error.summary).toBe('成员 Dev 正在执行本轮任务');
    expect(error.state).toContain('Dev（工作中）');
    expect(fake.starts).toHaveLength(0);
    expect(fake.prompts).toHaveLength(0);
    expect(fake.listCalls).toHaveLength(1);
    seeded.db.close();
  });

  it('对账不可用（服务缺失）→ 仍抛 member-running（v1.7.0 行为一致），零列举零投递', async () => {
    const seeded = await seedRoom();
    setMember(seeded.db, seeded.roomId, seeded.roles.architect, 'child-arch', 'running', 1);
    const fake = fakeSubagents({ withList: false });

    const error = await expectDispatchError(
      dispatchToMember(
        seeded.db,
        { sessionId: seeded.roomId, role: 'Architect', task: 't', parent: { id: seeded.roomId } },
        dispatchDepsOf(fake),
      ),
      'member-running',
      '成员 Architect 当前正在执行任务',
    );
    expect(error.hint).toBe('等待它的完成通知（任务结束后状态回空闲并在群里提示）或稍后重试；期间可先派发其他成员或自己推进。');
    expect(fake.listCalls).toHaveLength(0);
    expect(fake.starts).toHaveLength(0);
    seeded.db.close();
  });

  it('child 不在列举结果（弱证据）→ 仍按 running 拒绝', async () => {
    const seeded = await seedRoom();
    setMember(seeded.db, seeded.roomId, seeded.roles.dev, 'child-dev', 'running', 1);
    const fake = fakeSubagents({ descendants: [] });

    await expectDispatchError(
      dispatchToMember(
        seeded.db,
        { sessionId: seeded.roomId, role: 'Dev', task: 't', parent: { id: seeded.roomId } },
        dispatchDepsOf(fake),
      ),
      'member-running',
      '成员 Dev 正在执行本轮任务',
    );
    expect(fake.listCalls).toHaveLength(1);
    seeded.db.close();
  });

  it('成员 mention 链沿用同一自动对账：@ 卡住的 task 成员 → 纠正回 idle 后复用同一子会话', async () => {
    const seeded = await seedRoom();
    setMember(seeded.db, seeded.roomId, seeded.roles.architect, 'child-arch', 'running', 1); // 调用者
    setMember(seeded.db, seeded.roomId, seeded.roles.dev, 'child-dev', 'running', 1); // 目标（卡住）
    const fake = fakeSubagents({
      descendants: [
        { kind: 'child', id: 'child-arch', activity: 'running' },
        { kind: 'child', id: 'child-dev', activity: 'inactive' },
      ],
    });
    const deps: MentionDeps = {
      delivery: { subagents: fake, gen: makeGen(), requestId: () => 'req-1' },
      leadAgentOf: () => ({ id: seeded.roomId }),
    };

    const result = await mentionInRoom(
      seeded.db,
      { callerSessionId: 'child-arch', caller: { id: 'child-arch' }, role: 'Dev', content: '接手下一步' },
      deps,
    );

    expect(result).toMatchObject({ ok: true, target: { name: 'Dev', kind: 'member' }, memberStatus: 'running' });
    expect(fake.listCalls).toHaveLength(1); // 只有对账这一次（复用路径不做撞名域预置）
    expect(fake.prompts).toHaveLength(1); // M24 / D80：回 idle → 本轮内复用同一会话
    expect(fake.prompts[0]!.request.childSessionId).toBe('child-dev');
    expect(fake.starts).toHaveLength(0);
    expect(memberRow(seeded.db, seeded.roomId, seeded.roles.dev).child_session_id).toBe('child-dev');
    expect(systemContents(seeded.db, seeded.roomId)).toContain('Dev 已失联（对账纠正）：按结束处理');
    seeded.db.close();
  });
});

describe('对账播报的 meta（F2：流水线暂停带徽标，成员失联不带）', () => {
  it('成员失联播报 meta=null；阶段暂停播报 meta.pipeline 形状与 M12 播报一致', async () => {
    const { db, roomId, gen, roles } = await seedRoom();
    setMember(db, roomId, roles.dev, 'child-dev', 'running');
    seedRunningStage(db, roomId, gen, 'child-pipe');
    const fake = fakeSubagents({
      descendants: [
        { kind: 'child', id: 'child-dev', activity: 'inactive' },
        { kind: 'child', id: 'child-pipe', activity: 'inactive' },
      ],
    });

    await reconcileRoom(depsOf(db, fake), roomId);

    const rows = db
      .prepare('SELECT content, meta FROM room_messages WHERE room_id = ? ORDER BY seq ASC')
      .all(roomId) as Array<{ content: string; meta: string | null }>;
    const lost = rows.find((row) => row.content.includes('已失联'));
    expect(lost).toBeDefined();
    expect(lost!.meta).toBeNull(); // 成员播报不属于流水线，不带徽标
    const stage = rows.find((row) => row.content.includes('子会话已不在运行'));
    expect(stage).toBeDefined();
    expect(JSON.parse(stage!.meta!)).toEqual({
      pipeline: { taskId: 'task-1', seq: 1, stage: 'dev', round: 1 },
    });
    db.close();
  });
});

// ---- 修复轮 2（审查 Minor M1/M3 + 测试补强） ---------------------------------------

/**
 * 在「写流水线闸门」这一步注入失败的 SqlWriter（模拟事务中途炸）：
 * 只拦 `UPDATE rooms SET pipeline_status`，其余读写与事务（BEGIN/SAVEPOINT/ROLLBACK）原样委托。
 */
function writerFailingPipelineStatus(db: NodeSqliteDb): SqlWriter {
  return {
    prepare(sql: string) {
      if (sql.includes('UPDATE rooms SET pipeline_status')) throw new Error('stage write boom');
      return db.prepare(sql);
    },
    exec: (sql: string) => db.exec(sql),
    userVersion: () => db.userVersion(),
    setUserVersion: (version: number) => db.setUserVersion(version),
    transaction: <T,>(fn: () => T) => db.transaction(fn),
  };
}

describe('reconcileRoom：修复轮 2（M3 取消复检 / 反竞态 / 并发幂等 / 事务回滚）', () => {
  it('M3：列举在 abort 同一 tick 内成功返回 → 复检命中，unavailable 零写入', async () => {
    const { db, roomId, roles } = await seedRoom();
    setMember(db, roomId, roles.dev, 'child-dev', 'running');
    const controller = new AbortController();
    const fake = fakeSubagents({
      descendants: [{ kind: 'child', id: 'child-dev', activity: 'inactive' }],
      // 列举进行中调用方取消，但列举本身仍「成功」返回 → 只在 race 之后复检才拦得住
      onList: () => controller.abort(),
    });

    const result = await reconcileRoom(depsOf(db, fake), roomId, { signal: controller.signal });

    expect(result).toMatchObject({ status: 'unavailable', correctedMembers: 0, correctedStages: 0 });
    expect(result.reason).toContain('取消');
    expect(fake.listCalls).toHaveLength(1);
    expect(memberRow(db, roomId, roles.dev).member_status).toBe('running');
    expect(systemContents(db, roomId)).toEqual(['群聊已开启，共 3 名成员']);
    db.close();
  });

  it('反竞态主性质：快照 child 已被并发重拉替换 → 旧 child 的纠正不得覆盖新行', async () => {
    const { db, roomId, roles } = await seedRoom();
    setMember(db, roomId, roles.dev, 'child-old', 'running', 1);
    const fake = fakeSubagents({
      descendants: [{ kind: 'child', id: 'child-old', activity: 'inactive' }],
      // 列举进行中另一路把成员重拉成新子会话（等价 recordDispatchSpawn 的那几列）
      onList: () => {
        db.prepare(
          "UPDATE room_members SET child_session_id = 'child-new', child_name = 'member-child', member_status = 'running', dispatch_count = 2 WHERE room_id = ? AND role_id = ?",
        ).run(roomId, roles.dev);
      },
    });

    const result = await reconcileRoom(depsOf(db, fake), roomId);

    expect(result.correctedMembers).toBe(0); // child + running 守卫命中 → 不纠正
    expect(result.correctedMemberNames).toEqual([]);
    expect(memberRow(db, roomId, roles.dev)).toMatchObject({
      child_session_id: 'child-new',
      member_status: 'running',
      dispatch_count: 2,
    });
    expect(systemContents(db, roomId)).toEqual(['群聊已开启，共 3 名成员']); // 零播报
    db.close();
  });

  it('同一房间两次并发对账 → 只播报一次、只计数一次（守卫幂等）', async () => {
    const { db, roomId, roles } = await seedRoom();
    setMember(db, roomId, roles.dev, 'child-dev', 'running');
    const fake = fakeSubagents({ descendants: [{ kind: 'child', id: 'child-dev', activity: 'inactive' }] });

    const [first, second] = await Promise.all([
      reconcileRoom(depsOf(db, fake), roomId),
      reconcileRoom(depsOf(db, fake), roomId),
    ]);

    expect(first.correctedMembers + second.correctedMembers).toBe(1);
    expect([first, second].filter((result) => result.correctedMembers === 1)).toHaveLength(1);
    expect(systemContents(db, roomId).filter((content) => content.includes('已失联'))).toHaveLength(1);
    expect(fake.listCalls).toHaveLength(2); // 每次触发 ≤1 次
    db.close();
  });

  it('事务中途失败 → 整体回滚：成员行与播报都不落库（错误外抛给调用方）', async () => {
    const { db, roomId, gen, roles } = await seedRoom();
    setMember(db, roomId, roles.dev, 'child-dev', 'running');
    seedRunningStage(db, roomId, gen, 'child-pipe');
    const baseline = getRoomTask(db, roomId, 'task-1');
    const fake = fakeSubagents({
      descendants: [
        { kind: 'child', id: 'child-dev', activity: 'inactive' },
        { kind: 'child', id: 'child-pipe', activity: 'inactive' },
      ],
    });
    const deps: ReconcileDeps = {
      openDb: () => writerFailingPipelineStatus(db),
      gen: makeGen(),
      subagents: fake,
    };

    await expect(reconcileRoom(deps, roomId)).rejects.toThrow('stage write boom');

    // 成员写在前、阶段写在后：阶段抛错 → 整个事务回滚，成员行/播报/闸门全部保持原样
    expect(memberRow(db, roomId, roles.dev).member_status).toBe('running');
    expect(systemContents(db, roomId)).toEqual(['群聊已开启，共 3 名成员']);
    expect(getPipelineStatus(db, roomId)).toBe('running');
    expect(getRoomTask(db, roomId, 'task-1')).toEqual(baseline);
    db.close();
  });
});

