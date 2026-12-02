// 开发流水线结算收口守门（M12 / T2，设计 §22.4 / §22.5 / §22.6）：
// - settlement 守卫：stage_child 不匹配忽略、重复 end 幂等、终态冻结、无关 ad-hoc child 互不干扰
// - 档案归档（<scratch>/pipeline/<taskId>/<dispatch_no>-<round>-<stage>.md）+ handoff ≤40 行预算 +
//   scratch 缺失降级（只存摘要 + 播报警告，不阻塞）
// - sticky 的 completed/error/aborted 语义（D57：aborted 后粘滞会话失效，retry 开新会话）
// - paused / manual 模式台账保真（结算照常推进、只是不派发）
// - kickAll 跨房间容量释放、监听器纪律（绝不抛错）
// 纯逻辑直测：内存 node:sqlite + 假 subagents + 临时目录（档案落盘）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createRole, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
import { enableRoom, type RoomEnableDeps } from '../../plugins/teamagents/src/rooms.js';
import { applySubagentEnd } from '../../plugins/teamagents/src/member-status.js';
import {
  createPipeline,
  finishRoomTask,
  getRoomTask,
  listRoomTasks,
  loadPipeline,
  setPipelineStatus,
} from '../../plugins/teamagents/src/pipeline-tasks.js';
import type { PipelineDefinition, PipelineStage } from '../../plugins/teamagents/src/validation.js';
import {
  dispatchStage,
  pipelineKick,
  pipelineKickAll,
  pipelineOnSettlement,
  resetStageToPending,
  type PipelineDeps,
} from '../../plugins/teamagents/src/pipeline.js';
import type {
  SubagentActivationLike,
  SubagentPromptRequestLike,
  SubagentStartSpec,
  SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';

// ---- 内存库 / 假 subagents / 临时目录 ----------------------------------------------

const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tempScratch(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-pipeline-'));
  tempDirs.push(dir);
  return dir;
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
    now: () => `2026-12-03T00:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

const ALWAYS: RoomEnableDeps = {
  sessionCheck: async () => ({ exists: true, blank: true }),
  gen: makeIdGen(),
};

interface FakeSubagents extends SubagentsService {
  starts: SubagentStartSpec[];
  prompts: SubagentPromptRequestLike[];
}

function fakeSubagents(): FakeSubagents {
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    async startActivation(spec: SubagentStartSpec): Promise<SubagentActivationLike> {
      fake.starts.push(spec);
      return { childId: `child-${fake.starts.length}`, name: spec.name ?? `child-${fake.starts.length}` };
    },
    async prompt(request: SubagentPromptRequestLike) {
      fake.prompts.push(request);
      return { messageId: `msg-p-${fake.prompts.length}` };
    },
  };
  return fake;
}

const ROOM_ID = 'room-1';

interface Seeded {
  db: NodeSqliteDb;
  roomId: string;
  gen: IdGen;
  tasks: ReturnType<typeof listRoomTasks>;
  scratchDir: string | null;
}

interface SeedOptions {
  roomId?: string;
  stages?: PipelineStage[];
  autoAdvance?: boolean;
  maxAttempts?: number;
  taskCount?: number;
  scratchDir?: string | null;
  roles?: Array<{ name: string; lifecycle: 'task' | 'resident' }>;
}

function defaultDefinition(options: SeedOptions = {}): PipelineDefinition {
  return {
    stages: options.stages ?? [
      { id: 'dev', role: 'Dev', kind: 'work' },
      { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
      { id: 'push', role: 'Push', kind: 'work' },
    ],
    autoAdvance: options.autoAdvance ?? true,
    maxAttempts: options.maxAttempts ?? 3,
  };
}

async function seed(options: SeedOptions = {}): Promise<Seeded> {
  const db = openMemoryDb();
  const gen = makeIdGen();
  const roomId = options.roomId ?? ROOM_ID;
  const roleSpecs = options.roles ?? [
    { name: 'Dev', lifecycle: 'task' as const },
    { name: 'Reviewer', lifecycle: 'task' as const },
    { name: 'Push', lifecycle: 'resident' as const },
  ];
  const roles = roleSpecs.map((spec) =>
    createRole(db, { name: spec.name, description: `${spec.name} 角色`, lifecycle: spec.lifecycle }, gen),
  );
  const scratchDir = options.scratchDir ?? null;
  await enableRoom(db, { sessionId: roomId, roleIds: roles.map((role) => role.id), scratchDir }, ALWAYS);
  let taskSeq = 0;
  createPipeline(db, {
    roomId,
    definition: defaultDefinition(options),
    tasks: Array.from({ length: options.taskCount ?? 1 }, (_item, index) => ({
      title: `任务${index + 1}`,
      detail: `详情${index + 1}`,
    })),
    gen: { taskId: () => `task-${roomId}-${(taskSeq += 1)}`, now: () => gen.now() },
  });
  return { db, roomId, gen, tasks: listRoomTasks(db, roomId), scratchDir };
}

function depsOf(db: NodeSqliteDb, subagents: FakeSubagents, roomIds: readonly string[] = [ROOM_ID]): PipelineDeps {
  let request = 0;
  return {
    openDb: () => db,
    gen: makeIdGen(),
    subagents,
    requestId: () => `req-${(request += 1)}`,
    leadAgentOf: (roomId: string) => (roomIds.includes(roomId) ? { id: roomId } : undefined),
  };
}

async function settle(
  db: NodeSqliteDb,
  deps: PipelineDeps,
  childSessionId: string,
  stopReason: string,
  lastAssistantMessage?: string,
) {
  applySubagentEnd(db, { id: childSessionId, stopReason }, deps.gen.now());
  return pipelineOnSettlement(
    db,
    { id: childSessionId, stopReason, ...(lastAssistantMessage === undefined ? {} : { lastAssistantMessage }) },
    deps,
  );
}

interface TaskRow {
  stage: string;
  stageStatus: string;
  stageChild: string | null;
  attempts: number;
  dispatchNo: number;
  status: string;
  handoff: string;
  handoffPath: string | null;
  artifacts: string[];
}

function taskRow(db: NodeSqliteDb, roomId: string, taskId: string): TaskRow {
  const task = getRoomTask(db, roomId, taskId);
  if (task === undefined) throw new Error(`任务 ${taskId} 不存在`);
  return {
    stage: task.stage,
    stageStatus: task.stageStatus,
    stageChild: task.stageChild,
    attempts: task.attempts,
    dispatchNo: task.dispatchNo,
    status: task.status,
    handoff: task.handoff,
    handoffPath: task.handoffPath,
    artifacts: task.artifacts,
  };
}

interface MessageRow {
  seq: number;
  kind: string;
  content: string;
  meta: string | null;
}

function messages(db: NodeSqliteDb, roomId: string): MessageRow[] {
  return db
    .prepare('SELECT seq, kind, content, meta FROM room_messages WHERE room_id = ? ORDER BY seq ASC')
    .all(roomId) as MessageRow[];
}

function systems(db: NodeSqliteDb, roomId: string): MessageRow[] {
  return messages(db, roomId).filter((message) => message.kind === 'system');
}

/** 派发 active 任务首阶段并返回 childId */
async function dispatchFirst(seeded: Seeded, deps: PipelineDeps): Promise<{ taskId: string; child: string }> {
  const taskId = seeded.tasks[0]!.taskId;
  const result = await dispatchStage({ roomId: seeded.roomId, taskId }, deps);
  expect(result.reason).toBe('dispatched');
  return { taskId, child: taskRow(seeded.db, seeded.roomId, taskId).stageChild! };
}

// ---- 档案归档与 handoff 预算（设计 §22.4） -----------------------------------------

describe('档案归档', () => {
  it('结算时全文落 <scratch>/pipeline/<taskId>/<dispatch_no>-<round>-<stage>.md，台账只存 ≤40 行摘要', async () => {
    const scratch = tempScratch();
    const seeded = await seed({ scratchDir: scratch });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { taskId, child } = await dispatchFirst(seeded, deps);

    const content = ['dev 阶段完成。', '改动清单：', '- src/login.cs:12 新增', '产物路径：', 'D:\\repo\\src\\login.cs'].join('\n');
    const settled = await settle(seeded.db, deps, child, 'completed', content);
    expect(settled.outcome).toBe('passed');

    const row = taskRow(seeded.db, seeded.roomId, taskId);
    const expectedFile = path.join(scratch, 'pipeline', taskId, '1-1-dev.md');
    expect(row.handoffPath).toBe(expectedFile);
    expect(row.handoff).toContain('dev 阶段完成。');
    expect(row.handoff).toContain('D:\\repo\\src\\login.cs');
    expect(fs.existsSync(expectedFile)).toBe(true);
    const archived = fs.readFileSync(expectedFile, 'utf8');
    expect(archived).toContain('# 流水线阶段结算档案');
    expect(archived).toContain('- 任务：#1「任务1」');
    expect(archived).toContain('- 阶段：dev');
    expect(archived).toContain('- 轮次：1');
    expect(archived).toContain('- 派发序号：1');
    expect(archived).toContain(content);
    expect(archived).toContain('- 产物：');
    expect(archived).toContain('  - D:\\repo\\src\\login.cs');
  });

  it('超长回复：handoff 截断到 40 行并标注全文档案路径（档案仍保留全文）', async () => {
    const scratch = tempScratch();
    const seeded = await seed({ scratchDir: scratch });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { taskId, child } = await dispatchFirst(seeded, deps);

    const content = Array.from({ length: 60 }, (_item, index) => `line-${index}`).join('\n');
    await settle(seeded.db, deps, child, 'completed', content);
    const row = taskRow(seeded.db, seeded.roomId, taskId);
    const handoffLines = row.handoff.split('\n');
    expect(handoffLines).toHaveLength(40);
    expect(handoffLines.at(-1)).toBe(`…（全文见 ${row.handoffPath}）`);
    expect(row.handoffPath).not.toBeNull();
    expect(fs.readFileSync(row.handoffPath!, 'utf8')).toContain('line-59');
  });

  it('scratch 不可用（NULL）→ 只存摘要 + 播报降级警告，结算照常推进（D32 降级不阻塞）', async () => {
    const seeded = await seed({ scratchDir: null });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { taskId, child } = await dispatchFirst(seeded, deps);

    const settled = await settle(seeded.db, deps, child, 'completed', 'dev 完成\nD:\\repo\\a.cs');
    expect(settled.outcome).toBe('passed');
    const row = taskRow(seeded.db, seeded.roomId, taskId);
    expect(row.handoffPath).toBeNull();
    expect(row.handoff).toContain('dev 完成');
    // 下一阶段照常推进（不阻塞）
    expect(row.stage).toBe('review');
    expect(systems(seeded.db, seeded.roomId).some((message) => message.content.includes('结论全文未能归档'))).toBe(true);
  });

  it('回退轮的档案名用当前 dispatch_no 与轮次（3-2-dev.md）', async () => {
    const scratch = tempScratch();
    const seeded = await seed({
      scratchDir: scratch,
      stages: [
        { id: 'dev', role: 'Dev', kind: 'work' },
        { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
      ],
      maxAttempts: 3,
    });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { taskId, child } = await dispatchFirst(seeded, deps);
    await settle(seeded.db, deps, child, 'completed', 'dev 完成');
    // review（child-2）判 fail → 回 dev 第 2 轮（child-3 = dispatch_no 3）
    const reviewChild = taskRow(seeded.db, seeded.roomId, taskId).stageChild!;
    await settle(seeded.db, deps, reviewChild, 'completed', 'PIPELINE_VERDICT: fail');
    expect(taskRow(seeded.db, seeded.roomId, taskId)).toMatchObject({ stage: 'dev', attempts: 2, dispatchNo: 3 });

    const devChild = taskRow(seeded.db, seeded.roomId, taskId).stageChild!;
    await settle(seeded.db, deps, devChild, 'completed', '第二轮 dev 完成');
    const expected = path.join(scratch, 'pipeline', taskId, '3-2-dev.md');
    expect(fs.existsSync(expected)).toBe(true);
    expect(fs.readFileSync(expected, 'utf8')).toContain('第二轮 dev 完成');
  });

  it('判定值写入档案（pass / fail 与结束原因）', async () => {
    const scratch = tempScratch();
    const seeded = await seed({
      scratchDir: scratch,
      stages: [
        { id: 'dev', role: 'Dev', kind: 'work' },
        { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
      ],
      maxAttempts: 3,
    });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { taskId, child } = await dispatchFirst(seeded, deps);
    await settle(seeded.db, deps, child, 'completed', 'dev 完成');
    const reviewChild = taskRow(seeded.db, seeded.roomId, taskId).stageChild!;
    await settle(seeded.db, deps, reviewChild, 'completed', '缺少校验\nPIPELINE_VERDICT: fail');
    const archived = fs.readFileSync(path.join(scratch, 'pipeline', taskId, '2-1-review.md'), 'utf8');
    expect(archived).toContain('- 判定：fail');
    expect(archived).toContain('- 结束原因：completed');
  });

  it('档案写失败（scratch 仍在但不可写）→ handoff_path 清 NULL，不残留上一阶段旧路径（M2）', async () => {
    const scratch = tempScratch();
    const seeded = await seed({ scratchDir: scratch });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { taskId, child } = await dispatchFirst(seeded, deps);

    // 阶段 1 档案成功：handoff_path 指向 dev 档案
    await settle(seeded.db, deps, child, 'completed', 'dev 完成\nD:\\repo\\a.cs');
    const afterDev = taskRow(seeded.db, seeded.roomId, taskId);
    expect(afterDev.handoffPath).not.toBeNull();
    expect(afterDev.handoffPath).toContain(path.join('pipeline', taskId, '1-1-dev.md'));

    // 把房间临时目录换成一个普通文件 → 下一阶段 mkdir ENOTDIR → 档案写失败（非 NULL 降级）
    const blocker = path.join(tempScratch(), 'not-a-dir');
    fs.writeFileSync(blocker, 'x');
    seeded.db.prepare('UPDATE rooms SET scratch_dir = ? WHERE id = ?').run(blocker, seeded.roomId);

    const reviewChild = taskRow(seeded.db, seeded.roomId, taskId).stageChild!;
    const settled = await settle(seeded.db, deps, reviewChild, 'completed', '审查通过\nPIPELINE_VERDICT: pass');
    expect(settled.outcome).toBe('passed');
    const afterReview = taskRow(seeded.db, seeded.roomId, taskId);
    expect(afterReview.handoff).toContain('审查通过'); // 摘要更新为本次内容
    expect(afterReview.handoffPath).toBeNull(); // 旧路径清空，不会打开上一阶段错文件
    expect(systems(seeded.db, seeded.roomId).some((message) => message.content.includes('未能归档'))).toBe(true);
  });
});

// ---- settlement 守卫（设计 §22.6 迟到/重复事件） -----------------------------------

describe('settlement 守卫', () => {
  it('stage_child 不匹配（迟到/无关/ad-hoc child）→ ignored，流水线台账零动作', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { taskId, child } = await dispatchFirst(seeded, deps);
    const before = taskRow(seeded.db, seeded.roomId, taskId);
    const result = await settle(seeded.db, deps, 'child-stranger', 'completed', 'PIPELINE_VERDICT: pass');
    expect(result.outcome).toBe('ignored');
    expect(taskRow(seeded.db, seeded.roomId, taskId)).toEqual(before);
    // 合法 child 的结算不受影响
    const settled = await settle(seeded.db, deps, child, 'completed');
    expect(settled.outcome).toBe('passed');
  });

  it('重复 end 幂等：终态任务再收同一 child 零动作（不重复播报/不重复激活）', async () => {
    const seeded = await seed({ stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], taskCount: 2 });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { taskId, child } = await dispatchFirst(seeded, deps);
    const first = await settle(seeded.db, deps, child, 'completed');
    expect(first.outcome).toBe('passed');
    const statusBefore = taskRow(seeded.db, seeded.roomId, taskId);
    const messageCount = messages(seeded.db, seeded.roomId).length;
    const again = await settle(seeded.db, deps, child, 'completed');
    expect(again.outcome).toBe('ignored');
    expect(taskRow(seeded.db, seeded.roomId, taskId)).toEqual(statusBefore);
    expect(messages(seeded.db, seeded.roomId)).toHaveLength(messageCount);
    // 下一任务未被重复激活
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[1]!.taskId).status).toBe('active');
  });

  it('换段后的旧 child 迟到事件不会推进新阶段（stage_child 已清空）', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { taskId, child } = await dispatchFirst(seeded, deps);
    await settle(seeded.db, deps, child, 'completed'); // dev → review（review 新 child）
    const reviewChild = taskRow(seeded.db, seeded.roomId, taskId).stageChild!;
    expect(reviewChild).not.toBe(child);
    const before = taskRow(seeded.db, seeded.roomId, taskId);
    // 旧 dev child 再发 completed（迟到）→ 不应把 review 判过
    const late = await settle(seeded.db, deps, child, 'completed', 'PIPELINE_VERDICT: pass');
    expect(late.outcome).toBe('ignored');
    expect(taskRow(seeded.db, seeded.roomId, taskId)).toEqual(before);
  });

  it('终态冻结：已 cancelled/failed/passed 的行不被结算事件改写', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { taskId, child } = await dispatchFirst(seeded, deps);
    // 手工收尾为 cancelled（teardown 前的在途收尾口径）
    finishRoomTask(seeded.db, { roomId: seeded.roomId, taskId, status: 'cancelled', now: seeded.gen.now() });
    const before = taskRow(seeded.db, seeded.roomId, taskId);
    const result = await settle(seeded.db, deps, child, 'completed');
    expect(result.outcome).toBe('ignored');
    expect(taskRow(seeded.db, seeded.roomId, taskId)).toEqual(before);
  });

  it('并发两次同一 child 结算：只推进一次（第二次读到已非 running → ignored）', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { taskId, child } = await dispatchFirst(seeded, deps);
    const [first, second] = await Promise.all([
      pipelineOnSettlement(seeded.db, { id: child, stopReason: 'completed' }, deps),
      pipelineOnSettlement(seeded.db, { id: child, stopReason: 'completed' }, deps),
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual(['ignored', 'passed']);
    expect(taskRow(seeded.db, seeded.roomId, taskId).stage).toBe('review');
  });

  it('异常 info（null / 非字符串 id / 缺 stopReason）按 ignored 归一，不抛错', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { child } = await dispatchFirst(seeded, deps);
    await expect(pipelineOnSettlement(seeded.db, null, deps)).resolves.toEqual({ outcome: 'ignored' });
    await expect(pipelineOnSettlement(seeded.db, { id: 42 }, deps)).resolves.toEqual({ outcome: 'ignored' });
    await expect(pipelineOnSettlement(seeded.db, { id: '' }, deps)).resolves.toEqual({ outcome: 'ignored' });
    // 缺 stopReason → 按未知结束原因收口（error 族，暂停；不抛错）
    const settled = await pipelineOnSettlement(seeded.db, { id: child }, deps);
    expect(settled.outcome).toBe('error');
  });

  it('数据库不可用时 pipelineKick / pipelineKickAll 不抛错（监听器纪律）', async () => {
    const fake = fakeSubagents();
    const broken: PipelineDeps = {
      openDb: () => {
        throw new Error('db down');
      },
      gen: makeIdGen(),
      subagents: fake,
      requestId: () => 'req',
      leadAgentOf: () => ({ id: ROOM_ID }),
    };
    await expect(pipelineKick(ROOM_ID, broken)).resolves.toBeUndefined();
    await expect(pipelineKickAll(broken)).resolves.toBeUndefined();
    await expect(dispatchStage({ roomId: ROOM_ID }, broken)).resolves.toMatchObject({ reason: 'db-unavailable' });
  });
});

// ---- sticky 语义（D57） ------------------------------------------------------------

describe('sticky 语义（resident）', () => {
  async function seededSticky() {
    const seeded = await seed({ stages: [{ id: 'push', role: 'Push', kind: 'work' }], taskCount: 2 });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    return { seeded, fake, deps };
  }

  it('completed → 成员行回 idle、任务推进照常（D57）；复用同一 child 派发下一条', async () => {
    const { seeded, fake, deps } = await seededSticky();
    const { taskId, child } = await dispatchFirst(seeded, deps);
    // 先暂停闸门：观察「成员行回 idle + 台账推进」而不立刻派发下一条
    setPipelineStatus(seeded.db, seeded.roomId, 'paused');
    const settled = await settle(seeded.db, deps, child, 'completed');
    expect(settled.outcome).toBe('passed');
    const member = seeded.db
      .prepare("SELECT child_session_id, member_status FROM room_members WHERE room_id = ? AND snapshot LIKE '%Push%'")
      .get(seeded.roomId) as { child_session_id: string; member_status: string };
    expect(member).toMatchObject({ child_session_id: child, member_status: 'idle' });
    expect(taskRow(seeded.db, seeded.roomId, taskId).status).toBe('passed');
    // 下一条已激活、停在 pending；resume + kick 后复用同一会话（prompt），无新拉起
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[1]!.taskId)).toMatchObject({
      stage: 'push',
      stageStatus: 'pending',
    });
    expect(fake.starts).toHaveLength(1);
    setPipelineStatus(seeded.db, seeded.roomId, 'running');
    await pipelineKick(seeded.roomId, deps);
    expect(fake.starts).toHaveLength(1);
    expect(fake.prompts).toHaveLength(1);
    expect(fake.prompts[0]!.childSessionId).toBe(child);
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[1]!.taskId).stageChild).toBe(child);
  });

  it('error 族 → 成员行 error（可复用）；retry 走原会话复用（prompt，同一 child、attempts 不变）', async () => {
    const { seeded, fake, deps } = await seededSticky();
    const { taskId, child } = await dispatchFirst(seeded, deps);
    await settle(seeded.db, deps, child, 'error');
    expect(taskRow(seeded.db, seeded.roomId, taskId)).toMatchObject({ stageStatus: 'error', attempts: 1, stageChild: null });
    const member = seeded.db
      .prepare("SELECT member_status FROM room_members WHERE room_id = ? AND snapshot LIKE '%Push%'")
      .get(seeded.roomId) as { member_status: string };
    expect(member.member_status).toBe('error');

    // 人工恢复：resume + 阶段置回 pending（T3 的 retry 状态修复面）→ 派发走复用分支
    setPipelineStatus(seeded.db, seeded.roomId, 'running');
    expect(resetStageToPending(seeded.db, { roomId: seeded.roomId, taskId, now: seeded.gen.now() })).toBe(true);
    const retried = await dispatchStage({ roomId: seeded.roomId, taskId }, deps);
    expect(retried).toMatchObject({ reason: 'dispatched', mode: 'prompt', childSessionId: child });
    expect(fake.prompts).toHaveLength(1);
    expect(taskRow(seeded.db, seeded.roomId, taskId)).toMatchObject({ stageStatus: 'running', attempts: 1, stageChild: child });
  });

  it('aborted → 成员行置 ended（member-status 既有行为）；retry 派发自然开新会话（粘滞随中断失效）', async () => {
    const { seeded, fake, deps } = await seededSticky();
    const { taskId, child } = await dispatchFirst(seeded, deps);
    await settle(seeded.db, deps, child, 'aborted');
    expect(taskRow(seeded.db, seeded.roomId, taskId)).toMatchObject({ stageStatus: 'aborted', attempts: 1 });
    const member = seeded.db
      .prepare("SELECT member_status FROM room_members WHERE room_id = ? AND snapshot LIKE '%Push%'")
      .get(seeded.roomId) as { member_status: string };
    expect(member.member_status).toBe('ended');

    setPipelineStatus(seeded.db, seeded.roomId, 'running');
    resetStageToPending(seeded.db, { roomId: seeded.roomId, taskId, now: seeded.gen.now() });
    const retried = await dispatchStage({ roomId: seeded.roomId, taskId }, deps);
    expect(retried).toMatchObject({ reason: 'dispatched', mode: 'spawn', childSessionId: 'child-2' });
    expect(fake.starts).toHaveLength(2);
    expect(fake.prompts).toHaveLength(0);
  });
});

// ---- paused / manual 模式台账保真 --------------------------------------------------

describe('paused / manual 模式', () => {
  it('manual 模式：settlement 只记账不派发；advance（manual dispatchStage）才派', async () => {
    const seeded = await seed({ autoAdvance: false });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const taskId = seeded.tasks[0]!.taskId;
    const first = await dispatchStage({ roomId: seeded.roomId, taskId, manual: true }, deps);
    expect(first.reason).toBe('dispatched');

    const settled = await settle(seeded.db, deps, first.childSessionId!, 'completed');
    expect(settled.outcome).toBe('passed');
    expect(taskRow(seeded.db, seeded.roomId, taskId)).toMatchObject({ stage: 'review', stageStatus: 'pending' });
    expect(fake.starts).toHaveLength(1); // manual：不自动派发

    const advanced = await dispatchStage({ roomId: seeded.roomId, taskId, manual: true }, deps);
    expect(advanced.reason).toBe('dispatched');
    expect(taskRow(seeded.db, seeded.roomId, taskId).stageStatus).toBe('running');
  });

  it('paused 期间结算推进台账（保真）但 stage 停在 pending；pause 不打断在跑阶段', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { taskId, child } = await dispatchFirst(seeded, deps);
    setPipelineStatus(seeded.db, seeded.roomId, 'paused');
    const settled = await settle(seeded.db, deps, child, 'completed');
    expect(settled.outcome).toBe('passed');
    const row = taskRow(seeded.db, seeded.roomId, taskId);
    expect(row).toMatchObject({ stage: 'review', stageStatus: 'pending', status: 'active' });
    expect(loadPipeline(seeded.db, seeded.roomId)!.status).toBe('paused');
    expect(fake.starts).toHaveLength(1);
    // resume 后 kick 补派
    setPipelineStatus(seeded.db, seeded.roomId, 'running');
    await pipelineKick(seeded.roomId, deps);
    expect(fake.starts).toHaveLength(2);
  });
});

// ---- kickAll / 跨房间容量释放 ------------------------------------------------------

describe('kickAll', () => {
  it('扫全部声明流水线的房间：各自 pending 阶段按独立性派发（跨房间容量释放）', async () => {
    // 两个房间必须在同一个库（Host 单连接）：手工在同一 DB 建两个流水线房间
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev', description: '开发', lifecycle: 'task' }, gen);
    await enableRoom(db, { sessionId: 'room-a', roleIds: [role.id] }, ALWAYS);
    await enableRoom(db, { sessionId: 'room-b', roleIds: [role.id] }, ALWAYS);
    const definition: PipelineDefinition = { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], autoAdvance: true, maxAttempts: 3 };
    let seq = 0;
    for (const roomId of ['room-a', 'room-b']) {
      createPipeline(db, {
        roomId,
        definition,
        tasks: [{ title: `任务-${roomId}`, detail: '' }],
        gen: { taskId: () => `task-${(seq += 1)}`, now: () => gen.now() },
      });
    }
    const fake = fakeSubagents();
    const deps = depsOf(db, fake, ['room-a']); // 只有 room-a 的 Lead 在线
    await pipelineKickAll(deps);
    expect(fake.starts).toHaveLength(1);
    expect(taskRow(db, 'room-a', listRoomTasks(db, 'room-a')[0]!.taskId).stageStatus).toBe('running');
    expect(taskRow(db, 'room-b', listRoomTasks(db, 'room-b')[0]!.taskId).stageStatus).toBe('pending');

    // room-b 的 Lead 上线后再 kickAll → 补派
    const both = depsOf(db, fake, ['room-a', 'room-b']);
    await pipelineKickAll(both);
    expect(fake.starts).toHaveLength(2);
    expect(taskRow(db, 'room-b', listRoomTasks(db, 'room-b')[0]!.taskId).stageStatus).toBe('running');
  });
});

// ---- 产物累积（设计 §22.5） --------------------------------------------------------

describe('产物累积', () => {
  it('结算时按整行路径合并进任务行；跨轮去重保序、≤20', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { taskId, child } = await dispatchFirst(seeded, deps);

    // dev 完成：两条整行产物
    await settle(seeded.db, deps, child, 'completed', 'dev 完成\nD:\\repo\\a.cs\nD:\\repo\\b.cs');
    expect(taskRow(seeded.db, seeded.roomId, taskId).artifacts).toEqual(['D:\\repo\\a.cs', 'D:\\repo\\b.cs']);

    // review fail 回退：重复 a + 新 c（去重保序）
    const reviewChild = taskRow(seeded.db, seeded.roomId, taskId).stageChild!;
    await settle(seeded.db, deps, reviewChild, 'completed', 'PR 结论\nD:\\repo\\a.cs\nD:\\repo\\c.cs\nPIPELINE_VERDICT: fail');
    expect(taskRow(seeded.db, seeded.roomId, taskId).artifacts).toEqual([
      'D:\\repo\\a.cs',
      'D:\\repo\\b.cs',
      'D:\\repo\\c.cs',
    ]);
    // 下游 review 的简报能看到累积产物路径
    const reviewPrompt = fake.starts[1]!.prompt[0]!.text;
    expect(reviewPrompt).toContain('- D:\\repo\\a.cs');
    expect(reviewPrompt).toContain('- D:\\repo\\b.cs');
    // 超 20 截断 + 播报提示
    const devChild2 = taskRow(seeded.db, seeded.roomId, taskId).stageChild!;
    const many = Array.from({ length: 25 }, (_item, index) => `/repo/new-${index}.ts`).join('\n');
    await settle(seeded.db, deps, devChild2, 'completed', many);
    expect(taskRow(seeded.db, seeded.roomId, taskId).artifacts).toHaveLength(20);
    expect(systems(seeded.db, seeded.roomId).some((message) => message.content.includes('产物路径已超过 20 条'))).toBe(true);
  });
});
