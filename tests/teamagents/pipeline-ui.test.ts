// M12 开发流水线 Client 半（T4）的纯逻辑 + 展示层 + 轮询接线回归：
// - pipeline-logic：GET /pipeline 防御解析（fresh 缺省降级 / 坏行跳过 / progress 推导）、
//   进度条模型（fresh vs sticky 形状、轮次、失败摘要、按钮出现条件矩阵）、meta.pipeline 徽标解析、
//   control / reset-team 回执解析与请求折叠（绝不抛错）；
// - pipeline-bar / chat-view：进度条渲染断言（形状符号、sticky title、红摘要、按钮矩阵、
//   system 播报徽标、{enabled:false} 整个不渲染）；
// - room-store：页签打开时与 state 同拍 2s 拉 GET /pipeline、页签未选中不拉、失败静默不污染
//   房间失败计数、切会话/外部 disable 复位。
// 展示层用 renderToStaticMarkup（vitest 只收 *.test.ts，JSX 一律 React.createElement）。
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { TaHttpError } from '../../plugins/teamagents/src/ui/ta-fetch.js';
import {
  buildPipelineBar,
  controlFailureText,
  parseControlReceipt,
  parsePipelineMeta,
  parsePipelineSnapshot,
  parseResetTeamReceipt,
  pipelineConfirmCopy,
  pipelineNoticeText,
  pipelineResetNoticeText,
  requestPipelineControl,
  requestResetTeam,
  runPipelineAction,
  runResetTeamAction,
  stageGlyph,
  type PipelineControlApi,
  type PipelineControlBody,
  type PipelineStageDefinition,
  type PipelineSnapshot,
  type PipelineTask,
} from '../../plugins/teamagents/src/ui/pipeline-logic.js';
import { PipelineBar, PipelineBarView, ResetTeamButton } from '../../plugins/teamagents/src/ui/pipeline-bar.js';
import { MemberBarView } from '../../plugins/teamagents/src/ui/member-bar.js';
import { createTaMemberApi, createTaPipelineApi, createTaRoomApi } from '../../plugins/teamagents/src/ui/room-api.js';
import { MessageBubble, TeamChatView } from '../../plugins/teamagents/src/ui/chat-view.js';
import {
  EMPTY_MEMBER_INTERACTIONS,
  parseMessagesPage,
  parseRebuildResult,
  requestMemberRebuild,
  type MemberBarEntry,
  type MemberInterruptApi,
  type RoomMessage,
} from '../../plugins/teamagents/src/ui/room-logic.js';
import {
  createRoomTracker,
  type RoomApi,
  type RoomTracker,
  type RoomTrackerSnapshot,
} from '../../plugins/teamagents/src/ui/room-store.js';

const NO_TRIPLE = { summary: null, hint: null, state: null } as const;

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}

// ———————————————— 假数据装配 ————————————————

function stage(
  id: string,
  kind: 'work' | 'gate' = 'work',
  fresh = true,
  failTo: string | null = null,
): PipelineStageDefinition {
  return { id, role: `${id}-role`, kind, fresh, failTo };
}

/** 默认四段（与契约示例同形）：dev/review/test fresh（下次派发新会话），push sticky（复用会话） */
function defaultStages(): PipelineStageDefinition[] {
  return [stage('dev'), stage('review', 'gate', true, 'dev'), stage('test', 'gate', true, 'dev'), stage('push', 'work', false)];
}

function task(overrides: Partial<PipelineTask> = {}): PipelineTask {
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
    // M14 / D66：新增 degraded 字段；既有用例的本行是唯一受影响处（最小追加）
    degraded: false,
    ...overrides,
  };
}

function enabledSnapshot(options: {
  stages?: PipelineStageDefinition[];
  status?: 'running' | 'paused';
  tasks?: PipelineTask[];
  progress?: Partial<{ total: number; done: number; activeSeq: number | null }>;
  maxAttempts?: number;
} = {}): PipelineSnapshot {
  const stages = options.stages ?? defaultStages();
  const tasks = options.tasks ?? [task()];
  const active = tasks.find((item) => item.status === 'active');
  const done = tasks.filter((item) => item.status === 'passed').length;
  return {
    enabled: true,
    pipeline: { stages, autoAdvance: true, maxAttempts: options.maxAttempts ?? 3 },
    pipelineStatus: options.status ?? 'running',
    progress: { total: tasks.length, done, activeSeq: active === undefined ? null : active.seq, ...options.progress },
    tasks,
  };
}

/** 契约示例形状的原始响应体（解析用） */
function rawEnabledBody(): unknown {
  return {
    enabled: true,
    pipeline: {
      stages: [
        { id: 'dev', role: '开发者', kind: 'work', fresh: true, failTo: null },
        { id: 'review', role: '评审者', kind: 'gate', fresh: true, failTo: 'dev' },
        { id: 'test', role: '评审者', kind: 'gate', fresh: true, failTo: 'dev' },
        { id: 'push', role: '发布员', kind: 'work', fresh: false, failTo: null },
      ],
      autoAdvance: true,
      maxAttempts: 3,
    },
    pipelineStatus: 'running',
    progress: { total: 12, done: 3, activeSeq: 4 },
    tasks: [
      {
        taskId: 'task-4',
        seq: 4,
        title: '实现登录接口',
        stage: 'review',
        stageStatus: 'running',
        attempts: 1,
        status: 'active',
        artifactCount: 2,
        handoffFirstLine: 'review 阶段判定不通过：缺少空密码校验',
      },
    ],
  };
}

// ———————————————— 1. GET /pipeline 防御解析 ————————————————

