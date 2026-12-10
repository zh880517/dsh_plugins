// 成员栏（M3-2 + M4-2 交互 + M5 P0-1/P1-2 打磨，设计 §11.3 成员栏部分）：群聊页签主区右侧的
// 可折叠栏——Lead 置顶行（Lead 标识 + 会话运行态）+ 名册行（两行：色点 + 角色名 / 状态徽标 +
// 模型徽标 + 停止按钮）。
//
// M4-2 新增：
// - **行点击快捷 @**（仅非折叠态）：插入 `@名 ` 到原生输入框。插入姿势走 mention-insert.ts 的
//   insertMentionTokens（captureInsertion + insertText，不 setDraft）。跨槽位插入能力来源：
//   conversation.view 与 composer.dock 同属 **session 作用域**，都从 `ctx.uiSession.provide`
//   拿到 `inputActions` / `useInput` 标准 prop（slots.ts:395-402、input.ts:258-293，报告 §一）——
//   所以不搞模块级桥接，直接由 client.tsx 从槽位 props 透传（报告 §二 记录该核实结论）。
// - **停止按钮**（running/error 才显示）：POST /sessions/:id/interrupt {roleId}；成功后乐观把该行
//   显示成 ended（optimisticMemberStatus 只在轮询未对齐时生效）+ 关闭按钮，随即 onChanged()
//   驱动 RoomTracker 刷新——群内「<名> 已停止」system 消息随下一拍轮询落地；失败给行内小字，
//   不阻塞其余行；busy 防双击（同步 ref + interruptBlocked + disabled）。
// - 乐观 ended 的**失效**：名册每变一次就 pruneSettledEnded 剪掉「实际状态已离开可停态」的标记
//   （M4-2 审查 I1）——对齐轮之后重新 @ 拉起的成员会如实显示 running、停止按钮重新出现。
// - Lead 行点击插入 `@Lead `（与名册行同一插入姿势；Lead 无停止按钮——它是宿主原生会话）。
//
// M5 打磨：
// - **P0-1 行改两行布局**：第一行 头像 + 角色名（min-width:6em + ellipsis + title=名字），第二行
//   状态/模型/停止；230px 栏宽下三者同屏时名字不再被压成 0 宽，栏 overflow-x:hidden 禁掉横滚。
// - **P1-2 行点击插入失败不再静默**：insertMentionTokens 返回 failed 时行下方显示
//   mention.insert.failed 同款文案（.ta-memberbar-row-error），3s 自动清；Lead 行同款。
//
// 其余 M3-2 口径不变：数据来自 RoomTracker 快照（roster + messages）；Lead 行状态优先读
// conversation.view standardProps 的 useSession 桥，桥缺席时降级消息活跃度推导；折叠态复用
// hero 的容器/视图拆分（TeamMemberBar 持状态 + MemberBarView 纯视图），静态渲染测试直测两形态。
import * as React from 'react';

import { RoleAvatar } from './avatar.js';
import type { Translate } from './i18n.js';
import { insertMentionTokens, readDraft, type MentionInsertOutcome } from './mention-insert.js';
import { OverlayLayer } from './overlay.js';
import { ConfirmDialog } from './widgets.js';
import {
  applyInterruptOutcome,
  beginInterrupt,
  clearMemberError,
  EMPTY_MEMBER_INTERACTIONS,
  interruptBlocked,
  interruptOutcomeApplies,
  leadStatusFromMessages,
  optimisticMemberStatus,
  pruneSettledEnded,
  requestMemberInterrupt,
  requestResetTeam,
  resetTeamNoticeText,
  stoppableStatus,
  type MemberBarEntry,
  type MemberDisplayStatus,
  type MemberInteractions,
  type MemberInterruptApi,
  type MemberStatus,
  type ResetTeamApi,
  type RoomMessage,
} from './room-logic.js';

/** standardProps.useSession 的最小消费面（SessionSnapshotSelector 的防御窄化） */
type SessionRunningHook = (selector: (state: unknown) => unknown) => unknown;

/** 行内插入失败文案的自动清除时长（P1-2：3s 后消失，不长期占位） */
export const INSERT_ERROR_CLEAR_MS = 3000;

