// 预分组视图：列表（名称 + 描述 + 成员角色色点序列）+ 新建/编辑表单（成员有序多选，
// M1 用上移/下移调整顺序，拖拽留 M5）+ 删除确认。roleIds 提交顺序即 team_members.sort。
import * as React from 'react';

import type { Role, Team } from '../db.js';
import type { Translate } from './i18n.js';
import {
  classifyTaError,
  editSwitchNeedsConfirm,
  isTeamFormDirty,
  moveMember,
  selectableRoles,
  splitEnabledMembers,
  teamMemberIds,
  teamNameIssueText,
  validateTeamName,
  type ConfigApi,
  type IssueText,
  type TeamDraft,
} from './logic.js';
import { ColorDot, ConfirmDialog, EmptyState, ErrorBanner, NoticeLine, useTransientNotice } from './widgets.js';

/** 预分组表单（新建/编辑复用）：名称必填、描述、成员角色有序多选 */
export function TeamForm(props: {
  t: Translate;
  roles: readonly Role[];
  /** 编辑中的预分组（null/undefined = 新建） */
  initial?: Team | null;
  /** 提交：返回 true = 保存成功（父层关闭表单）；false = 失败（父层展示错误横幅） */
  onSubmit: (draft: TeamDraft) => Promise<boolean>;
  onCancel: () => void;
  /** 脏状态上报（P1-7：父层切换编辑对象前据此决定是否确认丢弃） */
  onDirtyChange?: (dirty: boolean) => void;
}): React.ReactElement {
  const { t, initial } = props;
  const [name, setName] = React.useState(initial?.name ?? '');
  const [description, setDescription] = React.useState(initial?.description ?? '');
  const [memberIds, setMemberIds] = React.useState<string[]>(initial === null || initial === undefined ? [] : teamMemberIds(initial));
  const [pendingAdd, setPendingAdd] = React.useState('');
  /** 首次提交后才显示内联校验错误 */
  const [attempted, setAttempted] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const nameIssue = validateTeamName(name);
  const nameError: IssueText | null = attempted && nameIssue !== null ? teamNameIssueText(nameIssue, t) : null;
  const candidates = selectableRoles(props.roles, memberIds);
  const roleById = React.useMemo(() => new Map(props.roles.map((role) => [role.id, role])), [props.roles]);
  // 候选耗尽的原因分三种（M5 P1-6：停用角色不进候选，不能再说「全部角色都已加入」）
  const hasEnabledRoles = props.roles.some((role) => role.enabled);

  // P1-7：把「表单是否改过」报给父层（切换编辑对象前据此弹「放弃未保存的修改？」）
  const dirty = isTeamFormDirty(initial, {
    name,
    description,
    memberIds,
  });
  const reportDirty = props.onDirtyChange;
  React.useEffect(() => {
    reportDirty?.(dirty);
  }, [dirty, reportDirty]);

  const addPending = (): void => {
    if (pendingAdd === '' || memberIds.includes(pendingAdd)) return;
    setMemberIds([...memberIds, pendingAdd]);
    setPendingAdd('');
  };

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setAttempted(true);
    if (nameIssue !== null) return; // 同步校验不过，不发请求
    setBusy(true);
    try {
      const ok = await props.onSubmit({ name, description, roleIds: memberIds });
      if (!ok) setBusy(false);
    } catch {
      setBusy(false); // onSubmit 约定不抛；防御分支
    }
  };

  return (
    <form className="ta-form" onSubmit={(event) => void submit(event)} aria-label={initial === null || initial === undefined ? t('teams.new') : t('teams.edit')}>
      <h3 className="ta-form-title">{initial === null || initial === undefined ? t('teams.new') : t('teams.edit')}</h3>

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
                <li key={roleId} className="ta-member" data-disabled={role?.enabled === false ? 'true' : 'false'}>
                  <ColorDot color={role?.color ?? ''} title={role?.name ?? roleId} />
                  <span className="ta-member-name">{role?.name ?? roleId}</span>
                  {/* M8：一次性任务成员标签——与角色卡/成员栏同一个徽标视觉（.ta-badge[data-kind="task"]）
                      与同一 i18n key，不新造样式；常驻成员不标注（缺省语义不占位） */}
                  {role?.lifecycle === 'task' && (
                    <span className="ta-badge" data-kind="task" title={t('roles.lifecycle.task')}>
                      {t('roles.task.badge')}
                    </span>
                  )}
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
                      onClick={() => setMemberIds(memberIds.filter((id) => id !== roleId))}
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
  const [editing, setEditing] = React.useState<{ team: Team | null } | null>(null);
  const [deleting, setDeleting] = React.useState<Team | null>(null);
  const [deleteBusy, setDeleteBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  // P2：删除成功的 notice 3s 自动清
  const [notice, setNotice] = useTransientNotice();
  // P1-7：与角色视图同口径的脏检查（有未保存修改时切换编辑对象先确认）
  const dirtyRef = React.useRef(false);
  const [formDirty, setFormDirty] = React.useState(false);
  const [pendingEdit, setPendingEdit] = React.useState<{ team: Team | null } | null>(null);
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

  /** 切换编辑对象（新建/编辑都走这里）：脏则先确认 */
  const requestEdit = (next: { team: Team | null }): void => {
    const currentId = editing === null ? undefined : editing.team?.id ?? null;
    if (editSwitchNeedsConfirm(currentId, next.team?.id ?? null, dirtyRef.current)) {
      setPendingEdit(next);
      return;
    }
    setNotice(null);
    setError(null);
    setEditing(next);
  };

  const submitTeam = async (draft: TeamDraft): Promise<boolean> => {
    setNotice(null);
    setError(null);
    const result = editing?.team == null ? await api.createTeam(draft) : await api.updateTeam(editing.team.id, draft);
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

  // I2：卡片按「enable 实际会编入的成员」展示（停用成员会被 Host 跳过），与 hero 卡片同口径
  const enabledIds = React.useMemo(
    () => new Set(props.roles.filter((role) => role.enabled).map((role) => role.id)),
    [props.roles],
  );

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

      {editing !== null && (
        // key 按编辑对象切换：换编辑目标时表单整体重挂，useState 初值随之刷新（P1-7 脏检查在 requestEdit）
        <TeamForm
          key={editing.team?.id ?? 'new'}
          t={t}
          roles={props.roles}
          initial={editing.team}
          onSubmit={submitTeam}
          onCancel={closeForm}
          onDirtyChange={onDirtyChange}
        />
      )}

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

      {props.teams.length === 0 && editing === null ? (
        <EmptyState
          title={t('teams.empty.title')}
          hint={t('teams.empty.hint')}
          actionLabel={t('teams.new')}
          onAction={() => requestEdit({ team: null })}
        />
      ) : (
        <ul className="ta-cards">
          {props.teams.map((team) => {
            const { enabled, disabledCount } = splitEnabledMembers(team.roles, enabledIds);
            return (
              <li key={team.id} className="ta-card">
                <div className="ta-card-head">
                  <span className="ta-card-name">{team.name}</span>
                  <span className="ta-card-actions">
                    <button type="button" className="ta-btn" onClick={() => requestEdit({ team })}>
                      {t('teams.edit')}
                    </button>
                    <button type="button" className="ta-btn ta-btn-ghost-danger" onClick={() => { setNotice(null); setError(null); setDeleting(team); }}>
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
                        {enabled.map((entry) => (
                          <ColorDot key={entry.roleId} color={entry.color} />
                        ))}
                      </span>
                      <span className="ta-team-count">{t('teams.members', { count: enabled.length })}</span>
                      {disabledCount > 0 && (
                        <span className="ta-team-count">{t('teams.members.disabled', { count: disabledCount })}</span>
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
              </li>
            );
          })}
        </ul>
      )}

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
