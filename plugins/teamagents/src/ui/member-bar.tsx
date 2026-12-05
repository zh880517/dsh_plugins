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

import type { RoleLifecycle } from '../db.js';
import { RoleAvatar } from './avatar.js';
import type { Translate } from './i18n.js';
import { insertMentionTokens, readDraft, type MentionInsertOutcome } from './mention-insert.js';
import { ResetTeamButton } from './pipeline-bar.js';
import type { PipelineControlApi } from './pipeline-logic.js';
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
  requestMemberRebuild,
  stoppableStatus,
  type MemberBarEntry,
  type MemberDisplayStatus,
  type MemberInteractions,
  type MemberInterruptApi,
  type MemberStatus,
  type RoomMessage,
} from './room-logic.js';

/** standardProps.useSession 的最小消费面（SessionSnapshotSelector 的防御窄化） */
type SessionRunningHook = (selector: (state: unknown) => unknown) => unknown;

/** 行内插入失败文案的自动清除时长（P1-2：3s 后消失，不长期占位） */
export const INSERT_ERROR_CLEAR_MS = 3000;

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
 * M8（§19.1 / D29）：`ended` 的含义按生命周期分叉——一次性任务成员是「已退场」（任务完成、
 * 上下文不再保留，可再次投递开新子会话），常驻成员仍是「已结束」（中断/结束后可继续复用语境）。
 * 生命周期缺省（旧房间/旧服务端）按 resident 文案。
 */
