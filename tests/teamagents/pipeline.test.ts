// 开发流水线状态机守门（M12 / T2，设计 §22.3–§22.6；M24 / D80 重构后口径）：
// - dispatchStage 双路径（M24）：两种会话策略共用一张投递矩阵——成员行还有可复用会话
//   （child + idle/running/error）→ prompt 续派（sticky）；无 child 或 not_started/ended →
//   startActivation 新会话（fresh）。差别只在退场时机（task 在本轮任务结算时收尾）。
// - 状态机全分支：work completed 视同通过、gate pass/fail、末段通过 → 任务 passed + 激活下一条、
//   fail 回退 failTo（attempts+1）、耗尽 → failed + paused、error 族 / aborted / 判定缺失 → paused
// - 判定解析矩阵、简报组装预算、产物整行识别
// 纯逻辑直测：内存 node:sqlite + 假 subagents（设计 §14「不真拉 Agent」）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createRole, createTeam, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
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
  buildStageBriefing,
  dispatchStage,
  extractPipelineArtifacts,
  firstWorkStage,
  mergeArtifacts,
  parsePipelineVerdict,
  parseWholeLineArtifact,
  pipelineKick,
  pipelineOnSettlement,
  resetStageToPending,
  truncateHandoff,
  type PipelineDeps,
} from '../../plugins/teamagents/src/pipeline.js';
import type {
  SubagentActivationLike,
  SubagentPromptRequestLike,
  SubagentStartSpec,
  SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';

// ---- 内存库 / 假 subagents ----------------------------------------------------------

const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

/** 临时 scratch 目录（档案/交接包轮次推导用例用；afterAll 统一清理） */
function tempScratch(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-pipeline-brief-'));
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
  prompts: Array<{ request: SubagentPromptRequestLike; signal: AbortSignal | undefined }>;
  failStartWith: unknown;
  failStartTimes: number;
  /** startActivation 返回前的同步钩子（模拟「派发 await 窗口内任务行被取消」，M7 用例） */
  beforeActivationResolve?: () => void;
}

function fakeSubagents(): FakeSubagents {
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    failStartWith: undefined,
    failStartTimes: 0,
    beforeActivationResolve: undefined,
    async startActivation(spec: SubagentStartSpec): Promise<SubagentActivationLike> {
      fake.beforeActivationResolve?.();
      fake.starts.push(spec);
      if (fake.failStartWith !== undefined && fake.failStartTimes > 0) {
        fake.failStartTimes -= 1;
        throw fake.failStartWith;
      }
      return { childId: `child-${fake.starts.length}`, name: spec.name ?? `child-${fake.starts.length}` };
    },
    async prompt(request: SubagentPromptRequestLike, signal: AbortSignal | undefined) {
      fake.prompts.push({ request, signal });
      return { messageId: `msg-p-${fake.prompts.length}` };
    },
  };
  return fake;
}

// ---- 房间 / 流水线种子 --------------------------------------------------------------

const ROOM_ID = 'room-1';

interface Seeded {
  db: NodeSqliteDb;
  roomId: string;
  gen: IdGen;
  tasks: ReturnType<typeof listRoomTasks>;
  scratchDir: string | null;
}

interface SeedOptions {
  stages?: PipelineStage[];
  autoAdvance?: boolean;
  maxAttempts?: number;
  taskCount?: number;
  scratchDir?: string | null;
  /** 首条任务的 detail（预算/简报用例；缺省「详情N」） */
  firstDetail?: string;
  /** 角色名 + 该成员在预分组里的会话策略（M24：生命周期只存在于分组，角色库没有） */
  roles?: Array<{ name: string; lifecycle: 'task' | 'resident' }>;
}

/** 默认流水线：dev(work/task) → review(gate/task) → push(work/resident) */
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
  const roleSpecs = options.roles ?? [
    { name: 'Dev', lifecycle: 'task' as const },
    { name: 'Reviewer', lifecycle: 'task' as const },
    { name: 'Push', lifecycle: 'resident' as const },
  ];
  // M24 / D80：角色库不再有 lifecycle——「单任务」只能在预分组里设置，再由 enableRoom 把
  // 生效值固化进房间成员快照（手选 roleIds 开启一律常驻）。
  const roles = roleSpecs.map((spec) => createRole(db, { name: spec.name, description: `${spec.name} 角色` }, gen));
  const team = createTeam(
    db,
    {
      name: '流水线测试组',
      members: roleSpecs.map((spec, index) => ({ roleId: roles[index]!.id, lifecycle: spec.lifecycle })),
    },
    gen,
  );
  const scratchDir = options.scratchDir ?? null;
  await enableRoom(db, { sessionId: ROOM_ID, teamId: team.id, scratchDir }, ALWAYS);
  const definition = defaultDefinition(options);
  const taskCount = options.taskCount ?? 1;
  let taskSeq = 0;
  createPipeline(db, {
    roomId: ROOM_ID,
    definition,
    tasks: Array.from({ length: taskCount }, (_item, index) => ({
      title: `任务${index + 1}`,
      detail: index === 0 && options.firstDetail !== undefined ? options.firstDetail : `详情${index + 1}`,
    })),
    gen: { taskId: () => `task-${(taskSeq += 1)}`, now: () => gen.now() },
  });
  return { db, roomId: ROOM_ID, gen, tasks: listRoomTasks(db, ROOM_ID), scratchDir };
}

interface DepsOptions {
  leadOnline?: boolean;
}

function depsOf(db: NodeSqliteDb, subagents: FakeSubagents, options: DepsOptions = {}): PipelineDeps {
  let request = 0;
  return {
    openDb: () => db,
    gen: makeIdGen(),
    subagents,
    requestId: () => `req-${(request += 1)}`,
    leadAgentOf: () => (options.leadOnline === false ? undefined : { id: ROOM_ID }),
  };
}

/** 模拟宿主链路：成员行状态机先行（applySubagentEnd），随后流水线结算收口 */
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
  taskId: string;
  seq: number;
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
    taskId: task.taskId,
    seq: task.seq,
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

function metaOf(message: MessageRow | undefined): any {
  return message?.meta === null || message?.meta === undefined ? null : JSON.parse(message.meta);
}

interface Dispatched {
  taskId: string;
  devChild: string;
}

/** 派发当前 active 任务的首个 pending 阶段（默认断言成功） */
async function dispatchFirst(seeded: Seeded, deps: PipelineDeps, taskId?: string): Promise<Dispatched> {
  const task =
    taskId === undefined
      ? getRoomTask(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId)!
      : getRoomTask(seeded.db, seeded.roomId, taskId)!;
  const result = await dispatchStage({ roomId: seeded.roomId, taskId: task.taskId }, deps);
  expect(result.reason).toBe('dispatched');
  return { taskId: task.taskId, devChild: taskRow(seeded.db, seeded.roomId, task.taskId).stageChild! };
}

