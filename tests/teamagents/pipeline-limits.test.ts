// M14 / D64 任务板容量上限（设计 §24.5 / §24.11）：
// - `ROOM_TASK_LIMIT = 200` 常量与计数口径（room_tasks **全部行**，含 passed/failed/cancelled 终态）；
// - `createPipeline` 建前计数：199 行 → 通过（建完 200 行）、200 行 → 类型化拒绝且**不裁剪任何行**；
// - `describePipelineDataError('room-task-limit')` 三段式：错在哪（当前 N 行 / 上限 200）+ 正确姿势
//   （先 teardown 清历史，或换新会话）+ 当前状态；
// - `pipeline_status` 视图（REST `buildPipelineSnapshot` 与工具 `buildPipelineStatusPayload` 同源）
//   暴露 `taskCount`（实际行数）/ `taskLimit`（200）。
//
// 纯逻辑直测：内存 node:sqlite + 真迁移 + 注入确定性 id/时钟，不碰宿主。
// 「199 行 + 未声明流水线」用直接 INSERT 铺历史行（等价于定义被清/损坏后历史残留），
// 这正是 count 全部行口径要覆盖的真实场景（teardown 才会清空行，定义坏掉时行还在）。
import { describe, expect, it } from 'vitest';
import { createRole, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import {
  PipelineDataError,
  ROOM_TASK_LIMIT,
  countRoomTasks,
  createPipeline,
  getActiveRoomTask,
  listRoomTasks,
  type PipelineTaskIdGen,
} from '../../plugins/teamagents/src/pipeline-tasks.js';
import {
  buildPipelineSnapshot,
  buildPipelineStatusPayload,
  createPipelineForRoom,
  describePipelineDataError,
} from '../../plugins/teamagents/src/pipeline-api.js';
import type { PipelineDeps } from '../../plugins/teamagents/src/pipeline.js';
import type {
  SubagentActivationLike,
  SubagentPromptRequestLike,
  SubagentStartSpec,
  SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';
import { enableRoom } from '../../plugins/teamagents/src/rooms.js';
import { registerLeadTools, type LeadToolsDeps } from '../../plugins/teamagents/src/tools.js';
import type { PipelineDefinition } from '../../plugins/teamagents/src/validation.js';

function openDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

/** 最小 rooms 行（未声明流水线：pipeline 列保持 NULL） */
function seedRoom(db: NodeSqliteDb, id: string): void {
  db.prepare(
    "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity) VALUES (?, NULL, NULL, 'active', 'T0', 'T0')",
  ).run(id);
}

/** 确定性 id/时钟 */
function makeGen(): PipelineTaskIdGen {
  let n = 0;
  let tick = 0;
  return {
    taskId: () => `task-limit-${(n += 1)}`,
    now: () => `2026-12-03T02:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

const DEFINITION: PipelineDefinition = {
  stages: [{ id: 'dev', role: 'Dev', kind: 'work' }],
  autoAdvance: true,
  maxAttempts: 3,
};

const TERMINAL = ['passed', 'failed', 'cancelled'] as const;

/**
 * 直接铺历史任务行（模拟「定义被清/损坏但台账行残留」的房）。
 * 状态按 index 轮转终态与 queued——绝不产生 active 行（一房一 active 的 partial unique 会拦）。
 */
function seedHistory(db: NodeSqliteDb, roomId: string, count: number, alwaysTerminal = false): void {
  const insert = db.prepare(
    'INSERT INTO room_tasks (room_id, task_id, seq, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  for (let index = 0; index < count; index += 1) {
    const seq = index + 1;
    const status = alwaysTerminal ? TERMINAL[index % TERMINAL.length]! : index % 4 === 3 ? 'queued' : TERMINAL[index % TERMINAL.length]!;
    insert.run(roomId, `history-${seq}`, seq, `历史任务 ${seq}`, status, 'T0', 'T0');
  }
}

/** 断言 createPipeline 抛 room-task-limit，返回错误便于断文案 */
function expectLimitError(fn: () => unknown): PipelineDataError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(PipelineDataError);
    const pipelineError = error as PipelineDataError;
    expect(pipelineError.code).toBe('room-task-limit');
    return pipelineError;
  }
  throw new Error('期望 PipelineDataError(room-task-limit)，实际未抛错');
}

/** enable/createRole 要用的确定性 IdGen（与 pipeline-tasks 的 id/时钟分开，互不干扰） */
function makeIdGen(): IdGen {
  let n = 0;
  let tick = 0;
  return {
    roleId: () => `role-limit-${(n += 1)}`,
    teamId: () => `team-limit-${(n += 1)}`,
    now: () => `2026-12-03T05:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

/** 服务入口端到端用的假 subagents：容量拒绝发生在派发之前，这里一旦被调用就说明顺序错了 */
function rejectingSubagents(): SubagentsService & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async startActivation(_spec: SubagentStartSpec): Promise<SubagentActivationLike> {
      calls.push('startActivation');
      throw new Error('容量拒绝的 create 不应派发任何子会话');
    },
    async prompt(_request: SubagentPromptRequestLike): Promise<{ messageId?: unknown }> {
      calls.push('prompt');
      return { messageId: 'unexpected' };
    },
    interrupt(): void {},
  };
}

/** 工具注册的假 ctx（与 tools-pipeline.test.ts 同款最小形状）：收集 register 的 definition */
interface RegisteredTool {
  name: string;
  execute: (args: unknown, exec: unknown) => Promise<unknown>;
}

function mountLeadTools(deps: LeadToolsDeps): { tools: RegisteredTool[]; dispose: () => void } {
  const tools: RegisteredTool[] = [];
  const ctx = {
    tools: {
      register(definition: Omit<RegisteredTool, never>, _options: { when: () => boolean }) {
        tools.push({ name: definition.name, execute: definition.execute });
        return () => {};
      },
    },
  };
  const dispose = registerLeadTools(ctx as never, deps);
  return { tools, dispose };
}

describe('任务板容量上限（D64 / §24.5）', () => {
  it('服务入口端到端（合成 200 行）：pipeline_create 服务层三段式拒绝，rooms.pipeline 仍 NULL、行数不变', async () => {
    // 合成状态：正常流程单次 ≤50 条 × 一房一流水线 × teardown 清行，实际不可达 200 行；
    // 这里直接 INSERT 造 200 行（与 §24.11 的「合成状态验证」口径一致），只为守住防御分支。
    const db = openDb();
    const gen = makeIdGen();
    const dev = createRole(db, { name: 'Dev', description: '写代码', lifecycle: 'task' }, gen);
    await enableRoom(
      db,
      { sessionId: 'room-e2e', roleIds: [dev.id] },
      { sessionCheck: async () => ({ exists: true, blank: true }), gen },
    );
    seedHistory(db, 'room-e2e', ROOM_TASK_LIMIT);

    const subagents = rejectingSubagents();
    const deps: PipelineDeps = {
      openDb: () => db,
      gen,
      subagents,
      requestId: () => 'req-e2e',
      leadAgentOf: () => undefined,
    };

    let error: unknown;
    try {
      await createPipelineForRoom(deps, {
        roomId: 'room-e2e',
        body: { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], tasks: [{ title: '第 201 条' }] },
      });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(PipelineDataError);
    const limitError = error as PipelineDataError;
    expect(limitError.code).toBe('room-task-limit');

    // 三段式（工具/REST 共用映射）：错在哪（当前 200 / 本次 1 / 上限 200）+ 正确姿势 + 当前状态
    const triple = describePipelineDataError(limitError);
    expect(triple.summary).toContain(`当前 ${ROOM_TASK_LIMIT} 行`);
    expect(triple.summary).toContain('本次 1 条');
    expect(triple.summary).toContain(`上限 ${ROOM_TASK_LIMIT} 行`);
    expect(triple.hint).toContain('teardown');
    expect(triple.state).toContain('流水线未创建');
    expect(triple.state).toContain('不自动裁剪');

    // 台账/定义均未改动，且拒绝发生在派发之前
    expect(countRoomTasks(db, 'room-e2e')).toBe(ROOM_TASK_LIMIT);
    expect(db.prepare('SELECT pipeline FROM rooms WHERE id = ?').get('room-e2e')).toEqual({ pipeline: null });
    expect(subagents.calls).toEqual([]);
    db.close();
  });

  it('工具层端到端（合成 200 行）：teamagents_pipeline_create 经 adaptPipelineError 映射成三段式错误', async () => {
    // 上一条只到服务入口；这条真走工具 execute + tools.ts 的错误映射（adaptPipelineError），
    // 证明模型看到的是三段式 message 而不是「插件内部错误」。
    const db = openDb();
    const gen = makeIdGen();
    const dev = createRole(db, { name: 'Dev', description: '写代码', lifecycle: 'task' }, gen);
    await enableRoom(
      db,
      { sessionId: 'room-tool', roleIds: [dev.id] },
      { sessionCheck: async () => ({ exists: true, blank: true }), gen },
    );
    seedHistory(db, 'room-tool', ROOM_TASK_LIMIT);

    const subagents = rejectingSubagents();
    const deps: LeadToolsDeps = {
      openDb: () => db,
      gen,
      subagents,
      requestId: () => 'req-tool',
      leadAgentOf: () => undefined,
    };
    const mounted = mountLeadTools(deps);
    try {
      const tool = mounted.tools.find((entry) => entry.name === 'teamagents_pipeline_create');
      if (tool === undefined) throw new Error('teamagents_pipeline_create 未注册');

      let error: Error | undefined;
      try {
        await tool.execute(
          { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], tasks: [{ title: '第 201 条' }] },
          { agent: { id: 'room-tool' }, signal: new AbortController().signal },
        );
      } catch (caught) {
        error = caught as Error;
      }
      expect(error).toBeInstanceOf(Error);

      // 三段式：summary 段（错在哪）/ hint 段（正确姿势）/ state 段（当前状态），段间换行
      const lines = error!.message.split('\n');
      expect(lines).toHaveLength(3);
      expect(lines[0]).toContain(`当前 ${ROOM_TASK_LIMIT} 行`);
      expect(lines[0]).toContain('本次 1 条');
      expect(lines[0]).toContain(`上限 ${ROOM_TASK_LIMIT} 行`);
      expect(lines[1]).toContain('teardown');
      expect(lines[1]).toContain('新会话');
      expect(lines[2]).toContain('流水线未创建');
      expect(lines[2]).toContain('不自动裁剪');
      // 不是兜底的「插件内部错误」
      expect(error!.message).not.toContain('插件内部错误');

      // 台账/定义未动、未派发
      expect(countRoomTasks(db, 'room-tool')).toBe(ROOM_TASK_LIMIT);
      expect(db.prepare('SELECT pipeline FROM rooms WHERE id = ?').get('room-tool')).toEqual({ pipeline: null });
      expect(subagents.calls).toEqual([]);
    } finally {
      mounted.dispose();
      db.close();
    }
  });

  it('ROOM_TASK_LIMIT = 200；countRoomTasks 计数含终态行（passed/failed/cancelled）', () => {
    expect(ROOM_TASK_LIMIT).toBe(200);
    const db = openDb();
    seedRoom(db, 'room-count');
    // 3 行全部是终态（passed/failed/cancelled 轮转）
    seedHistory(db, 'room-count', 3);
    expect(countRoomTasks(db, 'room-count')).toBe(3);
    db.close();
  });

  it('199 行 → createPipeline 通过；建完恰为 200 行且历史行一行不少（不裁剪）', () => {
    const db = openDb();
    seedRoom(db, 'room-199');
    seedHistory(db, 'room-199', ROOM_TASK_LIMIT - 1);

    const created = createPipeline(db, {
      roomId: 'room-199',
      definition: DEFINITION,
      tasks: [{ title: '第 200 条' }],
      gen: makeGen(),
    });

    expect(created).toHaveLength(1);
    expect(created[0]!.seq).toBe(ROOM_TASK_LIMIT);
    expect(getActiveRoomTask(db, 'room-199')?.taskId).toBe(created[0]!.taskId);
    const all = listRoomTasks(db, 'room-199');
    expect(all).toHaveLength(ROOM_TASK_LIMIT);
    // 历史行原样保留（count 全部行的口径 = 不把终态当垃圾清掉）
    expect(all.filter((task) => task.taskId.startsWith('history-'))).toHaveLength(ROOM_TASK_LIMIT - 1);
    expect(all[0]!.title).toBe('历史任务 1');
    db.close();
  });

  it('200 行 → 类型化拒绝：错在哪（当前 200 / 上限 200）+ 正确姿势（teardown 或换新会话）+ 当前状态', () => {
    const db = openDb();
    seedRoom(db, 'room-200');
    seedHistory(db, 'room-200', ROOM_TASK_LIMIT);

    const error = expectLimitError(() =>
      createPipeline(db, {
        roomId: 'room-200',
        definition: DEFINITION,
        tasks: [{ title: '被拒绝的第 201 条' }],
        gen: makeGen(),
      }),
    );

    // 错在哪：带当前行数、本次条数与上限数字（修复轮 1：严格上限，余额不足也拒绝）
    expect(error.message).toContain(String(ROOM_TASK_LIMIT));
    expect(error.message).toContain(`${ROOM_TASK_LIMIT} 行`);
    expect(error.message).toContain('当前');
    expect(error.message).toContain('本次 1 条');
    expect(error.message).toContain('上限');
    // 正确姿势 + 当前状态（三段式映射，工具与 REST 共用）
    const triple = describePipelineDataError(error);
    expect(triple.summary).toBe(error.message);
    expect(triple.hint).toContain('teardown');
    expect(triple.hint).toContain('新会话');
    expect(triple.hint).toContain(String(ROOM_TASK_LIMIT));
    expect(triple.state.length).toBeGreaterThan(0);
    // 当前状态：create 被拒 → 流水线未创建、行数保持原样
    expect(triple.state).toContain('流水线未创建');
    expect(triple.state).toContain('不自动裁剪');

    // 不自动裁剪、也没有写入流水线定义（整批 rollback）
    expect(countRoomTasks(db, 'room-200')).toBe(ROOM_TASK_LIMIT);
    expect(db.prepare('SELECT pipeline FROM rooms WHERE id = ?').get('room-200')).toEqual({ pipeline: null });
    db.close();
  });

  it('终态行计入上限：200 行全是 passed/failed/cancelled 也照拒', () => {
    const db = openDb();
    seedRoom(db, 'room-terminal');
    seedHistory(db, 'room-terminal', ROOM_TASK_LIMIT, true);

    const all = listRoomTasks(db, 'room-terminal');
    expect(all.every((task) => ['passed', 'failed', 'cancelled'].includes(task.status))).toBe(true);
    const error = expectLimitError(() =>
      createPipeline(db, {
        roomId: 'room-terminal',
        definition: DEFINITION,
        tasks: [{ title: 'X' }],
        gen: makeGen(),
      }),
    );
    expect(error.message).toContain(`${ROOM_TASK_LIMIT} 行`);
    expect(countRoomTasks(db, 'room-terminal')).toBe(ROOM_TASK_LIMIT);
    db.close();
  });

  it('199 行全是终态也不拒绝（上限只卡 200，不因终态提前拒）', () => {
    const db = openDb();
    seedRoom(db, 'room-terminal-199');
    seedHistory(db, 'room-terminal-199', ROOM_TASK_LIMIT - 1, true);

    const created = createPipeline(db, {
      roomId: 'room-terminal-199',
      definition: DEFINITION,
      tasks: [{ title: '补满到 200' }],
      gen: makeGen(),
    });
    expect(created).toHaveLength(1);
    expect(countRoomTasks(db, 'room-terminal-199')).toBe(ROOM_TASK_LIMIT);
    db.close();
  });

  it('严格上限边界（修复轮 1）：150+50=200 通过 / 151+50=201 拒绝 / 199+1 通过 / 199+2 拒绝', () => {
    const db = openDb();

    // 150 + 50 = 200 → 恰好通过
    seedRoom(db, 'room-150-50');
    seedHistory(db, 'room-150-50', 150);
    const full = createPipeline(db, {
      roomId: 'room-150-50',
      definition: DEFINITION,
      tasks: Array.from({ length: 50 }, (_unused, index) => ({ title: `批量 ${index + 1}` })),
      gen: makeGen(),
    });
    expect(full).toHaveLength(50);
    expect(countRoomTasks(db, 'room-150-50')).toBe(ROOM_TASK_LIMIT);

    // 151 + 50 = 201 → 拒绝（余额不足，即使当前未满）
    seedRoom(db, 'room-151-50');
    seedHistory(db, 'room-151-50', 151);
    const rejected = expectLimitError(() =>
      createPipeline(db, {
        roomId: 'room-151-50',
        definition: DEFINITION,
        tasks: Array.from({ length: 50 }, (_unused, index) => ({ title: `批量 ${index + 1}` })),
        gen: makeGen(),
      }),
    );
    expect(rejected.message).toContain('当前 151 行');
    expect(rejected.message).toContain('本次 50 条');
    expect(rejected.message).toContain(`上限 ${ROOM_TASK_LIMIT} 行`);
    expect(countRoomTasks(db, 'room-151-50')).toBe(151);

    // 199 + 1 = 200 → 通过
    seedRoom(db, 'room-199-1');
    seedHistory(db, 'room-199-1', 199);
    expect(
      createPipeline(db, { roomId: 'room-199-1', definition: DEFINITION, tasks: [{ title: '补满' }], gen: makeGen() }),
    ).toHaveLength(1);
    expect(countRoomTasks(db, 'room-199-1')).toBe(ROOM_TASK_LIMIT);

    // 199 + 2 = 201 → 拒绝
    seedRoom(db, 'room-199-2');
    seedHistory(db, 'room-199-2', 199);
    const rejected2 = expectLimitError(() =>
      createPipeline(db, {
        roomId: 'room-199-2',
        definition: DEFINITION,
        tasks: [{ title: 'A' }, { title: 'B' }],
        gen: makeGen(),
      }),
    );
    expect(rejected2.message).toContain('当前 199 行');
    expect(rejected2.message).toContain('本次 2 条');
    expect(countRoomTasks(db, 'room-199-2')).toBe(199);

    db.close();
  });

  it('200 行 + 空任务列表 → 走既有 empty-task-list 拒绝（容量判定不抢先、不回归）', () => {
    const db = openDb();
    seedRoom(db, 'room-200-empty');
    seedHistory(db, 'room-200-empty', ROOM_TASK_LIMIT);

    // 200 + 0 = 200 不超上限 → 不进容量分支；空清单由 createRoomTasks 的既有守卫拒绝（整批回滚）
    try {
      createPipeline(db, { roomId: 'room-200-empty', definition: DEFINITION, tasks: [], gen: makeGen() });
      throw new Error('期望 empty-task-list 拒绝，实际通过');
    } catch (error) {
      expect(error).toBeInstanceOf(PipelineDataError);
      expect((error as PipelineDataError).code).toBe('empty-task-list');
    }
    expect(countRoomTasks(db, 'room-200-empty')).toBe(ROOM_TASK_LIMIT);
    expect(db.prepare('SELECT pipeline FROM rooms WHERE id = ?').get('room-200-empty')).toEqual({ pipeline: null });
    db.close();
  });

  it('pipeline_status 视图（REST + 工具同源）暴露 taskCount / taskLimit', () => {
    const db = openDb();
    seedRoom(db, 'room-status');
    seedHistory(db, 'room-status', ROOM_TASK_LIMIT - 1);
    createPipeline(db, { roomId: 'room-status', definition: DEFINITION, tasks: [{ title: 'A' }], gen: makeGen() });

    // REST 视图（GET /pipeline 的组装函数）
    const snapshot = buildPipelineSnapshot(db, 'room-status');
    if (!snapshot.enabled) throw new Error('流水线应当已声明');
    expect(snapshot.taskCount).toBe(ROOM_TASK_LIMIT);
    expect(snapshot.taskLimit).toBe(ROOM_TASK_LIMIT);
    expect(snapshot.taskCount).toBe(snapshot.tasks.length);
    expect(snapshot.progress.total).toBe(ROOM_TASK_LIMIT);

    // 工具视图（teamagents_pipeline_status 的组装函数）= 同构子集 + activeHandoff
    const status = buildPipelineStatusPayload(db, 'room-status');
    if (!status.enabled) throw new Error('流水线应当已声明');
    expect(status.taskCount).toBe(ROOM_TASK_LIMIT);
    expect(status.taskLimit).toBe(ROOM_TASK_LIMIT);
    expect(status.tasks).toHaveLength(ROOM_TASK_LIMIT);
    // 无 degraded 任务 → 不带 degradedHint 键（不制造空串噪声）
    expect('degradedHint' in status).toBe(false);

    // 未声明流水线的普通房间仍是只有 enabled:false 一态（零变化）
    seedRoom(db, 'room-plain');
    expect(buildPipelineSnapshot(db, 'room-plain')).toEqual({ enabled: false });
    expect(buildPipelineStatusPayload(db, 'room-plain')).toEqual({ enabled: false });
    db.close();
  });
});
