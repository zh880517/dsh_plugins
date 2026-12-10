// 分组视图（v1.14 / M28-4，flow-dev-plan §7.2–§7.4）——由 teams-view.tsx 重写：
// 一页两区块：**普通任务组**（手选名册，内联表单）与**流程任务组**（流程图编排，整页编辑器由
// config-page 挂载）。两区块**没有类型切换控件**、各自「新建」；卡片操作
// plain → 编辑/复制/删除、flow → 编辑流程图/复制/删除。
//
// 数据面（M28-3 已就绪）：`GET /teamagents/teams` 的列表行带
// `kind / storedKind / memberCount / usedByRooms / nodeCount / edgeCount / graphError`，**不带 graph**
// （图走 `GET /teams/:id`，编辑器用）。坏图的 flow 组读路径降级成 `kind:'plain'`，但
// `storedKind:'flow'` + `graphError` 非空——必须留在流程区块并显示「流程图损坏」，不能静默当普通组。
//
// 复制沿用 D70 的既有实现（`teamCopyTarget` → 预填新建表单、保存才创建、取消零副作用），
// 两种模式共用同一条 `requestCopy` 路径，不新造第二套（flow 组的图复制留给 M28-5 的编辑器保存）。
import * as React from 'react';

import type { Role, Team, TeamKind } from '../db.js';
import type { Translate } from './i18n.js';
import {
  addTeamMember,
  classifyTaError,
  editSwitchNeedsConfirm,
  isTeamFormDirty,
  isTeamFormValuesDirty,
  moveMember,
  removeTeamMember,
  selectableRoles,
  splitEnabledMembers,
  submitTeamDraft,
  TEAM_PROMPT_MAX_LENGTH,
  teamDescriptionIssueText,
  teamDraftOf,
  teamFormSlot,
  teamFormValues,
  teamNameIssueText,
  teamPromptIssueText,
  teamPromptOf,
  validateTeamDescription,
  validateTeamName,
  validateTeamPrompt,
  type ConfigApi,
  type IssueText,
  type TeamDraft,
  type TeamFormValues,
} from './logic.js';
import { teamCopyTarget } from './duplicate-logic.js';
import { ColorDot, ConfirmDialog, ErrorBanner, NoticeLine, useTransientNotice } from './widgets.js';

/**
 * 分组列表行（§6.3 的 REST 契约）：`Team` 的字段 + 卡片要用的补充投影。
 * **列表行没有 `graph` 键**（图只由 `GET /teams/:id` 给）——类型上保留 `Team` 形状是为了与
 * 详情行 / 表单 / 复制逻辑（`teamFormValues`、`teamCopyTarget`）共用，这些路径都不读 graph。
 * 要图请走 detail，别从列表行读。
 */
export type TeamListRow = Team & {
  /** 列表行自带的名册长度（缺省时按 `roles.length` 兜底） */
  memberCount?: number;
  /** 库里的原始模式（不降级）：坏图的 flow 组靠它认出「这本来是流程组」 */
  storedKind?: TeamKind;
  /** 流程连线数（M28-5 的图数据；plain 组与坏图恒 0） */
  nodeCount?: number;
  edgeCount?: number;
  /** 正在使用该分组的房间数（快照运行：改分组不影响已开启房间） */
  usedByRooms?: number;
  /** 坏图的诊断原文（非空 = 这个 flow 组的图读不出来） */
  graphError?: string | null;
};

/** 区块归属：按**未降级**的原始模式判定（坏图 flow 组仍留在流程区块） */
export function teamSectionOf(team: TeamListRow): 'plain' | 'flow' {
  const stored: TeamKind | undefined = team.storedKind ?? team.kind;
  return stored === 'flow' ? 'flow' : 'plain';
}

/** 坏图 flow 组：原始模式是 flow，但没有可用图（`graphError` 非空） */
export function isFlowGraphBroken(team: TeamListRow): boolean {
  if (teamSectionOf(team) !== 'flow') return false;
  return typeof team.graphError === 'string' && team.graphError !== '';
}

/**
 * 删除确认正文（§7.2）：flow 组且有房间在用它的快照时追加
 * 「（有 N 个房间正在使用它的快照）」——让用户知道删掉不影响已开启房间（快照语义）。
 */
