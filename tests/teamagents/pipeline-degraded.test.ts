// M14 / D66 结算降级显式化（设计 §24.7 / §24.11）：
// - Host：`room_tasks.handoff` 非空而 `handoff_path` 为 NULL → `pipeline_status.tasks[].degraded=true`
//   + `degradedReason='handoff-archive-failed'`；`handoff_path` 有值（档案已落盘）→ 不降级；
//   `handoff` 为空（无结论）→ 不降级；无 degraded 任务时结果**不带** `degradedHint` 键；
// - 工具结果末尾一行提示：错在哪（档案缺失、结论只在群聊）+ 正确姿势（读群消息）+ 当前状态（台账未受影响）；
// - Client：`tasks[].degraded` 缺失/类型不对按 false 归一（旧 Host 不崩），进度条对 degraded 任务
//   加一行提示（不弹窗、不改布局骨架），zh/en 两语文案齐平。
//
// 纯逻辑直测：内存 node:sqlite + 真迁移；Client 用 renderToStaticMarkup（vitest 只收 *.test.ts，
// JSX 一律 React.createElement，与 pipeline-ui.test.ts 同纪律）。
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { migrateSchema } from '../../plugins/teamagents/src/db.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import {
  createPipeline,
  getActiveRoomTask,
  getRoomTask,
  updateRoomTask,
  type PipelineTaskIdGen,
} from '../../plugins/teamagents/src/pipeline-tasks.js';
import {
  buildPipelineSnapshot,
  buildPipelineStatusPayload,
} from '../../plugins/teamagents/src/pipeline-api.js';
import type { PipelineDefinition } from '../../plugins/teamagents/src/validation.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { buildPipelineBar, parsePipelineSnapshot } from '../../plugins/teamagents/src/ui/pipeline-logic.js';
import { PipelineBarView } from '../../plugins/teamagents/src/ui/pipeline-bar.js';

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}

function openDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

function seedRoom(db: NodeSqliteDb, id: string): void {
  db.prepare(
    "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity) VALUES (?, NULL, NULL, 'active', 'T0', 'T0')",
  ).run(id);
}