/** 重置团队成功提示的自动清除时长（与进度条/成员栏提示同档） */
export const RESET_TEAM_NOTICE_CLEAR_MS = 3000;

/**
 * 「重置团队」按钮的纯视图（M28-6 / §4；静态渲染直测）：确认弹层由容器持有，这里只摆按钮
 * 与两行反馈。`busy` 时按钮 disabled（防双击），成功提示 3s 自动清（容器负责计时）。
 */
export function ResetTeamButtonView(props: {
  t: Translate;
  busy?: boolean;
  error?: string | null;
  notice?: string | null;
  onOpen: () => void;
}): React.ReactElement {
  const { t } = props;
  const error = props.error ?? null;
  const notice = props.notice ?? null;
  return (
    <div className="ta-memberbar-reset">
      <button
        type="button"
        className="ta-btn ta-btn-mini ta-btn-ghost-danger ta-memberbar-reset-btn"
        disabled={props.busy === true}
        title={t('members.resetTeam')}
        aria-label={t('members.resetTeam')}
        onClick={props.onOpen}
      >
        {props.busy === true ? t('members.resetTeam.busy') : t('members.resetTeam')}
      </button>
      {error !== null && (
        <p className="ta-memberbar-reset-error" role="alert" title={error}>
          {error}
        </p>
      )}
      {notice !== null && (
        <p className="ta-memberbar-reset-notice" role="status" title={notice}>
          {notice}
        </p>
      )}
    </div>
  );
}

/**
 * 「重置团队」按钮（M28-6 / §4；D59 的房间级动作，对**所有**房间可用）：
 * M28-1 删 `pipeline-bar.tsx` 时把它连带删掉了，但它不是流水线能力——§34.7 要求成员栏行为
 * 与旧版一致，所以按旧口径放回成员栏头部（设计 §22.9 允许放成员栏头部；那样流水线未声明时
 * 也照样可达）。
 *
 * 交互与成员栏停止按钮同口径：确认弹层 → POST `/sessions/:id/reset-team`（REST 自 v1.13 起
 * 就在）→ 成功 onChanged()（RoomTracker.refresh 对齐名册，群内「本轮结束」system 随下一拍
 * 轮询落地）+ 本地计数提示；失败给行内三段式（不弹窗、不阻塞其余操作）；切会话丢弃迟到 resolve。
 */