describe('parsePipelineSnapshot：GET /pipeline 防御解析', () => {
  it('未声明流水线：{enabled:false} 原样采纳（恒 200 的两态之一）', () => {
    expect(parsePipelineSnapshot({ enabled: false })).toEqual({ enabled: false });
  });

  it('契约正文：阶段 fresh/failTo、autoAdvance/maxAttempts、pipelineStatus、progress、tasks 全量带出', () => {
    const parsed = parsePipelineSnapshot(rawEnabledBody());
    expect(parsed).not.toBeNull();
    if (parsed === null || parsed.enabled !== true) throw new Error('应当解析为 enabled:true');
    expect(parsed.pipeline.stages.map((item) => [item.id, item.kind, item.fresh, item.failTo])).toEqual([
      ['dev', 'work', true, null],
      ['review', 'gate', true, 'dev'],
      ['test', 'gate', true, 'dev'],
      ['push', 'work', false, null],
    ]);
    expect(parsed.pipeline.autoAdvance).toBe(true);
    expect(parsed.pipeline.maxAttempts).toBe(3);
    expect(parsed.pipelineStatus).toBe('running');
    expect(parsed.progress).toEqual({ total: 12, done: 3, activeSeq: 4 });
    expect(parsed.tasks).toEqual([
      {
        taskId: 'task-4',
        seq: 4,
        title: '实现登录接口',
        stage: 'review',
        stageStatus: 'running',
        attempts: 1,
        status: 'active',
        artifactCount: 2,
        handoffFirstLine: 'review 阶段判定不通过：缺少空密码校验',
        // M14 / D66：新增 degraded（原始体未带该键 → 归一 false；最小追加）
        degraded: false,
      },
    ]);
  });

  it('fresh 缺省 / 非布尔按 true（新会话）降级；kind 未知按 work；failTo 缺失按 null', () => {
    const parsed = parsePipelineSnapshot({
      enabled: true,
      pipeline: { stages: [{ id: 's1', role: 'r', kind: 'weird' }, { id: 's2', role: 'r', fresh: 'no' }] },
      pipelineStatus: 'odd',
      tasks: [],
    });
    if (parsed === null || parsed.enabled !== true) throw new Error('应当解析为 enabled:true');
    expect(parsed.pipeline.stages.map((item) => [item.fresh, item.kind, item.failTo])).toEqual([
      [true, 'work', null],
      [true, 'work', null],
    ]);
    // pipelineStatus 未知按 running（只有 paused 是另一态）；maxAttempts 缺失按缺省 3
    expect(parsed.pipelineStatus).toBe('running');
    expect(parsed.pipeline.maxAttempts).toBe(3);
  });

  it('maxAttempts 越界/非整数按缺省 3；paused 原样保留', () => {
    for (const maxAttempts of [0, 6, 2.5, 'x']) {
      const parsed = parsePipelineSnapshot({
        enabled: true,
        pipeline: { stages: [stage('dev')], maxAttempts },
        pipelineStatus: 'paused',
        tasks: [],
      });
      if (parsed === null || parsed.enabled !== true) throw new Error('应当解析为 enabled:true');
      expect(parsed.pipeline.maxAttempts, String(maxAttempts)).toBe(3);
      expect(parsed.pipelineStatus).toBe('paused');
    }
  });

  it('整包不认：非对象 / enabled 非布尔 / 缺 pipeline / stages 非数组 → null（流水线 UI 不渲染）', () => {
    expect(parsePipelineSnapshot(null)).toBeNull();
    expect(parsePipelineSnapshot('x')).toBeNull();
    expect(parsePipelineSnapshot([])).toBeNull();
    expect(parsePipelineSnapshot({})).toBeNull();
    expect(parsePipelineSnapshot({ enabled: 'true' })).toBeNull();
    expect(parsePipelineSnapshot({ enabled: true })).toBeNull();
    expect(parsePipelineSnapshot({ enabled: true, pipeline: {} })).toBeNull();
    expect(parsePipelineSnapshot({ enabled: true, pipeline: { stages: 'x' } })).toBeNull();
  });

  it('单条任务/阶段坏行跳过；未知 stageStatus/status 退保守值；handoffFirstLine 缺失按空串', () => {
    const parsed = parsePipelineSnapshot({
      enabled: true,
      pipeline: { stages: [{ id: 'dev', role: 'r' }, { role: '缺 id' }, null] },
      pipelineStatus: 'running',
      tasks: [
        { taskId: 't1', seq: 1, stage: 'dev', stageStatus: 'exploded', status: 'weird' },
        { taskId: 't2', seq: 0 }, // 坏 seq：跳过
        { seq: 2 }, // 缺 taskId：跳过
        null,
      ],
    });
    if (parsed === null || parsed.enabled !== true) throw new Error('应当解析为 enabled:true');
    expect(parsed.pipeline.stages.map((item) => item.id)).toEqual(['dev']);
    expect(parsed.tasks).toHaveLength(1);
    expect(parsed.tasks[0]).toMatchObject({
      taskId: 't1',
      seq: 1,
      stage: 'dev',
      stageStatus: 'pending',
      status: 'queued',
      title: '',
      attempts: 0,
      artifactCount: 0,
      handoffFirstLine: '',
    });
  });

  it('progress 缺失时按任务表推导（total/done/activeSeq），activeSeq 缺省保持 null', () => {
    const derived = parsePipelineSnapshot({
      enabled: true,
      pipeline: { stages: [stage('dev')] },
      pipelineStatus: 'running',
      tasks: [
        task({ taskId: 'a', seq: 1, status: 'passed', stageStatus: 'passed' }),
        task({ taskId: 'b', seq: 2, status: 'active' }),
      ],
    });
    if (derived === null || derived.enabled !== true) throw new Error('应当解析为 enabled:true');
    expect(derived.progress).toEqual({ total: 2, done: 1, activeSeq: 2 });
    const noActive = parsePipelineSnapshot({
      enabled: true,
      pipeline: { stages: [stage('dev')] },
      pipelineStatus: 'paused',
      tasks: [task({ taskId: 'a', seq: 1, status: 'passed', stageStatus: 'passed' })],
    });
    if (noActive === null || noActive.enabled !== true) throw new Error('应当解析为 enabled:true');
    expect(noActive.progress).toEqual({ total: 1, done: 1, activeSeq: null });
  });

  it('M7 progress 与 tasks 交叉校验：任一不一致（done>total / total<任务行数）以 tasks 为准；activeSeq 指向不存在任务时退任务行', () => {
    const dirty = parsePipelineSnapshot({
      enabled: true,
      pipeline: { stages: [stage('dev')] },
      pipelineStatus: 'running',
      progress: { total: 2, done: 3, activeSeq: 99 },
      tasks: [
        task({ taskId: 'a', seq: 1, status: 'passed', stageStatus: 'passed' }),
        task({ taskId: 'b', seq: 2, status: 'active' }),
      ],
    });
    if (dirty === null || dirty.enabled !== true) throw new Error('应当解析为 enabled:true');
    expect(dirty.progress).toEqual({ total: 2, done: 1, activeSeq: 2 });

    const shortTotal = parsePipelineSnapshot({
      enabled: true,
      pipeline: { stages: [stage('dev')] },
      pipelineStatus: 'running',
      progress: { total: 1, done: 0, activeSeq: null },
      tasks: [
        task({ taskId: 'a', seq: 1, status: 'passed', stageStatus: 'passed' }),
        task({ taskId: 'b', seq: 2, status: 'queued', stage: '', stageStatus: 'pending', attempts: 0 }),
      ],
    });
    if (shortTotal === null || shortTotal.enabled !== true) throw new Error('应当解析为 enabled:true');
    expect(shortTotal.progress).toEqual({ total: 2, done: 1, activeSeq: null });
  });
});

// ———————————————— 2. meta.pipeline 徽标解析 ————————————————

describe('parsePipelineMeta / readMeta 扩展：system 播报徽标（不破坏既有 meta）', () => {
  it('契约形状 {taskId, seq, stage, round} → 徽标数据；round 缺失按 1', () => {
    expect(parsePipelineMeta({ taskId: 'task-1', seq: 3, stage: 'review', round: 2 })).toEqual({
      taskId: 'task-1',
      seq: 3,
      stage: 'review',
      round: 2,
    });
    expect(parsePipelineMeta({ seq: 3, stage: 'review' })).toMatchObject({ taskId: '', seq: 3, round: 1 });
  });

  it('形状不对 → null（调用方忽略该键，不拒整条消息）', () => {
    expect(parsePipelineMeta(null)).toBeNull();
    expect(parsePipelineMeta('x')).toBeNull();
    expect(parsePipelineMeta({ stage: 'review' })).toBeNull(); // 缺 seq
    expect(parsePipelineMeta({ seq: 0, stage: 'review' })).toBeNull(); // seq 0 非法
    expect(parsePipelineMeta({ seq: 2, stage: '' })).toBeNull(); // stage 空
    expect(parsePipelineMeta({ seq: 2, stage: 'review', round: 0 })).toMatchObject({ round: 1 });
  });

  it('parseMessagesPage：meta.pipeline 进消息；形状不对时忽略该键但保留消息与既有 meta', () => {
    const page = parseMessagesPage({
      messages: [
        {
          seq: 1,
          kind: 'system',
          authorName: '系统',
          authorColor: null,
          content: '流水线 · 任务 3「实现登录」：review 阶段判定不通过',
          ts: '2026-12-02T00:00:00.000Z',
          meta: {
            pipeline: { taskId: 'task-3', seq: 3, stage: 'review', round: 2 },
            mentions: ['Dev'],
            to_role: 'Dev',
            artifacts: ['F:\\mltrunk\\.teamagents\\s1\\report.md'],
          },
        },
        {
          seq: 2,
          kind: 'system',
          authorName: '系统',
          authorColor: null,
          content: '坏 pipeline 形状',
          ts: '2026-12-02T00:00:01.000Z',
          meta: { pipeline: { seq: 'x' }, to_role: 'Dev' },
        },
      ],
      lastSeq: 2,
    });
    expect(page).not.toBeNull();
    expect(page!.messages[0]!.meta).toEqual({
      mentions: ['Dev'],
      to_role: 'Dev',
      artifacts: ['F:\\mltrunk\\.teamagents\\s1\\report.md'],
      pipeline: { taskId: 'task-3', seq: 3, stage: 'review', round: 2 },
    });
    // 坏 pipeline 键被忽略：消息保留、to_role 照常、pipeline 不出现
    expect(page!.messages[1]!.meta).toEqual({ to_role: 'Dev' });
    expect(page!.messages[1]!.meta?.pipeline).toBeUndefined();
  });

  it('既有 meta 语义不变：mentions 非字符串数组仍拒整条消息（pipeline 扩展不放宽其它字段）', () => {
    expect(
      parseMessagesPage({
        messages: [
          {
            seq: 1,
            kind: 'lead',
            authorName: 'Lead',
            authorColor: null,
            content: 'x',
            ts: '2026-12-02T00:00:00.000Z',
            meta: { mentions: [1] },
          },
        ],
        lastSeq: 1,
      }),
    ).toBeNull();
  });
});

// ———————————————— 3. 进度条视图模型 ————————————————