/** 走完 dev 阶段（派发 + completed 结算）——返回结算后任务当前阶段的 child（下一阶段已自动派发） */
async function passDev(seeded: Seeded, deps: PipelineDeps, taskId?: string) {
  const dispatched = await dispatchFirst(seeded, deps, taskId);
  const settlement = await settle(
    seeded.db,
    deps,
    dispatched.devChild,
    'completed',
    'dev 完成\nD:\\repo\\src\\login.cs',
  );
  return {
    taskId: dispatched.taskId,
    devChild: dispatched.devChild,
    child: taskRow(seeded.db, seeded.roomId, dispatched.taskId).stageChild,
    settlement,
  };
}

// ---- 判定解析矩阵 ------------------------------------------------------------------

describe('判定协议解析（parsePipelineVerdict）', () => {
  it('pass / fail 基本形态', () => {
    expect(parsePipelineVerdict('PIPELINE_VERDICT: pass')).toBe('pass');
    expect(parsePipelineVerdict('PIPELINE_VERDICT: fail')).toBe('fail');
  });

  it('大小写容差（标记与判定值都忽略大小写）', () => {
    expect(parsePipelineVerdict('pipeline_verdict: PASS')).toBe('pass');
    expect(parsePipelineVerdict('Pipeline_Verdict: Fail')).toBe('fail');
  });

  it('首尾空白与冒号前后空白容差', () => {
    expect(parsePipelineVerdict('   PIPELINE_VERDICT   :   pass   ')).toBe('pass');
    expect(parsePipelineVerdict('\tPIPELINE_VERDICT\t:\tfail\t')).toBe('fail');
  });

  it('取最后一个非空行（末行后空行不影响）', () => {
    expect(parsePipelineVerdict('发现 3 个问题\nPIPELINE_VERDICT: fail\n\n\n')).toBe('fail');
    expect(parsePipelineVerdict('正文\n\nPIPELINE_VERDICT: pass\n   \n')).toBe('pass');
  });

  it('末行不是标记 → null（标记后还有正文即不认，不猜）', () => {
    expect(parsePipelineVerdict('PIPELINE_VERDICT: pass\n补充说明')).toBeNull();
    expect(parsePipelineVerdict('PIPELINE_VERDICT: pass extra')).toBeNull();
    expect(parsePipelineVerdict('结论：PIPELINE_VERDICT: pass')).toBeNull();
    expect(parsePipelineVerdict('PIPELINE_VERDICT: maybe')).toBeNull();
    expect(parsePipelineVerdict('PIPELINE VERDICT: pass')).toBeNull();
  });

  it('lastAssistantMessage 缺失/非字符串/空 → null', () => {
    expect(parsePipelineVerdict(undefined)).toBeNull();
    expect(parsePipelineVerdict(null)).toBeNull();
    expect(parsePipelineVerdict(42)).toBeNull();
    expect(parsePipelineVerdict('')).toBeNull();
    expect(parsePipelineVerdict('\n\n')).toBeNull();
  });

  it('多行正文里只在最后一行认标记（正文自由展开不影响）', () => {
    const text = ['[评审发现]', 'src/a.ts:10 缺少空密码校验', 'src/b.ts:22 命名不一致', 'PIPELINE_VERDICT: fail'].join('\n');
    expect(parsePipelineVerdict(text)).toBe('fail');
  });
});

// ---- 产物识别 ---------------------------------------------------------------------

describe('产物识别（extractPipelineArtifacts）', () => {
  it('整行路径：Windows 盘符 / UNC / POSIX 绝对路径', () => {
    expect(parseWholeLineArtifact('D:\\repo\\src\\login.cs', null, ROOM_ID)).toBe('D:\\repo\\src\\login.cs');
    expect(parseWholeLineArtifact('C:/repo/a.md', null, ROOM_ID)).toBe('C:/repo/a.md');
    expect(parseWholeLineArtifact('\\\\server\\share\\out.md', null, ROOM_ID)).toBe('\\\\server\\share\\out.md');
    expect(parseWholeLineArtifact('/home/dev/out.ts', null, ROOM_ID)).toBe('/home/dev/out.ts');
  });

  it('可选列表前缀（- / *）与尾部标点', () => {
    expect(parseWholeLineArtifact('- D:\\repo\\a.cs', null, ROOM_ID)).toBe('D:\\repo\\a.cs');
    expect(parseWholeLineArtifact('* D:\\repo\\b.cs', null, ROOM_ID)).toBe('D:\\repo\\b.cs');
    expect(parseWholeLineArtifact('  - D:\\repo\\c.cs，', null, ROOM_ID)).toBe('D:\\repo\\c.cs');
  });

  it('不是纯路径的行不识别（带正文前缀 / 非路径文本）', () => {
    expect(parseWholeLineArtifact('产物见 D:\\repo\\a.cs', null, ROOM_ID)).toBeNull();
    expect(parseWholeLineArtifact('PIPELINE_VERDICT: pass', null, ROOM_ID)).toBeNull();
    expect(parseWholeLineArtifact('普通说明文字', null, ROOM_ID)).toBeNull();
    expect(parseWholeLineArtifact('', null, ROOM_ID)).toBeNull();
  });

  it('代码块与行内代码内不识别（stripCodeSpans 同边界）', () => {
    const text = ['正文', '```', 'D:\\repo\\inside-code.cs', '```', '行内 `D:\\repo\\inline.cs` 不算'].join('\n');
    expect(extractPipelineArtifacts(text, null, ROOM_ID)).toEqual([]);
  });

  it('scratch 前缀路径照常识别（extractArtifacts 口径）', () => {
    const scratch = 'C:\\work\\.teamagents\\room-1';
    const text = '产物：C:\\work\\.teamagents\\room-1\\a.md 和 .teamagents/room-1/b.md';
    expect(extractPipelineArtifacts(text, scratch, ROOM_ID)).toEqual([
      'C:\\work\\.teamagents\\room-1\\a.md',
      'C:\\work\\.teamagents\\room-1\\b.md',
    ]);
  });

  it('去重保序（同一路径两种分隔符写法只留首次）', () => {
    const text = ['- D:\\repo\\a.cs', '- D:/repo/a.cs', '- /home/x/b.ts'].join('\n');
    expect(extractPipelineArtifacts(text, null, ROOM_ID)).toEqual(['D:\\repo\\a.cs', '/home/x/b.ts']);
  });

  it('合计上限 20（mergeArtifacts 截断并标记）', () => {
    const incoming = Array.from({ length: 25 }, (_item, index) => `/repo/file-${index}.ts`);
    const merged = mergeArtifacts([], incoming);
    expect(merged.artifacts).toHaveLength(20);
    expect(merged.truncated).toBe(true);
    // 已有产物在前、新增去重追加
    const merged2 = mergeArtifacts(['/repo/file-0.ts'], incoming);
    expect(merged2.artifacts[0]).toBe('/repo/file-0.ts');
    expect(merged2.artifacts).toHaveLength(20);
  });
});

