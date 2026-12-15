// 房间顶部节点执行状态条（M28-6 / 开发案 §9.3–§9.10）：纯视图 + 容器两层。
//
// 数据流：RoomTracker 快照的 `flow`（Host `flowSnapshot`，§6.4）→ deriveFlowStatus（纯函数，
// ui/flow-status.ts）→ FlowStatusBarView。本文件只做「渲染 + 计时 + 折叠 + 结束流程」：
// - **只在 `flow.kind === 'flow'` 渲染**（普通任务组整块返回 null，不留占位——§9.3）；
// - 计时：useElapsed 每秒 tick 一次（只在 running/retrying 时开；卸载/换状态即停），
//   `mm:ss` 补零由 flow-status.formatElapsed 负责；计时元素 `aria-hidden`（§9.10）；
// - 结束流程：可点态 running/waiting_dispatch/waiting_branch/retrying/paused；idle 置灰、
//   ended 换成「展开」（§9.2）。点击 → 确认弹层（flow.status.endConfirm.*）→ onEnd → api.stop；
//   失败按成员栏停止按钮同口径给行内三段式（不新增 stale 标记、不弹第二个窗）；
// - 结束折叠（§9.7）：进入 ended 保留 ENDED_COLLAPSE_MS 后折成一行；点开即 pinned（本次会话
//   不再自动折叠）；切房间/卸载重置（折叠状态纯函数化，便于静态测试）；
// - 窄屏（§9.10）：容器宽 < COMPACT_MAX_WIDTH 挂 `data-compact`，只留「组名 · i/N · 状态字」，
//   角色 chips 与轨道收进「展开」浮层（原生 button + aria-expanded）；
// - a11y：根 `role="group"` + aria-label；`role="status" aria-live="polite"` 只播报
//   「{状态词} · {节点名}」（不含每秒变化的计时）；宽态下「结束流程」是唯一可聚焦控件。
//
// 契约边界：本文件不碰 fetch / RoomTracker，IO 只认传入的 FlowStopApi（client.tsx 注入
// room-api.createTaFlowApi；测试注入假件或干脆省略）。
import * as React from 'react';

import type { NodeStatus, RoomFlowView } from '../flow.js';
import type { Translate } from './i18n.js';
import { classifyTaError, type ErrorView } from './logic.js';
import { formatElapsed, deriveFlowStatus, type FlowStatusVM, type FlowStatusRole, type FlowStatusTrackItem, type FlowStopApi } from './flow-status.js';
import { OverlayLayer } from './overlay.js';
import { ConfirmDialog } from './widgets.js';

/** 结束流程 IO（本文件也转出，调用方按组件取即可；契约定义在 flow-status.ts 的纯模块里） */
export type { FlowStopApi };

/** 窄屏阈值（§9.10：容器宽 < 640px 挂 data-compact） */
export const COMPACT_MAX_WIDTH = 640;

/** 容器宽度 → 是否挂 compact（纯判定，ResizeObserver 回调与测试共用） */
export function compactFromWidth(width: number): boolean {
  return width > 0 && width < COMPACT_MAX_WIDTH;
}

/** ended 后保留多久再折成一行（§9.7 的 5s） */
export const ENDED_COLLAPSE_MS = 5000;

/** 角色 chips 超过这个数折叠成「+N」（§9.5） */
export const ROLE_CHIP_LIMIT = 4;

/** 轨道超过这个数才开横向滚动（§9.4：>8 节点） */
export const TRACK_SCROLL_LIMIT = 8;

/** 可点「结束流程」的状态（§9.2：running、waiting_dispatch、waiting_branch、retrying、paused；idle 与 ended 不可点） */
const ENDABLE: ReadonlySet<NodeStatus> = new Set<NodeStatus>([
  'running',
  'waiting_dispatch',
  'waiting_branch',
  'retrying',
  'paused',
]);

/** 折叠态（§9.7）：`collapsed` 当前是否折成一行；`pinned` 用户点开过 → 本次会话不再自动折叠 */
export interface FlowFoldState {
  collapsed: boolean;
  pinned: boolean;
}

export const INITIAL_FLOW_FOLD: FlowFoldState = { collapsed: false, pinned: false };

/** ended 后多久折叠；已 pinned（用户点开过）→ null（不再自动折叠） */
export function endedFoldDelay(pinned: boolean): number | null {
  return pinned ? null : ENDED_COLLAPSE_MS;
}

