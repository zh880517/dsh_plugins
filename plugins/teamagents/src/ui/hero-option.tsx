// hero 分组选择控件（`conversation.hero.options` 槽位，M2-3）：空白相位的新建会话行右侧
// 「角色群组」紧凑入口 → 弹预分组选择浮层（含手选角色）；开启后该位置显示状态 chip。
//
// - 相位与动作编排是 hero-logic.ts 的纯函数（三态/两动作/改选序列），本文件只做接线与渲染；
// - 浮层用 fixed 遮罩（宿主 composerHero 特意不用 transform，position:fixed 后代按视口定位
//   —— ConversationRoot.module.css:591-594 的设计承诺，pickers/modals 正是预期用途）；
// - enable/disable 失败按三段式 ErrorBanner 展示（widgets.tsx 复用）；状态探测失败给紧凑重试；
// - 动作成功后 onRoomChanged() 通知 RoomTracker 立即重探测（页签条件注册随之更新）。
import * as React from 'react';

import { Styles } from '../styles.js';
import type { Role, Team } from '../db.js';
import { ColorDot, ConfirmDialog, ErrorBanner } from './widgets.js';
import { RoleAvatar } from './avatar.js';
import type { Translate } from './i18n.js';
import { classifyTaError, enabledRoles, splitEnabledMembers } from './logic.js';
import { useOverlayFocus } from './overlay-focus.js';
import {
  heroChipText,
  heroPhaseOf,
  heroSummaryOfEnabled,
  orderedRoleIds,
  probeHeroState,
  submitRoomSelection,
  type HeroPhase,
  type HeroSummary,
} from './hero-logic.js';
import { parseDisableResult, parseEnableResult, type RoomEnableBody } from './room-logic.js';
import type { HeroRoomApi } from './room-api.js';

/** 群组入口的紧凑图标（描边 currentColor，跟主题） */
function HeroGroupGlyph(): React.ReactElement {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ display: 'block' }}>
      <circle cx="9" cy="8.4" r="2.6" />
      <path d="M4.6 16.9c.6-2.7 2.4-4.1 4.4-4.1s3.7 1.4 4.4 4.1" />
      <circle cx="16.6" cy="9.6" r="2.2" opacity="0.55" />
      <path d="M15.5 17c.4-2.2 1.7-3.4 3.3-3.4 1 0 2 .5 2.6 1.5" opacity="0.55" />
    </svg>
  );
}

/**
 * hero 选项区条目。props 由槽位运行时下发（session 作用域标准 props 含 sessionId）。
 * @param props.t - locale 座位（translateOf 包过兜底）
 * @param props.sessionId - 当前会话（空白相位新建会话的 id）
 * @param props.api - REST IO（默认实现 room-api.ts；测试注入假件）
 * @param props.onRoomChanged - enable/disable 成功后的回调（client.tsx 接 RoomTracker.refresh）
 */