describe('handoff 摘要预算（truncateHandoff）', () => {
  it('≤40 行原样保留', () => {
    const text = Array.from({ length: 40 }, (_item, index) => `line-${index}`).join('\n');
    expect(truncateHandoff(text, 'C:\\archive.md')).toBe(text);
  });

  it('超 40 行：保留 39 行 + 全文档案路径（总数仍 ≤40）', () => {
    const text = Array.from({ length: 60 }, (_item, index) => `line-${index}`).join('\n');
    const handoff = truncateHandoff(text, 'C:\\archive.md');
    const lines = handoff.split('\n');
    expect(lines).toHaveLength(40);
    expect(lines.at(-1)).toBe('…（全文见 C:\\archive.md）');
  });

  it('档案不可用：截断标注「全文未归档」', () => {
    const text = Array.from({ length: 60 }, (_item, index) => `line-${index}`).join('\n');
    const lines = truncateHandoff(text, null).split('\n');
    expect(lines).toHaveLength(40);
    expect(lines.at(-1)).toContain('全文未归档');
  });

  it('空内容 → 空串（不覆盖旧 handoff 的语义由调用方保证）', () => {
    expect(truncateHandoff('   ', null)).toBe('');
  });
});

// ---- dispatchStage 双路径 -----------------------------------------------------------

describe('dispatchStage：fresh 路径（成员行无可用会话 → 拉起新子会话）', () => {
  it('拉起新子会话 + 首 prompt = 章程 + 简报；落库 running/child/dispatch_no/attempts', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const taskId = seeded.tasks[0]!.taskId;

    const result = await dispatchStage({ roomId: seeded.roomId }, deps);
    expect(result).toMatchObject({ dispatched: true, reason: 'dispatched', mode: 'spawn', childSessionId: 'child-1' });

    const row = taskRow(seeded.db, seeded.roomId, taskId);
    expect(row).toMatchObject({ stageStatus: 'running', stageChild: 'child-1', dispatchNo: 1, attempts: 1, status: 'active' });

    // 成员行（recordDispatchSpawn）：running + child
    const member = seeded.db
      .prepare("SELECT child_session_id, member_status FROM room_members WHERE room_id = ? AND snapshot LIKE '%Dev%'")
      .get(seeded.roomId) as { child_session_id: string; member_status: string };
    expect(member).toMatchObject({ child_session_id: 'child-1', member_status: 'running' });

    const spec = fake.starts[0]!;
    expect(spec.prompt[0]!.text).toContain('[TeamAgents 成员章程');
    expect(spec.prompt[0]!.text).toContain('流水线任务 #1「任务1」· dev 阶段（第 1 轮）');
    expect(spec.prompt[0]!.text).toContain('[任务详情]');
    expect(spec.prompt[0]!.text).toContain('详情1');
    expect(spec.prompt[0]!.text).toContain('[本阶段要求]');
    expect(spec.prompt[0]!.text).toContain('收尾时在回复末尾列出产物路径');
    // D55：pipeline 派发不落「已入群」
    expect(systems(seeded.db, seeded.roomId).some((message) => message.content === 'Dev 已入群')).toBe(false);
    // 阶段开始播报（meta.pipeline）+ 定向气泡（snake_case meta）
    const stageStart = systems(seeded.db, seeded.roomId).find((message) => message.content.includes('dev 阶段开始'));
    expect(metaOf(stageStart)).toEqual({ pipeline: { taskId, seq: 1, stage: 'dev', round: 1 } });
    const bubble = messages(seeded.db, seeded.roomId).find((message) => message.kind === 'lead');
    expect(bubble?.content).toContain('@Dev');
    expect(metaOf(bubble)).toMatchObject({ to_role: 'Dev', task_id: taskId, stage: 'dev', round: 1, dispatch_no: 1 });
  });

  it('gate 阶段首 prompt 含判定协议段（3 行口径）', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    await passDev(seeded, deps);
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId).stageChild).toBe('child-2'); // review 新会话
    const spec = fake.starts[1]!;
    expect(spec.prompt[0]!.text).toContain('[本阶段要求]');
    expect(spec.prompt[0]!.text).toContain('PIPELINE_VERDICT: pass 或 PIPELINE_VERDICT: fail');
    expect(spec.prompt[0]!.text).toContain('不写标记或写成其它形态会被判为解析失败并暂停队列');
  });

  it('上游交接包进入 fresh 的补充上下文段（handoff + 产物路径）', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    await passDev(seeded, deps);
    const spec = fake.starts[1]!;
    expect(spec.prompt[0]!.text).toContain('[补充上下文]');
    expect(spec.prompt[0]!.text).toContain('[上游交接]');
    expect(spec.prompt[0]!.text).toContain('dev 完成');
    expect(spec.prompt[0]!.text).toContain('[上游产物路径]');
    expect(spec.prompt[0]!.text).toContain('D:\\repo\\src\\login.cs');
  });
});

