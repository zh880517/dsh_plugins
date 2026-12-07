// 群聊页签的开发流水线进度条（M12 / 设计 §22.9）：消息流上方固定条 + 控制按钮 + 确认弹层。
//
// 数据流：RoomTracker 在页签打开时与 state 同拍 2s 拉 GET /pipeline（room-store），快照经
// chat-view 透传进来；本组件只消费 PipelineSnapshot，渲染态由 pipeline-logic.buildPipelineBar
// 纯函数组装（fresh/sticky 形状、轮次、失败摘要、按钮出现条件全部在纯逻辑里，单测直测）。
//
// 控制按钮 → POST /pipeline/control（pause/resume/skip/retry/rebuild）；失败按成员栏停止按钮
// 同一交互口径给行内三段式提示（不弹窗、不阻塞其余按钮）；成功后 onChanged() 驱动
// tracker.refresh() 让流水线条与成员状态立即对齐。
//
// 「重置团队」（D59，房间级、对全部房间可用）不放在这里：设计 §22.9 允许放进度条控制区或
// 成员栏头部，而它的典型节奏是「流水线跑完 → teardown → reset_team」——teardown 后流水线
// 未声明、本进度条整个不渲染，放这里会在最常用的时刻消失。因此 ResetTeamButton 放在成员栏
// 头部（member-bar.tsx），对未声明流水线的普通房间同样可达（D56：通用新增功能面）。
//
// `{enabled:false}`（未声明流水线的普通房间）整个进度条返回 null——普通房间零变化。
import * as React from 'react';

import type { Translate } from './i18n.js';
import { OverlayLayer } from './overlay.js';
import {
  buildPipelineBar,
  pipelineConfirmCopy,
  runPipelineAction,
  runResetTeamAction,
  type PipelineBarModel,
  type PipelineControlAction,
  type PipelineControlApi,
  type PipelineSnapshot,
} from './pipeline-logic.js';
import { ConfirmDialog } from './widgets.js';

/** 成功提示的自动清除时长（与 NoticeLine / 成员栏行内提示同档） */
export const PIPELINE_NOTICE_CLEAR_MS = 3000;

/**
 * 纯视图（静态渲染直测）：只按 PipelineBarModel 的按钮出现条件渲染，不做请求。
 * `interactive=false` 时隐藏全部控制按钮（无 IO 通道的休眠形态，例如静态渲染/降级宿主）。
 */
