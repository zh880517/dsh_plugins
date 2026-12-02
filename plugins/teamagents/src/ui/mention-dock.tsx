// @按钮（`conversation.composer.dock`，设计 §9.1/§11.4）：输入框卡片下方条目区的 @ 图标按钮 →
// 成员选择浮层（复选名册成员 + 「所有人」「Lead」快捷项）→ 确认后把 `@名 ` 序列插入光标处。
//
// - 条件注册：仅房间会话（tracker.enabled）——client.tsx 与群聊页签同一 sync 函数注册/注销；
//   dock 槽位天然只在非 hero 相位渲染（InputBar.tsx:597-599 `variant === 'composer'`，
//   variant 由 ConversationContent.tsx:146-149 按 hero 赋值），不在组件里再判相位。
// - 插入姿势：inputActions.captureInsertion() + insertText(text, span)（保留引用 chips 与光标位置），
//   **不用 setDraft**；失败提示见 mention-insert.ts 的降级链。inputActions/useInput 都来自
//   composer.dock 的 session 作用域标准 props（slots.ts:395-402 + input.ts:258-293）。
// - 浮层走 OverlayLayer（createPortal 到 body）：composerSeat 是 fixed 后代的包含块，宿主文档
//   明确要求 composer.dock 的固定浮层 portal（README.md:119）。
// - 名册数据来自 RoomTracker 快照（state 轮刷新）；名册为空给「读取中」提示，快捷项仍可用。
import * as React from 'react';

import { Styles } from '../styles.js';
import type { Translate } from './i18n.js';
import { ColorDot } from './widgets.js';
import { OverlayLayer } from './overlay.js';
import { StatusBadge } from './member-bar.js';
import type { MemberBarEntry } from './room-logic.js';
import { MENTION_ALL_TOKEN, MENTION_LEAD_TOKEN, insertMentionTokens, mentionSequence, readDraft } from './mention-insert.js';
import type { RoomTracker } from './room-store.js';

/** @按钮 + 成员选择浮层容器：持有「开/选中集/插入失败」状态，数据来自 tracker 快照 */
export function MentionDock(props: {
  t: Translate;
  tracker: RoomTracker;
  /** composer.dock standardProps 的 inputActions（插入通道） */
  inputActions?: unknown;
  /** composer.dock standardProps 的 useInput（读草稿供退化追加） */
  useInput?: unknown;
}): React.ReactElement {
  // getSnapshot 兼作 getServerSnapshot（静态渲染只读当前值）。
  const snapshot = React.useSyncExternalStore(props.tracker.subscribe, props.tracker.getSnapshot, props.tracker.getSnapshot);
  const [open, setOpen] = React.useState(false);
  // 选中 token 顺序 = 插入顺序（复选保留点击序；名册规范名 / 所有人 / Lead 混排）
  const [selected, setSelected] = React.useState<readonly string[]>([]);
  const [insertFailed, setInsertFailed] = React.useState(false);
  // 渲染期读草稿（selector hook 不能在事件处理里调用）；只服务退化追加分支。
  const draft = readDraft(props.useInput);

  const openPicker = (): void => {
    setSelected([]);
    setInsertFailed(false);
    setOpen(true);
  };
  const toggle = (token: string): void => {
    setSelected((current) => (current.includes(token) ? current.filter((item) => item !== token) : [...current, token]));
  };
  const confirm = (): void => {
    const outcome = insertMentionTokens(props.inputActions, draft, selected);
    if (outcome === 'failed') {
      setInsertFailed(true); // 输入框不可编辑/无插入通道：留在浮层给提示，不清选中
      return;
    }
    setOpen(false);
    setSelected([]);
    setInsertFailed(false);
  };

  return (
    <MentionDockView
      t={props.t}
      roster={snapshot.roster}
      selected={selected}
      open={open}
      insertFailed={insertFailed}
      onOpen={openPicker}
      onToggle={toggle}
      onConfirm={confirm}
      onClose={() => {
        setOpen(false);
      }}
    />
  );
}