/**
 * 状态变化时的折叠收敛：离开 ended（新一轮流程开始 / 切房间后重新归一）→ 展开；
 * `pinned` 是本次会话级偏好，状态变化不重置（§9.7「本次会话不再自动折叠」）。
 */
export function settleFlowFold(state: FlowFoldState, status: NodeStatus): FlowFoldState {
  if (status === 'ended' || !state.collapsed) return state;
  return { collapsed: false, pinned: state.pinned };
}

/** 点开折叠行：立即展开并 pin（本次会话不再自动折叠） */
export function expandFlowFold(state: FlowFoldState): FlowFoldState {
  return { collapsed: false, pinned: true };
}

/**
 * 1s 计时（§9.2）：`active` 才开 interval，false/卸载即停；`clock` 走 ref，调用方每次渲染换
 * 闭包也不会把 interval 打穿（否则每次 setState 都重建定时器 → 计时抖动）。
 */
export function useElapsed(active: boolean, clock: () => number): number {
  const clockRef = React.useRef(clock);
  clockRef.current = clock;
  const [nowMs, setNowMs] = React.useState(() => clock());
  React.useEffect(() => {
    if (!active) return;
    setNowMs(clockRef.current()); // 切进 running 的那一刻先对齐（别等满 1s）
    const timer = setInterval(() => {
      setNowMs(clockRef.current());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [active]);
  return nowMs;
}

/**
 * 状态字拆成「词 + 计时」（§9.2 / §9.10）：`flow.status.running` 的 {time} 是词条里唯一的计时
 * 占位，视觉上计时单独渲染成 `.ta-flow-timer`（aria-hidden，读屏不每秒播报）。
 * `retrying` 的文案不含计时，但计时仍在走（§9.2「继续计时」）。
 */
export function splitTimer(statusText: string, elapsedMs: number | null): { word: string; timer: string | null } {
  if (elapsedMs === null) return { word: statusText, timer: null };
  const timer = formatElapsed(elapsedMs);
  const at = statusText.lastIndexOf(timer);
  if (at === -1) return { word: statusText.trimEnd(), timer };
  return { word: `${statusText.slice(0, at)}${statusText.slice(at + timer.length)}`.trim(), timer };
}

/** 行内错误文案（三段式两行；与成员栏停止按钮同口径，hint 空串时只给 summary） */
export function stopFailureText(view: ErrorView, t: Translate): string {
  if (view.kind === 'triple') return view.hint === '' ? view.summary : `${view.summary}\n${view.hint}`;
  if (view.kind === 'network') return t('error.network');
  if (view.kind === 'unrecognized') return t('error.unrecognized', { status: view.status });
  return t('error.unknown');
}

/**
 * 状态字的 tooltip（§9.2「paused … tooltip 原因」）：`paused` 优先给运行的暂停原因摘要
 * （`FlowStatusVM.pauseReason`，来自 `FlowRun.pauseReason`）；缺失/空串/非暂停态回退到状态词本身
 * （旧快照、`graphOk=false` 的坏图原因已经写在状态词里，不再叠加）。
 */
export function statusTitle(vm: FlowStatusVM): string {
  const reason = vm.pauseReason;
  if (vm.status !== 'paused' || !vm.graphOk || reason === null || reason.trim() === '') return vm.statusText;
  return `${vm.statusText} · ${reason}`;
}

/**
 * chip 成员状态词 → 词条（§9.2「未启动」/ §15-06 稿的紧凑语域：运行中 / 未启动 / 空闲 / 已重置 /
 * 已结束 / 出错）。与成员栏徽标（members.status.*，含「已重置（还未激活）」这类完整文案）分开：
 * 顶栏 chip 是窄语域，完整文案会把角色行撑爆。
 */
const ROLE_STATUS_KEY: Readonly<Record<string, string>> = {
  not_started: 'flow.role.status.notStarted',
  reset: 'flow.role.status.reset',
  running: 'flow.role.status.running',
  idle: 'flow.role.status.idle',
  ended: 'flow.role.status.ended',
  error: 'flow.role.status.error',
};

/** 角色 chip（§9.5）：`● 名称 [保留|重置] · 成员状态词`，点色走 data-dot */
function RoleChip(props: { role: FlowStatusRole; t: Translate }): React.ReactElement {
  const { role, t } = props;
  const keep = role.keepSession ? t('flow.role.keepSession') : t('flow.role.resetSession');
  const status = t(ROLE_STATUS_KEY[role.memberStatus] ?? 'flow.role.status.error');
  return (
    <span className="ta-flow-role" data-dot={role.dot} title={`${role.name} · ${keep} · ${status}`}>
      <span className="ta-flow-role-dot" data-dot={role.dot} aria-hidden="true">
        {role.dot === 'done' ? '✓' : '●'}
      </span>
      <span className="ta-flow-role-name">{role.name}</span>
      <span className="ta-flow-role-keep">{keep}</span>
      <span className="ta-flow-role-status">{status}</span>
    </span>
  );
}

/** 角色 chips 行（§9.5：>ROLE_CHIP_LIMIT 折叠「+N」，hover 浮层展开其余） */
function RoleChips(props: { roles: readonly FlowStatusRole[]; t: Translate }): React.ReactElement {
  const { roles, t } = props;
  const shown = roles.slice(0, ROLE_CHIP_LIMIT);
  const rest = roles.slice(ROLE_CHIP_LIMIT);
  return (
    <span className="ta-flow-roles">
      {shown.map((role) => (
        <RoleChip key={role.name} role={role} t={t} />
      ))}
      {rest.length > 0 && (
        <span className="ta-flow-role-more" title={rest.map((role) => role.name).join(' · ')}>
          {`+${rest.length}`}
          <span className="ta-flow-more-pop" role="list">
            {rest.map((role) => (
              <span className="ta-flow-more-item" role="listitem" key={role.name}>
                <RoleChip role={role} t={t} />
              </span>
            ))}
          </span>
        </span>
      )}
    </span>
  );
}

/**
 * 轨道项的状态词（tooltip 用）：符号自己就说明了状态，不再为六种符号各加一个词条——
 * 出错复用成员状态词（派发/结算失败就是角色落到 error），回边用一个专门词条；`◉` 与 `⏸`
 * 是「当前节点」的两种画法，**必须播当前状态词**（paused 不能写成「等待分支」）；
 * `○` 是「还没走到这一步」，与状态词的「未开始」（整个流程没开始）区分开。
 */
function trackWord(item: FlowStatusTrackItem, currentWord: string, t: Translate): string {
  if (item.symbol === '!') return t('members.status.error');
  if (item.symbol === '↺') return t('flow.status.trackLoop');
  if (item.symbol === '○') return t('flow.status.trackPending');
  if (item.symbol === '⏸') return currentWord;
  if (item.symbol === '◉') return currentWord;
  return t('flow.status.done');
}

/** 轨道（§9.4）：符号 + 标题，当前项高亮加粗，`↺` 带次数；只读（title 给第 k 步 · 标题 · 状态） */
function Track(props: {
  vm: FlowStatusVM;
  t: Translate;
  /** 当前状态词（`◉` 项的 tooltip 复用；已去掉计时） */
  currentWord: string;
  trackRef?: React.Ref<HTMLDivElement>;
}): React.ReactElement {
  const { vm, t } = props;
  return (
    <div
      className="ta-flow-bar-track"
      ref={props.trackRef}
      data-scroll={vm.track.length > TRACK_SCROLL_LIMIT ? 'true' : 'false'}
    >
      {vm.track.map((item: FlowStatusTrackItem, position: number) => {
        const current = vm.status !== 'ended' && vm.index === position + 1;
        const word = trackWord(item, props.currentWord, t);
        // 执行次数 > 1：tooltip 里补一个 ×n（可见次数在标题后独立小字，§41）
        const status = item.count > 1 ? `${word} ×${item.count}` : word;
        return (
          <span
            key={item.id}
            className="ta-flow-step"
            data-tone={item.tone}
            data-current={current ? 'true' : 'false'}
            data-symbol={item.symbol}
            title={t('flow.status.trackTitle', {
              index: position + 1,
              title: item.title,
              status,
            })}
          >
            <span className="ta-flow-step-symbol" data-tone={item.tone} aria-hidden="true">
              {item.symbol}
            </span>
            <span className="ta-flow-step-title">{item.title}</span>
            {item.count > 0 && <span className="ta-flow-step-count">{`×${item.count}`}</span>}
          </span>
        );
      })}
    </div>
  );
}

/**
 * 纯视图（静态渲染直测）：只按视图模型 + 折叠/窄屏/在飞标志渲染，不请求、不读时间。
 * `vm.visible === false`（普通任务组）→ null，不留占位。
 */
export function FlowStatusBarView(props: {
  t: Translate;
  vm: FlowStatusVM;
  collapsed?: boolean;
  compact?: boolean;
  /** 窄屏浮层是否打开 */
  popOpen?: boolean;
  /** 结束请求在飞（按钮 disabled，防双击） */
  busy?: boolean;
  /** 行内三段式错误（无错为 null） */
  error?: string | null;
  /** 无 IO 通道（静态渲染 / 降级宿主）：结束按钮置灰 */
  interactive?: boolean;
  onEnd?: () => void;
  onExpand?: () => void;
  onTogglePop?: () => void;
  containerRef?: React.Ref<HTMLDivElement>;
  trackRef?: React.Ref<HTMLDivElement>;
}): React.ReactElement | null {
  const { t, vm } = props;
  if (!vm.visible) return null;
  const collapsed = props.collapsed === true;
  const compact = props.compact === true;
  const popOpen = props.popOpen === true;
  const busy = props.busy === true;
  const interactive = props.interactive !== false;
  const error = props.error ?? null;

  // §9.7：折叠态是一行「流程已结束（点击展开）」（按钮是此时唯一的可聚焦控件）
  if (collapsed) {
    return (
      <div className="ta-flow-folded" ref={props.containerRef} role="group" aria-label={t('flow.status.label')}>
        <button type="button" className="ta-flow-folded-btn" onClick={props.onExpand}>
          <span className="ta-flow-dot" data-tone="done" data-glyph="check" aria-hidden="true">
            {'✓'}
          </span>
          <span className="ta-flow-folded-text">{t('flow.status.endedFolded')}</span>
        </button>
      </div>
    );
  }

  const { word, timer } = splitTimer(vm.statusText, vm.elapsedMs);
  // 坏图优先：此时 statusText 就是「流程不可用：…」，不能再被 ended 的短词/勾覆盖（否则红色原因
  // 会在状态字里消失）。`ended` 只在图可用时成立。
  const ended = vm.status === 'ended' && vm.graphOk;
  // 首行「第 i/N 步 · 节点名」：坏图不摆步号（图不可用时「第几/共几」不可信，见 §9.8）；
  // 未开始/已结束不摆步号——未开始给独立的「尚未开始」（与 pill 的「未开始」不重复），
  // 已结束给 §9.2 的全文（「已结束 · 经过 N 个节点」/「已结束（手动停止）」）。
  const stepText = ended
    ? vm.statusText
    : vm.nodeTitle === null
      ? t('flow.status.notStarted')
      : t('flow.status.step', { index: vm.index, total: vm.total, title: vm.nodeTitle });
  // 状态字：done 是「已完成」（推进中的瞬时态）；ended 是「已结束」——手动停止同样没走完，
  // 写「已完成」不准确（§9.2 的 ended 文案完整版放首行步号位，pill 只留短词）。
  const pillWord = ended ? t('flow.status.endedShort') : word;
  // 读屏只播报「状态词 · 节点名」（不含计时；§9.10）。用 pill 的短词：ended 播「已结束」。
  const liveText = vm.nodeTitle === null ? pillWord : `${pillWord} · ${vm.nodeTitle}`;
  // dot：done / ended 画成勾（§15-06「✓ 完成」/「灰勾」），其余态是实心点
  const dotGlyph = vm.status === 'done' || ended ? '✓' : null;  const showBranches = vm.status === 'waiting_branch' && vm.branches.length > 0;
  const canEnd = vm.graphOk && ENDABLE.has(vm.status) && interactive && !busy;
  const hasDetail = vm.roles.length > 0 || vm.track.length > 0;
  const showTrack = vm.graphOk && (!compact || popOpen);

  return (
    <div
      className="ta-flow-bar"
      ref={props.containerRef}
      data-status={vm.graphOk ? vm.status : 'unavailable'}
      data-tone={vm.tone}
      data-compact={compact ? 'true' : 'false'}
      role="group"
      aria-label={t('flow.status.label')}
    >
      <div className="ta-flow-bar-top">
        <span className="ta-flow-dot" data-tone={vm.tone} data-glyph={dotGlyph === null ? 'dot' : 'check'} aria-hidden="true">
          {dotGlyph}
        </span>
        <span className="ta-flow-group" title={vm.groupName}>
          {vm.groupName}
        </span>
        <span className="ta-flow-tag">{t('flow.status.flowTag')}</span>
        {vm.graphOk && (
          <span className="ta-flow-step-label" title={stepText}>
            {stepText}
          </span>
        )}
        {!compact && vm.roles.length > 0 && <RoleChips roles={vm.roles} t={t} />}
        {!compact && showBranches && (
          <span className="ta-flow-branches">
            {vm.branches.map((branch) => (
              <span
                key={branch.key}
                className="ta-flow-branch"
                data-default={branch.isDefault ? 'true' : 'false'}
                // flow-ux §5.3：hover 显示「这条出口什么情况走」；没写说明就回落到静态 hint
                title={
                  branch.description !== null && branch.description !== ''
                    ? `${branch.label}：${branch.description}`
                    : t('flow.status.branchHint')
                }
              >
                {branch.label}
              </span>
            ))}
          </span>
        )}
        <span className="ta-flow-status" data-tone={vm.tone} title={statusTitle(vm)}>
          <span className="ta-flow-status-word">{pillWord}</span>
          {timer !== null && (
            <span className="ta-flow-timer" aria-hidden="true">
              {timer}
            </span>
          )}
        </span>
        <span className="ta-flow-live" role="status" aria-live="polite">
          {liveText}
        </span>
        {compact && hasDetail && (
          <button
            type="button"
            className="ta-btn ta-btn-mini ta-flow-pop-toggle"
            aria-expanded={popOpen ? 'true' : 'false'}
            onClick={props.onTogglePop}
          >
            {t('flow.status.expandDetails')}
          </button>
        )}
        {!vm.graphOk ? (
          // §9.8：坏图不给按钮，只给「无闸门」徽标（房间已降级为普通任务组）
          <span className="ta-badge ta-flow-nogate">{t('flow.status.noGate')}</span>
        ) : ended ? (
          // §9.2：ended 不可点结束流程，按钮位换「展开」（点开即 pinned）
          <button type="button" className="ta-btn ta-btn-mini ta-flow-expand" onClick={props.onExpand}>
            {t('flow.status.expand')}
          </button>
        ) : (
          <button
            type="button"
            className="ta-btn ta-btn-mini ta-flow-end"
            disabled={!canEnd}
            onClick={props.onEnd}
          >
            {t('flow.status.endFlow')}
          </button>
        )}
      </div>
      {showTrack && vm.track.length > 0 && <Track vm={vm} t={t} currentWord={word} trackRef={props.trackRef} />}
      {compact && popOpen && vm.roles.length > 0 && (
        <div className="ta-flow-bar-pop">
          <RoleChips roles={vm.roles} t={t} />
        </div>
      )}
      {error !== null && (
        <p className="ta-flow-bar-error" role="alert" title={error}>
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * 容器：视图模型 + 每秒计时 + 折叠时序 + 窄屏观测 + 结束流程确认/请求。
 * `flow` 由调用方（chat-view）从 RoomTracker 快照透传；`now` 只为测试可注入（缺省 Date.now）。
 */
export function FlowStatusBar(props: {
  t: Translate;
  sessionId: string | undefined;
  flow: RoomFlowView;
  /** 结束流程 IO（client.tsx 注入；缺席时按钮置灰——静态渲染/降级宿主） */
  api?: FlowStopApi;
  /** 结束成功后的通知（chat-view 接 RoomTracker.refresh：状态与播报随轮询对齐） */
  onChanged?: () => void;
  /** 时钟（测试注入；缺省 Date.now） */
  now?: () => number;
}): React.ReactElement | null {
  const { t, flow } = props;
  const clock = props.now ?? Date.now;
  const clockRef = React.useRef(clock);
  clockRef.current = clock;
  // 防御：旧快照/旧调用方可能没有 flow 字段（普通任务组本来就该整块不渲染）
  const timed =
    flow !== null
    && flow !== undefined
    && flow.kind === 'flow'
    && (flow.nodeStatus === 'running' || flow.nodeStatus === 'retrying');
  const nowMs = useElapsed(timed, () => clockRef.current());
  const vm = React.useMemo(() => deriveFlowStatus(flow, nowMs, t), [flow, nowMs, t]);

  const [fold, setFold] = React.useState<FlowFoldState>(INITIAL_FLOW_FOLD);
  const [compact, setCompact] = React.useState(false);
  const [popOpen, setPopOpen] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const busyRef = React.useRef(false);
  const sessionRef = React.useRef(props.sessionId);
  sessionRef.current = props.sessionId;
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const trackRef = React.useRef<HTMLDivElement | null>(null);

  // 离开 ended：折叠复位（pinned 保留）；进入 ended：保留 ENDED_COLLAPSE_MS 后折成一行
  React.useEffect(() => {
    setFold((current) => settleFlowFold(current, vm.status));
  }, [vm.status]);
  React.useEffect(() => {
    const delay = vm.visible && vm.graphOk && vm.status === 'ended' ? endedFoldDelay(fold.pinned) : null;
    if (delay === null) return;
    const timer = setTimeout(() => {
      setFold((current) => ({ ...current, collapsed: true }));
    }, delay);
    return () => {
      clearTimeout(timer);
    };
  }, [vm.visible, vm.graphOk, vm.status, fold.pinned]);

  // 切房间：折叠/浮层/确认弹层/行内错误都不带到下一个房间（§9.7 末句）
  React.useEffect(() => {
    setFold(INITIAL_FLOW_FOLD);
    setPopOpen(false);
    setConfirming(false);
    busyRef.current = false;
    setBusy(false);
    setError(null);
  }, [props.sessionId]);

  // 窄屏：容器宽 < COMPACT_MAX_WIDTH 挂 data-compact（ResizeObserver；无该 API 的环境保持宽态）。
  // 依赖 `fold.collapsed`：折叠态换成了另一棵根节点（.ta-flow-folded），必须重新 observe，
  // 否则「结束折叠 → 展开 → 拉宽/收窄」之后 compact 永远停在上一次的判定上。
  React.useEffect(() => {
    const element = rootRef.current;
    if (element === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? element.clientWidth;
      setCompact(compactFromWidth(width));
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [fold.collapsed]);

  // 节点推进（vm.index 变化）→ 当前轨道项滚到可视区中央（§9.4）；窄屏浮层打开时也补一次
  React.useEffect(() => {
    if (!vm.visible || vm.graphOk === false || vm.status === 'ended' || vm.index <= 0) return;
    const container = trackRef.current;
    if (container === null) return;
    const item = container.children[vm.index - 1] as { scrollIntoView?: unknown } | undefined;
    if (item !== undefined && typeof item.scrollIntoView === 'function') {
      (item.scrollIntoView as (options: ScrollIntoViewOptions) => void)({ inline: 'center', block: 'nearest' });
    }
  }, [vm.visible, vm.graphOk, vm.status, vm.index, popOpen]);

  const sessionId = props.sessionId;
  const endFlow = React.useCallback(() => {
    const api = props.api;
    if (api === undefined || sessionId === undefined || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    void (async () => {
      try {
        await api.stop(sessionId);
        busyRef.current = false;
        if (sessionRef.current !== sessionId) return; // 迟到 resolve：房间已切走
        setBusy(false);
        props.onChanged?.();
      } catch (thrown) {
        busyRef.current = false;
        if (sessionRef.current !== sessionId) return;
        setBusy(false);
        setError(stopFailureText(classifyTaError(thrown), t));
      }
    })();
  }, [props.api, props.onChanged, sessionId, t]);

  if (!vm.visible) return null;
  return (
    <>
      <FlowStatusBarView
        t={t}
        vm={vm}
        collapsed={fold.collapsed}
        compact={compact}
        popOpen={popOpen}
        busy={busy}
        error={error}
        interactive={props.api !== undefined && sessionId !== undefined}
        containerRef={rootRef}
        trackRef={trackRef}
        onEnd={() => {
          setConfirming(true);
        }}
        onExpand={() => {
          setFold((current) => expandFlowFold(current));
        }}
        onTogglePop={() => {
          setPopOpen((value) => !value);
        }}
      />
      {confirming && (
        <OverlayLayer>
          <ConfirmDialog
            title={t('flow.status.endConfirm.title')}
            body={t('flow.status.endConfirm.body')}
            confirmLabel={t('flow.status.endConfirm.confirm')}
            cancelLabel={t('flow.status.endConfirm.cancel')}
            busy={busy}
            onCancel={() => {
              setConfirming(false);
            }}
            onConfirm={() => {
              setConfirming(false);
              endFlow();
            }}
          />
        </OverlayLayer>
      )}
    </>
  );
}