function makeGen(): PipelineTaskIdGen {
  let n = 0;
  let tick = 0;
  return {
    taskId: () => `task-degraded-${(n += 1)}`,
    now: () => `2026-12-03T03:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

const DEFINITION: PipelineDefinition = {
  stages: [{ id: 'dev', role: 'Dev', kind: 'work' }],
  autoAdvance: true,
  maxAttempts: 3,
};

/** 建一条已声明流水线的房（1 条 active 任务或 tasks 条） */
function seedPipeline(db: NodeSqliteDb, roomId: string, taskTitles: readonly string[] = ['实现登录']): void {
  seedRoom(db, roomId);
  createPipeline(db, {
    roomId,
    definition: DEFINITION,
    tasks: taskTitles.map((title) => ({ title })),
    gen: makeGen(),
  });
}

/** 给任务打结算字段（active/queued 行都可更新；终态行才冻结） */
function patchTask(db: NodeSqliteDb, roomId: string, taskId: string, patch: { handoff?: string; handoffPath?: string | null }): void {
  const ok = updateRoomTask(db, { roomId, taskId, patch, now: 'T-patch' });
  if (!ok) throw new Error(`任务 ${taskId} 打补丁失败（终态行冻结？）`);
}

function activeTaskId(db: NodeSqliteDb, roomId: string): string {
  const task = getActiveRoomTask(db, roomId);
  if (task === undefined) throw new Error(`房间 ${roomId} 没有 active 任务`);
  return task.taskId;
}

// ———————————————— Host：两列派生 degraded ————————————————

describe('结算降级：room_tasks 两列派生 degraded（§24.7）', () => {
  it('handoff 有值 + handoff_path NULL → degraded=true + degradedReason=handoff-archive-failed', () => {
    const db = openDb();
    seedPipeline(db, 'room-degraded');
    patchTask(db, 'room-degraded', activeTaskId(db, 'room-degraded'), { handoff: '结论摘要：已实现并通过自测', handoffPath: null });

    const status = buildPipelineStatusPayload(db, 'room-degraded');
    if (!status.enabled) throw new Error('流水线应当已声明');
    const task = status.tasks[0]!;
    expect(task.degraded).toBe(true);
    expect(task.degradedReason).toBe('handoff-archive-failed');
    expect(task.handoffFirstLine).toContain('结论摘要');

    // 一行提示（三段式）：错在哪（档案缺失/结论只在群聊）+ 正确姿势（读群消息）+ 当前状态（台账未受影响）
    expect(status.degradedHint).toBeDefined();
    expect(status.degradedHint).toContain('#1');
    expect(status.degradedHint).toContain('群聊消息');
    expect(status.degradedHint).toContain('台账状态未受影响');
    // REST 快照（GET /pipeline）不下发提示行（那是工具结果的收尾提示）
    const snapshot = buildPipelineSnapshot(db, 'room-degraded');
    if (!snapshot.enabled) throw new Error('流水线应当已声明');
    expect('degradedHint' in snapshot).toBe(false);
    expect(snapshot.tasks[0]!.degraded).toBe(true);
    db.close();
  });

  it('handoff_path 有值（档案已落盘）→ 不降级；无 degraded 任务时不带 degradedHint 键', () => {
    const db = openDb();
    seedPipeline(db, 'room-archived');
    patchTask(db, 'room-archived', activeTaskId(db, 'room-archived'), {
      handoff: '结论摘要',
      handoffPath: '/tmp/scratch/pipeline/task-1/1-1-dev.md',
    });

    const status = buildPipelineStatusPayload(db, 'room-archived');
    if (!status.enabled) throw new Error('流水线应当已声明');
    expect(status.tasks[0]!.degraded).toBe(false);
    expect(status.tasks[0]!.degradedReason).toBeUndefined();
    expect('degradedHint' in status).toBe(false);
    db.close();
  });

  it('handoff 为空（无结论）→ 不降级：空摘要不是「有结论没档案」', () => {
    const db = openDb();
    seedPipeline(db, 'room-empty');
    // 新建任务默认 handoff=''、handoff_path=NULL：不得误报降级
    const status = buildPipelineStatusPayload(db, 'room-empty');
    if (!status.enabled) throw new Error('流水线应当已声明');
    expect(status.tasks[0]!.degraded).toBe(false);
    expect('degradedHint' in status).toBe(false);

    // 纯空白也算「无结论」（降级判定用 trim 后的内容）
    patchTask(db, 'room-empty', activeTaskId(db, 'room-empty'), { handoff: '  \n\t ', handoffPath: null });
    const after = buildPipelineStatusPayload(db, 'room-empty');
    if (!after.enabled) throw new Error('流水线应当已声明');
    expect(after.tasks[0]!.degraded).toBe(false);
    db.close();
  });

  it('多条 degraded：提示行列全部序号，计数与行数一致', () => {
    const db = openDb();
    seedPipeline(db, 'room-multi', ['任务 A', '任务 B']);
    const first = activeTaskId(db, 'room-multi');
    const queuedRow = db.prepare("SELECT task_id FROM room_tasks WHERE room_id = ? AND status = 'queued'").get('room-multi') as {
      task_id: string;
    };
    // 两条任务都模拟「结算有结论但档案落盘失败」
    patchTask(db, 'room-multi', first, { handoff: '第一条结论', handoffPath: null });
    patchTask(db, 'room-multi', queuedRow.task_id, { handoff: '第二条结论', handoffPath: null });

    const status = buildPipelineStatusPayload(db, 'room-multi');
    if (!status.enabled) throw new Error('流水线应当已声明');
    expect(status.tasks.map((task) => task.degraded)).toEqual([true, true]);
    expect(status.degradedHint).toContain('有 2 个任务');
    expect(status.degradedHint).toContain('#1、#2');
    db.close();
  });

  it('降级不影响台账状态：任务状态/阶段/attempts 原样（只加展示字段）', () => {
    const db = openDb();
    seedPipeline(db, 'room-state');
    const taskId = activeTaskId(db, 'room-state');
    patchTask(db, 'room-state', taskId, { handoff: '结论', handoffPath: null });

    const task = getRoomTask(db, 'room-state', taskId)!;
    expect(task.status).toBe('active');
    expect(task.stageStatus).toBe('pending');
    expect(task.attempts).toBe(0);
    expect(task.handoffPath).toBeNull();
    const status = buildPipelineStatusPayload(db, 'room-state');
    if (!status.enabled) throw new Error('流水线应当已声明');
    expect(status.tasks[0]!.status).toBe('active');
    expect(status.progress).toEqual({ total: 1, done: 0, activeSeq: 1 });
    db.close();
  });
});

// ———————————————— Client：字段缺失归一 + 一行提示 ————————————————

/** 契约示例形状的原始 GET /pipeline 响应体（tasks 可覆盖） */
function rawBody(tasks: unknown[], activeSeq = 1): unknown {
  return {
    enabled: true,
    pipeline: { stages: [{ id: 'dev', role: '开发者', kind: 'work', fresh: true, failTo: null }], autoAdvance: true, maxAttempts: 3 },
    pipelineStatus: 'running',
    progress: { total: tasks.length, done: 0, activeSeq },
    tasks,
  };
}

function rawTask(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    taskId: 'task-1',
    seq: 1,
    title: '实现登录',
    stage: 'dev',
    stageStatus: 'running',
    attempts: 1,
    status: 'active',
    artifactCount: 0,
    handoffFirstLine: '',
    ...overrides,
  };
}

describe('结算降级 Client 归一与提示（D66 / §24.9）', () => {
  it('旧 Host 缺 degraded 键 → 按 false 归一，不崩、不提示', () => {
    const parsed = parsePipelineSnapshot(rawBody([rawTask()]));
    if (parsed === null || parsed.enabled !== true) throw new Error('应当解析为 enabled:true');
    expect(parsed.tasks[0]!.degraded).toBe(false);
    const model = buildPipelineBar(parsed);
    if (model === null) throw new Error('应当有进度条模型');
    expect(model.degraded).toBeNull();
    const html = renderToStaticMarkup(React.createElement(PipelineBarView, { t: tr(), model, interactive: false }));
    expect(html).not.toContain('结论只在群聊可见');
    expect(html).not.toContain('data-degraded');
  });

  it('degraded 类型不对（字符串等脏值）→ false；true → 进度条模型带最近一条 degraded 任务', () => {
    const dirty = parsePipelineSnapshot(rawBody([rawTask({ degraded: 'yes' })]));
    if (dirty === null || dirty.enabled !== true) throw new Error('应当解析为 enabled:true');
    expect(dirty.tasks[0]!.degraded).toBe(false);

    const parsed = parsePipelineSnapshot(
      rawBody(
        [
          rawTask({ taskId: 'task-1', seq: 1, status: 'passed', stageStatus: 'passed', degraded: true }),
          rawTask({ taskId: 'task-2', seq: 2, degraded: false }),
          rawTask({ taskId: 'task-3', seq: 3, status: 'passed', stageStatus: 'passed', degraded: true }),
        ],
        2,
      ),
    );
    if (parsed === null || parsed.enabled !== true) throw new Error('应当解析为 enabled:true');
    const model = buildPipelineBar(parsed);
    if (model === null) throw new Error('应当有进度条模型');
    // 焦点是 active 任务（seq 2），但仍能看到最近一条降级任务（seq 3）的提示
    expect(model.seq).toBe(2);
    expect(model.degraded).toEqual({ seq: 3 });
  });

  it('进度条对 degraded 任务渲染一行提示（复用 notice 样式，不弹窗/不改骨架）；无降级不渲染', () => {
    const parsed = parsePipelineSnapshot(
      rawBody([rawTask({ taskId: 'task-2', seq: 2, status: 'passed', stageStatus: 'passed', degraded: true }), rawTask({ taskId: 'task-3', seq: 3 })]),
    );
    if (parsed === null || parsed.enabled !== true) throw new Error('应当解析为 enabled:true');
    const model = buildPipelineBar(parsed);
    if (model === null) throw new Error('应当有进度条模型');

    const html = renderToStaticMarkup(React.createElement(PipelineBarView, { t: tr(), model, interactive: false }));
    const expected = interpolate(TEXTS.zh['pipeline.bar.degraded']!, { seq: 2 });
    expect(html).toContain(expected);
    expect(html).toContain('data-degraded="true"');
  });

  it('i18n 中英双语键齐平：都含 {seq} 占位，插值后带任务序号', () => {
    for (const locale of ['zh', 'en'] as const) {
      expect(TEXTS[locale]['pipeline.bar.degraded']?.trim(), locale).toBeTruthy();
      expect(TEXTS[locale]['pipeline.bar.degraded'], locale).toContain('{seq}');
    }
    expect(interpolate(TEXTS.zh['pipeline.bar.degraded']!, { seq: 7 })).toContain('任务 7');
    expect(interpolate(TEXTS.zh['pipeline.bar.degraded']!, { seq: 7 })).toContain('群聊');
    expect(interpolate(TEXTS.en['pipeline.bar.degraded']!, { seq: 7 })).toContain('Task 7');
    expect(interpolate(TEXTS.en['pipeline.bar.degraded']!, { seq: 7 })).toContain('chat');
  });
});
