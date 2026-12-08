// 预分组视图：列表（名称 + 描述 + 成员角色色点序列）+ 新建/编辑表单（成员有序多选，
// M1 用上移/下移调整顺序，拖拽留 M5）+ 删除确认。members 提交顺序即 team_members.sort。
// M13：每个成员行单独设置「会话策略」（常驻 / 单任务），保存时随整份 members 提交；
// 列表卡片的色点 title 标注每个成员的生效策略，卡片计数栏标出单任务成员数。
// M24 / D80：角色库不再有生命周期字段，会话策略只剩分组这一处（缺省常驻）。
// M15：卡片加「复制」——打开新建表单并预填 description + 成员顺序 + 逐成员会话策略（保存才创建）。
import * as React from 'react';

import type { Role, Team } from '../db.js';
import type { Translate } from './i18n.js';
import {
  addTeamMember,
  classifyTaError,
  editSwitchNeedsConfirm,
  isTeamFormDirty,
  isTeamFormValuesDirty,
  lifecycleSelectValue,
  memberEffectiveLifecycle,
  memberLifecycleHint,
  memberLifecycleLabel,
  memberLifecycleOverride,
  moveMember,
  removeTeamMember,
  selectableRoles,
  splitEnabledMembers,
  submitTeamDraft,
  TEAM_PROMPT_MAX_LENGTH,
  teamDraftOf,
  teamFormSlot,
  teamFormValues,
  teamLifecycleOverrideOptions,
  teamNameIssueText,
  teamPromptIssueText,
  teamPromptOf,
  validateTeamName,
  validateTeamPrompt,
  withMemberLifecycle,
  type ConfigApi,
  type IssueText,
  type TeamDraft,
  type TeamFormValues,
  type TeamLifecycleOverride,
  type TeamMemberSelection,
  type TeamMemberSelectionState,
} from './logic.js';
import { teamCopyTarget } from './duplicate-logic.js';
import { ColorDot, ConfirmDialog, EmptyState, ErrorBanner, NoticeLine, useTransientNotice } from './widgets.js';

/**
 * 成员行「会话策略」select 的 onChange 处理器（M13 / F3）。
 *
 * TeamForm 把它直接接在 `select.onChange` 上（只把返回的新状态落进两个 setState）：
 * 事件 raw value 先归一再走 `withMemberLifecycle`，返回 `{memberIds, memberLifecycles}` 新状态。
 * 导出为组件层可直测的接线点——仓库没有 DOM 渲染器时，测试直接调它并沿
 * 「切换 → 组件状态 → 提交 payload」整链断言（覆盖 → 跟随 / 跟随 → 覆盖 两个方向），
 * 同时静态断言渲染出的每个成员 select 都真的挂了 onChange（接线被删会红）。
 */
export function applyMemberLifecycleChange(
  selection: TeamMemberSelection,
  roleId: string,
  rawValue: unknown,
): TeamMemberSelectionState {
  return withMemberLifecycle(selection, roleId, rawValue);
}