describe('buildPipelineBar：进度条模型（形状 / 轮次 / 失败摘要 / 无 active）', () => {
  it('null 与 {enabled:false} → null（整个流水线 UI 不渲染，普通房间零变化）', () => {
    expect(buildPipelineBar(null)).toBeNull();
    expect(buildPipelineBar(undefined)).toBeNull();
    expect(buildPipelineBar({ enabled: false })).toBeNull();
  });

  it('fresh ○/●/✓ 与 sticky ◇/◆/✓：之前的阶段 = ✓，当前 = 任务 stageStatus，之后 = 未到', () => {
    const snapshot = enabledSnapshot({
      tasks: [task({ seq: 2, stage: 'review', stageStatus: 'running', attempts: 2 })],
      progress: { total: 12, done: 1, activeSeq: 2 },
    });
    const model = buildPipelineBar(snapshot)!;
    expect(model.stages.map((item) => [item.id, item.fresh, item.state, item.glyph])).toEqual([
      ['dev', true, 'passed', '✓'],
      ['review', true, 'running', '●'],
      ['test', true, 'pending', '○'],
      ['push', false, 'pending', '◇'],
    ]);
    expect(model.stages[1]!.current).toBe(true);
    expect(model.seq).toBe(2);
    expect(model.total).toBe(12);
    expect(model.done).toBe(1);
    expect(model.title).toBe('实现登录');
    expect(model.round).toBe(2);
    expect(model.maxAttempts).toBe(3);
  });

  it('sticky 当前阶段进行中：◆（形状区分会话策略，不是 ●）', () => {
    const model = buildPipelineBar(
      enabledSnapshot({ tasks: [task({ stage: 'push', stageStatus: 'running' })] }),
    )!;
    expect(model.stages[3]).toMatchObject({ id: 'push', fresh: false, state: 'running', glyph: '◆' });
    expect(model.stages[2]).toMatchObject({ id: 'test', state: 'passed', glyph: '✓' });
  });

  it('failed / error / aborted：当前阶段 ✗ + 红色摘要取 handoffFirstLine；active 时 retry 出现', () => {
    const handoff = 'review 阶段判定不通过：缺少空密码校验（已重做 3 轮，达到上限，队列已暂停）';
    for (const stageStatus of ['failed', 'error', 'aborted'] as const) {
      const model = buildPipelineBar(
        enabledSnapshot({
          status: 'paused',
          tasks: [task({ stage: 'review', stageStatus, attempts: 3, handoffFirstLine: handoff })],
        }),
      )!;
      expect(model.stages[1], stageStatus).toMatchObject({ state: stageStatus, glyph: '✗' });
      expect(model.failure, stageStatus).toBe(handoff);
      expect(model.canRetry, stageStatus).toBe(true);
      expect(model.canPause).toBe(false);
      expect(model.canResume).toBe(true);
    }
  });

  it('失败摘要为空串时不渲染红行（空态不占位）', () => {
    const model = buildPipelineBar(
      enabledSnapshot({ tasks: [task({ stage: 'review', stageStatus: 'error', handoffFirstLine: '' })] }),
    )!;
    expect(model.failure).toBeNull();
    expect(model.canRetry).toBe(true);
  });

  it('任务 failed（active 已空）：焦点落到最近一个 failed 任务，摘要与 retry/skip 仍可达', () => {
    const model = buildPipelineBar(
      enabledSnapshot({
        status: 'paused',
        progress: { total: 3, done: 1, activeSeq: null },
        tasks: [
          task({ taskId: 't1', seq: 1, status: 'passed', stage: 'push', stageStatus: 'passed' }),
          task({ taskId: 't2', seq: 2, status: 'failed', stage: 'test', stageStatus: 'failed', attempts: 3, handoffFirstLine: 'test 未通过' }),
          task({ taskId: 't3', seq: 3, status: 'queued', stage: '', stageStatus: 'pending', attempts: 0 }),
        ],
      }),
    )!;
    expect(model.task?.taskId).toBe('t2');
    expect(model.seq).toBe(2);
    expect(model.failure).toBe('test 未通过');
    expect(model.canRetry).toBe(true);
    expect(model.canSkip).toBe(true);
    // 失败任务不是 active：没有「当前阶段即时换会话」的语义，重建不出现
    expect(model.canRebuild).toBe(false);
    expect(model.stages.map((item) => item.state)).toEqual(['passed', 'passed', 'failed', 'pending']);
  });

  it('active 任务以 progress.activeSeq 为准（状态字段滞后/不一致时仍聚焦正确任务）', () => {
    const model = buildPipelineBar(
      enabledSnapshot({
        progress: { total: 2, done: 0, activeSeq: 2 },
        tasks: [
          task({ taskId: 't1', seq: 1, stage: 'push', stageStatus: 'passed', status: 'passed' }),
          task({ taskId: 't2', seq: 2, stage: 'review', stageStatus: 'running', status: 'queued' }),
        ],
      }),
    )!;
    expect(model.task?.taskId).toBe('t2');
    expect(model.seq).toBe(2);
    expect(model.stages[1]).toMatchObject({ id: 'review', state: 'running' });
  });

  it('M1 全部任务 passed（完成态）：无聚焦任务/无按钮，但所有阶段点显示 ✓（不再全 pending）', () => {
    const model = buildPipelineBar(
      enabledSnapshot({
        progress: { total: 2, done: 2, activeSeq: null },
        tasks: [
          task({ taskId: 't1', seq: 1, status: 'passed', stage: 'push', stageStatus: 'passed', attempts: 1 }),
          task({ taskId: 't2', seq: 2, status: 'passed', stage: 'push', stageStatus: 'passed', attempts: 1 }),
        ],
      }),
    )!;
    expect(model.task).toBeNull();
    expect(model.seq).toBeNull();
    expect(model.title).toBe('');
    expect(model.round).toBeNull();
    expect(model.failure).toBeNull();
    expect(model.stages.every((item) => item.state === 'passed')).toBe(true);
    expect(model.stages.every((item) => item.glyph === '✓')).toBe(true);
    expect(model.canSkip).toBe(false);
    expect(model.canRetry).toBe(false);
    expect(model.canRebuild).toBe(false);
    // 闸门动作仍按 pipelineStatus 给
    expect(model.canPause).toBe(true);
    expect(model.canResume).toBe(false);
  });

  it('M6 空 stages（全坏行/空定义）→ 整个进度条不渲染（不显示只有任务计数的半截条）', () => {
    expect(buildPipelineBar(enabledSnapshot({ stages: [] }))).toBeNull();
  });

  it('按钮出现条件矩阵：fresh 当前阶段无重建、sticky 当前阶段有重建；paused 切继续', () => {
    const freshRunning = buildPipelineBar(
      enabledSnapshot({ tasks: [task({ stage: 'review', stageStatus: 'running' })] }),
    )!;
    expect(freshRunning).toMatchObject({ canPause: true, canResume: false, canSkip: true, canRetry: false, canRebuild: false });

    const stickyRunning = buildPipelineBar(
      enabledSnapshot({ tasks: [task({ stage: 'push', stageStatus: 'running' })] }),
    )!;
    expect(stickyRunning.canRebuild).toBe(true);
    expect(stickyRunning.canRetry).toBe(false);

    const stickyPaused = buildPipelineBar(
      enabledSnapshot({ status: 'paused', tasks: [task({ stage: 'push', stageStatus: 'pending', attempts: 2 })] }),
    )!;
    expect(stickyPaused).toMatchObject({ canPause: false, canResume: true, canRebuild: true });
  });

  it('轮次：attempts 0（未开始）不显示「第 0 轮」；attempts 2 / maxAttempts 5 如实给出', () => {
    const notStarted = buildPipelineBar(enabledSnapshot({ tasks: [task({ stage: 'dev', stageStatus: 'pending', attempts: 0 })] }))!;
    expect(notStarted.round).toBeNull();
    const secondRound = buildPipelineBar(
      enabledSnapshot({ maxAttempts: 5, tasks: [task({ attempts: 2 })] }),
    )!;
    expect(secondRound.round).toBe(2);
    expect(secondRound.maxAttempts).toBe(5);
  });
});

describe('stageGlyph：形状矩阵', () => {
  it('fresh ○/●/✓/✗，sticky ◇/◆/✓/✗', () => {
    expect(stageGlyph('pending', true)).toBe('○');
    expect(stageGlyph('running', true)).toBe('●');
    expect(stageGlyph('passed', true)).toBe('✓');
    for (const state of ['failed', 'error', 'aborted'] as const) expect(stageGlyph(state, true), state).toBe('✗');
    expect(stageGlyph('pending', false)).toBe('◇');
    expect(stageGlyph('running', false)).toBe('◆');
    expect(stageGlyph('passed', false)).toBe('✓');
    for (const state of ['failed', 'error', 'aborted'] as const) expect(stageGlyph(state, false), state).toBe('✗');
  });
});

// ———————————————— 4. control / reset-team：回执解析 + 请求折叠 ————————————————

