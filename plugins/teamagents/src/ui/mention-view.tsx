// 消息正文 @ 高亮与成员卡片浮层（M4-2，设计 §11.3「@处理」）：
// - `MentionChip`：正文里的 `@token` 渲染成 `ta-md-mention` 高亮 chip；名册成员/Lead 可点击打开
//   成员卡片，`@所有人` 只高亮（组提及没有单人卡片——名单在成员栏/@按钮浮层里）。
// - `MemberCardDialog`：角色头像 + 角色名 + 状态徽标 + 身份描述 + 模型徽标（复用成员栏的 Badge
//   组件），遮罩/关闭按钮关闭；@Lead 卡片用会话运行态徽标（无模型徽标——Lead 用宿主原生模型菜单）。
// - 纯展示组件：状态由 chat-view 持有，静态渲染测试直测两种卡片与 chip 形态。
import * as React from 'react';

import type { Translate } from './i18n.js';
import { RoleAvatar } from './avatar.js';
import { useOverlayFocus } from './overlay-focus.js';
import { LeadStatus, ModelBadge, StatusBadge } from './member-bar.js';
import type { MentionTarget } from './mention-logic.js';
import type { RoomMessage } from './room-logic.js';

/**
 * @ 高亮 chip：成员/Lead 是 `<button>`（点击开卡片），`所有人` 是 `<span>`（无卡片）。
 * `onOpen` 缺席时成员也退化为 span（只读渲染，例如未接卡片的孤立调用）。
 * @param props.text - 原文 token（`@Dev`；保留用户书写的大小写与形式）
 * @param props.target - @ 解析目标（member/lead/all）
 * @param props.onOpen - 点击开卡片（target + 原文 token）
 */
export function MentionChip(props: {
  text: string;
  target: MentionTarget;
  onOpen?: (target: MentionTarget, text: string) => void;
}): React.ReactElement {
  const { text, target } = props;
  const open = props.onOpen;
  if (target.kind === 'all' || open === undefined) {
    return (
      <span className="ta-md-mention" data-kind={target.kind}>
        {text}
      </span>
    );
  }
  const roleId = target.kind === 'member' ? target.entry.roleId : undefined;
  return (
    <button
      type="button"
      className="ta-md-mention ta-md-mention-action"
      data-kind={target.kind}
      data-role-id={roleId}
      onClick={(event) => {
        event.stopPropagation();
        open(target, text);
      }}
    >
      {text}
    </button>
  );
}

/**
 * 成员卡片浮层：名册成员显示状态/身份描述/模型徽标；@Lead 显示会话运行态 + Lead 身份说明；
 * `所有人` 不支持（返回 null——调用方不会为它开卡片）。遮罩点击/关闭按钮关闭。
 * P1-8：Esc 关闭、焦点进卡片、Tab 循环、关闭后焦点回归 @chip，统一走 useOverlayFocus。
 */
export function MemberCardDialog(props: {
  t: Translate;
  target: MentionTarget;
  /** conversation.view standardProps 的 useSession 桥（@Lead 的会话运行态） */
  useSession?: unknown;
  messages: readonly RoomMessage[];
  onClose: () => void;
}): React.ReactElement | null {
  const { t, target } = props;
  // hooks 必须无条件调用（target.kind === 'all' 时 active=false：effect 不接管键盘）
  const cardRef = React.useRef<HTMLDivElement | null>(null);
  useOverlayFocus({ active: target.kind !== 'all', rootRef: cardRef, onClose: props.onClose });
  if (target.kind === 'all') return null;
  const member = target.kind === 'member' ? target.entry : null;
  const name = member === null ? 'Lead' : member.name;
  return (
    <div className="ta-dialog-mask" onClick={props.onClose}>
      <div
        ref={cardRef}
        className="ta-dialog ta-membercard"
        role="dialog"
        aria-modal="true"
        aria-label={t('members.card.title', { name })}
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        <div className="ta-membercard-head">
          {/* M11（D42 展示面⑤）：成员卡片名字前给 22px 角色头像（@Lead 不是角色，保留 Lead 徽标） */}
          {member === null ? (
            <span className="ta-memberbar-lead-badge">Lead</span>
          ) : (
            <RoleAvatar avatar={member.avatar ?? ''} name={member.name} color={member.color} size={22} title="" />
          )}
          <span className="ta-membercard-name">{name}</span>
          {member === null ? (
            <LeadStatus t={t} useSession={props.useSession} messages={props.messages} />
          ) : (
            // M8 / M24：卡片与成员栏同口径——单任务成员 ended 显示「已退场」
            <StatusBadge status={member.statusKind ?? member.memberStatus} lifecycle={member.lifecycle} t={t} />
          )}
          <button type="button" className="ta-btn ta-btn-mini ta-membercard-close" onClick={props.onClose} aria-label={t('members.card.close')}>
            ×
          </button>
        </div>
        <p className="ta-membercard-desc">
          {member === null ? t('members.lead.description') : member.description === '' ? t('members.card.noDescription') : member.description}
        </p>
        {member !== null && (
          <div className="ta-membercard-model">
            <span className="ta-membercard-model-label">{t('members.card.model')}</span>
            <ModelBadge model={member.model} t={t} />
          </div>
        )}
        {/* M9（§20.3）：名册行带 preset id 时显示「Agent 组合」一行（空/缺省 = 继承 Lead，不占位） */}
        {member !== null && member.agentPreset !== undefined && member.agentPreset !== '' && (
          <div className="ta-membercard-model">
            <span className="ta-membercard-model-label">{t('members.card.preset')}</span>
            <span className="ta-membercard-preset" title={member.agentPreset}>
              {member.agentPreset}
            </span>
          </div>
        )}
        <div className="ta-dialog-actions">
          <button type="button" className="ta-btn" onClick={props.onClose}>
            {t('members.card.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
