// 角色视图：卡片列表（头像 + 名称 + 一行描述 + enabled 徽标 + sort）+ 新建/编辑表单
// （同一表单组件复用）+ 删除确认（提示仅影响此后开启的会话）+ 空库空态引导（D8）。
// M8：角色生命周期（常驻成员 / 一次性任务成员）——表单加 radio 组、卡片给「一次性」徽标；
// 取值与文案 key 统一在 logic.ts（lifecycleOptions / lifecycleLabel），提交草稿走 roleDraftOf。
// M11：卡片头改角色头像（内置卡通 SVG × 颜色 token 染色），表单加「头像」选择网格 + 染色预览。
// M15：卡片加「复制」——打开新建表单并按源角色逐字段预填（保存才创建，取消零副作用）。
// 校验矩阵与错误分类在 logic.ts；REST 调用经 props.api（config-page 用 taJson 实现）。
import * as React from 'react';

import type { Role, RoleLifecycle } from '../db.js';
import { DEFAULT_ROLE_COLOR, ROLE_COLORS } from '../constants.js';
import type { Translate } from './i18n.js';
import {
  agentPresetBadge,
  agentPresetOptions,
  catalogEmpty,
  classifyTaError,
  editSwitchNeedsConfirm,
  effortOptionsFor,
  isRoleFormDirty,
  lifecycleOptions,
  modelOptionsFor,
  normalizeRoleAvatar,
  parseSortInput,
  providerOptions,
  roleDraftOf,
  roleFormSlot,
  roleModelLine,
  roleNameIssueText,
  sortIssueText,
  submitRoleDraft,
  validateRoleName,
  type ConfigApi,
  type IssueText,
  type ModelCatalogEntry,
  type RoleDraft,
} from './logic.js';
import { fetchAgentPresets, type AgentPresetCatalog } from './ta-fetch.js';
import { roleCopyTarget } from './duplicate-logic.js';
import { RoleAvatar, RoleAvatarPicker } from './avatar.js';
import { ConfirmDialog, EmptyState, ErrorBanner, NoticeLine, useTransientNotice } from './widgets.js';