export function PipelineBarView(props: {
  t: Translate;
  model: PipelineBarModel;
  /** 控制请求在飞：全部按钮 disabled（防双击） */
  busy?: boolean;
  /** M12-N1：快照是「上次刷新失败保留的旧数据」——淡化 + title 提示，不打断进度条 */
  stale?: boolean;
  /** 行内失败提示（服务端三段式原文，或 locale 兜底） */
  error?: string | null;
  /** 行内成功提示（3s 自动清，由容器负责计时） */
  notice?: string | null;
  interactive?: boolean;
  onPause?: () => void;
  onResume?: () => void;
  onSkip?: () => void;
  onRetry?: () => void;
  onRebuild?: () => void;
}): React.ReactElement {
  const { t, model } = props;
  const busy = props.busy === true;
  const interactive = props.interactive !== false;
  const stale = props.stale === true;
  const error = props.error ?? null;
  const notice = props.notice ?? null;
  return (
    <section
      className="ta-pipeline"
      data-paused={model.paused ? 'true' : 'false'}
      data-stale={stale ? 'true' : 'false'}
      aria-label={t('pipeline.bar.label')}
      aria-busy={busy ? 'true' : undefined}
      title={stale ? t('pipeline.bar.stale') : undefined}
    >
      <div className="ta-pipeline-row">
        <div className="ta-pipeline-main">
          <span className="ta-pipeline-count">
            {t('pipeline.bar.task', { seq: model.seq ?? model.done, total: model.total })}
          </span>
          {model.task !== null && model.title !== '' && (
            <span className="ta-pipeline-title" title={model.title}>
              {model.title}
            </span>
          )}
          <span className="ta-pipeline-stages">
            {model.stages.map((stage) => (
              <span
                key={stage.id}
                className="ta-pipeline-stage"
                data-state={stage.state}
                data-fresh={stage.fresh ? 'true' : 'false'}
                data-current={stage.current ? 'true' : undefined}
                // M24 / D80：sticky 阶段点带「复用已有会话」提示；fresh 阶段无额外说明
                title={stage.fresh ? undefined : t('pipeline.stage.stickyTitle')}
              >
                <span className="ta-pipeline-stage-id">{stage.id}</span>
                <span className="ta-pipeline-dot" aria-hidden="true">
                  {stage.glyph}
                </span>
              </span>
            ))}
          </span>
          {model.round !== null && (
            <span className="ta-pipeline-round">
              {t('pipeline.bar.round', { round: model.round, max: model.maxAttempts })}
            </span>
          )}
          {model.paused && <span className="ta-pipeline-paused">{t('pipeline.bar.paused')}</span>}
        </div>
        {interactive && (
          <div className="ta-pipeline-controls">
            {model.canPause && (
              <button type="button" className="ta-btn ta-btn-mini" disabled={busy} onClick={props.onPause}>
                {t('pipeline.control.pause')}
              </button>
            )}
            {model.canResume && (
              <button type="button" className="ta-btn ta-btn-mini" disabled={busy} onClick={props.onResume}>
                {t('pipeline.control.resume')}
              </button>
            )}
            {model.canSkip && (
              <button type="button" className="ta-btn ta-btn-mini" disabled={busy} onClick={props.onSkip}>
                {t('pipeline.control.skip')}
              </button>
            )}
            {model.canRetry && (
              <button type="button" className="ta-btn ta-btn-mini" disabled={busy} onClick={props.onRetry}>
                {t('pipeline.control.retry')}
              </button>
            )}
            {model.canRebuild && (
              <button type="button" className="ta-btn ta-btn-mini" disabled={busy} onClick={props.onRebuild}>
                {t('pipeline.control.rebuild')}
              </button>
            )}
          </div>
        )}
      </div>
      {model.failure !== null && (
        <p className="ta-pipeline-failure" role="alert" title={model.failure}>
          {model.failure}
        </p>
      )}
      {/* M14 / §24.7 / D66：结算降级提示（有结论但档案未落盘，结论全文只在群聊）。
          只加一行提示，复用既有 notice 样式，不弹窗、不改布局骨架。 */}
      {model.degraded !== null && (
        <p className="ta-pipeline-notice" data-degraded="true" role="status">
          {t('pipeline.bar.degraded', { seq: model.degraded.seq })}
        </p>
      )}
      {error !== null && (
        <p className="ta-pipeline-error" role="alert" title={error}>
          {error}
        </p>
      )}
      {notice !== null && (
        <p className="ta-pipeline-notice" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}

/** 需要 taskId 定位的动作（skip/retry/rebuild 作用于具体任务；pause/resume 是闸门动作） */
function needsTaskId(action: PipelineControlAction): boolean {
  return action === 'skip' || action === 'retry' || action === 'rebuild';
}

/**
 * 进度条容器：轮询快照 → 模型（纯函数）→ 视图；持有控制请求的在飞/错误/成功提示与确认弹层。
 * `{enabled:false}` / 未拉取 → null（整个流水线 UI 不渲染）。
 */
export function PipelineBar(props: {
  t: Translate;
  sessionId: string | undefined;
  /** RoomTracker 快照里的流水线数据（页签打开时才拉；未拉取 = null/undefined） */
  pipeline?: PipelineSnapshot | null;
  /** M12-N1：快照是上次刷新失败保留的旧数据（瞬时网络错误/5xx） */
  stale?: boolean;
  /** 控制 IO（client.tsx 注入；缺席时只读展示，不渲染控制按钮） */
  api?: PipelineControlApi;
  /** 动作成功后的通知（chat-view 接 RoomTracker.refresh：成员状态与流水线条立即对齐） */
  onChanged?: () => void;
}): React.ReactElement | null {
  const { t } = props;
  const model = React.useMemo(() => buildPipelineBar(props.pipeline), [props.pipeline]);
  /** null = 空闲；其余 = 对应 control 动作在飞 */
  const [busy, setBusy] = React.useState<PipelineControlAction | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [confirmSkip, setConfirmSkip] = React.useState(false);
  /** 同步在飞闸：同一帧内连点也挡住（state 要等重渲染才可见） */
  const busyRef = React.useRef(false);
  /** 异步续体落地前核对会话是否已切走（taskId 是房间级数据，不能写进新房间） */
  const sessionRef = React.useRef<string | undefined>(props.sessionId);
  sessionRef.current = props.sessionId;

  // 成功提示 3s 自动清（新提示重新计时）
  React.useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => {
      setNotice(null);
    }, PIPELINE_NOTICE_CLEAR_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [notice]);

  // 会话切换：交互态（在飞/错误/提示/确认弹层）不带到下一个房间
  React.useEffect(() => {
    busyRef.current = false;
    setBusy(null);
    setError(null);
    setNotice(null);
    setConfirmSkip(false);
  }, [props.sessionId]);

  const run = React.useCallback(
    (action: PipelineControlAction) => {
      const api = props.api;
      const sessionId = props.sessionId;
      if (api === undefined || sessionId === undefined || busyRef.current) return;
      const taskId = needsTaskId(action) ? model?.task?.taskId : undefined;
      busyRef.current = true;
      setBusy(action);
      setError(null);
      setNotice(null);
      void (async () => {
        // M8：请求 + 折叠 + 落地判定（含切会话丢弃）抽在 pipeline-logic.runPipelineAction
        const result = await runPipelineAction({
          api,
          sessionId,
          action,
          taskId,
          seq: model?.seq ?? null,
          t,
          isCurrentSession: () => sessionRef.current === sessionId,
        });
        busyRef.current = false;
        if (result.kind === 'stale') return; // 迟到 resolve：会话已切走
        setBusy(null);
        if (result.kind === 'failed') {
          setError(result.message);
          return;
        }
        setNotice(result.notice);
        props.onChanged?.();
      })();
    },
    [props.api, props.sessionId, props.onChanged, model, t],
  );

  if (model === null) return null;
  const interactive = props.api !== undefined && props.sessionId !== undefined;
  const skipCopy = pipelineConfirmCopy('skip', model.task?.title ?? '', t);
  return (
    <>
      <PipelineBarView
        t={t}
        model={model}
        busy={busy !== null}
        stale={props.stale === true}
        error={error}
        notice={notice}
        interactive={interactive}
        onPause={() => {
          run('pause');
        }}
        onResume={() => {
          run('resume');
        }}
        onSkip={() => {
          setConfirmSkip(true);
        }}
        onRetry={() => {
          run('retry');
        }}
        onRebuild={() => {
          run('rebuild');
        }}
      />
      {confirmSkip && (
        <OverlayLayer>
          <ConfirmDialog
            title={skipCopy.title}
            body={skipCopy.body}
            confirmLabel={skipCopy.confirmLabel}
            cancelLabel={skipCopy.cancelLabel}
            busy={busy !== null}
            onCancel={() => {
              setConfirmSkip(false);
            }}
            onConfirm={() => {
              setConfirmSkip(false);
              run('skip');
            }}
          />
        </OverlayLayer>
      )}
    </>
  );
}

/**
 * 「重置团队」按钮（D59，房间级、对全部房间可用；设计 §22.9 允许放成员栏头部）：
 * 确认弹层说明「只收尾单任务成员、常驻成员与历史不动」→ POST /reset-team；
 * pipeline running 时服务端三段式拒绝，这里按成员栏停止按钮同口径行内展示 summary + hint。
 * 成功后 onChanged() 驱动 RoomTracker.refresh（名册状态回 not_started、计数归零），本地行内提示
 * 「团队已重置：N 个…」（服务端 system 收尾播报仍会随下一拍轮询进群，两者信息一致）。
 */
export function ResetTeamButton(props: {
  t: Translate;
  sessionId: string | undefined;
  /** 控制 IO（client.tsx 注入；缺席时按钮不渲染） */
  api?: PipelineControlApi;
  onChanged?: () => void;
}): React.ReactElement | null {
  const { t } = props;
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [confirming, setConfirming] = React.useState(false);
  const busyRef = React.useRef(false);
  const sessionRef = React.useRef<string | undefined>(props.sessionId);
  sessionRef.current = props.sessionId;

  // M4：成功提示 3s 自动清（与进度条控制动作同档）
  React.useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => {
      setNotice(null);
    }, PIPELINE_NOTICE_CLEAR_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [notice]);

  // 会话切换：在飞/错误/提示/确认弹层不带到下一个房间
  React.useEffect(() => {
    busyRef.current = false;
    setBusy(false);
    setError(null);
    setNotice(null);
    setConfirming(false);
  }, [props.sessionId]);

  const start = React.useCallback(() => {
    const api = props.api;
    const sessionId = props.sessionId;
    if (api === undefined || sessionId === undefined || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    void (async () => {
      // M8：请求 + 折叠 + 落地判定（含切会话丢弃）抽在 pipeline-logic.runResetTeamAction
      const result = await runResetTeamAction({
        api,
        sessionId,
        t,
        isCurrentSession: () => sessionRef.current === sessionId,
      });
      busyRef.current = false;
      if (result.kind === 'stale') return; // 迟到 resolve：会话已切走
      setBusy(false);
      if (result.kind === 'failed') {
        setError(result.message);
        return;
      }
      setNotice(result.notice);
      props.onChanged?.();
    })();
  }, [props.api, props.sessionId, props.onChanged, t]);

  if (props.api === undefined || props.sessionId === undefined) return null;
  const copy = pipelineConfirmCopy('reset', '', t);
  return (
    <div className="ta-memberbar-reset">
      <button
        type="button"
        className="ta-btn ta-btn-mini ta-btn-ghost-danger"
        disabled={busy}
        title={t('pipeline.resetTeam')}
        onClick={() => {
          setConfirming(true);
        }}
      >
        {t('pipeline.resetTeam')}
      </button>
      {error !== null && (
        <p className="ta-memberbar-row-error" role="alert" title={error}>
          {error}
        </p>
      )}
      {notice !== null && (
        <p className="ta-pipeline-notice" role="status">
          {notice}
        </p>
      )}
      {confirming && (
        <OverlayLayer>
          <ConfirmDialog
            title={copy.title}
            body={copy.body}
            confirmLabel={copy.confirmLabel}
            cancelLabel={copy.cancelLabel}
            busy={busy}
            onCancel={() => {
              setConfirming(false);
            }}
            onConfirm={() => {
              setConfirming(false);
              start();
            }}
          />
        </OverlayLayer>
      )}
    </div>
  );
}