describe('control / reset-team 回执解析', () => {
  it('control 成功回执：pause 无 task；retry 带任务子形（坏任务子形退 null 不回执失败）', () => {
    expect(parseControlReceipt({ ok: true, action: 'pause', pipelineStatus: 'paused' })).toEqual({
      action: 'pause',
      pipelineStatus: 'paused',
      task: null,
    });
    expect(
      parseControlReceipt({
        ok: true,
        action: 'retry',
        pipelineStatus: 'running',
        task: { taskId: 'task-3', seq: 3, stage: 'dev', stageStatus: 'pending', status: 'active' },
      }),
    ).toEqual({
      action: 'retry',
      pipelineStatus: 'running',
      task: { taskId: 'task-3', seq: 3, stage: 'dev', stageStatus: 'pending', status: 'active' },
    });
    const badTask = parseControlReceipt({
      ok: true,
      action: 'skip',
      pipelineStatus: 'running',
      task: { taskId: '', seq: 0 },
    });
    expect(badTask).toEqual({ action: 'skip', pipelineStatus: 'running', task: null });
  });

  it('control 非契约体 → null（ok 非 true / 缺 action / M2 action 不在词表 / pipelineStatus 越界）', () => {
    expect(parseControlReceipt(null)).toBeNull();
    expect(parseControlReceipt({ action: 'pause', pipelineStatus: 'paused' })).toBeNull();
    expect(parseControlReceipt({ ok: true, pipelineStatus: 'paused' })).toBeNull();
    expect(parseControlReceipt({ ok: true, action: 'pause' })).toBeNull();
    expect(parseControlReceipt({ ok: true, action: 'pause', pipelineStatus: 'x' })).toBeNull();
    // M2：畸形 action 不注入回执（7 动作词表之外一律按拿不到契约体）
    expect(parseControlReceipt({ ok: true, action: 'explode', pipelineStatus: 'running' })).toBeNull();
    expect(parseControlReceipt({ ok: true, action: '', pipelineStatus: 'running' })).toBeNull();
    for (const action of ['pause', 'resume', 'skip', 'retry', 'rebuild', 'advance', 'teardown']) {
      expect(parseControlReceipt({ ok: true, action, pipelineStatus: 'running' }), action).not.toBeNull();
    }
  });

  it('reset-team 成功回执：cleared / interrupted 计数；缺计数或负数 → null', () => {
    expect(parseResetTeamReceipt({ ok: true, cleared: 5, interrupted: 1, systemSeq: 42 })).toEqual({
      cleared: 5,
      interrupted: 1,
    });
    expect(parseResetTeamReceipt({ ok: true, cleared: 0, interrupted: 0 })).toEqual({ cleared: 0, interrupted: 0 });
    expect(parseResetTeamReceipt({ ok: true, cleared: 5 })).toBeNull();
    expect(parseResetTeamReceipt({ ok: true, cleared: -1, interrupted: 0 })).toBeNull();
    expect(parseResetTeamReceipt({ ok: false, cleared: 1, interrupted: 0 })).toBeNull();
  });
});

describe('requestPipelineControl / requestResetTeam：绝不抛错，失败折叠成行内文案', () => {
  function api(overrides: Partial<PipelineControlApi>): PipelineControlApi {
    return {
      control: async () => ({ ok: true, action: 'pause', pipelineStatus: 'paused' }),
      resetTeam: async () => ({ ok: true, cleared: 2, interrupted: 0, systemSeq: 9 }),
      ...overrides,
    };
  }

  it('成功：回执带 action/pipelineStatus；请求体按动作带 taskId（pause 不带）', async () => {
    const bodies: PipelineControlBody[] = [];
    const io = api({
      control: async (_sessionId, body) => {
        bodies.push(body);
        return { ok: true, action: body.action, pipelineStatus: 'running' };
      },
    });
    const paused = await requestPipelineControl(io, 's1', 'pause', undefined, tr());
    expect(paused).toMatchObject({ kind: 'ok', action: 'pause', receipt: { pipelineStatus: 'running' } });
    const retried = await requestPipelineControl(io, 's1', 'retry', 'task-2', tr());
    expect(retried).toMatchObject({ kind: 'ok', action: 'retry', receipt: { action: 'retry' } });
    expect(bodies).toEqual([{ action: 'pause' }, { action: 'retry', taskId: 'task-2' }]);
  });

  it('成功但回执不可识别 → failed + locale 兜底「返回体无法识别」', async () => {
    const outcome = await requestPipelineControl(api({ control: async () => ({ ok: 'yes' }) }), 's1', 'pause', undefined, tr());
    expect(outcome).toEqual({ kind: 'failed', message: tr()('pipeline.controlFailed') });
  });

  it('服务端三段式（400 running 时重置 / fresh 阶段 rebuild / paused 下 advance）→ summary + hint 行内', async () => {
    const triple = new TaHttpError(400, {
      summary: '开发流水线正在自动推进（pipeline_status=running），不能重置团队。',
      hint: '先 暂停并等当前阶段结算，或 拆除流水线后重试。',
      state: '请求未被处理，团队簿记未改动。',
    });
    const outcome = await requestResetTeam(
      api({ resetTeam: async () => { throw triple; } }),
      's1',
      tr(),
    );
    expect(outcome).toEqual({
      kind: 'failed',
      message: '开发流水线正在自动推进（pipeline_status=running），不能重置团队。\n先 暂停并等当前阶段结算，或 拆除流水线后重试。',
    });
  });

  it('网络失败 / 未知错误 → locale 兜底文案（不渲染原始 JSON）', async () => {
    const network = await requestPipelineControl(
      api({ control: async () => { throw new TaHttpError(0, NO_TRIPLE); } }),
      's1',
      'skip',
      'task-1',
      tr(),
    );
    expect(network).toEqual({ kind: 'failed', message: tr()('error.network') });
    const unknown = await requestResetTeam(api({ resetTeam: async () => { throw new Error('boom'); } }), 's1', tr());
    expect(unknown).toEqual({ kind: 'failed', message: tr()('error.unknown') });
  });

  it('controlFailureText：hint 空串只给 summary（不产生尾随空行）', () => {
    expect(
      controlFailureText({ kind: 'triple', summary: '暂停中，advance 不可用', hint: '', state: '', status: 400 }, tr()),
    ).toBe('暂停中，advance 不可用');
    expect(controlFailureText({ kind: 'unrecognized', summary: '', hint: '', state: '', status: 502 }, tr())).toContain('502');
  });
});

// ———————————————— 4b. 容器级动作执行（M8：异步编排直测） ————————————————

describe('runPipelineAction / runResetTeamAction：请求折叠 + 落地判定（M8 容器级异步）', () => {
  const io: PipelineControlApi = {
    control: async (_sessionId, body) => ({ ok: true, action: body.action, pipelineStatus: 'paused' }),
    resetTeam: async () => ({ ok: true, cleared: 5, interrupted: 1, systemSeq: 42 }),
  };

  it('成功：带动作对应的本地提示文案；只看 await 之后的会话一致性', async () => {
    let current = true;
    const result = await runPipelineAction({
      api: io,
      sessionId: 's1',
      action: 'skip',
      taskId: 'task-3',
      seq: 3,
      t: tr(),
      isCurrentSession: () => current,
    });
    expect(result).toEqual({ kind: 'ok', notice: '已跳过任务 3' });

    current = false; // 请求已成功但会话在 await 期间切走 → stale（丢弃，不写旧房间）
    const stale = await runPipelineAction({
      api: io,
      sessionId: 's1',
      action: 'pause',
      taskId: undefined,
      seq: null,
      t: tr(),
      isCurrentSession: () => current,
    });
    expect(stale).toEqual({ kind: 'stale' });
  });

  it('失败：折叠成行内文案（launch 失败不出成功提示）；taskId 按动作传入（pause 不带）', async () => {
    const bodies: PipelineControlBody[] = [];
    const failing: PipelineControlApi = {
      control: async (_sessionId, body) => {
        bodies.push(body);
        throw new TaHttpError(400, { summary: '流水线已暂停，advance 不可用', hint: '先 pause→resume', state: '未处理' });
      },
      resetTeam: io.resetTeam,
    };
    const result = await runPipelineAction({
      api: failing,
      sessionId: 's1',
      action: 'retry',
      taskId: 'task-2',
      seq: 2,
      t: tr(),
      isCurrentSession: () => true,
    });
    expect(result).toEqual({ kind: 'failed', message: '流水线已暂停，advance 不可用\n先 pause→resume' });
    expect(bodies).toEqual([{ action: 'retry', taskId: 'task-2' }]);
  });

  it('reset-team 成功：本地提示带服务端计数（M4）；切会话 → stale', async () => {
    const ok = await runResetTeamAction({ api: io, sessionId: 's1', t: tr(), isCurrentSession: () => true });
    expect(ok).toEqual({ kind: 'ok', notice: '本轮结束：收尾 5 个单任务成员，中断 1 个' });
    const stale = await runResetTeamAction({ api: io, sessionId: 's1', t: tr(), isCurrentSession: () => false });
    expect(stale).toEqual({ kind: 'stale' });
  });
});