export function groupDeleteBody(team: TeamListRow, t: Translate): string {
  const body = t('groups.delete.body');
  const used = team.usedByRooms ?? 0;
  if (teamSectionOf(team) !== 'flow' || used <= 0) return body;
  return `${body}${t('groups.delete.usedBy', { count: used })}`;
}

/** 区块空态（两区块各一条整句文案 + 各自的「新建」按钮，§7.2） */
function GroupEmpty(props: { text: string; actionLabel: string; onAction: () => void }): React.ReactElement {
  return (
    <div className="ta-group-empty">
      <p className="ta-group-empty-text">{props.text}</p>
      <button type="button" className="ta-btn" onClick={props.onAction}>
        {props.actionLabel}
      </button>
    </div>
  );
}

/**
 * 分组列表装载骨架（§7.4「列表加载：骨架 2 行」）：两行占位，`role="status"` + aria-label
 * 给读屏一句话。页面首载时由 config-page 在「分组」视图下渲染。
 */
export function GroupsSkeleton({ t }: { t: Translate }): React.ReactElement {
  return (
    <div className="ta-group-skeleton" role="status" aria-busy="true" aria-label={t('groups.loading')}>
      <div className="ta-skeleton-row" />
      <div className="ta-skeleton-row" />
    </div>
  );
}

/**
 * 普通任务组表单（§7.3 精简）：名称* / 身份描述 / 团队约定（6 行 + 实时计数）/ 成员角色。
 * - 名称：非空、≤60；身份描述：≤200；团队约定：≤4000（右下计数，trim 后计）；
 * - 成员角色：有序列表（上移/下移/移除）+ 添加下拉（只列启用角色），**不强制至少 1 个**；
 * - 已删除：会话策略列、lifecycle 文案、流程勾选区（v1.14 起由「流程任务组」承载图）。
 */