describe('dispatchStage：sticky 路径（沿用同一子会话续派；M24 起两种策略共用）', () => {
  it('首次拉起（spawn）后结算回 idle；下一轮走 prompt 紧凑续派（同一 childId、正文头 + 简报，不含章程）', async () => {
    const seeded = await seed({ stages: [{ id: 'push', role: 'Push', kind: 'work' }], taskCount: 2 });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);

    await dispatchStage({ roomId: seeded.roomId }, deps);
    expect(fake.starts).toHaveLength(1);
    const first = seeded.tasks[0]!;
    expect(taskRow(seeded.db, seeded.roomId, first.taskId).stageChild).toBe('child-1');

    // 首条任务通过 → 末段 pass → 激活第 2 条 → kick 复用同一子会话
    const settled = await settle(seeded.db, deps, 'child-1', 'completed');
    expect(settled.outcome).toBe('passed');
    expect(fake.starts).toHaveLength(1); // 没有新拉起
    expect(fake.prompts).toHaveLength(1);
    const prompt = fake.prompts[0]!.request;
    expect(prompt.childSessionId).toBe('child-1');
    expect(prompt.delivery).toBe('queue');
    const text = prompt.content[0]!.text;
    expect(text).toContain('[群聊]'); // renderChatHead 正文头
    expect(text).toContain('流水线任务 #2「任务2」'); // 第 2 条任务简报
    expect(text).not.toContain('[TeamAgents 成员章程'); // 续派不含章程
    const second = taskRow(seeded.db, seeded.roomId, seeded.tasks[1]!.taskId);
    expect(second).toMatchObject({ stage: 'push', stageStatus: 'running', stageChild: 'child-1', attempts: 1 });
    expect(second.dispatchNo).toBe(1);
  });

  it('sticky gate 的续派 prompt 重复声明判定协议段（判定标记不在既有上下文）', async () => {
    const seeded = await seed({
      stages: [
        { id: 'dev', role: 'Dev', kind: 'work' },
        { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
      ],
      taskCount: 2,
      roles: [
        { name: 'Dev', lifecycle: 'task' },
        { name: 'Reviewer', lifecycle: 'resident' },
      ],
      maxAttempts: 2,
    });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const taskId = seeded.tasks[0]!.taskId;

    await passDev(seeded, deps); // dev 完成 → review 首拉起（spawn，child-2）
    expect(fake.starts).toHaveLength(2);
    const reviewChild = taskRow(seeded.db, seeded.roomId, taskId).stageChild!;
    expect(reviewChild).toBe('child-2');

    // review 通过（末段）→ 任务 1 passed → 单任务成员 Dev 被本轮收尾（ended）→ 任务 2 的 dev 重新拉起
    await settle(seeded.db, deps, reviewChild, 'completed', '审查通过\nPIPELINE_VERDICT: pass');
    expect(taskRow(seeded.db, seeded.roomId, taskId).status).toBe('passed');
    expect(fake.starts).toHaveLength(3); // 任务 2 的 dev：退场后下一轮重新拉起（child-3）

    // 任务 2 dev 完成 → review 复用 Reviewer 的粘滞会话（prompt，child-2）
    const devChild2 = taskRow(seeded.db, seeded.roomId, seeded.tasks[1]!.taskId).stageChild!;
    await settle(seeded.db, deps, devChild2, 'completed');
    expect(fake.starts).toHaveLength(3);
    expect(fake.prompts).toHaveLength(1);
    const prompt = fake.prompts[0]!.request;
    expect(prompt.childSessionId).toBe('child-2');
    expect(prompt.content[0]!.text).toContain('review 阶段（第 1 轮）');
    expect(prompt.content[0]!.text).toContain('PIPELINE_VERDICT: pass 或 PIPELINE_VERDICT: fail');
    expect(prompt.content[0]!.text).not.toContain('[TeamAgents 成员章程');
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[1]!.taskId).stageChild).toBe('child-2');
  });
});

describe('dispatchStage：闸门与边界', () => {
  it('未声明流水线的房间 → no-pipeline', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev', description: '开发' }, gen);
    await enableRoom(db, { sessionId: ROOM_ID, roleIds: [role.id] }, ALWAYS);
    const fake = fakeSubagents();
    const deps = depsOf(db, fake);
    expect((await dispatchStage({ roomId: ROOM_ID }, deps)).reason).toBe('no-pipeline');
    expect(fake.starts).toHaveLength(0);
  });

  it('paused 时不派发；manual 模式需要显式 manual:true', async () => {
    const seeded = await seed({ autoAdvance: false });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);

    expect((await dispatchStage({ roomId: seeded.roomId }, deps)).reason).toBe('manual-mode');
    expect(fake.starts).toHaveLength(0);
    const manual = await dispatchStage({ roomId: seeded.roomId, manual: true }, deps);
    expect(manual.reason).toBe('dispatched');
    expect(fake.starts).toHaveLength(1);
    expect((await dispatchStage({ roomId: seeded.roomId, manual: true }, deps)).reason).toBe('task-not-pending');

    const paused = await seed();
    setPipelineStatus(paused.db, paused.roomId, 'paused');
    expect((await dispatchStage({ roomId: paused.roomId }, depsOf(paused.db, fakeSubagents()))).reason).toBe('paused');
  });

  it('Lead 不在线 → 只推进台账不派发（stage 保持 pending）；恢复后 kick 补派', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const offline = depsOf(seeded.db, fake, { leadOnline: false });
    const result = await dispatchStage({ roomId: seeded.roomId }, offline);
    expect(result.reason).toBe('lead-offline');
    const row = taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId);
    expect(row).toMatchObject({ stageStatus: 'pending', stageChild: null, attempts: 0, dispatchNo: 0 });
    expect(fake.starts).toHaveLength(0);

    // agent/created 恢复挂点：kick 补派
    await pipelineKick(seeded.roomId, depsOf(seeded.db, fake));
    expect(fake.starts).toHaveLength(1);
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId).stageChild).toBe('child-1');
  });

  it('显式 parent（create 工具内首阶段派发）不依赖 agents.get', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake, { leadOnline: false });
    const result = await dispatchStage({ roomId: seeded.roomId, parent: { id: seeded.roomId } }, deps);
    expect(result.reason).toBe('dispatched');
    expect(fake.starts).toHaveLength(1);
  });

  it('名册无阶段角色 → member-missing + stage=error + paused', async () => {
    const seeded = await seed({ stages: [{ id: 'ghost', role: 'Ghost', kind: 'work' }] });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const result = await dispatchStage({ roomId: seeded.roomId }, deps);
    expect(result.reason).toBe('member-missing');
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId).stageStatus).toBe('error');
    expect(loadPipeline(seeded.db, seeded.roomId)!.status).toBe('paused');
  });

  it('并发两个派发只拉起一次（inflight 闸门）', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const [first, second] = await Promise.all([
      dispatchStage({ roomId: seeded.roomId }, deps),
      dispatchStage({ roomId: seeded.roomId }, deps),
    ]);
    expect([first.reason, second.reason].sort()).toEqual(['dispatched', 'inflight']);
    expect(fake.starts).toHaveLength(1);
  });

  it('容量满（subagent-limit）→ 阶段保持 pending + 播报；事件 kick 后自动重派', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    fake.failStartWith = { code: 'ACTIVATION_LIMIT_REACHED' };
    fake.failStartTimes = 1;
    const deps = depsOf(seeded.db, fake);
    const result = await dispatchStage({ roomId: seeded.roomId }, deps);
    expect(result).toMatchObject({ dispatched: false, reason: 'subagent-limit' });
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId)).toMatchObject({
      stageStatus: 'pending',
      stageChild: null,
      attempts: 0,
    });
    // N2：播报指引必须与「running 下 resume → 400」一致——等事件自动重派 / manual 用 advance
    const capacityMessage = systems(seeded.db, seeded.roomId).find((message) => message.content.includes('容量已满'));
    expect(capacityMessage?.content).toContain('自动重派');
    expect(capacityMessage?.content).toContain('advance');
    expect(capacityMessage?.content).not.toContain('resume');
    expect(capacityMessage?.content).not.toContain('手动 kick');

    // 容量释放（end 事件）→ kick 重派成功
    await pipelineKick(seeded.roomId, deps);
    expect(fake.starts).toHaveLength(2);
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId).stageStatus).toBe('running');
  });

  it('其余派发错误 → stage=error + paused + 播报', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    fake.failStartWith = { code: 'agent-preset/not-found' };
    fake.failStartTimes = 1;
    const deps = depsOf(seeded.db, fake);
    const result = await dispatchStage({ roomId: seeded.roomId }, deps);
    expect(result).toMatchObject({ dispatched: false, reason: 'dispatch-error' });
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId).stageStatus).toBe('error');
    expect(loadPipeline(seeded.db, seeded.roomId)!.status).toBe('paused');
    expect(systems(seeded.db, seeded.roomId).some((message) => message.content.includes('派发失败'))).toBe(true);
  });

  it('派发窗口内任务被取消 → task-changed（不假装 dispatched，M7）', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const taskId = seeded.tasks[0]!.taskId;
    fake.beforeActivationResolve = () => {
      fake.beforeActivationResolve = undefined; // 只触发一次（模拟 teardown/skip 抢在 appendBubble 前）
      finishRoomTask(seeded.db, { roomId: seeded.roomId, taskId, status: 'cancelled', now: seeded.gen.now() });
    };
    const result = await dispatchStage({ roomId: seeded.roomId }, deps);
    expect(result).toMatchObject({ dispatched: false, reason: 'task-changed', mode: 'spawn' });
    expect(result.childSessionId).toBe('child-1'); // 子会话已被拉起（派发无取消信号，O6 披露）
    // 台账不认这次派发：任务保持 cancelled 冻结，阶段未写成 running
    expect(taskRow(seeded.db, seeded.roomId, taskId)).toMatchObject({
      status: 'cancelled',
      stageStatus: 'pending',
      stageChild: null,
    });
    // 本次 child 的迟到 end 被 stage_child 守卫忽略
    const settled = await settle(seeded.db, deps, result.childSessionId!, 'completed');
    expect(settled.outcome).toBe('ignored');
  });
});