/** 角色表单（新建/编辑复用）：同步禁空白校验 + 模型三项下拉（目录空时降级自由文本） */
export function RoleForm(props: {
  t: Translate;
  models: readonly ModelCatalogEntry[];
  /** 编辑中的角色（null/undefined = 新建） */
  initial?: Role | null;
  /**
   * M15（§25.3 / D69、D70）：源角色名——非 undefined 表示本表单是点「复制」打开的**新建**表单：
   * 标题改为「复制角色」并在表单头标明来源；提交仍是 create（`initial` 是预填的副本初值），
   * 取消零副作用（不预建行）。
   */
  copyOf?: string;
  /**
   * M9（§20.3）：Agent 组合目录（`GET /teamagents/presets` 的响应体）；
   * null/undefined = 尚未取到（只给继承项 + 当前绑定值），`available:false` = 预设服务降级
   * （只给继承项 + 一行降级提示，其它字段照常可编辑，D38）。
   */
  presetCatalog?: AgentPresetCatalog | null;
  /** 提交：返回 true = 保存成功（父层关闭表单）；false = 失败（父层展示错误横幅） */
  onSubmit: (draft: RoleDraft) => Promise<boolean>;
  onCancel: () => void;
  /** 脏状态上报（P1-7：父层切换编辑对象前据此决定是否确认丢弃） */
  onDirtyChange?: (dirty: boolean) => void;
}): React.ReactElement {
  const { t, initial } = props;
  /** M15：源角色名（undefined = 普通新建/编辑；非 undefined = 复制打开的新建表单） */
  const copyOf = props.copyOf;
  const [name, setName] = React.useState(initial?.name ?? '');
  const [description, setDescription] = React.useState(initial?.description ?? '');
  const [prompt, setPrompt] = React.useState(initial?.prompt ?? '');
  const [provider, setProvider] = React.useState(initial?.provider ?? '');
  const [model, setModel] = React.useState(initial?.model ?? '');
  const [reasoningEffort, setReasoningEffort] = React.useState(initial?.reasoningEffort ?? '');
  const [color, setColor] = React.useState(initial?.color ?? DEFAULT_ROLE_COLOR);
  /** M11：内置卡通头像 id（空串 = 自动；非法值归一成自动，与 roleFormValues 同源） */
  const [avatar, setAvatar] = React.useState(normalizeRoleAvatar(initial?.avatar));
  const [sortText, setSortText] = React.useState(String(initial?.sort ?? 0));
  const [enabled, setEnabled] = React.useState(initial?.enabled ?? true);
  /** M8：生命周期（缺省 resident，与 logic.roleFormValues 同源） */
  const [lifecycle, setLifecycle] = React.useState<RoleLifecycle>(initial?.lifecycle ?? 'resident');
  /** M9：Agent 组合（preset id；空串 = 继承 Lead，与 logic.roleFormValues 同源） */
  const [agentPreset, setAgentPreset] = React.useState(initial?.agentPreset ?? '');
  /** 首次提交后才显示内联校验错误（输入过程中不打扰） */
  const [attempted, setAttempted] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const nameIssue = validateRoleName(name);
  const nameError: IssueText | null = attempted && nameIssue !== null ? roleNameIssueText(nameIssue, t) : null;
  const sortValue = parseSortInput(sortText);
  const sortError: IssueText | null = attempted && sortValue === null ? sortIssueText(t) : null;
  const lifecycleChoices = lifecycleOptions(t);

  // P1-7：把「表单是否改过」报给父层（切换编辑对象前据此弹「放弃未保存的修改？」）。
  // 只依赖布尔量，不因每次键入新建函数引用而反复触发 effect。
  // 同一份当前值也喂给 roleDraftOf——脏检查与提交 payload 的字段集合不会漂移。
  const values = {
    name,
    description,
    prompt,
    provider,
    model,
    reasoningEffort,
    color,
    avatar,
    sortText,
    enabled,
    lifecycle,
    agentPreset,
  };
  const dirty = isRoleFormDirty(initial, values);
  const reportDirty = props.onDirtyChange;
  React.useEffect(() => {
    reportDirty?.(dirty);
  }, [dirty, reportDirty]);

  const freeText = catalogEmpty(props.models);
  const providerChoices = providerOptions(props.models, provider);
  const modelChoices = modelOptionsFor(props.models, provider, model);
  const effortChoices = effortOptionsFor(props.models, provider, model, reasoningEffort);
  // M9：preset 下拉选项（继承项恒在首位；broken 不可选；当前值不在列表时追加，防保存静默重置）
  const presetOptions = agentPresetOptions(props.presetCatalog, agentPreset, t);
  const presetUnavailable = props.presetCatalog !== null && props.presetCatalog !== undefined && !props.presetCatalog.available;
  // M15（§25.3）：复制模式是**新建**表单（提交走 create），只把标题改成「复制角色」并标明来源；
  // 编辑/新建两种既有形态的标题不变（无 copyOf）。
  const isCopy = copyOf !== undefined;
  const title = isCopy ? t('roles.copy.title') : initial === null || initial === undefined ? t('roles.new') : t('roles.edit');

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setAttempted(true);
    if (nameIssue !== null || sortValue === null) return; // 同步校验不过，不发请求
    setBusy(true);
    try {
      const ok = await props.onSubmit(roleDraftOf(values, sortValue));
      if (!ok) setBusy(false); // 保存失败：表单留着（值不丢），错误横幅在视图层
    } catch {
      setBusy(false); // onSubmit 约定不抛；防御分支
    }
  };

  return (
    <form className="ta-form" onSubmit={(event) => void submit(event)} aria-label={title}>
      <h3 className="ta-form-title">{title}</h3>
      {/* M15：来源提示——用户知道自己是从哪个角色复制来的，且「保存才创建」 */}
      {isCopy && <p className="ta-form-note">{t('roles.copy.source', { name: copyOf })}</p>}

      <label className="ta-field">
        <span className="ta-field-label">{t('form.name')} *</span>
        <input
          className="ta-input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          disabled={busy}
          autoComplete="off"
        />
        <span className="ta-field-hint">{t('form.name.hint')}</span>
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
        <span className="ta-field-hint">{t('form.description.hint')}</span>
      </label>

      <label className="ta-field ta-field-wide">
        <span className="ta-field-label">{t('form.prompt')}</span>
        <textarea
          className="ta-input ta-textarea"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          disabled={busy}
          rows={4}
        />
        <span className="ta-field-hint">{t('form.prompt.hint')}</span>
      </label>

      {/* M8（§19.1 / D29）：生命周期决定子会话复用方式——常驻跨任务复用，一次性每次新开。
          语义影响运行行为，放在职责提示词之后、模型三项之前（先定性再定模型）。 */}
      <div className="ta-field ta-field-wide">
        <span className="ta-field-label">{t('roles.lifecycle')}</span>
        <div className="ta-radios" role="radiogroup" aria-label={t('roles.lifecycle')}>
          {lifecycleChoices.map((option) => (
            <label key={option.value} className="ta-radio">
              <input
                type="radio"
                name="ta-role-lifecycle"
                value={option.value}
                checked={lifecycle === option.value}
                onChange={() => setLifecycle(option.value)}
                disabled={busy}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
        <span className="ta-field-hint">{t('roles.lifecycle.hint')}</span>
      </div>

      {/* M9（§20.3 / D35）：Agent 组合——preset 承载角色的 persona / 工具集 / 技能目录（只在派发
          时透传给子会话）。放在模型三项之前：组合决定「装备」，模型只决定推理参数。
          available:false 时只留继承项（+ 当前绑定项）并给一行降级提示，不阻塞表单其它字段（D38）。
          label 包裹形态与相邻的 provider/model/effort 三个下拉一致：可访问名即标签文字，点标签聚焦下拉。 */}
      <label className="ta-field">
        <span className="ta-field-label">{t('form.agentPreset')}</span>
        <select
          className="ta-select"
          value={agentPreset}
          onChange={(event) => setAgentPreset(event.target.value)}
          disabled={busy}
        >
          {presetOptions.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled} title={option.title}>
              {option.label}
            </option>
          ))}
        </select>
        <span className="ta-field-hint">{t('form.agentPreset.hint')}</span>
        {presetUnavailable && (
          <span className="ta-field-hint" role="status">
            {props.presetCatalog?.reason !== undefined && props.presetCatalog.reason !== ''
              ? t('roles.preset.unavailableReason', { reason: props.presetCatalog.reason })
              : t('roles.preset.unavailable')}
          </span>
        )}
      </label>

      {freeText ? (
        <>
          <p className="ta-form-note">{t('form.freeNote')}</p>
          <label className="ta-field">
            <span className="ta-field-label">{t('form.provider')}</span>
            <input
              className="ta-input"
              value={provider}
              placeholder={t('form.freePlaceholder')}
              onChange={(event) => setProvider(event.target.value)}
              disabled={busy}
              autoComplete="off"
            />
          </label>
          <label className="ta-field">
            <span className="ta-field-label">{t('form.model')}</span>
            <input
              className="ta-input"
              value={model}
              placeholder={t('form.freePlaceholder')}
              onChange={(event) => setModel(event.target.value)}
              disabled={busy}
              autoComplete="off"
            />
          </label>
          <label className="ta-field">
            <span className="ta-field-label">{t('form.effort')}</span>
            <input
              className="ta-input"
              value={reasoningEffort}
              placeholder={t('form.freePlaceholder')}
              onChange={(event) => setReasoningEffort(event.target.value)}
              disabled={busy}
              autoComplete="off"
            />
          </label>
        </>
      ) : (
        <>
          <label className="ta-field">
            <span className="ta-field-label">{t('form.provider')}</span>
            <select
              className="ta-select"
              value={provider}
              onChange={(event) => {
                const next = event.target.value;
                setProvider(next);
                if (next === '') {
                  // 跟随 Lead：模型与强度一并回跟随（空 = 继承）
                  setModel('');
                  setReasoningEffort('');
                }
              }}
              disabled={busy}
            >
              {providerChoices.map((value) => (
                <option key={value} value={value}>
                  {value === '' ? t('form.followLead') : value}
                </option>
              ))}
            </select>
          </label>
          <label className="ta-field">
            <span className="ta-field-label">{t('form.model')}</span>
            <select
              className="ta-select"
              value={model}
              onChange={(event) => {
                const next = event.target.value;
                setModel(next);
                if (next === '') setReasoningEffort('');
              }}
              disabled={busy || provider === ''}
            >
              {modelChoices.map((value) => (
                <option key={value} value={value}>
                  {value === '' ? t('form.followLead') : value}
                </option>
              ))}
            </select>
            {/* P2：禁用态说明——未选提供方时模型下拉被禁用，告诉用户下一步做什么 */}
            {provider === '' && <span className="ta-field-hint">{t('form.pickProviderFirst')}</span>}
          </label>
          <label className="ta-field">
            <span className="ta-field-label">{t('form.effort')}</span>
            <select
              className="ta-select"
              value={reasoningEffort}
              onChange={(event) => setReasoningEffort(event.target.value)}
              disabled={busy || model === ''}
            >
              {effortChoices.map((value) => (
                <option key={value} value={value}>
                  {value === '' ? t('form.followLead') : value}
                </option>
              ))}
            </select>
            {/* P2：禁用态说明 */}
            {model === '' && <span className="ta-field-hint">{t('form.pickModelFirst')}</span>}
          </label>
        </>
      )}

      <div className="ta-field">
        <span className="ta-field-label">{t('form.color')}</span>
        {/* P1-10：每个单选项有可读名字（aria-label/title 走 locale，不再把 token 甩给用户）；
            颜色语义在 hint 里说明用途；键盘聚焦可见由 .ta-swatch:has(input:focus-visible) 兜住 */}
        <div className="ta-swatches" role="radiogroup" aria-label={t('form.color')}>
          {ROLE_COLORS.map((token) => {
            const label = t(`role.color.${token}`);
            return (
              <label key={token} className="ta-swatch" title={label}>
                <input
                  type="radio"
                  name="ta-role-color"
                  value={token}
                  checked={color === token}
                  onChange={() => setColor(token)}
                  disabled={busy}
                  aria-label={label}
                />
                <span className="ta-swatch-dot" data-color={token} aria-hidden="true" />
              </label>
            );
          })}
        </div>
        <span className="ta-field-hint">{t('form.color.hint')}</span>
      </div>

      {/* M11（§21.1 / D40、D42）：内置卡通头像 = 形状 × 颜色。选择器（含第 9 项「自动」+ 40px 染色
          预览 + 自动态提示）整块收在 avatar.tsx 的 RoleAvatarPicker（无 hook，元素树直测）；
          提交 payload 的 avatar 由 roleDraftOf 带出。 */}
      <RoleAvatarPicker
        t={t}
        avatar={avatar}
        name={name}
        color={color}
        disabled={busy}
        onChange={setAvatar}
      />

      <div className="ta-form-row">
        <label className="ta-field">
          <span className="ta-field-label">{t('form.sort')}</span>
          <input
            className="ta-input ta-input-num"
            value={sortText}
            onChange={(event) => setSortText(event.target.value)}
            disabled={busy}
            inputMode="numeric"
            autoComplete="off"
          />
          <span className="ta-field-hint">{t('form.sort.hint')}</span>
          {sortError !== null && (
            <span className="ta-field-error" role="alert">
              <span className="ta-field-error-summary">{sortError.summary}</span>
              <span className="ta-field-error-hint">{sortError.hint}</span>
            </span>
          )}
        </label>
        <label className="ta-switch">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
            disabled={busy}
          />
          <span>{t('form.enabled')}</span>
        </label>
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
 * 视图的编辑态目标（M15 起三形态）：
 * - `{ role: null }` = 新建（空表单）；
 * - `{ role: Role }` = 编辑；
 * - `{ role: null, copyOf, initial }` = 点「复制」打开的新建表单：`role` 恒为 null（保存走 create），
 *   `initial` 是按源角色预填好的副本初值（`roleCopyTarget` 产出），`copyOf` 供标题/来源提示。
 */
interface RoleEditTarget {
  role: Role | null;
  copyOf?: Role;
  initial?: Role;
}

/**
 * 卡片列表区（空态判定 + 卡片 / 内联表单编排）：抽成无 hook 的渲染函数，视图与测试共用同一段标记。
 *
 * v1.10.2（用户澄清的手风琴式，取代 v1.10.1 的「隐藏被编辑卡片」）：表单与卡片在**同一条**
 * `<ul class="ta-cards">` 里，表单放 `<li>` 中并按角色位置插槽（`logic.roleFormSlot`）：
 * - 编辑第 N 项 → 表单**替换**第 N 项卡片（前 1..N-1 在上、后 N+1.. 在下）；
 * - 新建 → 表单置顶（所有卡片之前，观感与升级前一致）；
 * - 复制 → 表单插在**源角色之后**（源卡片保留）；源不在列表 → 退回置顶；
 * - 列表态（editing 为 null）→ 不渲染表单。
 * 空态条件保持原样（`props.roles.length === 0 && editing === null`）；列表非空或正在新建/复制时
 * 不再出现空态文案。取消/保存后视图把 editing 置 null，表单随之消失、卡片回到原位。
 */
export function renderRoleCards(props: {
  t: Translate;
  /** 全部角色（空态判定用真实库；编辑态下该角色的卡片位置让给表单） */
  roles: readonly Role[];
  /** 编辑态目标（null = 列表态；`{role:null}` = 新建/复制，表单置顶 / 插在源后） */
  editing: { role: Role | null; copyOf?: Role } | null;
  presetCatalog?: AgentPresetCatalog | null;
  /** 内联表单节点（视图构造好的 `<RoleForm .../>`；缺省/null = 不渲染表单） */
  form?: React.ReactNode;
  onNew: () => void;
  onEdit: (role: Role) => void;
  onCopy: (role: Role) => void;
  onDelete: (role: Role) => void;
}): React.ReactElement {
  const { t } = props;
  if (props.roles.length === 0 && props.editing === null) {
    return (
      <EmptyState
        title={t('roles.empty.title')}
        hint={t('roles.empty.hint')}
        actionLabel={t('roles.new')}
        onAction={props.onNew}
      />
    );
  }
  // 没有表单节点就不做插槽（防御：卡片不会被替换成空位）
  const slot = props.form === undefined || props.form === null ? null : roleFormSlot(props.roles, props.editing);
  const items: React.ReactNode[] = [];
  const formItem = <li key="inline-form">{props.form}</li>;
  props.roles.forEach((role, index) => {
    if (slot !== null && slot.index === index) {
      items.push(formItem);
      // 编辑态：第 N 项卡片被表单替换，不再单独渲染；新建/复制态卡片保留
      if (slot.replace) return;
    }
    // M9：绑定了 Agent preset 的角色在卡片头给徽标（空串 = 继承 Lead，不占位）；
    // catalog 未取到/不可用时退回 id 原文，卡片始终如实显示绑定。
    const presetBadge =
      typeof role.agentPreset === 'string' && role.agentPreset !== ''
        ? agentPresetBadge(role.agentPreset, props.presetCatalog)
        : null;
    items.push(
      <li key={role.id} className="ta-card" data-enabled={role.enabled ? 'true' : 'false'}>
        <div className="ta-card-head">
          {/* M11：色点换成「头像 × 颜色」的染色头像（颜色仍保留给气泡/预分组卡等其它用途） */}
          <RoleAvatar avatar={role.avatar} name={role.name} color={role.color} title="" />
          <span className="ta-card-name">{role.name}</span>
          <span className="ta-badge" data-kind={role.enabled ? 'enabled' : 'disabled'}>
            {role.enabled ? t('roles.badge.enabled') : t('roles.badge.disabled')}
          </span>
          {/* M8：一次性任务成员徽标（常驻成员不占位——缺省语义不额外标注） */}
          {role.lifecycle === 'task' && (
            <span className="ta-badge" data-kind="task" title={t('roles.lifecycle.task')}>
              {t('roles.task.badge')}
            </span>
          )}
          {/* M9：Agent 组合徽标（title 给完整 id + 描述；该 preset 当前不可部署时标红） */}
          {presetBadge !== null && (
            <span
              className="ta-badge"
              data-kind="preset"
              data-broken={presetBadge.broken ? 'true' : undefined}
              title={presetBadge.title}
            >
              {t('roles.preset.badge', { name: presetBadge.name })}
            </span>
          )}
          <span className="ta-card-sort">{t('roles.sort', { sort: role.sort })}</span>
          <span className="ta-card-actions">
            <button type="button" className="ta-btn" onClick={() => props.onEdit(role)}>
              {t('roles.edit')}
            </button>
            {/* M15：复制 = 打开预填的新建表单（保存才创建，取消零副作用） */}
            <button type="button" className="ta-btn" onClick={() => props.onCopy(role)}>
              {t('roles.copy')}
            </button>
            <button type="button" className="ta-btn ta-btn-ghost-danger" onClick={() => props.onDelete(role)}>
              {t('roles.delete')}
            </button>
          </span>
        </div>
        {role.description !== '' && <p className="ta-card-desc">{role.description}</p>}
        <p className="ta-card-model">{roleModelBadgeText(role, t)}</p>
      </li>,
    );
  });
  // 追加到末尾：复制的是最后一项、或空列表时新建
  if (slot !== null && !slot.replace && slot.index >= props.roles.length) items.push(formItem);
  return <ul className="ta-cards">{items}</ul>;
}

/** 角色视图（列卡片 + 表单 + 删除确认） */
export function RolesView(props: {
  t: Translate;
  roles: readonly Role[];
  models: readonly ModelCatalogEntry[];
  api: ConfigApi;
  /** 本视图是否有未保存的表单修改（M5-2 M5：config-page 切视图前据此确认，卸载会丢表单） */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * M9：Agent 组合目录的取数（缺省 = ta-fetch.fetchAgentPresets，即 `GET /teamagents/presets`）。
   * 测试注入假件；真实配置页与角色列表并行取，失败只降级下拉（不阻塞页面，D38）。
   */
  loadPresets?: () => Promise<AgentPresetCatalog>;
}): React.ReactElement {
  const { t, api } = props;
  /** M9：Agent 组合目录（null = 尚未取到）；与角色列表并行装载，失败/不可用只降级下拉 */
  const [presetCatalog, setPresetCatalog] = React.useState<AgentPresetCatalog | null>(null);
  // M-2 审查：取数函数只固定一次。调用方若传内联函数，把它放进 effect 依赖会造成
  // 「装载 → setState → 重渲染 → 新引用 → 再装载」的死循环；effect 依赖保持 []（首载一次）。
  const loadPresetsRef = React.useRef(props.loadPresets ?? fetchAgentPresets);
  React.useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const catalog = await loadPresetsRef.current();
        if (active) setPresetCatalog(catalog);
      } catch {
        // 网络失败 / 契约形状不认：按不可用降级（下拉只留继承项 + 提示），不影响角色列表与其它字段
        if (active) setPresetCatalog({ available: false, presets: [] });
      }
    })();
    return () => {
      active = false;
    };
  }, []);
  /** null = 列表态；{ role: null } = 新建；{ role: Role } = 编辑；{ role: null, copyOf, initial } = 复制 */
  const [editing, setEditing] = React.useState<RoleEditTarget | null>(null);
  const [deleting, setDeleting] = React.useState<Role | null>(null);
  const [deleteBusy, setDeleteBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  // P2：删除成功的 notice 3s 自动清（不再永久占位，也不再靠下一次操作覆盖）
  const [notice, setNotice] = useTransientNotice();
  // P1-7：切换编辑对象前的脏检查——表单把「改过没有」报到 dirtyRef，
  // 有未保存修改时先弹确认（取消则维持原编辑对象，不静默丢弃）。
  const dirtyRef = React.useRef(false);
  /** 表单脏状态的渲染态副本（ref 不触发重渲染；M5：切视图前要据此上报 config-page） */
  const [formDirty, setFormDirty] = React.useState(false);
  const [pendingEdit, setPendingEdit] = React.useState<RoleEditTarget | null>(null);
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
  const requestEdit = (next: RoleEditTarget): void => {
    const currentId = editing === null ? undefined : editing.role?.id ?? null;
    if (editSwitchNeedsConfirm(currentId, next.role?.id ?? null, dirtyRef.current)) {
      setPendingEdit(next);
      return;
    }
    setNotice(null);
    setError(null);
    setEditing(next);
  };

  /**
   * M15（§25.3 / D69、D70）：「复制」= 打开**新建**表单并按源角色预填（不落库）。
   * 零副作用的保证落在 `roleCopyTarget`：`role: null` → 保存走 create（`submitRoleDraft` 分派）；
   * 打开/取消都不发请求，不预建行。名字预填下一个可用后缀名
   * （`<原名>-副本`，占用则 `-副本2`…，角色名按 NOCASE 判定占用）。
   * 复制态之间互切沿用「新建 → 新建」口径：静默丢弃未保存草稿、不弹确认。
   */
  const requestCopy = (role: Role): void => {
    requestEdit(roleCopyTarget(role, props.roles.map((item) => item.name)));
  };

  const submitRole = async (draft: RoleDraft): Promise<boolean> => {
    setNotice(null);
    setError(null);
    // create/update 分派收在 logic.submitRoleDraft（复制态 role=null → POST create，绝不 PUT 源 id）
    const result = await submitRoleDraft(api, editing ?? { role: null }, draft);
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
    const result = await api.deleteRole(deleting.id);
    setDeleteBusy(false);
    if (result.ok) {
      setNotice(
        result.removedFromTeams > 0
          ? t('roles.deleted.removed', { name: deleting.name, count: result.removedFromTeams })
          : t('roles.deleted', { name: deleting.name }),
      );
      setDeleting(null);
      return;
    }
    setError(result.error);
  };

  return (
    <div className="ta-view">
      <div className="ta-view-head">
        <span className="ta-view-title">{t('nav.roles')}</span>
        <button
          type="button"
          className="ta-btn ta-btn-primary"
          onClick={() => {
            requestEdit({ role: null });
          }}
        >
          {t('roles.new')}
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

      {renderRoleCards({
        t,
        roles: props.roles,
        editing,
        presetCatalog,
        // v1.10.2：内联表单与卡片同一条列表，由 roleFormSlot 决定插在哪一项（编辑→原位替换、
        // 新建→置顶、复制→源后）。key 按编辑对象切换：换目标（新建 ↔ 编辑 / 换复制源）时表单
        // 整体重挂，useState 初值随之刷新；P1-7 的重挂前脏检查仍由 requestEdit 负责。
        form:
          editing === null ? null : (
            <RoleForm
              key={editing.role?.id ?? (editing.copyOf !== undefined ? `copy-${editing.copyOf.id}` : 'new')}
              t={t}
              models={props.models}
              presetCatalog={presetCatalog}
              initial={editing.initial ?? editing.role}
              copyOf={editing.copyOf?.name}
              onSubmit={submitRole}
              onCancel={closeForm}
              onDirtyChange={onDirtyChange}
            />
          ),
        onNew: () => requestEdit({ role: null }),
        onEdit: (role) => requestEdit({ role }),
        onCopy: requestCopy,
        onDelete: (role) => {
          setNotice(null);
          setError(null);
          setDeleting(role);
        },
      })}

      {deleting !== null && (
        <ConfirmDialog
          title={t('roles.delete.title', { name: deleting.name })}
          body={t('roles.delete.body')}
          confirmLabel={t('roles.delete.confirm')}
          cancelLabel={t('roles.delete.cancel')}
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

/** 卡片模型行文案：跟随 Lead 或「provider · model」（logic.roleModelLine 的渲染包装） */
function roleModelBadgeText(role: Pick<Role, 'provider' | 'model'>, t: Translate): string {
  const line = roleModelLine(role);
  return line.follow ? t('roles.model.followLead') : t('roles.model.line', { line: line.line });
}