export function StatusBadge({ status, t, lifecycle }: { status: MemberDisplayStatus; t: Translate; lifecycle?: RoleLifecycle }): React.ReactElement {
  const retired = status === 'ended' && lifecycle === 'task';
  return (
    <span className="ta-memberbar-status" data-status={status} data-lifecycle={retired ? 'task' : undefined}>
      {retired ? t('members.status.retired') : t(`members.status.${status}`)}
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
  /** M12 / D58：该行显示「重建」按钮（仅常驻成员行 + 容器提供了重建通道） */
  canRebuild?: boolean;
  /** 行内错误（一句话；无错为 null） */
  error: string | null;
  /** 是否显示停止按钮（可停状态 + 容器提供了停止通道） */
  canStop: boolean;
  /** 行点击快捷 @（插入 `@名 `；第二参 roleId 供容器定位行内错误）；undefined = 不做行点击（折叠/只读形态） */
  onInsert?: (name: string, roleId?: string) => void;
  /** 停止该成员（roleId） */
  onStop?: (roleId: string) => void;
  /** 重建该成员（roleId；D58 常驻成员换新会话） */
  onRebuild?: (roleId: string) => void;
}): React.ReactElement {
  const { entry, t, status, onInsert, onStop, onRebuild } = props;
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
        // M8：一次性任务成员在读屏文案里也带上语义（视觉上靠名字旁的「一次性」小标，两者同口径）
        aria-label={
          onInsert === undefined
            ? undefined
            : entry.lifecycle === 'task'
              ? t('members.row.insertHintTask', { name: entry.name })
              : t('members.row.insertHint', { name: entry.name })
        }
        onClick={insert}
        onKeyDown={insertKeyDown}
      >
        <span className="ta-memberbar-row-main">
          {/* M11（D42 展示面③）：行首色点换成角色头像（头像按角色色 token 染色；空快照 = 按名字自动） */}
          <RoleAvatar avatar={entry.avatar ?? ''} name={entry.name} color={entry.color} size={20} title="" />
          <span className="ta-memberbar-name" title={entry.name}>{entry.name}</span>
          {/* M8：一次性任务成员小标（常驻成员不标注——缺省语义不额外占位；名字仍是第一行主项） */}
          {entry.lifecycle === 'task' && (
            <span className="ta-memberbar-task-badge" title={t('members.task.badgeHint')}>
              {t('members.task.badge')}
            </span>
          )}
        </span>
        <span className="ta-memberbar-row-meta">
          <StatusBadge status={status} lifecycle={entry.lifecycle} t={t} />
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
          {/* M12 / D58 通用面：常驻成员「重建」——interrupt（如在跑）+ 行置 ended，下次派发新会话。
              与停止按钮同交互口径（busy 防双击 / 失败行内三段式 / 键盘激活截断冒泡）。
              按钮文案在 busy 期保持「重建」（同一行的 busy 也可能来自停止请求，不按动作改文案）。 */}
          {props.canRebuild === true && onRebuild !== undefined && (
            <button
              type="button"
              className="ta-btn ta-btn-mini ta-memberbar-rebuild"
              disabled={props.busy}
              title={t('members.rebuild.title', { name: entry.name })}
              aria-label={t('members.rebuild.title', { name: entry.name })}
              onClick={(event) => {
                event.stopPropagation();
                onRebuild(entry.roleId);
              }}
              onKeyDown={(event) => {
                event.stopPropagation();
              }}
            >
              {t('members.rebuild')}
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
  /** M12 流水线控制 IO（成员栏头部的「重置团队」按钮；缺席时按钮不渲染） */
  pipelineApi?: PipelineControlApi;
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

  /**
   * M12 / D58 常驻成员「重建」：与停止共用同一套交互态（busy 防双击 / 乐观 ended / 行内错误）。
   * 服务端语义 = interrupt（如在跑）+ markMemberEnded → 行置 ended，下次派发自然新开会话；
   * 成功按「已停止」落交互态并 refresh（下次轮询如实显示 ended），失败走行内三段式。
   */
  const rebuildMember = React.useCallback((roleId: string) => {
    const api = props.api;
    const sessionId = props.sessionId;
    if (api === undefined || api.rebuild === undefined || sessionId === undefined) return;
    if (inFlight.current.has(roleId) || interruptBlocked(interactions, roleId)) return;
    inFlight.current.add(roleId);
    setInteractions((current) => beginInterrupt(current, roleId));
    void (async () => {
      const outcome = await requestMemberRebuild(api, sessionId, roleId, props.t);
      inFlight.current.delete(roleId);
      if (!interruptOutcomeApplies(sessionRef.current, sessionId)) return;
      setInteractions((current) =>
        applyInterruptOutcome(
          current,
          roleId,
          outcome.kind === 'rebuilt' ? { kind: 'stopped', name: outcome.roleId } : { kind: 'failed', message: outcome.message },
        ),
      );
      if (outcome.kind === 'rebuilt') props.onChanged?.();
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
      onRebuildMember={props.api?.rebuild === undefined || props.sessionId === undefined ? undefined : rebuildMember}
      interactions={interactions}
      insertError={insertError}
      sessionId={props.sessionId}
      pipelineApi={props.pipelineApi}
      onChanged={props.onChanged}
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
  /** M12 / D58：重建常驻成员（换新会话）；undefined = 无重建通道（隐藏按钮） */
  onRebuildMember?: (roleId: string) => void;
  /** 交互态（busy/乐观 ended/行内错误）；缺省空态 */
  interactions?: MemberInteractions;
  /** 行点击插入失败的行内提示（P1-2；key=roleId / 'Lead'）；缺省无 */
  insertError?: MemberInsertError | null;
  /** 当前会话（M12「重置团队」按钮的请求路由参数；缺席时按钮不渲染） */
  sessionId?: string;
  /** M12 流水线控制 IO（成员栏头部「重置团队」按钮；缺席时按钮不渲染） */
  pipelineApi?: PipelineControlApi;
  /** 房间级动作成功后的通知（chat-view 接 RoomTracker.refresh） */
  onChanged?: () => void;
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
        {/* M12（D59 / §22.9）：房间级「重置团队」按钮——对未声明流水线的普通房间也可达 */}
        <ResetTeamButton
          t={props.t}
          sessionId={props.sessionId}
          api={props.pipelineApi}
          onChanged={props.onChanged}
        />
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
              // M12 / D58：仅常驻成员行给「重建」；一次性（task）成员每派本就新会话，服务端也会 400
              canRebuild={entry.lifecycle !== 'task' && props.onRebuildMember !== undefined}
              error={rowError}
              canStop={stoppableStatus(actual) && props.onStopMember !== undefined}
              onInsert={props.onInsertMention}
              onStop={props.onStopMember}
              onRebuild={props.onRebuildMember}
            />
          );
        })}
      </div>
    </aside>
  );
}