// ---- 状态机全分支 ------------------------------------------------------------------

describe('状态机：通过分支', () => {
  it('work 段 completed → 视同通过，下一阶段 pending 并自动派发', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const { settlement } = await passDev(seeded, deps);
    expect(settlement.outcome).toBe('passed');
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId)).toMatchObject({
      stage: 'review',
      stageStatus: 'running',
      attempts: 1,
      status: 'active',
    });
    expect(systems(seeded.db, seeded.roomId).some((message) => message.content.includes('dev 阶段通过，进入 review'))).toBe(true);
  });

  it('末段通过 → 任务 passed + 同一事务激活下一条（一房一 active 不变式）', async () => {
    const seeded = await seed({ stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], taskCount: 2 });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const dispatched = await dispatchFirst(seeded, deps);
    const settled = await settle(seeded.db, deps, dispatched.devChild, 'completed');
    expect(settled.outcome).toBe('passed');

    const first = taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId);
    expect(first).toMatchObject({ status: 'passed', stageStatus: 'passed', stageChild: null });
    const second = taskRow(seeded.db, seeded.roomId, seeded.tasks[1]!.taskId);
    expect(second).toMatchObject({ status: 'active', stage: 'dev', stageStatus: 'running', attempts: 1 });
    expect(second.seq).toBe(2);
    expect(systems(seeded.db, seeded.roomId).some((message) => message.content.includes('全部阶段完成，任务通过'))).toBe(true);
    expect(systems(seeded.db, seeded.roomId).some((message) => message.content.includes('任务 #2「任务2」：开始'))).toBe(true);
    const activeCount = seeded.db
      .prepare("SELECT COUNT(*) AS n FROM room_tasks WHERE room_id = ? AND status = 'active'")
      .get(seeded.roomId) as { n: number };
    expect(activeCount.n).toBe(1);
  });

  it('gate 判定 pass → 通过（判定先写阶段级，广播带 meta.pipeline）', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const passed = await passDev(seeded, deps);
    expect(passed.child).toBe('child-2'); // 下一阶段 review 已自动派发
    const settled = await settle(
      seeded.db,
      deps,
      passed.child!,
      'completed',
      '审查通过（证据 src/a.ts:1）\nPIPELINE_VERDICT: pass',
    );
    expect(settled.outcome).toBe('passed');
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId)).toMatchObject({
      stage: 'push',
      stageStatus: 'running',
      status: 'active',
    });
    const passMessage = systems(seeded.db, seeded.roomId).find((message) => message.content.includes('review 阶段通过'));
    expect(metaOf(passMessage)).toEqual({
      pipeline: { taskId: seeded.tasks[0]!.taskId, seq: 1, stage: 'review', round: 1 },
    });
  });
});