export function TeamForm(props: {
  t: Translate;
  roles: readonly Role[];
  /** 编辑中的分组（null/undefined = 新建） */
  initial?: Team | null;
  /**
   * 复制表单的预填值（`teamCopyTarget.initialValues`）。与 `initial` 二选一：
   * 给了它就用它当表单初值（成员顺序）与脏检查基准——复制态没有库里的 Team。
   */
  initialValues?: TeamFormValues;
  /** 源分组名——非 undefined 表示本表单是点「复制」打开的**新建**表单（标题「复制分组」+ 来源提示） */
  copyOf?: string;
  /** 提交：返回 true = 保存成功（父层关闭表单）；false = 失败（父层展示错误横幅） */
  onSubmit: (draft: TeamDraft) => Promise<boolean>;
  onCancel: () => void;
  /** 脏状态上报（父层切换编辑对象前据此决定是否确认丢弃） */
  onDirtyChange?: (dirty: boolean) => void;
}): React.ReactElement {
  const { t, initial } = props;
  const copyOf = props.copyOf;
  // 表单由父层用 key 按编辑对象重挂（换目标即刷新初值），所以初值只在挂载时取一次；
  // 初值与提交/脏检查共用 teamFormValues / isTeamFormValuesDirty，三处不漂移。
  const initialValues = props.initialValues ?? teamFormValues(initial);
  const [name, setName] = React.useState(initialValues.name);
  const [description, setDescription] = React.useState(initialValues.description);
  /** 分组级团队约定——空串 = 不注入；开房时固化进房间 */
  const [prompt, setPrompt] = React.useState(initialValues.prompt);
  const [memberIds, setMemberIds] = React.useState<string[]>([...initialValues.memberIds]);
  const [pendingAdd, setPendingAdd] = React.useState('');
  /** 首次提交后才显示内联校验错误（团队约定/描述这类硬上限例外：即时给） */
  const [attempted, setAttempted] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  // 名称：非空 + ≤60（trim 后计）；错误文案带实测字符数
  const nameIssue = validateTeamName(name);
  const nameError: IssueText | null = attempted && nameIssue !== null ? teamNameIssueText(nameIssue, t, name.trim().length) : null;
  // 身份描述：可选，只挡 ≤200（同样 trim 后计）
  const descriptionIssue = validateTeamDescription(description);
  const descriptionError: IssueText | null =
    descriptionIssue !== null ? teamDescriptionIssueText(description.trim().length, t) : null;
  // 团队约定 ≤4000：**计数与校验同为 `trim()` 口径**（与 Host 落库/上限一致）
  const promptLength = prompt.trim().length;
  const promptIssue = validateTeamPrompt(prompt);
  const promptError: IssueText | null = promptIssue !== null ? teamPromptIssueText(promptLength, t) : null;
  const candidates = selectableRoles(props.roles, memberIds);
  const roleById = React.useMemo(() => new Map(props.roles.map((role) => [role.id, role])), [props.roles]);
  // 候选耗尽的原因分三种：没有角色 / 剩余角色全停用 / 全部已加入
  const hasEnabledRoles = props.roles.some((role) => role.enabled);
  // 复制模式是**新建**表单（提交走 create），只把标题改成「复制分组」并标明来源。
  const isCopy = copyOf !== undefined;
  const title = isCopy
    ? t('groups.copy.title')
    : initial === null || initial === undefined
      ? t('groups.plain.form.new')
      : t('groups.plain.form.edit');

  // 把「表单是否改过」报给父层（切换编辑对象前据此弹「放弃未保存的修改？」）。
  // 与提交共用同一份 values：脏检查与 payload 的字段集合不会漂移。
  const values: TeamFormValues = {
    name,
    description,
    prompt,
    memberIds,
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
    // 规则在 logic.addTeamMember：追加末尾（去重）
    const next = addTeamMember({ memberIds }, pendingAdd);
    setMemberIds(next.memberIds);
    setPendingAdd('');
  };

  const removeMember = (roleId: string): void => {
    // 规则在 logic.removeTeamMember：从名册移除
    const next = removeTeamMember({ memberIds }, roleId);
    setMemberIds(next.memberIds);
  };

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setAttempted(true);
    // 同步校验不过，不发请求（服务端仍会兜底拒绝）
    if (nameIssue !== null || descriptionIssue !== null || promptIssue !== null) return;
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
      {/* 来源提示——用户知道自己是从哪个分组复制来的，且「保存才创建」 */}
      {isCopy && <p className="ta-form-note">{t('groups.copy.source', { name: copyOf })}</p>}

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
        {descriptionError !== null && (
          <span className="ta-field-error" role="alert">
            <span className="ta-field-error-summary">{descriptionError.summary}</span>
            <span className="ta-field-error-hint">{descriptionError.hint}</span>
          </span>
        )}
      </label>

      {/* 分组级团队约定——开房时快照进房间并注入 Lead 与每位成员章程；留空 = 不注入。
          计数与校验同为 **`trim()` 口径**：4000 上限按 trim 后计、Host 落库也取 trim 后文本。 */}
      <label className="ta-field ta-field-wide">
        <span className="ta-field-label">{t('team.prompt')}</span>
        <textarea
          className="ta-input ta-textarea"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          disabled={busy}
          rows={6}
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

      <div className="ta-field ta-field-wide">
        <span className="ta-field-label">{t('team.members.label')}</span>
        <span className="ta-field-hint">{t('team.members.hint')}</span>
        {memberIds.length === 0 ? (
          <p className="ta-form-note">{t('team.members.empty')}</p>
        ) : (
          <ul className="ta-members">
            {memberIds.map((roleId, index) => {
              const role = roleById.get(roleId);
              return (
                <li
                  key={roleId}
                  className="ta-member"
                  data-disabled={role?.enabled === false ? 'true' : 'false'}
                >
                  <ColorDot color={role?.color ?? ''} title={role?.name ?? roleId} />
                  <span className="ta-member-name">{role?.name ?? roleId}</span>
                  {/* 已选中的角色后来被停用 → 保留展示并标注，不静默删（免得悄悄改成员表） */}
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
              {/* 候选只列未加入的启用角色 */}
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
 * 编辑态目标（与角色视图同构）：
 * - `{ team: null }` = 新建；`{ team: Team }` = 编辑；
 * - `{ team: null, copyOf, initialValues }` = 点「复制」打开的新建表单：`team` 恒为 null
 *   （保存走 create），`initialValues` 是按源分组预填好的表单初值（`teamCopyTarget` 产出）。
 */
interface TeamEditTarget {
  team: Team | null;
  copyOf?: Team;
  initialValues?: TeamFormValues;
}

/**
 * 普通任务组卡片区（空态判定 + 卡片 / 内联表单编排）：抽成无 hook 的渲染函数，视图与测试共用。
 *
 * 手风琴式（与角色视图同构）：表单与卡片在**同一条** `<ul class="ta-cards">` 里，表单放 `<li>`
 * 中按位置插槽（`logic.teamFormSlot`）：编辑第 N 项 → 表单替换该卡片；新建 → 置顶；复制 → 源后。
 */
export function renderTeamCards(props: {
  t: Translate;
  /** 普通任务组的列表行（空态判定用真实库；编辑态下该分组的卡片位置让给表单） */
  teams: readonly TeamListRow[];
  /** 角色库（卡片成员色点/计数与 enable 实际编入同口径） */
  roles: readonly Role[];
  /** 编辑态目标（null = 列表态；`{team:null}` = 新建/复制，表单置顶 / 插在源后） */
  editing: { team: Team | null; copyOf?: Team } | null;
  /** 内联表单节点（视图构造好的 `<TeamForm .../>`；缺省/null = 不渲染表单） */
  form?: React.ReactNode;
  onNew: () => void;
  onEdit: (team: TeamListRow) => void;
  onCopy: (team: TeamListRow) => void;
  onDelete: (team: TeamListRow) => void;
}): React.ReactElement {
  const { t } = props;
  if (props.teams.length === 0 && props.editing === null) {
    return <GroupEmpty text={t('groups.plain.empty')} actionLabel={t('groups.plain.new')} onAction={props.onNew} />;
  }
  // 没有表单节点就不做插槽（防御：卡片不会被替换成空位）
  const slot = props.form === undefined || props.form === null ? null : teamFormSlot(props.teams, props.editing);
  // 卡片按「enable 实际会编入的成员」展示（停用成员会被 Host 跳过），与 hero 卡片同口径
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
    items.push(
      <li key={team.id} className="ta-card">
        <div className="ta-card-head">
          <span className="ta-card-name">{team.name}</span>
          {/* 有团队约定给一个徽标（沿用卡片既有 ta-badge 基础样式，不新开场分组布局） */}
          {teamPromptOf(team) !== '' && (
            <span className="ta-badge" title={t('teams.prompt.presentHint')}>
              {t('teams.prompt.present')}
            </span>
          )}
          <span className="ta-card-actions">
            <button type="button" className="ta-btn" onClick={() => props.onEdit(team)}>
              {t('groups.plain.edit')}
            </button>
            {/* 复制 = 打开预填的新建表单（保存才创建，取消零副作用） */}
            <button type="button" className="ta-btn" onClick={() => props.onCopy(team)}>
              {t('groups.copy')}
            </button>
            <button type="button" className="ta-btn ta-btn-ghost-danger" onClick={() => props.onDelete(team)}>
              {t('groups.delete')}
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
                {enabled.map((entry) => (
                  <ColorDot key={entry.roleId} color={entry.color} title={entry.name} />
                ))}
              </span>
              <span className="ta-team-count">{t('teams.members', { count: enabled.length })}</span>
              {disabledCount > 0 && (
                <span className="ta-team-count">{t('teams.members.disabled', { count: disabledCount })}</span>
              )}
              {/* 色点之外给一行成员名（flex-basis:100% 让它独占下一行） */}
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

/**
 * 流程任务组卡片区（§7.2）：徽标「N 节点 · M 分支」+「成员由节点推导：…」+
 * 「被 N 个房间使用（快照运行）」（0 个房间不占位）。坏图组的徽标位显示「流程图损坏」，
 * 并**不再**显示节点/分支数（读不出来的图报 0 会误导）；坏图组的「复制」禁用
 * （没有可拷贝的图，复制只会造出半个组），title 说明原因。
 */
export function renderFlowCards(props: {
  t: Translate;
  teams: readonly TeamListRow[];
  onNew: () => void;
  onEditFlow: (team: TeamListRow) => void;
  onCopy: (team: TeamListRow) => void;
  onDelete: (team: TeamListRow) => void;
  /** 复制请求在飞：复制按钮置灰（防双击；坏图组恒禁用） */
  copying?: boolean;
}): React.ReactElement {
  const { t } = props;
  if (props.teams.length === 0) {
    return <GroupEmpty text={t('groups.flow.empty')} actionLabel={t('groups.flow.new')} onAction={props.onNew} />;
  }
  return (
    <ul className="ta-cards">
      {props.teams.map((row) => {
        const broken = isFlowGraphBroken(row);
        const used = row.usedByRooms ?? 0;
        const memberNames = row.roles.map((entry) => entry.name).join('、');
        return (
          <li key={row.id} className="ta-card" data-kind="flow">
            <div className="ta-card-head">
              <span className="ta-card-name">{row.name}</span>
              <span className="ta-card-actions">
                <button type="button" className="ta-btn" onClick={() => props.onEditFlow(row)}>
                  {t('flow.editGraph')}
                </button>
                {/* 复制：flow 组走 POST /teams/duplicate（Host 深拷贝图）；坏图组没有可复制的图 → 禁用 */}
                <button
                  type="button"
                  className="ta-btn"
                  disabled={broken || props.copying === true}
                  title={broken ? t('groups.copy.brokenHint') : undefined}
                  onClick={() => props.onCopy(row)}
                >
                  {t('groups.copy')}
                </button>
                <button type="button" className="ta-btn ta-btn-ghost-danger" onClick={() => props.onDelete(row)}>
                  {t('groups.delete')}
                </button>
              </span>
            </div>
            {row.description !== '' && <p className="ta-card-desc">{row.description}</p>}
            <div className="ta-flow-card-meta">
              {broken ? (
                <span className="ta-badge" data-kind="flow-broken" title={row.graphError ?? ''}>
                  {t('groups.flow.broken')}
                </span>
              ) : (
                <span>{t('groups.flow.meta', { nodes: row.nodeCount ?? 0, edges: row.edgeCount ?? 0 })}</span>
              )}
              {!broken && memberNames !== '' && (
                <span className="ta-flow-card-members" title={t('flow.members.derived')}>
                  {t('groups.flow.members', { names: memberNames })}
                </span>
              )}
              {used > 0 && <span>{t('groups.usedBy', { count: used })}</span>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * 分组视图（v1.14 / M28-4）：两区块列表 + 普通组内联表单 + 删除确认。
 * - 普通组的新建/编辑/复制/删除都在本视图内完成（保存走 `POST/PUT /teams`，`kind` 缺省 plain）；
 * - 流程组的编辑/新建交给 config-page 的整页编辑器（`onOpenFlowEditor`），本视图只做列表与删除；
 * - 复制两种模式共用 `requestCopy`（D70：预填新建表单，保存才创建）。
 */
export function GroupsView(props: {
  t: Translate;
  roles: readonly Role[];
  teams: readonly TeamListRow[];
  api: ConfigApi;
  /** 本视图是否有未保存的表单修改（config-page 切视图/开编辑器前据此确认，卸载会丢表单） */
  onDirtyChange?: (dirty: boolean) => void;
  /** 打开整页流程编辑器（config-page 负责 GET /teams/:id 与返回路径） */
  onOpenFlowEditor?: (target: { mode: 'create' } | { mode: 'edit'; teamId: string }) => void;
}): React.ReactElement {
  const { t, api } = props;
  const [editing, setEditing] = React.useState<TeamEditTarget | null>(null);
  const [deleting, setDeleting] = React.useState<TeamListRow | null>(null);
  const [deleteBusy, setDeleteBusy] = React.useState(false);
  /** flow 组复制在飞（POST /teams/duplicate）：按钮置灰防双击 */
  const [copying, setCopying] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  // 删除成功的 notice 3s 自动清
  const [notice, setNotice] = useTransientNotice();
  // 与角色视图同口径的脏检查（有未保存修改时切换编辑对象先确认）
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

  const plainTeams = props.teams.filter((team) => teamSectionOf(team) === 'plain');
  const flowTeams = props.teams.filter((team) => teamSectionOf(team) === 'flow');

  const closeForm = (): void => {
    setEditing(null);
    setError(null);
  };

  /**
   * 切换编辑对象（新建/编辑/复制都走这里）：脏则先确认。
   * 口径沿用既有「新建 → 新建」：目标 id 都为 null 时不弹确认、未保存草稿静默丢弃。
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
   * flow 组复制（M28-4 修正，§7.2 / §2.4）：走 `POST /teams/duplicate` **立即创建**——
   * Host 深拷贝图（节点/边 id 重生）并按图重建名册，所以副本仍是**流程组**、图不丢。
   * 与 plain 组「预填新建表单、保存才创建」（D70）是两条刻意的路径：
   * plain 组没有图，预填表单可让用户在保存前改成员；flow 组的图无法在普通表单里表达，
   * 预填就会退化成「保存后落成 plain 组、图静默丢失」。
   * 失败只出 ErrorBanner（不打开任何表单）。
   */
  const duplicateFlowGroup = async (team: TeamListRow): Promise<void> => {
    // 坏图组没有可复制的图（按钮已禁用，这里是防御：不造半个组）
    if (isFlowGraphBroken(team)) return;
    setNotice(null);
    setError(null);
    setCopying(true);
    try {
      const result = await api.duplicateTeam(team.id);
      if (result.ok) {
        // 回执名字是 Host 递增后的 `<原名>-副本`；拿不到就退回源名（提示仍可读）
        setNotice(t('groups.copied', { name: result.name === '' ? team.name : result.name }));
        return;
      }
      setError(result.error);
    } finally {
      setCopying(false);
    }
  };

  /**
   * 复制入口（两种模式共用同一个按钮语义、两条实现）：
   * - plain：打开**新建**分组表单并按源分组预填（不落库，取消零副作用）；
   * - flow：立即 `POST /teams/duplicate`（见 `duplicateFlowGroup`），不打开表单。
   */
  const requestCopy = (team: TeamListRow): void => {
    if (teamSectionOf(team) === 'flow') {
      void duplicateFlowGroup(team);
      return;
    }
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
      setNotice(t('groups.deleted', { name: deleting.name }));
      setDeleting(null);
      return;
    }
    setError(result.error);
  };

  const openFlowEditor = props.onOpenFlowEditor;

  return (
    <div className="ta-view ta-groups">
      {error !== null && <ErrorBanner view={classifyTaError(error)} t={t} />}
      {notice !== null && <NoticeLine text={notice} />}

      <section className="ta-group-section" data-kind="plain" aria-label={t('groups.plain.title')}>
        <div className="ta-view-head">
          <span className="ta-view-title">
            {t('groups.plain.title')}
            <span className="ta-view-hint">{t('groups.plain.hint')}</span>
          </span>
          <button type="button" className="ta-btn ta-btn-primary" onClick={() => requestEdit({ team: null })}>
            {t('groups.plain.new')}
          </button>
        </div>
        {renderTeamCards({
          t,
          teams: plainTeams,
          roles: props.roles,
          editing,
          form: editing === null ? null : (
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
      </section>

      <section className="ta-group-section" data-kind="flow" aria-label={t('groups.flow.title')}>
        <div className="ta-view-head">
          <span className="ta-view-title">
            {t('groups.flow.title')}
            <span className="ta-view-hint">{t('groups.flow.hint')}</span>
          </span>
          <button
            type="button"
            className="ta-btn ta-btn-primary"
            onClick={() => openFlowEditor?.({ mode: 'create' })}
          >
            {t('groups.flow.new')}
          </button>
        </div>
        {renderFlowCards({
          t,
          teams: flowTeams,
          copying,
          onNew: () => openFlowEditor?.({ mode: 'create' }),
          onEditFlow: (team) => openFlowEditor?.({ mode: 'edit', teamId: team.id }),
          onCopy: requestCopy,
          onDelete: (team) => {
            setNotice(null);
            setError(null);
            setDeleting(team);
          },
        })}
      </section>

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

      {deleting !== null && (
        <ConfirmDialog
          title={t('groups.delete.title', { name: deleting.name })}
          body={groupDeleteBody(deleting, t)}
          confirmLabel={t('groups.delete.confirm')}
          cancelLabel={t('groups.delete.cancel')}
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