export function ResetTeamButton(props: {
  t: Translate;
  sessionId: string | undefined;
  /** 重置 IO（client.tsx 注入；缺席时按钮不渲染——静态渲染/降级宿主） */
  api?: ResetTeamApi;
  /** 重置成功后的通知（chat-view 接 RoomTracker.refresh） */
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

  // 成功提示 3s 自动清（新提示重新计时）
  React.useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => {
      setNotice(null);
    }, RESET_TEAM_NOTICE_CLEAR_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [notice]);

  // 切房间：在飞/错误/提示/确认弹层都不带到下一个房间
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
      const outcome = await requestResetTeam(api, sessionId, t);
      busyRef.current = false;
      if (sessionRef.current !== sessionId) return; // 迟到 resolve：会话已切走
      setBusy(false);
      if (outcome.kind === 'failed') {
        setError(outcome.message);
        return;
      }
      setNotice(resetTeamNoticeText(outcome.receipt, t));
      props.onChanged?.();
    })();
  }, [props.api, props.onChanged, props.sessionId, t]);

  if (props.api === undefined || props.sessionId === undefined) return null;
  return (
    <>
      <ResetTeamButtonView
        t={t}
        busy={busy}
        error={error}
        notice={notice}
        onOpen={() => {
          setConfirming(true);
        }}
      />
      {confirming && (
        <OverlayLayer>
          <ConfirmDialog
            title={t('members.resetTeam.title')}
            body={t('members.resetTeam.body')}
            confirmLabel={t('members.resetTeam.confirm')}
            cancelLabel={t('members.resetTeam.cancel')}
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
    </>
  );
}

/**
 * 成员栏行点击插入失败的**行内**错误（P1-2）：key = 名册行的 roleId，Lead 置顶行固定 'Lead'。
 * 失败时在行下方显示 mention.insert.failed 同款文案，3s 自动清（容器定时器负责）。
 */
export interface MemberInsertError {
  key: string;
  message: string;
}

/**
 * 一次行点击插入尝试 → 行内错误：失败给 {key, message}，成功清空（null）。
 * 纯函数供容器与测试共用（容器把它接进 setState，渲染层只消费结果）。
 */
export function insertRowError(key: string, outcome: MentionInsertOutcome, message: string): MemberInsertError | null {
  return outcome === 'failed' ? { key, message } : null;
}

/** useSession 桥的 selector：只取 running（快照形状异常按「读不到」处理，走降级） */
const selectSessionRunning = (state: unknown): unknown => {
  if (state === null || typeof state !== 'object') return undefined;
  const running = (state as { running?: unknown }).running;
  return typeof running === 'boolean' ? running : undefined;
};

/**
 * 状态徽标：五态文案（locale）+ data-status 样式钩子（灰/绿/品牌色动态/暗/红）；成员卡片复用。
 * v1.14 / D80 收口：会话策略已移除，`ended` 统一显示「已结束」。
 */
export function StatusBadge({ status, t }: { status: MemberDisplayStatus; t: Translate }): React.ReactElement {
  return (
    <span className="ta-memberbar-status" data-status={status}>
      {t(`members.status.${status}`)}
    </span>
  );
}

/** 模型徽标：非空 provider/model（CSS 截断 + title 全文）；空串「跟随 Lead」（locale）；成员卡片复用 */
export function ModelBadge({ model, t }: { model: string; t: Translate }): React.ReactElement {
  if (model === '') {
    return <span className="ta-memberbar-model ta-memberbar-model-follow">{t('members.model.follow')}</span>;
  }
  return (
    <span className="ta-memberbar-model" title={model}>
      {model}
    </span>
  );
}

/**
 * 名册行（M5 P0-1 改两行）：第一行 头像 + 角色名（名字永远可见），第二行 状态徽标 + 模型徽标
 * +（可停时）停止按钮。230px 栏宽下「最长模型串 + 执行任务中 + 停止按钮」同屏时名字不再被压成
 * 0 宽；行显式列布局 + 栏 overflow-x:hidden 禁掉横向滚动条（宽度预算见任务报告）。
 * M11：行首色点换成 20px 角色头像（`entry.avatar` 空串 = 按名字自动散列，见 avatar.tsx）。
 * title 挂角色名（此前是身份描述——名字被截断后无从找回）；描述仍在成员卡片里。
 * React.memo（M3-2 审查 Minor#24）——交互回调由容器用 useCallback 保持引用稳定，
 * entry/t/布尔量不变时一次轮询 publish 不重渲染全部成员行。导出给展示层测试断言 memo 包裹。
 */
export const MemberRow = React.memo(function MemberRow(props: {
  entry: MemberBarEntry;
  t: Translate;
  /** 展示状态（已应用乐观 ended，并优先采用 Host 的 statusKind） */
  status: MemberDisplayStatus;
  /** 该行停止请求在飞 */
  busy: boolean;
  /** 行内错误（一句话；无错为 null） */
  error: string | null;
  /** 是否显示停止按钮（可停状态 + 容器提供了停止通道） */
  canStop: boolean;
  /** 行点击快捷 @（插入 `@名 `；第二参 roleId 供容器定位行内错误）；undefined = 不做行点击（折叠/只读形态） */
  onInsert?: (name: string, roleId?: string) => void;
  /** 停止该成员（roleId） */
  onStop?: (roleId: string) => void;
}): React.ReactElement {
  const { entry, t, status, onInsert, onStop } = props;
  const insert = onInsert === undefined ? undefined : (): void => {
    onInsert(entry.name, entry.roleId);
  };
  // 行是 role=button（键盘快捷 @）；行内还有真 <button>（停止）——嵌套 interactive 的取舍：
  // 紧凑 IM 行里无法把「行点击」与「停止」拆成并列可聚焦元素，用 target 守卫保证按钮上的
  // Enter/Space 只触发按钮（M4-2 审查 M1：否则停止按钮的键盘激活会插入 @名 而不是停止）。
  const insertKeyDown = onInsert === undefined ? undefined : (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onInsert(entry.name, entry.roleId);
  };
  return (
    <div className="ta-memberbar-item" data-role-id={entry.roleId}>
      <div
        className="ta-memberbar-row"
        data-clickable={onInsert === undefined ? 'false' : 'true'}
        role={onInsert === undefined ? undefined : 'button'}
        tabIndex={onInsert === undefined ? undefined : 0}
        title={entry.name}
        aria-label={onInsert === undefined ? undefined : t('members.row.insertHint', { name: entry.name })}
        onClick={insert}
        onKeyDown={insertKeyDown}
      >
        <span className="ta-memberbar-row-main">
          {/* M11（D42 展示面③）：行首色点换成角色头像（头像按角色色 token 染色；空快照 = 按名字自动） */}
          <RoleAvatar avatar={entry.avatar ?? ''} name={entry.name} color={entry.color} size={20} title="" />
          <span className="ta-memberbar-name" title={entry.name}>{entry.name}</span>
        </span>
        <span className="ta-memberbar-row-meta">
          <StatusBadge status={status} t={t} />
          <ModelBadge model={entry.model} t={t} />
          {props.canStop && onStop !== undefined && (
            <button
              type="button"
              className="ta-btn ta-btn-mini ta-memberbar-stop"
              disabled={props.busy}
              title={t('members.stop.title', { name: entry.name })}
              aria-label={t('members.stop.title', { name: entry.name })}
              onClick={(event) => {
                event.stopPropagation();
                onStop(entry.roleId);
              }}
              onKeyDown={(event) => {
                // 键盘激活（Enter/Space）的 keydown 会冒泡到行上的 role=button handler；这里截断，
                // 保证按钮只触发停止（点击路径的 stopPropagation 只挡 click 不挡 keydown）。
                event.stopPropagation();
              }}
            >
              {props.busy ? t('members.stopping') : t('members.stop')}
            </button>
          )}
        </span>
      </div>
      {props.error !== null && (
        <p className="ta-memberbar-row-error" role="alert" title={props.error}>
          {props.error}
        </p>
      )}
    </div>
  );
});

/** Lead 置顶行状态：useSession 桥可用 → 会话运行态；否则消息活跃度推导（降级方案） */
function LeadStatusBadge(props: { t: Translate; useSession: unknown; messages: readonly RoomMessage[] }): React.ReactElement {
  if (typeof props.useSession !== 'function') {
    return <StatusBadge status={leadStatusFromMessages(props.messages, Date.now())} t={props.t} />;
  }
  return <SessionRunningBadge t={props.t} useSession={props.useSession as SessionRunningHook} messages={props.messages} />;
}

/**
 * 会话运行态徽标：内部无条件调用 useSession 桥（挂载期 props 形状稳定；桥缺席时父级
 * 改挂降级分支，不会出现同组件内 hook 调用序漂移）。读不到布尔（异常宿主形状）也降级。
 */
function SessionRunningBadge(props: { t: Translate; useSession: SessionRunningHook; messages: readonly RoomMessage[] }): React.ReactElement {
  const running = props.useSession(selectSessionRunning);
  if (typeof running !== 'boolean') {
    return <StatusBadge status={leadStatusFromMessages(props.messages, Date.now())} t={props.t} />;
  }
  return <StatusBadge status={running ? 'running' : 'idle'} t={props.t} />;
}

/** 成员卡片复用 Lead 状态徽标（@Lead chip → 卡片） */
export function LeadStatus(props: { t: Translate; useSession: unknown; messages: readonly RoomMessage[] }): React.ReactElement {
  return <LeadStatusBadge t={props.t} useSession={props.useSession} messages={props.messages} />;
}

/** Lead 置顶行：Lead 标识 + 状态（无模型徽标——Lead 用宿主原生会话模型菜单）+ 行点击 @Lead */
function LeadRow(props: {
  t: Translate;
  useSession: unknown;
  messages: readonly RoomMessage[];
  onInsert?: (name: string, roleId?: string) => void;
  /** 行内插入失败（P1-2，Lead 行同款）；无错为 null/undefined */
  error?: string | null;
}): React.ReactElement {
  const insert = props.onInsert === undefined ? undefined : (): void => {
    props.onInsert?.('Lead');
  };
  const insertKeyDown = props.onInsert === undefined ? undefined : (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    props.onInsert?.('Lead');
  };
  const error = props.error ?? null;
  return (
    <div className="ta-memberbar-item">
      <div
        className="ta-memberbar-row ta-memberbar-lead"
        data-clickable={props.onInsert === undefined ? 'false' : 'true'}
        role={props.onInsert === undefined ? undefined : 'button'}
        tabIndex={props.onInsert === undefined ? undefined : 0}
        title={props.onInsert === undefined ? undefined : props.t('members.row.insertHint', { name: 'Lead' })}
        onClick={insert}
        onKeyDown={insertKeyDown}
      >
        <span className="ta-memberbar-row-main">
          <span className="ta-memberbar-lead-badge">Lead</span>
          <LeadStatusBadge t={props.t} useSession={props.useSession} messages={props.messages} />
        </span>
      </div>
      {error !== null && (
        <p className="ta-memberbar-row-error" role="alert" title={error}>
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * 成员栏容器（chat-view 的 aside）：折叠状态 + 停止/接入交互态的唯一所有者。视图拆分给
 * MemberBarView，静态渲染测试两形态直测（hero-option 的 HeroOption/HeroOptionView 同款手法）。
 */
export function TeamMemberBar(props: {
  t: Translate;
  roster: readonly MemberBarEntry[];
  messages: readonly RoomMessage[];
  /** conversation.view standardProps 的 useSession 桥（可能缺席——降级推导） */
  useSession: unknown;
  /** 当前会话（停止请求的路由参数；缺席时停止按钮不显示） */
  sessionId?: string;
  /** conversation.view standardProps 的 inputActions（行点击快捷 @；缺席时退化提示） */
  inputActions?: unknown;
  /** conversation.view standardProps 的 useInput（读草稿供退化追加） */
  useInput?: unknown;
  /** 成员操作 IO（生产 = client.tsx 的 createTaMemberApi；缺席时停止按钮不显示） */
  api?: MemberInterruptApi;
  /** 团队重置 IO（生产 = client.tsx 的 createTaResetTeamApi；缺席时「重置团队」按钮不渲染） */
  resetApi?: ResetTeamApi;
  /** 停止成功后的通知（chat-view 接 RoomTracker.refresh：状态与「已停止」system 随轮询对齐） */
  onChanged?: () => void;
}): React.ReactElement {
  // 折叠状态（M5-2 #26）：刻意只存在组件 state——`conversation.view` 切页签即卸载（宿主只渲染
  // 当前选中页签），所以折叠态不跨页签持久化：回到群聊页签默认展开，与 M3-2 初始态一致。
  // 不接 localStorage：折叠是「此刻想省空间」的临时姿态，不是配置。
  const [collapsed, setCollapsed] = React.useState(false);
  const [interactions, setInteractions] = React.useState<MemberInteractions>(EMPTY_MEMBER_INTERACTIONS);
  /** 行点击插入失败（P1-2）：行下方提示，3s 自动清（见下 effect） */
  const [insertError, setInsertError] = React.useState<MemberInsertError | null>(null);
  /** 同步在飞集合：两次点击落在同一渲染帧内也能挡住（state 要等重渲染才可见） */
  const inFlight = React.useRef<Set<string>>(new Set());
  /** 当前会话的最新值（异步续体在 await 之后要用它判断「是否已经切走」） */
  const sessionRef = React.useRef<string | undefined>(props.sessionId);
  sessionRef.current = props.sessionId;
  // 草稿只服务「退化追加」分支；captureInsertion/insertText 可用时不会读它做覆盖写。
  // 走 ref 读避免把 draft 放进回调依赖（否则每次键入都换 insertMention 引用，成员行 memo 失效）。
  const draft = readDraft(props.useInput);
  const draftRef = React.useRef('');
  draftRef.current = draft;

  // 行点击快捷 @ 只在真有插入通道时接（M4-2 审查 M3）：inputActions 缺席的退化宿主下面，
  // 行不再显示成可点却静默无操作（data-clickable=false、无 role/键盘入口）。
  const canInsert = typeof props.inputActions === 'object' && props.inputActions !== null;
  // P1-2：插入失败不再静默——行下方给「插入失败：输入框当前不可编辑…」同款文案（3s 自动清）。
  // roleId 由行传入（Lead 行缺省 → key 'Lead'）；成功则清掉该行/全部残留提示。
  // M5-2 P2：对该行的任何操作都清掉旧的「停止失败」行内错误（错误不长期占位）。
  const insertMention = React.useCallback((name: string, roleId?: string) => {
    const outcome = insertMentionTokens(props.inputActions, draftRef.current, [name]);
    setInsertError(insertRowError(roleId ?? 'Lead', outcome, props.t('mention.insert.failed')));
    if (roleId !== undefined) setInteractions((current) => clearMemberError(current, roleId));
  }, [props.inputActions, props.t]);

  // P1-2：行内插入失败提示 3s 自动清（新失败重新计时）
  React.useEffect(() => {
    if (insertError === null) return;
    const timer = setTimeout(() => {
      setInsertError(null);
    }, INSERT_ERROR_CLEAR_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [insertError]);

  // 会话切换：交互态（busy/乐观 ended/行内错误）不带到下一个房间
  React.useEffect(() => {
    inFlight.current.clear();
    setInteractions(EMPTY_MEMBER_INTERACTIONS);
    setInsertError(null);
  }, [props.sessionId]);

  // M4-2 审查 I1：名册一刷新就剪掉「实际状态已离开可停态」的乐观 ended。
  // 停止成功后 onChanged() 会强制 state 探测，对齐轮（成员 ended/idle/not_started）在这里
  // 把标记删掉；之后成员被重新 @ 拉起（实际 running）如实显示 running、停止按钮重新出现。
  React.useEffect(() => {
    setInteractions((current) => pruneSettledEnded(current, props.roster));
  }, [props.roster]);

  const stopMember = React.useCallback((roleId: string) => {
    const api = props.api;
    const sessionId = props.sessionId;
    if (api === undefined || sessionId === undefined) return;
    // busy 防双击：同步 ref（同一帧双击）+ 纯判定（state 已置 busy）+ 按钮 disabled 三道。
    if (inFlight.current.has(roleId) || interruptBlocked(interactions, roleId)) return;
    inFlight.current.add(roleId);
    setInteractions((current) => beginInterrupt(current, roleId));
    void (async () => {
      const outcome = await requestMemberInterrupt(api, sessionId, roleId, props.t);
      inFlight.current.delete(roleId);
      // M4-2 审查 M2：切会话后迟到的 resolve 必须丢弃（roleId 全局唯一，不能写进新房间）。
      if (!interruptOutcomeApplies(sessionRef.current, sessionId)) return;
      setInteractions((current) => applyInterruptOutcome(current, roleId, outcome));
      if (outcome.kind === 'stopped') props.onChanged?.(); // 轮询对齐 + 「已停止」system 消息
    })();
  }, [interactions, props.api, props.sessionId, props.t, props.onChanged]);

  return (
    <MemberBarView
      t={props.t}
      roster={props.roster}
      messages={props.messages}
      useSession={props.useSession}
      collapsed={collapsed}
      onToggleCollapsed={() => {
        setCollapsed((value) => !value);
      }}
      onInsertMention={canInsert ? insertMention : undefined}
      onStopMember={props.api === undefined || props.sessionId === undefined ? undefined : stopMember}
      interactions={interactions}
      insertError={insertError}
      onChanged={props.onChanged}
      resetButton={
        <ResetTeamButton
          t={props.t}
          sessionId={props.sessionId}
          api={props.resetApi}
          onChanged={props.onChanged}
        />
      }
    />
  );
}

/** 成员栏纯视图：展开（头 + Lead 行 + 名册行）/ 折叠（窄条只剩展开按钮）两形态 */
export function MemberBarView(props: {
  t: Translate;
  roster: readonly MemberBarEntry[];
  messages: readonly RoomMessage[];
  useSession: unknown;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** 行点击快捷 @（Lead 行传 'Lead'）；undefined = 只读形态（折叠/无插入通道） */
  onInsertMention?: (name: string, roleId?: string) => void;
  /** 停止成员；undefined = 无停止通道（隐藏按钮） */
  onStopMember?: (roleId: string) => void;
  /** 交互态（busy/乐观 ended/行内错误）；缺省空态 */
  interactions?: MemberInteractions;
  /** 行点击插入失败的行内提示（P1-2；key=roleId / 'Lead'）；缺省无 */
  insertError?: MemberInsertError | null;
  /** 房间级动作成功后的通知（chat-view 接 RoomTracker.refresh） */
  onChanged?: () => void;
  /** 头部右侧的房间级动作（M28-6：「重置团队」按钮；缺省不渲染） */
  resetButton?: React.ReactNode;
}): React.ReactElement {
  const interactions = props.interactions ?? EMPTY_MEMBER_INTERACTIONS;
  const insertError = props.insertError ?? null;
  // M5-2 P2：折叠态也看得出「有人在跑」——按当前展示状态（含乐观 ended）数 running 行
  const runningCount = props.roster.reduce(
    (count, entry) => (optimisticMemberStatus(entry.memberStatus, interactions.ended.has(entry.roleId)) === 'running' ? count + 1 : count),
    0,
  );
  if (props.collapsed) {
    return (
      <aside className="ta-memberbar" data-collapsed="true" aria-label={props.t('members.title')}>
        <button
          type="button"
          className="ta-btn ta-btn-mini ta-memberbar-toggle"
          onClick={props.onToggleCollapsed}
          title={props.t('members.expand')}
          aria-label={props.t('members.expand')}
          aria-expanded="false"
        >
          <span className="ta-memberbar-toggle-glyph" aria-hidden="true">»</span>
        </button>
        {runningCount > 0 && (
          <span
            className="ta-memberbar-collapsed-running"
            title={props.t('members.running.count', { count: runningCount })}
            aria-label={props.t('members.running.count', { count: runningCount })}
          >
            <span className="ta-memberbar-collapsed-dot" aria-hidden="true" />
            {runningCount}
          </span>
        )}
      </aside>
    );
  }
  return (
    <aside className="ta-memberbar" data-collapsed="false" aria-label={props.t('members.title')}>
      <div className="ta-memberbar-head">
        <span className="ta-memberbar-title">{props.t('members.title')}</span>
        <span className="ta-memberbar-count" title={props.t('members.count.title', { count: props.roster.length })}>
          {props.roster.length}
        </span>
        {/* M28-6 / §4：房间级「重置团队」（成员栏头部，流水线未声明时也照样可达） */}
        {props.resetButton}
        <button
          type="button"
          className="ta-btn ta-btn-mini ta-memberbar-toggle"
          onClick={props.onToggleCollapsed}
          title={props.t('members.collapse')}
          aria-label={props.t('members.collapse')}
          aria-expanded="true"
        >
          <span className="ta-memberbar-toggle-glyph" aria-hidden="true">«</span>
        </button>
      </div>
      <div className="ta-memberbar-list">
        <LeadRow
          t={props.t}
          useSession={props.useSession}
          messages={props.messages}
          onInsert={props.onInsertMention}
          error={insertError !== null && insertError.key === 'Lead' ? insertError.message : null}
        />
        {props.roster.map((entry) => {
          const actual = optimisticMemberStatus(entry.memberStatus, interactions.ended.has(entry.roleId));
          // M23：没有乐观覆盖时用 Host 的展示态（not_started 再分「未激活 / 已重置」）；
          // 刚点停止等乐观覆盖以覆盖为准，避免「已结束」被 reset 旧值盖掉。
          const status: MemberDisplayStatus = actual === entry.memberStatus ? (entry.statusKind ?? actual) : actual;
          // 行内错误两类合并：停止失败（interactions.errors）优先，其次插入失败（P1-2）
          const stopError = interactions.errors.get(entry.roleId) ?? null;
          const rowError = stopError ?? (insertError !== null && insertError.key === entry.roleId ? insertError.message : null);
          return (
            <MemberRow
              key={entry.roleId}
              entry={entry}
              t={props.t}
              status={status}
              busy={interactions.busy.has(entry.roleId)}
              error={rowError}
              canStop={stoppableStatus(actual) && props.onStopMember !== undefined}
              onInsert={props.onInsertMention}
              onStop={props.onStopMember}
            />
          );
        })}
      </div>
    </aside>
  );
}