describe('状态机：失败分支（设计 §22.3 ③–⑥）', () => {
  async function seededGateFailure(maxAttempts = 3) {
    const seeded = await seed({
      stages: [
        { id: 'dev', role: 'Dev', kind: 'work' },
        { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
      ],
      maxAttempts,
    });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const passed = await passDev(seeded, deps);
    return { seeded, fake, deps, reviewChild: passed.child!, taskId: passed.taskId };
  }

  it('gate fail 且 attempts<max → 回 failTo pending、attempts+1、失败结论在 handoff，重派复用同一子会话', async () => {
    const { seeded, fake, deps, reviewChild, taskId } = await seededGateFailure();
    const settled = await settle(seeded.db, deps, reviewChild, 'completed', '缺少空密码校验\nPIPELINE_VERDICT: fail');
    expect(settled).toMatchObject({ outcome: 'redo', round: 2 });
    const row = taskRow(seeded.db, seeded.roomId, taskId);
    expect(row).toMatchObject({ stage: 'dev', stageStatus: 'running', attempts: 2, status: 'active' });
    expect(row.handoff).toContain('缺少空密码校验');
    expect(systems(seeded.db, seeded.roomId).some((message) => message.content.includes('回退 dev 重做（第 2 轮 / 上限 3 轮）'))).toBe(true);
    // M24 / D80：回退目标是单任务成员，它在本轮里已回 idle（child-1 仍在）→ 重派走 prompt 复用同一子会话，
    // 不再每阶段 spawn 新会话（重做轮上下文不丢）。只新增 review 的 1 次 spawn。
    expect(fake.starts).toHaveLength(2);
    expect(fake.prompts).toHaveLength(1);
    expect(fake.prompts[0]!.request.childSessionId).toBe('child-1');
    expect(fake.prompts[0]!.request.delivery).toBe('queue');
    expect(row.stageChild).toBe('child-1');
    // 续派简报带第 2 轮与上游失败结论（sticky 不带章程）
    const text = fake.prompts[0]!.request.content[0]!.text;
    expect(text).toContain('dev 阶段（第 2 轮）');
    expect(text).toContain('缺少空密码校验');
    expect(text).not.toContain('[TeamAgents 成员章程');
  });

  it('gate fail 耗尽（attempts>=max）→ 任务 failed + 队列 paused', async () => {
    const { seeded, fake, deps, reviewChild, taskId } = await seededGateFailure(1);
    const settled = await settle(seeded.db, deps, reviewChild, 'completed', 'PIPELINE_VERDICT: fail');
    expect(settled.outcome).toBe('exhausted');
    expect(taskRow(seeded.db, seeded.roomId, taskId)).toMatchObject({
      status: 'failed',
      stage: 'review',
      stageStatus: 'failed',
      attempts: 1,
    });
    expect(loadPipeline(seeded.db, seeded.roomId)!.status).toBe('paused');
    expect(fake.starts).toHaveLength(2); // 不再派发
    expect(systems(seeded.db, seeded.roomId).some((message) => message.content.includes('重做轮数已达上限'))).toBe(true);
  });

  it('stopReason=error → stage=error + paused（不耗 attempts）', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const passed = await passDev(seeded, deps);
    const settled = await settle(seeded.db, deps, passed.child!, 'error');
    expect(settled.outcome).toBe('error');
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId)).toMatchObject({
      stage: 'review',
      stageStatus: 'error',
      attempts: 1,
      stageChild: null,
    });
    expect(loadPipeline(seeded.db, seeded.roomId)!.status).toBe('paused');
    expect(fake.starts).toHaveLength(2); // 停在 error，没有后续派发
  });

  it('stopReason=max-tokens / refusal → 同样 stage=error + paused', async () => {
    for (const stopReason of ['max-tokens', 'refusal']) {
      const seeded = await seed();
      const fake = fakeSubagents();
      const deps = depsOf(seeded.db, fake);
      const passed = await passDev(seeded, deps);
      const settled = await settle(seeded.db, deps, passed.child!, stopReason);
      expect(settled.outcome).toBe('error');
      expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId).stageStatus).toBe('error');
      expect(loadPipeline(seeded.db, seeded.roomId)!.status).toBe('paused');
    }
  });

  it('stopReason=aborted → stage=aborted + paused；成员行按既有状态机置 ended', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const passed = await passDev(seeded, deps);
    const settled = await settle(seeded.db, deps, passed.child!, 'aborted');
    expect(settled.outcome).toBe('aborted');
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId)).toMatchObject({
      stageStatus: 'aborted',
      stageChild: null,
      attempts: 1,
    });
    expect(loadPipeline(seeded.db, seeded.roomId)!.status).toBe('paused');
    const memberStatus = seeded.db
      .prepare("SELECT member_status FROM room_members WHERE room_id = ? AND snapshot LIKE '%Reviewer%'")
      .get(seeded.roomId) as { member_status: string };
    expect(memberStatus.member_status).toBe('ended');
  });

  it('gate 判定缺失 → stage=error + paused（D47 / A2：不猜）', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const passed = await passDev(seeded, deps);
    const settled = await settle(seeded.db, deps, passed.child!, 'completed', '我觉得还行，通过吧。');
    expect(settled.outcome).toBe('error');
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId)).toMatchObject({
      stage: 'review',
      stageStatus: 'error',
      status: 'active',
    });
    expect(loadPipeline(seeded.db, seeded.roomId)!.status).toBe('paused');
    expect(systems(seeded.db, seeded.roomId).some((message) => message.content.includes('未包含判定标记'))).toBe(true);
  });

  it('lastAssistantMessage 缺失（gate completed）→ error + paused', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const passed = await passDev(seeded, deps);
    const settled = await settle(seeded.db, deps, passed.child!, 'completed');
    expect(settled.outcome).toBe('error');
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId).stageStatus).toBe('error');
  });

  it('maxAttempts=3 完整三轮链：首做 + 2 次重做，第 3 次 fail 才耗尽（failed+paused，M4）', async () => {
    const seeded = await seed({
      stages: [
        { id: 'dev', role: 'Dev', kind: 'work' },
        { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
      ],
      maxAttempts: 3,
    });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const taskId = seeded.tasks[0]!.taskId;
    const row = () => taskRow(seeded.db, seeded.roomId, taskId);

    // 第 1 轮：dev（attempts=1）→ review fail → 回 dev（attempts=2）
    const passed = await passDev(seeded, deps);
    expect(row()).toMatchObject({ stage: 'review', stageStatus: 'running', attempts: 1 });
    await settle(seeded.db, deps, passed.child!, 'completed', 'PIPELINE_VERDICT: fail');
    expect(row()).toMatchObject({ stage: 'dev', stageStatus: 'running', attempts: 2, status: 'active' });

    // 第 2 轮：dev → review fail → 回 dev（attempts=3）
    await settle(seeded.db, deps, row().stageChild!, 'completed');
    expect(row()).toMatchObject({ stage: 'review', stageStatus: 'running', attempts: 2 });
    await settle(seeded.db, deps, row().stageChild!, 'completed', 'PIPELINE_VERDICT: fail');
    expect(row()).toMatchObject({ stage: 'dev', stageStatus: 'running', attempts: 3, status: 'active' });

    // 第 3 轮：dev → review fail → 耗尽（第 3 行是最后一轮，不再回退）
    await settle(seeded.db, deps, row().stageChild!, 'completed');
    expect(row()).toMatchObject({ stage: 'review', stageStatus: 'running', attempts: 3 });
    const exhausted = await settle(seeded.db, deps, row().stageChild!, 'completed', 'PIPELINE_VERDICT: fail');
    expect(exhausted.outcome).toBe('exhausted');
    expect(row()).toMatchObject({ status: 'failed', stage: 'review', stageStatus: 'failed', attempts: 3 });
    expect(loadPipeline(seeded.db, seeded.roomId)!.status).toBe('paused');
    // M24 / D80：6 次派发 = dev/review 各 1 次 spawn（本轮内一直复用同一 child）+ 4 次 prompt 续派
    // （第 2 轮起 dev/review 各 2 次）；耗尽后不再派发。
    expect(fake.starts).toHaveLength(2);
    expect(fake.starts.map((spec) => spec.label)).toEqual(['Dev 角色', 'Reviewer 角色']);
    expect(fake.prompts.map((entry) => entry.request.childSessionId)).toEqual([
      'child-1',
      'child-2',
      'child-1',
      'child-2',
    ]);
  });

  it('failTo 脏数据指向 gate → 回退首个 work 段（M3 兜底，不放任 gate 重入）', async () => {
    const seeded = await seed({
      stages: [
        { id: 'dev', role: 'Dev', kind: 'work' },
        { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'review' }, // 绕过 create 的脏定义
      ],
      maxAttempts: 3,
    });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const passed = await passDev(seeded, deps);
    const settled = await settle(seeded.db, deps, passed.child!, 'completed', 'PIPELINE_VERDICT: fail');
    expect(settled.outcome).toBe('redo');
    expect(taskRow(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId)).toMatchObject({
      stage: 'dev',
      stageStatus: 'running',
      attempts: 2,
    });
  });
});