// ———————————————— 4c. D58 成员重建（POST /sessions/:id/rebuild） ————————————————

describe('D58 成员重建：回执解析 + 请求折叠（与停止同交互口径）', () => {
  function memberApi(overrides: Partial<MemberInterruptApi> = {}): MemberInterruptApi {
    return {
      interrupt: async () => ({ ok: true, member: { name: 'Dev', status: 'ended' } }),
      rebuild: async () => ({ ok: true, roleId: 'role-dev', childSessionId: null, memberStatus: 'ended' }),
      ...overrides,
    };
  }

  it('契约回执 {ok:true, roleId, memberStatus} → {roleId, memberStatus}；形状不对 → null', () => {
    expect(
      parseRebuildResult({ ok: true, roleId: 'role-dev', childSessionId: null, memberStatus: 'ended' }),
    ).toEqual({ roleId: 'role-dev', memberStatus: 'ended' });
    expect(parseRebuildResult(null)).toBeNull();
    expect(parseRebuildResult({ ok: false, roleId: 'role-dev', memberStatus: 'ended' })).toBeNull();
    expect(parseRebuildResult({ ok: true, roleId: '', memberStatus: 'ended' })).toBeNull();
    expect(parseRebuildResult({ ok: true, roleId: 'role-dev' })).toBeNull();
  });

  it('成功 → rebuilt；回执不可识别 / 没有 rebuild 通道 → 失败文案', async () => {
    const ok = await requestMemberRebuild(memberApi(), 's1', 'role-dev', tr());
    expect(ok).toEqual({ kind: 'rebuilt', roleId: 'role-dev' });

    const garbage = await requestMemberRebuild(memberApi({ rebuild: async () => ({ ok: true }) }), 's1', 'role-dev', tr());
    expect(garbage).toEqual({ kind: 'failed', message: tr()('members.rebuildFailed') });

    const noChannel = await requestMemberRebuild({ interrupt: memberApi().interrupt }, 's1', 'role-dev', tr());
    expect(noChannel).toEqual({ kind: 'failed', message: tr()('members.rebuildFailed') });
  });

  it('服务端三段式 400（如阶段已通过）/ 网络失败 → 与停止按钮同口径行内文案', async () => {
    const triple = new TaHttpError(400, {
      summary: '任务 #1 的 dev 阶段已通过，等待推进即可',
      hint: '阶段已通过时不需要 retry；auto 模式会自动派发下一阶段。',
      state: '请求未被处理。',
    });
    const tripleOutcome = await requestMemberRebuild(
      memberApi({ rebuild: async () => { throw triple; } }),
      's1',
      'role-dev',
      tr(),
    );
    expect(tripleOutcome).toEqual({
      kind: 'failed',
      message: '任务 #1 的 dev 阶段已通过，等待推进即可\n阶段已通过时不需要 retry；auto 模式会自动派发下一阶段。',
    });
    const network = await requestMemberRebuild(
      memberApi({ rebuild: async () => { throw new TaHttpError(0, NO_TRIPLE); } }),
      's1',
      'role-dev',
      tr(),
    );
    expect(network).toEqual({ kind: 'failed', message: tr()('error.network') });
  });
});

// ———————————————— 4d. 成员栏「重建」按钮渲染（M24：两种会话策略都有会话可换） ————————————————

function memberEntry(overrides: Partial<MemberBarEntry> = {}): MemberBarEntry {
  return {
    roleId: 'role-a',
    name: 'Dev',
    description: '',
    color: 'green',
    memberStatus: 'idle',
    model: '',
    lifecycle: 'resident',
    ...overrides,
  };
}

function renderMemberBar(options: {
  roster: MemberBarEntry[];
  onRebuildMember?: (roleId: string) => void;
  interactions?: typeof EMPTY_MEMBER_INTERACTIONS;
  busyRole?: string;
}): string {
  const props: Parameters<typeof MemberBarView>[0] = {
    t: tr(),
    roster: options.roster,
    messages: [] as RoomMessage[],
    useSession: undefined,
    collapsed: false,
    onToggleCollapsed: () => undefined,
    onRebuildMember: options.onRebuildMember,
  };
  if (options.busyRole !== undefined) {
    props.interactions = { busy: new Set([options.busyRole]), ended: new Set(), errors: new Map() };
  }
  return renderToStaticMarkup(React.createElement(MemberBarView, props));
}

describe('成员栏「重建」按钮渲染（M24：两种会话策略都可重建，与停止按钮同交互口径）', () => {
  it('常驻与单任务成员行都显示「重建」（M24：单任务成员的会话在本轮内同样复用）', () => {
    const resident = renderMemberBar({ roster: [memberEntry()], onRebuildMember: () => undefined });
    expect(resident).toContain('ta-memberbar-rebuild');
    expect(resident).toContain('>重建<');
    expect(resident).toContain('title="重建 Dev：');

    const taskMember = renderMemberBar({
      roster: [memberEntry({ roleId: 'role-t', name: 'Runner', lifecycle: 'task' })],
      onRebuildMember: () => undefined,
    });
    expect(taskMember).toContain('ta-memberbar-rebuild');
    expect(taskMember).toContain('title="重建 Runner：');
    // 单任务小标与重建按钮共存：策略标签不因按钮出现而消失
    expect(taskMember).toContain('ta-memberbar-task-badge');
    expect(taskMember).toContain('>单任务<');
  });

  it('向后兼容：没有重建通道（老调用方/静态渲染）时不渲染按钮', () => {
    const html = renderMemberBar({ roster: [memberEntry()] });
    expect(html).toContain('ta-memberbar-row');
    expect(html).not.toContain('ta-memberbar-rebuild');
    expect(html).not.toContain('>重建<');
  });

  it('busy（该行停止/重建请求在飞）时重建按钮 disabled（防双击）', () => {
    const html = renderMemberBar({ roster: [memberEntry()], onRebuildMember: () => undefined, busyRole: 'role-a' });
    expect(html).toMatch(/class="ta-btn ta-btn-mini ta-memberbar-rebuild" disabled=""/);
  });
});

// ———————————————— 5. 文案（确认弹层 / 成功提示 / i18n 齐平） ————————————————

describe('确认弹层与成功提示文案', () => {
  it('skip 确认带任务标题；reset 确认说明「结束本轮、只收尾单任务成员，常驻与历史不动」', () => {
    const skip = pipelineConfirmCopy('skip', '实现登录', tr());
    expect(skip.title).toContain('实现登录');
    expect(skip.confirmLabel).toBe('跳过');
    expect(skip.cancelLabel).toBe('取消');
    const reset = pipelineConfirmCopy('reset', '', tr());
    expect(reset.title).toBe('结束本轮并重置团队？');
    expect(reset.body).toContain('单任务');
    expect(reset.body).toContain('下一轮');
    expect(reset.body).toContain('常驻成员');
    expect(reset.confirmLabel).toBe('重置');
  });

  it('每个控制动作都有成功提示；reset 提示带服务端计数', () => {
    expect(pipelineNoticeText('pause', null, tr())).toBe('流水线已暂停');
    expect(pipelineNoticeText('resume', null, tr())).toBe('流水线已继续');
    expect(pipelineNoticeText('skip', 3, tr())).toBe('已跳过任务 3');
    expect(pipelineNoticeText('retry', 4, tr())).toBe('已重试任务 4');
    expect(pipelineNoticeText('rebuild', 5, tr())).toContain('任务 5');
    expect(pipelineNoticeText('advance', 6, tr())).toContain('任务 6');
    expect(pipelineNoticeText('teardown', null, tr())).toBe('流水线已拆除');
    expect(pipelineResetNoticeText({ cleared: 5, interrupted: 1 }, tr())).toBe('本轮结束：收尾 5 个单任务成员，中断 1 个');
  });

  it('新增 key 中英双语齐全、无空文案（全局 key 齐平由 client-logic 测试守，这里点名新增组）', () => {
    const keys = Object.keys(TEXTS.zh).filter((key) => key.startsWith('pipeline.') || key === 'chat.pipeline.badge');
    expect(keys.length).toBeGreaterThan(25);
    for (const key of keys) {
      expect(TEXTS.zh[key]?.trim(), `zh ${key}`).not.toBe('');
      expect(TEXTS.en[key]?.trim(), `en ${key}`).not.toBe('');
    }
    // 关键文案点名（防止被误改成内部词表/英文漏译）
    expect(TEXTS.zh['pipeline.bar.task']).toContain('任务');
    expect(TEXTS.en['pipeline.bar.task']).toContain('Task');
    // M24 / D80：标题不再绑定「常驻角色」，改为描述「复用已有会话」
    expect(TEXTS.en['pipeline.stage.stickyTitle']).toContain('Reuse');
  });
});