/**
 * @按钮 + 浮层纯视图（静态渲染测试直测）：按钮一行；浮层 = 快捷项（所有人/Lead）+
 * 名册复选（色点 + 名字 + 状态徽标）+ 插入失败提示 + 取消/插入。
 */
export function MentionDockView(props: {
  t: Translate;
  roster: readonly MemberBarEntry[];
  /** 已选 token（顺序即插入顺序；名册规范名 / 所有人 / Lead） */
  selected: readonly string[];
  open: boolean;
  /** 上次确认插入失败（输入框发送中/冻结/无通道） */
  insertFailed: boolean;
  onOpen: () => void;
  onToggle: (token: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}): React.ReactElement {
  const { t } = props;
  return (
    <div className="ta-composer-dock">
      <Styles />
      <button
        type="button"
        className="ta-btn ta-btn-mini ta-composer-mention"
        title={t('mention.dock.label')}
        aria-label={t('mention.dock.label')}
        aria-haspopup="dialog"
        aria-expanded={props.open}
        disabled={props.open}
        onClick={props.onOpen}
      >
        <span className="ta-composer-mention-glyph" aria-hidden="true">@</span>
        <span>{t('mention.dock.text')}</span>
      </button>
      {props.open && (
        <OverlayLayer>
          <div className="ta-dialog-mask" onClick={props.onClose}>
            <div
              className="ta-dialog ta-composer-picker"
              role="dialog"
              aria-modal="true"
              aria-label={t('mention.picker.title')}
              onClick={(event) => {
                event.stopPropagation();
              }}
            >
              <h3 className="ta-dialog-title">{t('mention.picker.title')}</h3>
              <p className="ta-composer-picker-hint">{t('mention.picker.subtitle')}</p>
              <div className="ta-composer-picker-quick">
                <button
                  type="button"
                  className="ta-btn ta-btn-mini ta-composer-pick-chip"
                  aria-pressed={props.selected.includes(MENTION_ALL_TOKEN)}
                  onClick={() => props.onToggle(MENTION_ALL_TOKEN)}
                >
                  {t('mention.picker.all')}
                </button>
                <button
                  type="button"
                  className="ta-btn ta-btn-mini ta-composer-pick-chip"
                  aria-pressed={props.selected.includes(MENTION_LEAD_TOKEN)}
                  onClick={() => props.onToggle(MENTION_LEAD_TOKEN)}
                >
                  {MENTION_LEAD_TOKEN}
                </button>
              </div>
              <div className="ta-composer-picker-list">
                {props.roster.length === 0 && <p className="ta-composer-picker-empty">{t('mention.picker.empty')}</p>}
                {props.roster.map((entry) => (
                  <label key={entry.roleId} className="ta-composer-picker-member">
                    <input
                      type="checkbox"
                      checked={props.selected.includes(entry.name)}
                      onChange={() => props.onToggle(entry.name)}
                    />
                    <ColorDot color={entry.color} />
                    <span className="ta-composer-picker-name">{entry.name}</span>
                    <StatusBadge status={entry.memberStatus} t={t} />
                  </label>
                ))}
              </div>
              {props.insertFailed && (
                <p className="ta-composer-picker-error" role="alert">
                  {t('mention.insert.failed')}
                </p>
              )}
              <div className="ta-dialog-actions">
                <button type="button" className="ta-btn" onClick={props.onClose}>
                  {t('form.cancel')}
                </button>
                <button
                  type="button"
                  className="ta-btn ta-btn-primary"
                  disabled={props.selected.length === 0}
                  onClick={props.onConfirm}
                >
                  {t('mention.picker.submit')}
                </button>
              </div>
              <p className="ta-composer-picker-preview">
                {props.selected.length === 0 ? '' : t('mention.picker.preview', { text: mentionSequence(props.selected) })}
              </p>
            </div>
          </div>
        </OverlayLayer>
      )}
    </div>
  );
}