// ---- 简报组装 ---------------------------------------------------------------------

describe('简报组装（buildStageBriefing）', () => {
  it('taskLabel / gate 协议段 / 重做原因 / 上游交接包（轮次取档案来源，M1）', async () => {
    const scratch = tempScratch();
    const seeded = await seed({
      stages: [
        { id: 'dev', role: 'Dev', kind: 'work' },
        { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
      ],
      maxAttempts: 3,
      scratchDir: scratch, // 需要档案文件名反解上一阶段轮次（M10 口径）
    });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const passed = await passDev(seeded, deps);
    // 第 1 轮 review fail → 回 dev 第 2 轮（自动派发后 dev 正在 running）
    await settle(seeded.db, deps, passed.child!, 'completed', 'src/a.ts:10 缺少校验\nPIPELINE_VERDICT: fail');

    const task = getRoomTask(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId)!;
    expect(task.handoffPath).toContain(path.join('pipeline', task.taskId, '2-1-review.md'));
    const definition = loadPipeline(seeded.db, seeded.roomId)!.definition!;
    const devStage = definition.stages[0]!;
    const briefing = buildStageBriefing(
      { sessionId: seeded.roomId, teamName: '测试群', scratchDir: scratch, members: [] },
      definition,
      task,
      devStage,
    );
    expect(briefing.taskLabel).toBe('流水线任务 #1「任务1」· dev 阶段（第 2 轮）');
    expect(briefing.taskBody).toContain('[任务详情]');
    expect(briefing.taskBody).toContain('[本阶段要求]');
    // M1：交接包抬头与重做原因引用**上一轮实际轮次**（第 1 轮），不得出现「第 2 轮」的上一轮标注
    expect(briefing.context).toContain('[上游交接] 上一轮（第 1 轮）的结论摘要：');
    expect(briefing.context).toContain('[重做原因] 上一轮判定不通过（第 1 轮）');
    expect(briefing.context).not.toContain('上一轮（第 2 轮）');
    expect(briefing.promptText).toContain('[群聊]');
    expect(briefing.promptText).not.toContain('[TeamAgents 成员章程');
  });

  it('正常前进到后续段不误标 [重做原因]；无档案时抬头诚实降级（M8）', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    await passDev(seeded, deps); // dev → review（同一轮第 1 轮，scratch=NULL 无档案）
    const task = getRoomTask(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId)!;
    const definition = loadPipeline(seeded.db, seeded.roomId)!.definition!;
    const briefing = buildStageBriefing(
      { sessionId: seeded.roomId, teamName: '测试群', scratchDir: null, members: [] },
      definition,
      task,
      definition.stages[1]!,
    );
    // 无档案 → 无法确认是否紧邻上一阶段，不冒充「上一轮」（M8）
    expect(briefing.context).toContain('[上游交接] 最近一次阶段结论（未归档，来源轮次不可知）：');
    expect(briefing.context).not.toContain('上一轮（');
    expect(briefing.context).not.toContain('[重做原因]');
  });

  it('空回复阶段沿用旧 handoff 时，抬头不冒充「上一轮」而是说明来源（M8）', async () => {
    const scratch = tempScratch();
    const seeded = await seed({
      stages: [
        { id: 'dev', role: 'Dev', kind: 'work' },
        { id: 'mid', role: 'Dev', kind: 'work' },
        { id: 'gate', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
      ],
      scratchDir: scratch,
    });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const taskId = seeded.tasks[0]!.taskId;
    const row = () => taskRow(seeded.db, seeded.roomId, taskId);

    const first = await dispatchFirst(seeded, deps); // dev child-1（有结论 + 档案）
    await settle(seeded.db, deps, first.devChild, 'completed', 'dev 结论：登录接口完成\nD:\\repo\\login.cs');
    expect(row()).toMatchObject({ stage: 'mid', stageStatus: 'running' });
    const midChild = row().stageChild!;
    // mid 空回复：settlement 不覆盖 handoff/handoff_path（沿用 dev 的结论与档案）
    const midSettled = await settle(seeded.db, deps, midChild, 'completed', '');
    expect(midSettled.outcome).toBe('passed');
    expect(row()).toMatchObject({ stage: 'gate', stageStatus: 'running' });
    const current = getRoomTask(seeded.db, seeded.roomId, taskId)!;
    expect(current.handoff).toContain('dev 结论');
    expect(current.handoffPath).toContain(path.join('pipeline', taskId, '1-1-dev.md'));

    const definition = loadPipeline(seeded.db, seeded.roomId)!.definition!;
    const gateStage = definition.stages.find((stage) => stage.id === 'gate')!;
    const briefing = buildStageBriefing(
      { sessionId: seeded.roomId, teamName: '测试群', scratchDir: scratch, members: [] },
      definition,
      current,
      gateStage,
    );
    // 来源是更早的 dev 阶段（紧邻上一阶段 mid 空回复）→ 诚实文案，不写「上一轮」
    expect(briefing.context).toContain('[上游交接] 上一阶段未产出结论；最近一次归档见');
    expect(briefing.context).toContain('（dev 阶段第 1 轮）');
    expect(briefing.context).toContain('dev 结论：登录接口完成');
    expect(briefing.context).not.toContain('上一轮（');
  });

  it('多 failTo 环：正常前进经过另一 gate 的回退目标段时，不虚构「上一轮判定不通过」（M10）', async () => {
    const scratch = tempScratch();
    const seeded = await seed({
      stages: [
        { id: 'dev', role: 'Dev', kind: 'work' },
        { id: 'gate_a', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
        { id: 'work_b', role: 'Dev', kind: 'work' },
        { id: 'gate_c', role: 'Reviewer', kind: 'gate', failTo: 'work_b' },
      ],
      maxAttempts: 3,
      scratchDir: scratch,
    });
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const taskId = seeded.tasks[0]!.taskId;
    const row = () => taskRow(seeded.db, seeded.roomId, taskId);
    const taskOf = () => getRoomTask(seeded.db, seeded.roomId, taskId)!;
    const definitionOf = () => loadPipeline(seeded.db, seeded.roomId)!.definition!;
    const briefingOf = (stageId: string) => {
      const definition = definitionOf();
      const stage = definition.stages.find((candidate) => candidate.id === stageId)!;
      return buildStageBriefing(
        { sessionId: seeded.roomId, teamName: '测试群', scratchDir: scratch, members: [] },
        definition,
        taskOf(),
        stage,
      );
    };

    // 第 1 轮：dev → gate_a fail → 回 dev（第 2 轮）
    const first = await dispatchFirst(seeded, deps); // dev child-1
    await settle(seeded.db, deps, first.devChild, 'completed'); // → gate_a child-2
    await settle(seeded.db, deps, row().stageChild!, 'completed', 'PIPELINE_VERDICT: fail'); // → dev 第 2 轮 child-3
    expect(row()).toMatchObject({ stage: 'dev', attempts: 2, stageStatus: 'running' });

    // 第 2 轮：dev 通过 → gate_a 通过 → work_b（**正常前进**；work_b 恰是 gate_c 的回退目标）
    await settle(seeded.db, deps, row().stageChild!, 'completed'); // gate_a child-4
    await settle(seeded.db, deps, row().stageChild!, 'completed', 'PIPELINE_VERDICT: pass'); // work_b child-5
    expect(row()).toMatchObject({ stage: 'work_b', attempts: 2, stageStatus: 'running' });
    expect(taskOf().handoffPath).toContain(path.join('pipeline', taskId, '4-2-gate_a.md'));

    const normalBriefing = briefingOf('work_b');
    // 上一阶段是 gate_a（通过，第 2 轮）：抬头标第 2 轮，**不得**出现虚假的重做原因/失败判定
    expect(normalBriefing.context).toContain('[上游交接] 上一轮（第 2 轮）的结论摘要：');
    expect(normalBriefing.context).not.toContain('[重做原因]');
    expect(normalBriefing.context).not.toContain('判定不通过');

    // 继续：work_b 通过 → gate_c fail → 回 work_b 第 3 轮（真回退，此时必须有重做原因）
    await settle(seeded.db, deps, row().stageChild!, 'completed'); // gate_c child-6
    await settle(seeded.db, deps, row().stageChild!, 'completed', 'PIPELINE_VERDICT: fail'); // work_b 第 3 轮 child-7
    expect(row()).toMatchObject({ stage: 'work_b', attempts: 3, stageStatus: 'running' });
    expect(taskOf().handoffPath).toContain(path.join('pipeline', taskId, '6-2-gate_c.md'));
    const redoBriefing = briefingOf('work_b');
    expect(redoBriefing.context).toContain('[上游交接] 上一轮（第 2 轮）的结论摘要：');
    expect(redoBriefing.context).toContain('[重做原因] 上一轮判定不通过（第 2 轮）');
  });

  it('任务详情原样进入简报（create 校验已限 ≤30 行）', async () => {
    const seeded = await seed({ taskCount: 1 });
    const task = getRoomTask(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId)!;
    const definition = loadPipeline(seeded.db, seeded.roomId)!.definition!;
    const briefing = buildStageBriefing(
      { sessionId: seeded.roomId, teamName: null, scratchDir: null, members: [] },
      definition,
      task,
      firstWorkStage(definition)!,
    );
    expect(briefing.taskBody.split('\n').length).toBeLessThan(20);
  });

  it('30 行 detail 边界：整段原样进入 taskBody（不擅自截断，预算由 create 校验保证）', async () => {
    const detail = Array.from({ length: 30 }, (_item, index) => `验收点 ${index + 1}`).join('\n');
    const seeded = await seed({ taskCount: 1, firstDetail: detail });
    const task = getRoomTask(seeded.db, seeded.roomId, seeded.tasks[0]!.taskId)!;
    const definition = loadPipeline(seeded.db, seeded.roomId)!.definition!;
    const briefing = buildStageBriefing(
      { sessionId: seeded.roomId, teamName: null, scratchDir: null, members: [] },
      definition,
      task,
      firstWorkStage(definition)!,
    );
    expect(briefing.taskBody).toContain(detail);
    expect(briefing.taskBody).toContain('验收点 1');
    expect(briefing.taskBody).toContain('验收点 30');
  });
});

// ---- 状态辅助 / 暂停-恢复 ----------------------------------------------------------

describe('状态辅助', () => {
  it('resetStageToPending：error 阶段置回 pending 且清 stage_child、不改 attempts；终态行拒绝', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const passed = await passDev(seeded, deps);
    await settle(seeded.db, deps, passed.child!, 'error');
    const taskId = seeded.tasks[0]!.taskId;
    expect(taskRow(seeded.db, seeded.roomId, taskId).stageStatus).toBe('error');
    const ok = resetStageToPending(seeded.db, { roomId: seeded.roomId, taskId, now: seeded.gen.now() });
    expect(ok).toBe(true);
    expect(taskRow(seeded.db, seeded.roomId, taskId)).toMatchObject({ stageStatus: 'pending', stageChild: null, attempts: 1 });
    seeded.db.prepare("UPDATE room_tasks SET status = 'passed' WHERE room_id = ? AND task_id = ?").run(seeded.roomId, taskId);
    expect(resetStageToPending(seeded.db, { roomId: seeded.roomId, taskId, now: seeded.gen.now() })).toBe(false);
  });

  it('paused 结算照常记账（台账保真）但不再派发；resume 后 kick 补派', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    const dispatched = await dispatchFirst(seeded, deps);
    setPipelineStatus(seeded.db, seeded.roomId, 'paused');
    const settled = await settle(seeded.db, deps, dispatched.devChild, 'completed');
    expect(settled.outcome).toBe('passed');
    const taskId = seeded.tasks[0]!.taskId;
    expect(taskRow(seeded.db, seeded.roomId, taskId)).toMatchObject({ stage: 'review', stageStatus: 'pending' });
    expect(fake.starts).toHaveLength(1); // 没有新的 review 派发
    setPipelineStatus(seeded.db, seeded.roomId, 'running');
    await pipelineKick(seeded.roomId, deps);
    expect(fake.starts).toHaveLength(2);
    expect(taskRow(seeded.db, seeded.roomId, taskId).stageStatus).toBe('running');
  });

  it('kick 幂等：running 阶段 / 未声明流水线都不重复派发', async () => {
    const seeded = await seed();
    const fake = fakeSubagents();
    const deps = depsOf(seeded.db, fake);
    await dispatchStage({ roomId: seeded.roomId }, deps);
    await pipelineKick(seeded.roomId, deps);
    await pipelineKick(seeded.roomId, deps);
    expect(fake.starts).toHaveLength(1);
    // 未声明流水线的房间 kick 是 no-op
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev', description: '开发' }, gen);
    await enableRoom(db, { sessionId: 'room-x', roleIds: [role.id] }, ALWAYS);
    await pipelineKick('room-x', depsOf(db, fake));
    expect(fake.starts).toHaveLength(1);
  });
});