// ———————————————— 6. 展示层渲染 ————————————————

/** 假 tracker：getSnapshot 固定返回给定快照（useSyncExternalStore 静态渲染只读一次） */
function fakeTracker(snapshot: Partial<RoomTrackerSnapshot>): RoomTracker {
  const full: RoomTrackerSnapshot = {
    sessionId: 'session-1',
    enabled: true,
    teamName: '评审组',
    memberCount: 2,
    roster: [],
    locked: false,
    messages: [],
    pipeline: null,
    lastSeq: 0,
    initialLoaded: true,
    failureCount: 0,
    lastError: null,
    ...snapshot,
  };
  return {
    subscribe: () => () => undefined,
    getSnapshot: () => full,
    setSession: () => undefined,
    setViewOpen: () => undefined,
    refresh: () => undefined,
    dispose: () => undefined,
  };
}

function systemMessage(meta: RoomMessage['meta']): RoomMessage {
  return {
    seq: 9,
    kind: 'system',
    authorName: '系统',
    authorColor: null,
    content: '流水线 · 任务 3「实现登录」：review 阶段判定不通过，回退 dev 重做（第 2 轮 / 上限 3 轮）',
    ts: '2026-12-02T00:00:00.000Z',
    meta,
  };
}

describe('进度条渲染（PipelineBarView 静态断言）', () => {
  it('fresh 阶段点：○/●/✓ + sticky ◇ + 任务序号/标题/轮次；sticky 点带 title 提示', () => {
    const model = buildPipelineBar(
      enabledSnapshot({
        tasks: [task({ seq: 2, stage: 'review', stageStatus: 'running', attempts: 2 })],
        progress: { total: 12, done: 1, activeSeq: 2 },
      }),
    )!;
    const html = renderToStaticMarkup(React.createElement(PipelineBarView, { t: tr(), model }));
    expect(html).toContain('class="ta-pipeline"');
    expect(html).toContain('任务 2/12');
    expect(html).toContain('实现登录');
    expect(html).toContain('第 2/3 轮');
    expect(html).toContain('>✓<');
    expect(html).toContain('>●<');
    expect(html).toContain('>○<');
    // push 是 sticky 且未到：◇ + title 提示（fresh 阶段点不带该提示）
    expect(html).toContain('>◇<');
    expect(html).toContain(`title="${TEXTS.zh['pipeline.stage.stickyTitle']}"`);
    expect(html).toContain('data-current="true"');
    // 未暂停：不出现暂停 chip
    expect(html).not.toContain('已暂停');
  });

  it('sticky 当前阶段：◆ + 粘滞 title 提示', () => {
    const model = buildPipelineBar(enabledSnapshot({ tasks: [task({ stage: 'push', stageStatus: 'running' })] }))!;
    const html = renderToStaticMarkup(React.createElement(PipelineBarView, { t: tr(), model }));
    expect(html).toContain('>◆<');
    expect(html).toContain(`title="${TEXTS.zh['pipeline.stage.stickyTitle']}"`);
    expect(html).toContain('data-fresh="false"');
  });

  it('失败态：条下红摘要（ta-pipeline-failure）与 ✗ 阶段点', () => {
    const model = buildPipelineBar(
      enabledSnapshot({
        status: 'paused',
        tasks: [task({ stage: 'review', stageStatus: 'failed', attempts: 3, handoffFirstLine: 'review 未通过：缺少空密码校验' })],
      }),
    )!;
    const html = renderToStaticMarkup(React.createElement(PipelineBarView, { t: tr(), model }));
    expect(html).toContain('class="ta-pipeline-failure"');
    expect(html).toContain('review 未通过：缺少空密码校验');
    expect(html).toContain('>✗<');
    expect(html).toContain('已暂停');
  });

  it('按钮矩阵：running+fresh → 暂停/跳过，无重试无重建（重置团队在成员栏头部，不在进度条里）', () => {
    const model = buildPipelineBar(enabledSnapshot({ tasks: [task({ stage: 'review', stageStatus: 'running' })] }))!;
    const html = renderToStaticMarkup(React.createElement(PipelineBarView, { t: tr(), model }));
    expect(html).toContain('>暂停<');
    expect(html).toContain('>跳过<');
    expect(html).not.toContain('>继续<');
    expect(html).not.toContain('>重试<');
    expect(html).not.toContain('>重建<');
    expect(html).not.toContain('>重置团队<');
  });

  it('按钮矩阵：paused+failed → 继续/跳过/重试，无暂停无重建', () => {
    const model = buildPipelineBar(
      enabledSnapshot({
        status: 'paused',
        tasks: [task({ stage: 'review', stageStatus: 'failed', attempts: 3, handoffFirstLine: 'x' })],
      }),
    )!;
    const html = renderToStaticMarkup(React.createElement(PipelineBarView, { t: tr(), model }));
    expect(html).toContain('>继续<');
    expect(html).toContain('>跳过<');
    expect(html).toContain('>重试<');
    expect(html).not.toContain('>暂停<');
    expect(html).not.toContain('>重建<');
  });

  it('按钮矩阵：sticky 当前阶段（active）→ 重建按钮出现（D58）', () => {
    const model = buildPipelineBar(enabledSnapshot({ tasks: [task({ stage: 'push', stageStatus: 'running' })] }))!;
    const html = renderToStaticMarkup(React.createElement(PipelineBarView, { t: tr(), model }));
    expect(html).toContain('>重建<');
  });

  it('interactive=false（无控制通道）不渲染任何按钮', () => {
    const model = buildPipelineBar(enabledSnapshot({ tasks: [task({ stage: 'review', stageStatus: 'running' })] }))!;
    const html = renderToStaticMarkup(React.createElement(PipelineBarView, { t: tr(), model, interactive: false }));
    expect(html).toContain('class="ta-pipeline"');
    expect(html).not.toContain('ta-pipeline-controls');
    expect(html).not.toContain('>暂停<');
    expect(html).not.toContain('>重置团队<');
  });

  it('行内错误 / 成功提示各占一行（三段式 / 3s 提示的数据座位）', () => {
    const model = buildPipelineBar(enabledSnapshot())!;
    const html = renderToStaticMarkup(
      React.createElement(PipelineBarView, {
        t: tr(),
        model,
        error: '流水线已暂停，advance 不可用\n先 control pause→resume。',
        notice: '流水线已暂停',
        busy: true,
      }),
    );
    expect(html).toContain('class="ta-pipeline-error"');
    expect(html).toContain('流水线已暂停，advance 不可用');
    expect(html).toContain('class="ta-pipeline-notice"');
    expect(html).toContain('aria-busy="true"');
  });

  it('N1 stale：瞬时刷新失败保留旧快照并淡化（data-stale + title 提示），正常态不带', () => {
    const model = buildPipelineBar(enabledSnapshot())!;
    const staleHtml = renderToStaticMarkup(React.createElement(PipelineBarView, { t: tr(), model, stale: true }));
    expect(staleHtml).toContain('data-stale="true"');
    expect(staleHtml).toContain('title="上次刷新失败，显示的是稍早的数据"');
    const normalHtml = renderToStaticMarkup(React.createElement(PipelineBarView, { t: tr(), model }));
    expect(normalHtml).toContain('data-stale="false"');
    expect(normalHtml).not.toContain('上次刷新失败');
  });
});

