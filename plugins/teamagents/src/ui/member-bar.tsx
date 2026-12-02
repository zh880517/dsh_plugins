// 成员栏（M3-2，设计 §11.3 成员栏部分）：群聊页签主区右侧的可折叠栏——Lead 置顶行
// （Lead 标识 + 会话运行态）+ 名册行（色点 + 角色名 + 状态徽标 + 模型徽标）。
//
// - 数据：RoomTracker 快照的 roster（state 轮刷新）+ messages（Lead 行降级方案）；
// - Lead 行状态优先读 conversation.view standardProps 的 useSession 桥
//   （SessionSnapshotSelector → SessionSnapshot.running，槽位契约源码核实，见任务报告）；
//   桥缺席或读不到布尔时降级为消息活跃度推导（leadStatusFromMessages，最近一条 lead
//   消息 < 15s → 执行任务中）。桥 hook 的调用只在 SessionRunningBadge 内部无条件发生，
//   桥缺席时父级改挂降级分支（不同组件类型，不违反 React hooks 恒定调用序）；
// - 行 hover/点击 M3 无操作（行点击插入 @名 与停止按钮归 M4）——行结构已预留，不挂事件；
// - 「未编入名册子代理」只读行：M3 无此场景，不实现（名册对账是后续项）。
// - 折叠态复用 hero 的容器/视图拆分（TeamMemberBar 持状态 + MemberBarView 纯视图），
//   静态渲染测试直测两种形态。
import * as React from 'react';

import { ColorDot } from './widgets.js';
import type { Translate } from './i18n.js';
import {
  leadStatusFromMessages,
  type MemberBarEntry,
  type MemberStatus,
  type RoomMessage,
} from './room-logic.js';

/** standardProps.useSession 的最小消费面（SessionSnapshotSelector 的防御窄化） */
type SessionRunningHook = (selector: (state: unknown) => unknown) => unknown;

/** useSession 桥的 selector：只取 running（快照形状异常按「读不到」处理，走降级） */
const selectSessionRunning = (state: unknown): unknown => {
  if (state === null || typeof state !== 'object') return undefined;
  const running = (state as { running?: unknown }).running;
  return typeof running === 'boolean' ? running : undefined;
};

/** 状态徽标：五态文案（locale）+ data-status 样式钩子（灰/绿/品牌色动态/暗/红） */
function StatusBadge({ status, t }: { status: MemberStatus; t: Translate }): React.ReactElement {
  return (
    <span className="ta-memberbar-status" data-status={status}>
      {t(`members.status.${status}`)}
    </span>
  );
}

/** 模型徽标：非空 provider/model（CSS 截断 + title 全文）；空串「跟随 Lead」（locale） */
function ModelBadge({ model, t }: { model: string; t: Translate }): React.ReactElement {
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
 * 名册行：色点 + 角色名 + 状态徽标 + 模型徽标（title 悬停给身份描述全文；M3 无交互）。
 * React.memo（M3-2 审查 Minor#24：让 room-store 的 roster 引用稳定机制真正生效）：
 * entry 与 t 引用稳定时（room-store 仅 roster 内容变化才换引用；t 来自 locale hook），
 * 一次消息轮询的 publish 不再重渲染全部成员行。导出给展示层测试断言 memo 包裹。
 */
export const MemberRow = React.memo(function MemberRow({ entry, t }: { entry: MemberBarEntry; t: Translate }): React.ReactElement {
  return (
    <div className="ta-memberbar-row" data-role-id={entry.roleId} title={entry.description}>
      <ColorDot color={entry.color} />
      <span className="ta-memberbar-name">{entry.name}</span>
      <StatusBadge status={entry.memberStatus} t={t} />
      <ModelBadge model={entry.model} t={t} />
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

/** Lead 置顶行：Lead 标识 + 状态（无模型徽标——Lead 用宿主原生会话模型菜单） */
function LeadRow(props: { t: Translate; useSession: unknown; messages: readonly RoomMessage[] }): React.ReactElement {
  return (
    <div className="ta-memberbar-row ta-memberbar-lead">
      <span className="ta-memberbar-lead-badge">Lead</span>
      <LeadStatusBadge t={props.t} useSession={props.useSession} messages={props.messages} />
    </div>
  );
}

/**
 * 成员栏容器（chat-view 的 aside）：折叠状态唯一的所有者。视图拆分给 MemberBarView，
 * 静态渲染测试两形态直测（hero-option 的 HeroOption/HeroOptionView 同款手法）。
 */
export function TeamMemberBar(props: {
  t: Translate;
  roster: readonly MemberBarEntry[];
  messages: readonly RoomMessage[];
  /** conversation.view standardProps 的 useSession 桥（可能缺席——降级推导） */
  useSession: unknown;
}): React.ReactElement {
  const [collapsed, setCollapsed] = React.useState(false);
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
}): React.ReactElement {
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
        <LeadRow t={props.t} useSession={props.useSession} messages={props.messages} />
        {props.roster.map((entry) => (
          <MemberRow key={entry.roleId} entry={entry} t={props.t} />
        ))}
      </div>
    </aside>
  );
}