export function HeroOption(props: {
  t: Translate;
  sessionId: string;
  api: HeroRoomApi;
  onRoomChanged: () => void;
}): React.ReactElement {
  const { t, sessionId, api } = props;
  const [summary, setSummary] = React.useState<HeroSummary | null>(null);
  const [loadError, setLoadError] = React.useState<unknown>(null);
  const [actionError, setActionError] = React.useState<unknown>(null);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  /** 关闭群聊的确认（M5-2 P2：关闭会删房间与群聊记录，此前直接执行；M7-2：文案「关闭群聊」） */
  const [cancelConfirmOpen, setCancelConfirmOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  // 迟到响应守卫的「当前会话」锚（渲染期同步刷新，异步回调里读）：
  // 空白会话 A 的探测在飞时切到 B，A 的响应经 probeHeroState 的 isCurrent 判定丢弃。
  const sessionRef = React.useRef(sessionId);
  sessionRef.current = sessionId;

  const load = React.useCallback(async (): Promise<void> => {
    setLoadError(null);
    const result = await probeHeroState(api, sessionId, () => sessionRef.current === sessionId);
    if (result.kind === 'stale') return; // 会话已切走：不落地任何 state
    if (result.kind === 'loaded') {
      setSummary(result.summary);
      return;
    }
    setSummary(null);
    setLoadError(result.error);
  }, [api, sessionId]);

  // 会话切换（hero 条目按 session 重挂载或换 props）→ 复位并重新探测
  React.useEffect(() => {
    setSummary(null);
    setActionError(null);
    setPickerOpen(false);
    setCancelConfirmOpen(false);
    void load();
  }, [load]);

  const phase: HeroPhase = heroPhaseOf(summary);

  /** 提交选组：off 直接 enable；on（改选）先 disable 再 enable。 */
  const submit = async (body: RoomEnableBody): Promise<void> => {
    setBusy(true);
    setActionError(null);
    try {
      const raw = await submitRoomSelection(api, sessionId, body, phase === 'on');
      const result = parseEnableResult(raw);
      if (result === null) throw new Error('无法识别的开启响应');
      setSummary(heroSummaryOfEnabled(result.room));
      setPickerOpen(false);
      props.onRoomChanged();
    } catch (error) {
      // 动作失败时本地 summary 不可信（改选链 disable 已成功而 enable 失败 = 房间已删，
      // 停在 'on' 会让之后的改选/取消每轮 400）：先置空回 loading 相位，再重探测拿权威
      // 状态；探测失败自然落到既有重试按钮路径（Lead 审查 Important#1）。
      setSummary(null);
      setActionError(error);
      void load();
    } finally {
      setBusy(false);
    }
  };

  /** 关闭群聊（未锁定时）：chip 上的「关闭群聊」。 */
  const cancelRoom = async (): Promise<void> => {
    setBusy(true);
    setActionError(null);
    try {
      const raw = await api.disable(sessionId);
      if (!parseDisableResult(raw)) throw new Error('无法识别的关闭群聊响应');
      setSummary({ enabled: false, teamName: null, memberCount: 0, locked: false });
      props.onRoomChanged();
    } catch (error) {
      // disable 失败（并发锁定/房间已删等）：房间状态未知，同 submit 口径重探测对齐。
      setSummary(null);
      setActionError(error);
      void load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <HeroOptionView
      t={t}
      phase={phase}
      summary={summary}
      busy={busy}
      loadError={loadError}
      actionError={actionError}
      pickerOpen={pickerOpen}
      api={api}
      onRetry={() => void load()}
      onOpenPicker={() => setPickerOpen(true)}
      onCancelRoom={() => setCancelConfirmOpen(true)}
      onSubmit={(body) => void submit(body)}
      onClosePicker={() => setPickerOpen(false)}
      cancelConfirmOpen={cancelConfirmOpen}
      onConfirmCancelRoom={() => {
        setCancelConfirmOpen(false);
        void cancelRoom();
      }}
      onDismissCancelRoom={() => setCancelConfirmOpen(false)}
    />
  );
}

/**
 * hero 选项区的展示层（三态：off 选组入口 / on chip+改选+关闭群聊 / locked 只读 chip；
 * loading 探测中 / 探测失败重试 / enable·disable 失败三段式横幅）。容器 HeroOption
 * 做数据与动作编排；本组件纯展示（含 pickerOpen 时渲染选择浮层），静态渲染测试直测三态与浮层。
 */
export function HeroOptionView(props: {
  t: Translate;
  phase: HeroPhase;
  summary: HeroSummary | null;
  busy: boolean;
  loadError: unknown;
  actionError: unknown;
  /** 选择浮层是否打开（打开时内联横幅让位给浮层内的失败提示） */
  pickerOpen: boolean;
  api: HeroRoomApi;
  onRetry: () => void;
  onOpenPicker: () => void;
  onCancelRoom: () => void;
  onSubmit: (body: RoomEnableBody) => void;
  onClosePicker: () => void;
  /** 关闭群聊的确认对话框是否打开（M5-2 P2：关闭 = 删房间 + 群聊记录，需要复核） */
  cancelConfirmOpen: boolean;
  onConfirmCancelRoom: () => void;
  onDismissCancelRoom: () => void;
}): React.ReactElement {
  const { t, phase, summary } = props;
  return (
    <div className="ta-hero">
      <Styles />
      {phase === 'loading' && props.loadError === null && <span className="ta-hero-loading">{t('hero.probing')}</span>}
      {/* M5 P1-5：探测失败给三段式说明 + 明确的「重试读取房间状态」按钮（此前只有一个无说明的「重试」） */}
      {props.loadError !== null && (
        <div className="ta-hero-error">
          <ErrorBanner view={classifyTaError(props.loadError)} t={t} />
          <button type="button" className="ta-btn ta-btn-mini" onClick={props.onRetry}>
            {t('hero.probeRetry')}
          </button>
        </div>
      )}
      {props.loadError === null && phase === 'off' && (
        <button type="button" className="ta-btn ta-btn-mini ta-hero-entry" disabled={props.busy} onClick={props.onOpenPicker}>
          <HeroGroupGlyph />
          <span>{t('hero.option.label')}</span>
        </button>
      )}
      {props.loadError === null && summary !== null && summary.enabled && (
        <span className="ta-hero-chip" data-phase={phase}>
          {/* P2：chip 文本 CSS 截断（max-width:220px），title 给全文让截断后能找回 */}
          <span className="ta-hero-chip-text" title={heroChipText(summary, t)}>{heroChipText(summary, t)}</span>
          {phase === 'on' && (
            <>
              <button type="button" className="ta-btn ta-btn-mini" disabled={props.busy} onClick={props.onOpenPicker}>
                {t('hero.chip.reselect')}
              </button>
              <button type="button" className="ta-btn ta-btn-mini" disabled={props.busy} onClick={props.onCancelRoom}>
                {t('hero.chip.disable')}
              </button>
            </>
          )}
        </span>
      )}
      {props.actionError !== null && !props.pickerOpen && (
        <div className="ta-hero-error">
          <ErrorBanner view={classifyTaError(props.actionError)} t={t} />
        </div>
      )}
      {props.pickerOpen && (
        <HeroPickerDialog
          t={t}
          api={props.api}
          busy={props.busy}
          actionError={props.actionError}
          onSubmit={props.onSubmit}
          onCancel={props.onClosePicker}
        />
      )}
      {props.cancelConfirmOpen && (
        <ConfirmDialog
          title={t('hero.cancel.title')}
          body={t('hero.cancel.body')}
          confirmLabel={t('hero.cancel.confirm')}
          cancelLabel={t('form.cancel')}
          busy={props.busy}
          onConfirm={props.onConfirmCancelRoom}
          onCancel={props.onDismissCancelRoom}
        />
      )}
    </div>
  );
}

/** 分组列表分支（纯展示；容器 HeroPickerDialog 在数据就绪后渲染） */
export function HeroTeamsList(props: {
  t: Translate;
  teams: readonly Team[];
  /** 当前启用的角色（手动入口与成员过滤的数据源；停用角色不在其中） */
  roles: readonly Role[];
  /** 角色库里是否有任何角色（M6：区分「没有角色」与「角色全停用」两种空候选原因） */
  hasAnyRoles: boolean;
  busy: boolean;
  onPick: (teamId: string) => void;
  onManual: () => void;
}): React.ReactElement {
  const { t, teams } = props;
  const enabledIds = new Set(props.roles.map((role) => role.id));
  return (
    <div className="ta-hero-teams">
      {teams.length === 0 && (
        <div className="ta-empty ta-hero-empty">
          <p className="ta-empty-title">{t('hero.picker.empty.title')}</p>
          <p className="ta-empty-hint">{t('hero.picker.empty.hint')}</p>
        </div>
      )}
      {teams.map((team) => {
        // I2：卡片按「enable 实际会编入的成员」渲染色点与计数（停用成员会被 Host 跳过），
        // 另标注被跳过的数量，避免「卡片 2 人、房间 1 人」的静默不一致。
        const { enabled, disabledCount } = splitEnabledMembers(team.roles, enabledIds);
        // M8：名册里的成员名是「逗号分隔的一行」（CSS 单行截断），逐人插徽标会破坏 ellipsis 布局，
        // 故用与「已停用」同款的计数 chip 提示阵容里有几个一次性任务成员（逐人标签见手选列表）。
        const taskCount = enabled.filter((entry) => entry.lifecycle === 'task').length;
        // P1-9：色点之外给一行成员名（逗号分隔 + ellipsis + title 全文）——选组时不靠悬停猜人。
        const names = enabled.map((entry) => entry.name).join(', ');
        return (
          <button
            type="button"
            key={team.id}
            className="ta-hero-team"
            disabled={props.busy}
            onClick={() => props.onPick(team.id)}
          >
            <span className="ta-hero-team-main">
              <span className="ta-hero-team-name">{team.name}</span>
              <span className="ta-team-dots">
                {enabled.map((entry) => (
                  <ColorDot key={entry.roleId} color={entry.color} title={entry.name} />
                ))}
              </span>
              <span className="ta-hero-team-count">{t('teams.members', { count: enabled.length })}</span>
              {taskCount > 0 && (
                <span className="ta-hero-team-count">{t('teams.members.task', { count: taskCount })}</span>
              )}
              {disabledCount > 0 && (
                <span className="ta-hero-team-count">{t('teams.members.disabled', { count: disabledCount })}</span>
              )}
            </span>
            {enabled.length > 0 ? (
              <span className="ta-hero-team-members" title={names}>
                {names}
              </span>
            ) : team.roles.length === 0 ? (
              <span className="ta-hero-team-members ta-hero-team-members-empty">{t('teams.noMembers')}</span>
            ) : null}
            {team.description !== '' && <span className="ta-hero-team-desc">{team.description}</span>}
          </button>
        );
      })}
      {props.roles.length > 0 && (
        <button type="button" className="ta-hero-manual-entry" disabled={props.busy} onClick={props.onManual}>
          {t('hero.picker.manual')}
        </button>
      )}
      {/* M6：有角色但全停用 ≠「还没有角色」——后者引导去创建，前者引导去启用 */}
      {props.roles.length === 0 && teams.length > 0 && (
        <p className="ta-hero-dialog-note">
          {props.hasAnyRoles ? t('hero.picker.noEnabledRoles') : t('hero.picker.noRoles')}
        </p>
      )}
    </div>
  );
}

/** 手选角色分支（纯展示；勾选态由容器持有，提交序按列表显示序） */
export function HeroManualList(props: {
  t: Translate;
  roles: readonly Role[];
  selected: ReadonlySet<string>;
  busy: boolean;
  onToggle: (roleId: string) => void;
  onBack: () => void;
  onSubmit: () => void;
}): React.ReactElement {
  const { t, roles } = props;
  return (
    <div className="ta-hero-roles">
      {roles.length === 0 && (
        <div className="ta-empty ta-hero-empty">
          <p className="ta-empty-title">{t('hero.picker.noRolesTitle')}</p>
          <p className="ta-empty-hint">{t('hero.picker.noRoles')}</p>
        </div>
      )}
      {roles.map((role) => (
        <label key={role.id} className="ta-hero-role">
          <input type="checkbox" checked={props.selected.has(role.id)} onChange={() => props.onToggle(role.id)} disabled={props.busy} />
          {/* M11（D42 展示面⑦）：手选行在角色名前给 18px 角色头像（分组卡片的色点序列保持不变） */}
          <RoleAvatar avatar={role.avatar} name={role.name} color={role.color} size={18} title="" />
          <span className="ta-hero-role-name">{role.name}</span>
          {/* M8：手选列表逐条列出角色 → 一次性任务成员给与成员栏/角色卡同一个徽标与 key */}
          {role.lifecycle === 'task' && (
            <span className="ta-badge" data-kind="task" title={t('roles.lifecycle.task')}>
              {t('roles.task.badge')}
            </span>
          )}
          {role.description !== '' && <span className="ta-hero-role-desc">{role.description}</span>}
        </label>
      ))}
      <div className="ta-dialog-actions">
        <button type="button" className="ta-btn" disabled={props.busy} onClick={props.onBack}>
          {t('hero.picker.back')}
        </button>
        <button type="button" className="ta-btn ta-btn-primary" disabled={props.busy || props.selected.size === 0} onClick={props.onSubmit}>
          {t('hero.picker.submit')}
        </button>
      </div>
    </div>
  );
}

/**
 * 预分组选择浮层：分组列表（名称+描述+成员色点序列；空库给引导文案）+ 底部「手动选角色」
 * （复选 M1 的角色列表，按显示序有序提交）+ 取消。数据在浮层打开时拉取（teams+roles 并发）；
 * enable 失败的三段式横幅在浮层内展示（用户可以直接换一个再试）。
 */
export function HeroPickerDialog(props: {
  t: Translate;
  api: HeroRoomApi;
  busy: boolean;
  actionError: unknown;
  onSubmit: (body: RoomEnableBody) => void;
  onCancel: () => void;
}): React.ReactElement {
  const { t, api } = props;
  const [teams, setTeams] = React.useState<Team[] | null>(null);
  const [roles, setRoles] = React.useState<Role[] | null>(null);
  const [loadError, setLoadError] = React.useState<unknown>(null);
  const [manual, setManual] = React.useState(false);
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set<string>());
  // P1-8：Esc 关闭 / 焦点进浮层 / Tab 循环 / 关闭后焦点回归触发按钮（busy 期间 Esc 不动作）
  const dialogRef = React.useRef<HTMLDivElement | null>(null);
  useOverlayFocus({ active: true, rootRef: dialogRef, onClose: props.busy ? undefined : props.onCancel });

  const load = React.useCallback(async (): Promise<void> => {
    setLoadError(null);
    const [teamsRes, rolesRes] = await Promise.allSettled([api.fetchTeams(), api.fetchRoles()]);
    if (teamsRes.status === 'rejected') {
      setLoadError(teamsRes.reason);
      return;
    }
    if (rolesRes.status === 'rejected') {
      setLoadError(rolesRes.reason);
      return;
    }
    setTeams(Array.isArray(teamsRes.value?.teams) ? teamsRes.value.teams : []);
    setRoles(Array.isArray(rolesRes.value?.roles) ? rolesRes.value.roles : []);
  }, [api]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const toggleRole = (roleId: string): void => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(roleId)) next.delete(roleId);
      else next.add(roleId);
      return next;
    });
  };

  const submitManual = (): void => {
    if (roles === null) return;
    // P1-6：停用角色不进候选（下拉/复选都只列启用角色），提交序仍按显示序
    props.onSubmit({ roleIds: orderedRoleIds(enabledRoles(roles), selected) });
  };

  return (
    <div className="ta-dialog-mask" onClick={props.busy ? undefined : props.onCancel}>
      <div
        ref={dialogRef}
        className="ta-dialog ta-hero-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('hero.picker.title')}
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        <h3 className="ta-dialog-title">{t('hero.picker.title')}</h3>
        <p className="ta-hero-dialog-sub">{t('hero.picker.subtitle')}</p>

        <div className="ta-hero-dialog-body">
          {props.actionError !== null && (
            <div className="ta-phase-error">
              <ErrorBanner view={classifyTaError(props.actionError)} t={t} />
            </div>
          )}
          {loadError !== null && (
            <div className="ta-phase-error">
              <ErrorBanner view={classifyTaError(loadError)} t={t} />
              <button type="button" className="ta-btn" onClick={() => void load()}>
                {t('page.retry')}
              </button>
            </div>
          )}
          {loadError === null && teams === null && <span className="ta-hero-loading">{t('page.loading')}</span>}
          {loadError === null && teams !== null && !manual && roles !== null && (
            <HeroTeamsList
              t={t}
              teams={teams}
              roles={enabledRoles(roles)}
              hasAnyRoles={roles.length > 0}
              busy={props.busy}
              onPick={(teamId) => props.onSubmit({ teamId })}
              onManual={() => setManual(true)}
            />
          )}
          {loadError === null && manual && roles !== null && (
            <HeroManualList
              t={t}
              roles={enabledRoles(roles)}
              selected={selected}
              busy={props.busy}
              onToggle={toggleRole}
              onBack={() => setManual(false)}
              onSubmit={submitManual}
            />
          )}
        </div>

        <div className="ta-dialog-actions">
          <button type="button" className="ta-btn" disabled={props.busy} onClick={props.onCancel}>
            {t('form.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