describe('流水线 UI 的启用边界与播报徽标', () => {
  it('{enabled:false} / 未拉取：PipelineBar 整个返回 null（普通房间零变化）', () => {
    expect(
      renderToStaticMarkup(
        React.createElement(PipelineBar, { t: tr(), sessionId: 'session-1', pipeline: { enabled: false } }),
      ),
    ).toBe('');
    expect(
      renderToStaticMarkup(React.createElement(PipelineBar, { t: tr(), sessionId: 'session-1', pipeline: null })),
    ).toBe('');
  });

  it('已声明流水线：PipelineBar 渲染进度条（注入假控制 IO 时按钮可交互）', () => {
    const io: PipelineControlApi = {
      control: async () => ({ ok: true, action: 'pause', pipelineStatus: 'paused' }),
      resetTeam: async () => ({ ok: true, cleared: 0, interrupted: 0 }),
    };
    const html = renderToStaticMarkup(
      React.createElement(PipelineBar, {
        t: tr(),
        sessionId: 'session-1',
        pipeline: enabledSnapshot({ tasks: [task({ stage: 'review', stageStatus: 'running' })] }),
        api: io,
      }),
    );
    expect(html).toContain('ta-pipeline');
    expect(html).toContain('>暂停<');
    // N1：stale 经容器透传到视图（data-stale + title 提示）
    const stale = renderToStaticMarkup(
      React.createElement(PipelineBar, {
        t: tr(),
        sessionId: 'session-1',
        pipeline: enabledSnapshot({ tasks: [task({ stage: 'review', stageStatus: 'running' })] }),
        stale: true,
      }),
    );
    expect(stale).toContain('data-stale="true"');
    expect(stale).toContain('title="上次刷新失败，显示的是稍早的数据"');
  });

  it('system 气泡：meta.pipeline → 「任务 3 · review」徽标；普通 system / 非 system 不渲染', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, {
        t: tr(),
        message: systemMessage({ pipeline: { taskId: 'task-3', seq: 3, stage: 'review', round: 2 } }),
      }),
    );
    expect(html).toContain('class="ta-pipeline-badge"');
    expect(html).toContain('任务 3 · review');

    const plain = renderToStaticMarkup(React.createElement(MessageBubble, { t: tr(), message: systemMessage(null) }));
    expect(plain).not.toContain('ta-pipeline-badge');
    expect(plain).not.toContain('任务 3 · review');

    const user = renderToStaticMarkup(
      React.createElement(MessageBubble, {
        t: tr(),
        message: {
          ...systemMessage({ pipeline: { taskId: 'task-3', seq: 3, stage: 'review', round: 2 } }),
          kind: 'user',
          authorName: '用户',
        },
      }),
    );
    expect(user).not.toContain('ta-pipeline-badge');
  });

  it('TeamChatView：流水线快照存在时进度条渲染在消息流上方；无流水线时不出现', () => {
    const withPipeline = renderToStaticMarkup(
      React.createElement(TeamChatView, {
        t: tr(),
        sessionId: 'session-1',
        tracker: fakeTracker({
          pipeline: enabledSnapshot({
            tasks: [task({ seq: 2, stage: 'review', stageStatus: 'running' })],
            progress: { total: 12, done: 1, activeSeq: 2 },
          }),
        }),
      }),
    );
    expect(withPipeline).toContain('class="ta-pipeline"');
    expect(withPipeline).toContain('任务 2/12');
    // N1：tracker 的 pipelineStale 经 chat-view 透传 → 进度条淡化（不消失）
    const stale = renderToStaticMarkup(
      React.createElement(TeamChatView, {
        t: tr(),
        sessionId: 'session-1',
        tracker: fakeTracker({ pipeline: enabledSnapshot(), pipelineStale: true }),
      }),
    );
    expect(stale).toContain('class="ta-pipeline"');
    expect(stale).toContain('data-stale="true"');
    const without = renderToStaticMarkup(
      React.createElement(TeamChatView, { t: tr(), sessionId: 'session-1', tracker: fakeTracker({}) }),
    );
    expect(without).not.toContain('class="ta-pipeline"');
  });
});

describe('「重置团队」按钮（D59：成员栏头部，对普通房间也可达）', () => {
  const resetIo: PipelineControlApi = {
    control: async () => ({ ok: true, action: 'pause', pipelineStatus: 'paused' }),
    resetTeam: async () => ({ ok: true, cleared: 2, interrupted: 0, systemSeq: 9 }),
  };

  it('无控制 IO 时不渲染（旧宿主/静态渲染零变化）；有 IO 时按钮可见', () => {
    expect(
      renderToStaticMarkup(React.createElement(ResetTeamButton, { t: tr(), sessionId: 'session-1' })),
    ).toBe('');
    expect(
      renderToStaticMarkup(React.createElement(ResetTeamButton, { t: tr(), sessionId: undefined, api: resetIo })),
    ).toBe('');
    const html = renderToStaticMarkup(
      React.createElement(ResetTeamButton, { t: tr(), sessionId: 'session-1', api: resetIo }),
    );
    expect(html).toContain('>重置团队<');
    expect(html).toContain('ta-btn-ghost-danger');
  });

  it('成员栏头部可达：TeamChatView 注入 pipelineApi 时出现，未注入时不出现', () => {
    const withApi = renderToStaticMarkup(
      React.createElement(TeamChatView, {
        t: tr(),
        sessionId: 'session-1',
        tracker: fakeTracker({}),
        pipelineApi: resetIo,
      }),
    );
    expect(withApi).toContain('ta-memberbar-head');
    expect(withApi).toContain('>重置团队<');
    const withoutApi = renderToStaticMarkup(
      React.createElement(TeamChatView, { t: tr(), sessionId: 'session-1', tracker: fakeTracker({}) }),
    );
    expect(withoutApi).not.toContain('>重置团队<');
  });

  it('确认弹层文案走 D59 / M24 口径（结束本轮：只收尾单任务成员簿记）', () => {
    const copy = pipelineConfirmCopy('reset', '', tr());
    expect(copy.body).toContain('单任务');
    expect(copy.body).toContain('本轮');
    expect(copy.body).toContain('常驻成员');
  });
});

// ———————————————— 7. 轮询接线（room-store） ————————————————

function enabledRoomState(): unknown {
  return {
    enabled: true,
    teamName: '评审组',
    roster: [
      { roleId: 'role-1', name: 'Dev', description: '', color: 'green', memberStatus: 'not_started', model: '' },
    ],
    locked: false,
    counts: { messages: 0 },
  };
}

function emptyPage(): unknown {
  return { messages: [], lastSeq: 0 };
}