/** 预分组表单（新建/编辑复用）：名称必填、描述、成员角色有序多选 */
export function TeamForm(props: {
  t: Translate;
  roles: readonly Role[];
  /** 编辑中的预分组（null/undefined = 新建） */
  initial?: Team | null;
  /**
   * M15：复制表单的预填值（来自 `teamCopyTarget.initialValues`）。与 `initial` 二选一：
   * 给了它就用它当表单初值（成员顺序 / 逐成员覆盖三态）与脏检查基准——复制态没有库里的 Team，
   * 也不需要构造表单读不到的成员条目字段。
   */
  initialValues?: TeamFormValues;
  /**
   * M15（§25.3 / D69、D70）：源预分组名——非 undefined 表示本表单是点「复制」打开的**新建**表单：
   * 标题改为「复制分组」并在表单头标明来源；提交仍是 create（`initialValues` 是预填的副本初值），
   * 取消零副作用（不预建行）。
   */
  copyOf?: string;
  /** 提交：返回 true = 保存成功（父层关闭表单）；false = 失败（父层展示错误横幅） */
  onSubmit: (draft: TeamDraft) => Promise<boolean>;
  onCancel: () => void;
  /** 脏状态上报（P1-7：父层切换编辑对象前据此决定是否确认丢弃） */
  onDirtyChange?: (dirty: boolean) => void;
}): React.ReactElement {
  const { t, initial } = props;
  /** M15：源预分组名（undefined = 普通新建/编辑；非 undefined = 复制打开的新建表单） */
  const copyOf = props.copyOf;
  // 表单由父层用 key 按编辑对象重挂（换目标即刷新初值），所以初值只在挂载时取一次；
  // 初值与提交/脏检查共用 teamFormValues / isTeamFormValuesDirty，三处不漂移。
  // M15：复制态没有库里的 Team，直接吃 `initialValues`（TeamFormValues，字段全被消费）。
  const initialValues = props.initialValues ?? teamFormValues(initial);
  const [name, setName] = React.useState(initialValues.name);
  const [description, setDescription] = React.useState(initialValues.description);
  /** M16（§26.4 / D71）：分组级团队约定——空串 = 不注入；开房时固化进房间 */
  const [prompt, setPrompt] = React.useState(initialValues.prompt);
  const [memberIds, setMemberIds] = React.useState<string[]>([...initialValues.memberIds]);
  /** M13 / M24：成员会话策略（key = roleId；表单只持有两态，缺 key 视为常驻） */
  const [memberLifecycles, setMemberLifecycles] = React.useState<Record<string, TeamLifecycleOverride>>(() => ({
    ...initialValues.memberLifecycles,
  }));
  const [pendingAdd, setPendingAdd] = React.useState('');
  /** M26（§33.3 / D82）：流程角色名（顺序无意义）+ 是否要求方案审阅 */
  const [flowRoles, setFlowRoles] = React.useState<string[]>([...initialValues.flowRoles]);
  const [flowRequireReview, setFlowRequireReview] = React.useState(initialValues.flowRequireReview);
  /** 首次提交后才显示内联校验错误 */
  const [attempted, setAttempted] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const nameIssue = validateTeamName(name);
  const nameError: IssueText | null = attempted && nameIssue !== null ? teamNameIssueText(nameIssue, t) : null;
  // M16：团队约定 ≤4000 字符——**计数与校验同为 `trim()` 口径**（与 Host 落库/上限一致）：
  // 首尾空白不计数、内部换行照常计；超限时立即给三段式前两段（summary 与计数器同一个数），
  // 且同步挡住提交（服务端仍兜底拒绝）。
  const promptLength = prompt.trim().length;
  const promptIssue = validateTeamPrompt(prompt);
  const promptError: IssueText | null = promptIssue !== null ? teamPromptIssueText(promptLength, t) : null;
  const candidates = selectableRoles(props.roles, memberIds);
  const roleById = React.useMemo(() => new Map(props.roles.map((role) => [role.id, role])), [props.roles]);
  const lifecycleChoices = teamLifecycleOverrideOptions(t);
  // 候选耗尽的原因分三种（M5 P1-6：停用角色不进候选，不能再说「全部角色都已加入」）
  const hasEnabledRoles = props.roles.some((role) => role.enabled);
  // M15（§25.3）：复制模式是**新建**表单（提交走 create），只把标题改成「复制分组」并标明来源。
  const isCopy = copyOf !== undefined;
  const title = isCopy ? t('teams.copy.title') : initial === null || initial === undefined ? t('teams.new') : t('teams.edit');

  // P1-7：把「表单是否改过」报给父层（切换编辑对象前据此弹「放弃未保存的修改？」）。
  // 与提交共用同一份 values：脏检查与 payload 的字段集合不会漂移（M13 起含成员覆盖策略，
  // M16 起含团队约定）。
  // M15：复制态以预填值为基准（否则恒脏/恒不脏都会错）。
  const values = {
    name,
    description,
    prompt,
    memberIds,
    memberLifecycles,
    // M26：只保留仍在名册里的流程角色（成员被移除后退回无流程，而不是留一个派不出去的名字）
    flowRoles: flowRoles.filter((roleName) => memberIds.some((id) => (roleById.get(id)?.name ?? id) === roleName)),
    flowRequireReview,
  };
  const dirty =
    props.initialValues !== undefined
      ? isTeamFormValuesDirty(props.initialValues, values)
      : isTeamFormDirty(initial, values);
  const reportDirty = props.onDirtyChange;
  React.useEffect(() => {
    reportDirty?.(dirty);
  }, [dirty, reportDirty]);

  const addPending = (): void => {
    if (pendingAdd === '' || memberIds.includes(pendingAdd)) return;
    // 规则在 logic.addTeamMember：追加末尾 + 会话策略重置为缺省常驻（清掉此前移除的残留）
    const next = addTeamMember({ memberIds, memberLifecycles }, pendingAdd);
    setMemberIds(next.memberIds);
    setMemberLifecycles(next.memberLifecycles);
    setPendingAdd('');
  };

  const removeMember = (roleId: string): void => {
    // 规则在 logic.removeTeamMember：连带删除该成员的覆盖值（不让残留值把表单标脏）
    const next = removeTeamMember({ memberIds, memberLifecycles }, roleId);
    setMemberIds(next.memberIds);
    setMemberLifecycles(next.memberLifecycles);
  };

  const setMemberLifecycle = (roleId: string, rawValue: unknown): void => {
    // F3：select onChange 的接线点——归一与状态变更走导出的 applyMemberLifecycleChange，
    // 测试直调同一函数覆盖「切换 → 状态 → payload」整链。
    const next = applyMemberLifecycleChange({ memberIds, memberLifecycles }, roleId, rawValue);
    setMemberIds(next.memberIds);
    setMemberLifecycles(next.memberLifecycles);
  };

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setAttempted(true);
    // 同步校验不过，不发请求（M16：团队约定超长同样挡住，服务端仍会兜底拒绝）
    if (nameIssue !== null || promptIssue !== null) return;
    setBusy(true);
    try {
      const ok = await props.onSubmit(teamDraftOf(values));
      if (!ok) setBusy(false);
    } catch {
      setBusy(false); // onSubmit 约定不抛；防御分支
    }
  };

  return (
    <form className="ta-form" onSubmit={(event) => void submit(event)} aria-label={title}>
      <h3 className="ta-form-title">{title}</h3>
      {/* M15：来源提示——用户知道自己是从哪个分组复制来的，且「保存才创建」 */}
      {isCopy && <p className="ta-form-note">{t('teams.copy.source', { name: copyOf })}</p>}

      <label className="ta-field">
        <span className="ta-field-label">{t('form.name')} *</span>
        <input
          className="ta-input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          disabled={busy}
          autoComplete="off"
        />
        <span className="ta-field-hint">{t('team.name.hint')}</span>
        {nameError !== null && (
          <span className="ta-field-error" role="alert">
            <span className="ta-field-error-summary">{nameError.summary}</span>
            <span className="ta-field-error-hint">{nameError.hint}</span>
          </span>
        )}
      </label>

      <label className="ta-field">
        <span className="ta-field-label">{t('form.description')}</span>
        <input
          className="ta-input"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          disabled={busy}
        />
        <span className="ta-field-hint">{t('team.description.hint')}</span>
      </label>

      {/* M16（§26.4 / D71）：分组级团队约定——开房时快照进房间并注入 Lead 与每位成员章程；
          留空 = 不注入，旧分组/旧房间零变化。
          计数与校验同为 **`trim()` 口径**（首尾空白不计数、内部换行照常计）：4000 上限按 trim 后计、
          Host 落库也取 trim 后文本（见 logic.TEAM_PROMPT_MAX_LENGTH），计数器不再单独展示原文长度。 */}
      <label className="ta-field ta-field-wide">
        <span className="ta-field-label">{t('team.prompt')}</span>
        <textarea
          className="ta-input ta-textarea"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          disabled={busy}
          rows={4}
        />
        <span className="ta-field-hint">
          {t('team.prompt.count', { count: promptLength, max: TEAM_PROMPT_MAX_LENGTH })}
        </span>
        <span className="ta-field-hint">{t('team.prompt.hint')}</span>
        {promptError !== null && (
          <span className="ta-field-error" role="alert">
            <span className="ta-field-error-summary">{promptError.summary}</span>
            <span className="ta-field-error-hint">{promptError.hint}</span>
          </span>
        )}
      </label>

      {/* M26 / D82：开发循环声明——只声明「哪些角色在循环里」，不声明阶段顺序。
          角色候选只列当前名册成员（房间名册是开启时快照，不在名册的角色选了也派不出去）。 */}
      <div className="ta-field ta-field-wide">
        <span className="ta-field-label">{t('team.flow.label')}</span>
        <span className="ta-field-hint">{t('team.flow.hint')}</span>
        {memberIds.length === 0 ? (
          <p className="ta-form-note">{t('team.flow.noMembers')}</p>
        ) : (
          <div className="ta-checkboxes">
            {memberIds.map((roleId) => {
              const role = roleById.get(roleId);
              const roleName = role?.name ?? roleId;
              const checked = flowRoles.includes(roleName);
              return (
                <label key={roleId} className="ta-checkbox">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={busy}
                    onChange={() => {
                      setFlowRoles((current) =>
                        current.includes(roleName) ? current.filter((name) => name !== roleName) : [...current, roleName],
                      );
                    }}
                  />
                  <span>{roleName}</span>
                </label>
              );
            })}
          </div>
        )}
        <label className="ta-switch">
          <input
            type="checkbox"
            checked={flowRequireReview}
            disabled={busy || flowRoles.length === 0}
            onChange={(event) => setFlowRequireReview(event.target.checked)}
          />
          <span>{t('team.flow.requireReview')}</span>
        </label>
        <span className="ta-field-hint">{t('team.flow.requireReviewHint')}</span>
      </div>

      <div className="ta-field ta-field-wide">
        <span className="ta-field-label">{t('team.members.label')}</span>
        <span className="ta-field-hint">{t('team.members.hint')}</span>
        <span className="ta-field-hint">{t('team.members.lifecycle.hint')}</span>
        {memberIds.length === 0 ? (
          <p className="ta-form-note">{t('team.members.empty')}</p>
        ) : (
          <ul className="ta-members">
            {memberIds.map((roleId, index) => {
              const role = roleById.get(roleId);
              const override = memberLifecycles[roleId] ?? '';
              const effective = lifecycleSelectValue(override);
              return (
                <li
                  key={roleId}
                  className="ta-member"
                  data-disabled={role?.enabled === false ? 'true' : 'false'}
                  data-lifecycle={effective}
                >
                  <ColorDot color={role?.color ?? ''} title={role?.name ?? roleId} />
                  <span className="ta-member-name">{role?.name ?? roleId}</span>
                  {/* P1-6：已选中的角色后来被停用 → 保留展示并标注，不静默删（免得悄悄改成员表） */}
                  {role?.enabled === false && (
                    <span className="ta-badge" data-kind="disabled">
                      {t('roles.badge.disabled')}
                    </span>
                  )}
                  <span className="ta-member-actions">
                    <button
                      type="button"
                      className="ta-btn ta-btn-mini"
                      disabled={busy || index === 0}
                      title={t('team.members.up')}
                      onClick={() => setMemberIds(moveMember(memberIds, index, -1))}
                    >
                      {t('team.members.up')}
                    </button>
                    <button
                      type="button"
                      className="ta-btn ta-btn-mini"
                      disabled={busy || index === memberIds.length - 1}
                      title={t('team.members.down')}
                      onClick={() => setMemberIds(moveMember(memberIds, index, 1))}
                    >
                      {t('team.members.down')}
                    </button>
                    <button
                      type="button"
                      className="ta-btn ta-btn-mini ta-btn-ghost-danger"
                      disabled={busy}
                      title={t('team.members.remove')}
                      onClick={() => removeMember(roleId)}
                    >
                      {t('team.members.remove')}
                    </button>
                  </span>
                  {/* M24 / D80：会话策略只有两态——常驻（缺省）/ 单任务。
                      M2：aria-label 带上成员名与**生效值**，读屏在选中项之外也能感知逐人策略。 */}
                  <span className="ta-member-lifecycle">
                    <label className="ta-member-lifecycle-field">
                      <span className="ta-field-label">{t('team.members.lifecycle')}</span>
                      <select
                        className="ta-select ta-select-mini"
                        value={effective}
                        disabled={busy}
                        aria-label={t('team.members.lifecycle.aria', {
                          name: role?.name ?? roleId,
                          current: memberLifecycleLabel(effective, t),
                        })}
                        onChange={(event) => setMemberLifecycle(roleId, event.target.value)}
                      >
                        {lifecycleChoices.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <span className="ta-member-lifecycle-hint">{memberLifecycleHint(override, t)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {props.roles.length === 0 ? (
          <p className="ta-form-note">{t('team.members.noRoles')}</p>
        ) : !hasEnabledRoles && candidates.length === 0 ? (
          <p className="ta-form-note">{t('team.members.noneEnabled')}</p>
        ) : candidates.length === 0 ? (
          <p className="ta-form-note">{t('team.members.noneAvailable')}</p>
        ) : (
          <div className="ta-member-add">
            <select
              className="ta-select"
              value={pendingAdd}
              onChange={(event) => setPendingAdd(event.target.value)}
              disabled={busy}
            >
              <option value="">{t('team.members.selectPlaceholder')}</option>
              {/* M24 / D80：候选只列角色名——会话策略在编入后逐人设置 */}
              {candidates.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.name}
                </option>
              ))}
            </select>
            <button type="button" className="ta-btn" disabled={busy || pendingAdd === ''} onClick={addPending}>
              {t('team.members.add')}
            </button>
          </div>
        )}
      </div>

      <div className="ta-form-actions">
        <button type="button" className="ta-btn" onClick={props.onCancel} disabled={busy}>
          {t('form.cancel')}
        </button>
        <button type="submit" className="ta-btn ta-btn-primary" disabled={busy}>
          {busy ? t('form.saving') : t('form.save')}
        </button>
      </div>
    </form>
  );
}

/**
 * 视图的编辑态目标（M15 起三形态，与角色视图同构）：
 * - `{ team: null }` = 新建；`{ team: Team }` = 编辑；
 * - `{ team: null, copyOf, initialValues }` = 点「复制」打开的新建表单：`team` 恒为 null
 *   （保存走 create），`initialValues` 是按源分组预填好的 `TeamFormValues`（`teamCopyTarget` 产出），
 *   `copyOf` 供标题/来源提示。
 */
interface TeamEditTarget {
  team: Team | null;
  copyOf?: Team;
  initialValues?: TeamFormValues;
}

/**
 * 卡片列表区（空态判定 + 卡片 / 内联表单编排）：抽成无 hook 的渲染函数，视图与测试共用同一段标记。
 *
 * v1.10.2（用户澄清的手风琴式，与角色视图**完全同构**）：表单与卡片在**同一条**
 * `<ul class="ta-cards">` 里，表单放 `<li>` 中并按分组位置插槽（`logic.teamFormSlot`）：
 * - 编辑第 N 项 → 表单**替换**第 N 项卡片（前 1..N-1 在上、后 N+1.. 在下）；
 * - 新建 → 表单置顶（所有卡片之前）；
 * - 复制 → 表单插在**源分组之后**（源卡片保留）；源不在列表 → 退回置顶；
 * - 列表态（editing 为 null）→ 不渲染表单。
 * 表单里成员编排区较大，但插在原有卡片之间不会额外改布局骨架：`.ta-cards` 仍是 flex 列 +
 * 既有 8px 间距，表单 `<li>` 不加额外 class / 间距，列表不会跳动。
 * 空态条件保持原样（`props.teams.length === 0 && editing === null`）；列表非空或正在新建/复制时
 * 不再出现空态文案。取消/保存后视图把 editing 置 null，表单随之消失、卡片回到原位。
 */
export function renderTeamCards(props: {
  t: Translate;
  /** 全部预分组（空态判定用真实库；编辑态下该分组的卡片位置让给表单） */
  teams: readonly Team[];
  /** 角色库（卡片成员色点/计数与 enable 实际编入同口径） */
  roles: readonly Role[];
  /** 编辑态目标（null = 列表态；`{team:null}` = 新建/复制，表单置顶 / 插在源后） */
  editing: { team: Team | null; copyOf?: Team } | null;
  /** 内联表单节点（视图构造好的 `<TeamForm .../>`；缺省/null = 不渲染表单） */
  form?: React.ReactNode;
  onNew: () => void;
  onEdit: (team: Team) => void;
  onCopy: (team: Team) => void;
  onDelete: (team: Team) => void;
}): React.ReactElement {
  const { t } = props;
  if (props.teams.length === 0 && props.editing === null) {
    return (
      <EmptyState
        title={t('teams.empty.title')}
        hint={t('teams.empty.hint')}
        actionLabel={t('teams.new')}
        onAction={props.onNew}
      />
    );
  }
  // 没有表单节点就不做插槽（防御：卡片不会被替换成空位）
  const slot = props.form === undefined || props.form === null ? null : teamFormSlot(props.teams, props.editing);
  // I2：卡片按「enable 实际会编入的成员」展示（停用成员会被 Host 跳过），与 hero 卡片同口径
  const enabledIds = new Set(props.roles.filter((role) => role.enabled).map((role) => role.id));
  const items: React.ReactNode[] = [];
  const formItem = <li key="inline-form">{props.form}</li>;
  props.teams.forEach((team, index) => {
    if (slot !== null && slot.index === index) {
      items.push(formItem);
      // 编辑态：第 N 项卡片被表单替换，不再单独渲染；新建/复制态卡片保留
      if (slot.replace) return;
    }
    const { enabled, disabledCount } = splitEnabledMembers(team.roles, enabledIds);
    // M24 / D80：卡片标出阵容里有多少「单任务」成员（会话策略的唯一来源是分组）
    const taskCount = enabled.filter((entry) => memberEffectiveLifecycle(entry) === 'task').length;
    items.push(
      <li key={team.id} className="ta-card">
        <div className="ta-card-head">
          <span className="ta-card-name">{team.name}</span>
          {/* M16（§26.4）：有团队约定给一个徽标——沿用卡片既有 ta-badge 基础样式，
              不新开布局、也不加 data-kind（避免引入没有 CSS 规则的新徽标种类） */}
          {teamPromptOf(team) !== '' && (
            <span className="ta-badge" title={t('teams.prompt.presentHint')}>
              {t('teams.prompt.present')}
            </span>
          )}
          <span className="ta-card-actions">
            <button type="button" className="ta-btn" onClick={() => props.onEdit(team)}>
              {t('teams.edit')}
            </button>
            {/* M15：复制 = 打开预填的新建表单（保存才创建，取消零副作用） */}
            <button type="button" className="ta-btn" onClick={() => props.onCopy(team)}>
              {t('teams.copy')}
            </button>
            <button type="button" className="ta-btn ta-btn-ghost-danger" onClick={() => props.onDelete(team)}>
              {t('teams.delete')}
            </button>
          </span>
        </div>
        {team.description !== '' && <p className="ta-card-desc">{team.description}</p>}
        <div className="ta-team-members">
          {team.roles.length === 0 ? (
            <span className="ta-team-members-empty">{t('teams.noMembers')}</span>
          ) : (
            <>
              <span className="ta-team-dots" aria-hidden="true">
                {/* M13：色点 title 带「名字 · 生效策略」，卡片上也能确认每个成员的会话策略 */}
                {enabled.map((entry) => (
                  <ColorDot
                    key={entry.roleId}
                    color={entry.color}
                    title={`${entry.name} · ${memberLifecycleLabel(memberEffectiveLifecycle(entry), t)}`}
                  />
                ))}
              </span>
              <span className="ta-team-count">{t('teams.members', { count: enabled.length })}</span>
              {disabledCount > 0 && (
                <span className="ta-team-count">{t('teams.members.disabled', { count: disabledCount })}</span>
              )}
              {taskCount > 0 && (
                <span className="ta-team-count">{t('teams.members.task', { count: taskCount })}</span>
              )}
              {/* P1-9：色点之外给一行成员名（卡片上此前只有色点 + 计数，无法确认人选）；
                  flex-basis:100% 让它独占下一行（计数留在第一行） */}
              {enabled.length > 0 && (
                <span className="ta-team-names" title={enabled.map((entry) => entry.name).join(', ')}>
                  {enabled.map((entry) => entry.name).join(', ')}
                </span>
              )}
            </>
          )}
        </div>
      </li>,
    );
  });
  // 追加到末尾：复制的是最后一项、或空列表时新建
  if (slot !== null && !slot.replace && slot.index >= props.teams.length) items.push(formItem);
  return <ul className="ta-cards">{items}</ul>;
}

/** 预分组视图（列表 + 表单 + 删除确认） */
export function TeamsView(props: {
  t: Translate;
  roles: readonly Role[];
  teams: readonly Team[];
  api: ConfigApi;
  /** 本视图是否有未保存的表单修改（M5-2 M5：config-page 切视图前据此确认，卸载会丢表单） */
  onDirtyChange?: (dirty: boolean) => void;
}): React.ReactElement {
  const { t, api } = props;
  const [editing, setEditing] = React.useState<TeamEditTarget | null>(null);
  const [deleting, setDeleting] = React.useState<Team | null>(null);
  const [deleteBusy, setDeleteBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  // P2：删除成功的 notice 3s 自动清
  const [notice, setNotice] = useTransientNotice();
  // P1-7：与角色视图同口径的脏检查（有未保存修改时切换编辑对象先确认）
  const dirtyRef = React.useRef(false);
  const [formDirty, setFormDirty] = React.useState(false);
  const [pendingEdit, setPendingEdit] = React.useState<TeamEditTarget | null>(null);
  const onDirtyChange = React.useCallback((dirty: boolean) => {
    dirtyRef.current = dirty;
    setFormDirty(dirty);
  }, []);
  /** 视图级脏 = 正在编辑且表单有改动；config-page 切视图前用它拦一手 */
  const editingDirty = editing !== null && formDirty;
  const reportViewDirty = props.onDirtyChange;
  React.useEffect(() => {
    reportViewDirty?.(editingDirty);
  }, [editingDirty, reportViewDirty]);

  const closeForm = (): void => {
    setEditing(null);
    setError(null);
  };

  /**
   * 切换编辑对象（新建/编辑/复制都走这里）：脏则先确认。
   * 口径沿用既有的「新建 → 新建」：目标 id 都为 null（例如从一个复制/新建切到另一个复制/新建）
   * 时不弹确认、未保存草稿静默丢弃——`editSwitchNeedsConfirm` 只比较实体 id，不比较复制来源。
   */
  const requestEdit = (next: TeamEditTarget): void => {
    const currentId = editing === null ? undefined : editing.team?.id ?? null;
    if (editSwitchNeedsConfirm(currentId, next.team?.id ?? null, dirtyRef.current)) {
      setPendingEdit(next);
      return;
    }
    setNotice(null);
    setError(null);
    setEditing(next);
  };

  /**
   * M15（§25.3 / D69、D70）：「复制」= 打开**新建**分组表单并按源分组预填（不落库）。
   * 预填 description + 成员顺序 + 逐成员会话策略覆盖值（`initialValues`）；`team: null` →
   * 保存走 create（`submitTeamDraft` 分派），打开/取消都不发请求、不预建行。
   * 复制态之间互切沿用「新建 → 新建」口径：静默丢弃未保存草稿、不弹确认。
   */
  const requestCopy = (team: Team): void => {
    requestEdit(teamCopyTarget(team, props.teams.map((item) => item.name)));
  };

  const submitTeam = async (draft: TeamDraft): Promise<boolean> => {
    setNotice(null);
    setError(null);
    // create/update 分派收在 logic.submitTeamDraft（复制态 team=null → POST create，绝不 PUT 源 id）
    const result = await submitTeamDraft(api, editing ?? { team: null }, draft);
    if (result.ok) {
      setEditing(null);
      return true;
    }
    setError(result.error);
    return false;
  };

  const confirmDelete = async (): Promise<void> => {
    if (deleting === null) return;
    setDeleteBusy(true);
    setError(null);
    const result = await api.deleteTeam(deleting.id);
    setDeleteBusy(false);
    if (result.ok) {
      setNotice(t('teams.deleted', { name: deleting.name }));
      setDeleting(null);
      return;
    }
    setError(result.error);
  };

  // v1.10.1：卡片列表（含「编辑态隐藏被编辑分组」与空态判定）统一走 renderTeamCards，
  // 与角色视图同一口径；列表其余项保持原顺序，复制/新建态照常显示全部。

  return (
    <div className="ta-view">
      <div className="ta-view-head">
        <span className="ta-view-title">{t('nav.teams')}</span>
        <button
          type="button"
          className="ta-btn ta-btn-primary"
          onClick={() => {
            requestEdit({ team: null });
          }}
        >
          {t('teams.new')}
        </button>
      </div>

      {error !== null && <ErrorBanner view={classifyTaError(error)} t={t} />}
      {notice !== null && <NoticeLine text={notice} />}

      {pendingEdit !== null && (
        <ConfirmDialog
          title={t('form.discard.title')}
          body={t('form.discard.body')}
          confirmLabel={t('form.discard.confirm')}
          cancelLabel={t('form.discard.cancel')}
          onConfirm={() => {
            const next = pendingEdit;
            setPendingEdit(null);
            dirtyRef.current = false;
            setNotice(null);
            setError(null);
            setEditing(next);
          }}
          onCancel={() => setPendingEdit(null)}
        />
      )}

      {renderTeamCards({
        t,
        teams: props.teams,
        roles: props.roles,
        editing,
        // v1.10.2：内联表单与卡片同一条列表，由 teamFormSlot 决定插在哪一项（编辑→原位替换、
        // 新建→置顶、复制→源后）。key 按编辑对象切换：换目标（新建 ↔ 编辑 / 换复制源）时表单
        // 整体重挂，useState 初值随之刷新；P1-7 的重挂前脏检查仍由 requestEdit 负责。
        form:
          editing === null ? null : (
            <TeamForm
              key={editing.team?.id ?? (editing.copyOf !== undefined ? `copy-${editing.copyOf.id}` : 'new')}
              t={t}
              roles={props.roles}
              initial={editing.team}
              initialValues={editing.initialValues}
              copyOf={editing.copyOf?.name}
              onSubmit={submitTeam}
              onCancel={closeForm}
              onDirtyChange={onDirtyChange}
            />
          ),
        onNew: () => requestEdit({ team: null }),
        onEdit: (team) => requestEdit({ team }),
        onCopy: requestCopy,
        onDelete: (team) => {
          setNotice(null);
          setError(null);
          setDeleting(team);
        },
      })}

      {deleting !== null && (
        <ConfirmDialog
          title={t('teams.delete.title', { name: deleting.name })}
          body={t('teams.delete.body')}
          confirmLabel={t('teams.delete.confirm')}
          cancelLabel={t('teams.delete.cancel')}
          busy={deleteBusy}
          onConfirm={() => void confirmDelete()}
          onCancel={() => {
            if (deleteBusy) return;
            setDeleting(null);
          }}
        />
      )}
    </div>
  );
}