describe('RoomTracker：流水线轮询（页签打开时与 state 同拍 2s，页签未选中不拉）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  interface Rig {
    tracker: RoomTracker;
    pipelineCalls: string[];
    setState: (body: unknown) => void;
    setPipeline: (body: unknown) => void;
    setPipelineError: (error: unknown | null) => void;
  }

  function rig(): Rig {
    let stateBody: unknown = enabledRoomState();
    let pipelineBody: unknown = { enabled: false };
    let pipelineError: unknown | null = null;
    const pipelineCalls: string[] = [];
    const api: RoomApi = {
      fetchState: async () => stateBody,
      fetchMessages: async () => emptyPage(),
      fetchPipeline: async (sessionId) => {
        pipelineCalls.push(sessionId);
        if (pipelineError !== null) throw pipelineError;
        return pipelineBody;
      },
    };
    const tracker = createRoomTracker({ api, hidden: () => false });
    return {
      tracker,
      pipelineCalls,
      setState: (body) => {
        stateBody = body;
      },
      setPipeline: (body) => {
        pipelineBody = body;
      },
      setPipelineError: (error) => {
        pipelineError = error;
      },
    };
  }

  it('页签打开时与 state 同拍拉；页签未选中不拉；再次打开恢复', async () => {
    const { tracker, pipelineCalls } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    await vi.advanceTimersByTimeAsync(0);
    // 房间开启但页签未选：不拉流水线
    expect(pipelineCalls).toEqual([]);

    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(2000); // 打开后的第一拍（state 同拍闸）
    expect(pipelineCalls).toEqual(['s1']);
    expect(tracker.getSnapshot().pipeline).toEqual({ enabled: false });
    await vi.advanceTimersByTimeAsync(2000);
    expect(pipelineCalls).toEqual(['s1', 's1']);

    // 离开页签：只降回 6s 消息节奏，不再拉流水线
    tracker.setViewOpen(false);
    const baseline = pipelineCalls.length;
    await vi.advanceTimersByTimeAsync(6000);
    expect(pipelineCalls).toHaveLength(baseline);
    tracker.dispose();
  });

  it('流水线快照进 tracker 快照（enabled:true 全量）', async () => {
    const { tracker, setPipeline } = rig();
    setPipeline(rawEnabledBody());
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().pipeline).toEqual(parsePipelineSnapshot(rawEnabledBody()));
    // 进度条模型可直接从快照组装
    const model = buildPipelineBar(tracker.getSnapshot().pipeline);
    expect(model?.seq).toBe(4);
    expect(model?.stages.map((item) => item.glyph)).toEqual(['✓', '●', '○', '◇']);
    tracker.dispose();
  });

  it('N1 瞬时失败保留旧快照并标 stale；下一次成功刷新值并复位 stale（不闪断）', async () => {
    const { tracker, setPipeline, setPipelineError } = rig();
    setPipeline(rawEnabledBody());
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().pipeline?.enabled).toBe(true);
    expect(tracker.getSnapshot().pipelineStale).toBe(false);

    // 一次瞬时 500：快照仍在（进度条不消失）、标记 stale（渲染层淡化 + title 提示）
    setPipelineError(new TaHttpError(500, NO_TRIPLE));
    await vi.advanceTimersByTimeAsync(2000);
    const stale = tracker.getSnapshot();
    expect(stale.enabled).toBe(true);
    expect(stale.pipeline).toEqual(parsePipelineSnapshot(rawEnabledBody()));
    expect(stale.pipelineStale).toBe(true);
    expect(stale.failureCount).toBe(0); // 仍静默，不进房间失败计数
    expect(stale.lastError).toBeNull();

    // 连续失败也不清空（保留 stale，避免每拍闪断）
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().pipeline).not.toBeNull();
    expect(tracker.getSnapshot().pipelineStale).toBe(true);

    // 下一拍成功：快照刷新为最新值、stale 复位
    const refreshed = {
      ...(rawEnabledBody() as Record<string, unknown>),
      progress: { total: 12, done: 4, activeSeq: 4 },
    };
    setPipeline(refreshed);
    setPipelineError(null);
    await vi.advanceTimersByTimeAsync(2000);
    const snapshot = tracker.getSnapshot();
    expect(snapshot.pipeline).toEqual(parsePipelineSnapshot(refreshed));
    expect((snapshot.pipeline as { progress: { done: number } }).progress.done).toBe(4);
    expect(snapshot.pipelineStale).toBe(false);
    tracker.dispose();
  });

  it('N1 404（路由缺失/房间不存在）与契约体畸形：立即清空（不保留陈旧快照）', async () => {
    const { tracker, setPipeline, setPipelineError } = rig();
    setPipeline(rawEnabledBody());
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().pipeline?.enabled).toBe(true);

    setPipelineError(new TaHttpError(404, NO_TRIPLE));
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().pipeline).toBeNull();
    expect(tracker.getSnapshot().pipelineStale).toBe(false);

    // 契约体畸形（stages 非数组）同样清空
    setPipelineError(null);
    setPipeline({ enabled: true, pipeline: { stages: 'x' } });
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().pipeline).toBeNull();
    expect(tracker.getSnapshot().pipelineStale).toBe(false);
    tracker.dispose();
  });

  it('空白起点也不崩：从零开始的失败轮（无旧快照）静默保持 null', async () => {
    const { tracker, setPipelineError } = rig();
    setPipelineError(new TaHttpError(500, NO_TRIPLE));
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(6000);
    expect(tracker.getSnapshot().pipeline).toBeNull();
    expect(tracker.getSnapshot().pipelineStale).toBe(false);
    expect(tracker.getSnapshot().failureCount).toBe(0);
    tracker.dispose();
  });

  it('切会话 / 外部 disable：流水线快照复位（不把上一个房间的进度条带过去）', async () => {
    const { tracker, setState } = rig();
    setState(enabledRoomState());
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().pipeline).toEqual({ enabled: false });

    // 外部 disable：房间面复位含流水线
    setState({ enabled: false });
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().pipeline).toBeNull();

    // 重新开启后前进度条不残留：未开启节奏是 6s，下一拍探测到开启并同拍拉流水线
    setState(enabledRoomState());
    await vi.advanceTimersByTimeAsync(6000);
    expect(tracker.getSnapshot().pipeline).not.toBeNull();
    tracker.setSession('s2');
    expect(tracker.getSnapshot().pipeline).toBeNull();
    tracker.dispose();
  });

  /**
   * C1 回归：生产 tracker 的 IO 是 `createTaRoomApi()`——必须真的发出 GET /pipeline，
   * 否则进度条/控制按钮在真实部署里永不出现（假 IO 全绿也覆盖不到）。
   */
  it('C1 生产 IO（createTaRoomApi）真的发出 GET /pipeline 请求并把快照喂进 tracker', async () => {
    vi.stubGlobal('location', { protocol: 'http:' });
    vi.stubGlobal('document', {
      baseURI: 'http://127.0.0.1:52684/',
      visibilityState: 'visible',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
    const fetched: Array<{ url: string; method: string; body: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      async (input: unknown, init?: { method?: string; body?: string }) => {
        const url = String(input);
        fetched.push({ url, method: init?.method ?? 'GET', body: init?.body });
        const path = new URL(url).pathname;
        let body: unknown;
        if (path.endsWith('/messages')) body = { messages: [], lastSeq: 0 };
        else if (path.endsWith('/pipeline')) body = rawEnabledBody();
        else body = enabledRoomState();
        return { ok: true, status: 200, text: async () => JSON.stringify(body) };
      },
    );
    const tracker = createRoomTracker({ api: createTaRoomApi(), hidden: () => false });
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(6000);
    const pipelineFetches = fetched.filter((call) => call.url.endsWith('/teamagents/sessions/s1/pipeline'));
    expect(pipelineFetches.length).toBeGreaterThanOrEqual(1);
    expect(pipelineFetches[0]).toMatchObject({ method: 'GET', body: undefined });
    expect(tracker.getSnapshot().pipeline).toEqual(parsePipelineSnapshot(rawEnabledBody()));
    expect(buildPipelineBar(tracker.getSnapshot().pipeline)?.seq).toBe(4);
    tracker.dispose();
  });
});

// ———————————————— 8. 控制请求的线上形状（room-api 接线） ————————————————

describe('createTaPipelineApi：请求形状对齐契约', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch(): Array<{ url: string; method: string; body: unknown }> {
    vi.stubGlobal('location', { protocol: 'http:' });
    vi.stubGlobal('document', { baseURI: 'http://127.0.0.1:52684/' });
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      async (url: string, init?: { method?: string; body?: string }) => {
        calls.push({ url, method: init?.method ?? 'GET', body: init?.body === undefined ? undefined : JSON.parse(init.body) });
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, action: 'pause', pipelineStatus: 'paused' }) };
      },
    );
    return calls;
  }

  it('control → POST /teamagents/sessions/:id/pipeline/control {action, taskId?}；reset → POST …/reset-team {}', async () => {
    const calls = stubFetch();
    const api = createTaPipelineApi();
    await api.control('s1', { action: 'retry', taskId: 'task-2' });
    await api.resetTeam('s1');
    expect(calls).toEqual([
      { url: 'http://127.0.0.1:52684/teamagents/sessions/s1/pipeline/control', method: 'POST', body: { action: 'retry', taskId: 'task-2' } },
      { url: 'http://127.0.0.1:52684/teamagents/sessions/s1/reset-team', method: 'POST', body: {} },
    ]);
  });

  it('sessionId 经 encodeURIComponent（宿主会话 id 进路径段）', async () => {
    const calls = stubFetch();
    await createTaPipelineApi().control('a b/c', { action: 'pause' });
    expect(calls[0]!.url).toBe('http://127.0.0.1:52684/teamagents/sessions/a%20b%2Fc/pipeline/control');
  });
});

// ———————————————— 9. 生产 IO 接线（C1 / D58 回归） ————————————————

describe('createTaRoomApi / createTaMemberApi：生产接线线上形状（C1 / D58 回归）', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch(): Array<{ url: string; method: string; body: unknown }> {
    vi.stubGlobal('location', { protocol: 'http:' });
    vi.stubGlobal('document', { baseURI: 'http://127.0.0.1:52684/' });
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      async (url: string, init?: { method?: string; body?: string }) => {
        calls.push({ url, method: init?.method ?? 'GET', body: init?.body === undefined ? undefined : JSON.parse(init.body) });
        return { ok: true, status: 200, text: async () => JSON.stringify({ enabled: false }) };
      },
    );
    return calls;
  }

  it('C1：createTaRoomApi() 实现 fetchPipeline → GET …/pipeline（无请求体，sessionId 经 encodeURIComponent）', async () => {
    const calls = stubFetch();
    const api = createTaRoomApi();
    expect(typeof api.fetchPipeline).toBe('function');
    await api.fetchPipeline!('a b/c');
    expect(calls).toEqual([
      { url: 'http://127.0.0.1:52684/teamagents/sessions/a%20b%2Fc/pipeline', method: 'GET', body: undefined },
    ]);
  });

  it('既有轮询形状不回归：fetchState GET …/sessions/:id；fetchMessages GET …/messages?after=N', async () => {
    const calls = stubFetch();
    const api = createTaRoomApi();
    await api.fetchState('s1');
    await api.fetchMessages('s1', 7);
    expect(calls).toEqual([
      { url: 'http://127.0.0.1:52684/teamagents/sessions/s1', method: 'GET', body: undefined },
      { url: 'http://127.0.0.1:52684/teamagents/sessions/s1/messages?after=7', method: 'GET', body: undefined },
    ]);
  });

  it('D58：createTaMemberApi() 实现 rebuild → POST …/rebuild {roleId}；interrupt 形状不回归', async () => {
    const calls = stubFetch();
    const api = createTaMemberApi();
    expect(typeof api.rebuild).toBe('function');
    await api.interrupt('s1', 'role-a');
    await api.rebuild!('s1', 'role-b');
    expect(calls).toEqual([
      { url: 'http://127.0.0.1:52684/teamagents/sessions/s1/interrupt', method: 'POST', body: { roleId: 'role-a' } },
      { url: 'http://127.0.0.1:52684/teamagents/sessions/s1/rebuild', method: 'POST', body: { roleId: 'role-b' } },
    ]);
  });
});
