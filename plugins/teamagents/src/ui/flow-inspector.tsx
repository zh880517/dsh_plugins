// 流程属性面板（v1.14 / M28-5，flow-dev-plan §8.10–§8.13）。
//
// **纯展示**：组信息 / 节点 / 边 / 多选四态全部由 props 决定（选中的对象、图、角色库、字段草稿），
// 不读 DOM、不带状态——`flow-editor-render.test.ts` 用 `renderToStaticMarkup` 直接渲染它。
// 字段草稿（`drafts`）由编辑器持有：输入即时写草稿（红框/计数/必填都能立刻反映），
// 失焦/Enter 才走 `on*Blur` 提交进图与撤销栈。默认出口的互斥转移、分支键合法性、分支说明必填
// 一律调 `flow-logic` 的纯函数判定（面板与写入同一口径）。
import * as React from 'react';

import type { FlowEdge, FlowGraph, FlowNode, FlowNodeType, Role } from '../db.js';
import type { Translate } from './i18n.js';
import {
  DEFAULT_BRANCH_KEY,
  FLOW_BRANCH_DESC_MAX,
  FLOW_PROMPT_MAX,
  branchKeyIssue,
  branchKeyIssueText,
  canConnect,
  deriveRoleIds,
  nodeLabel,
  rejectionText,
} from './flow-logic.js';
import type { FlowSelection } from './flow-canvas.js';

/** 面板字段草稿（缺省 = 用图中的值；编辑器在选中对象切换时清空） */
export interface FlowInspectorDrafts {
  title?: string;
  prompt?: string;
  branchKey?: string;
  label?: string;
  description?: string;
}

const TEAM_PROMPT_MAX = 4000;
const NODE_TITLE_MAX = 40;
const EDGE_LABEL_MAX = 40;

/** 面板回调（全部可选：渲染测试只验证标记结构） */
export interface FlowInspectorViewProps {
  t: Translate;
  graph: FlowGraph;
  /** 角色库（只列启用角色给「添加角色」；名字查表也走它） */
  roles: readonly Role[];
  name: string;
  description: string;
  prompt: string;
  selection: FlowSelection | null;
  multi: readonly string[];
  drafts?: FlowInspectorDrafts;
  /** 被多少个房间使用（快照运行；§8.12） */
  usedByRooms?: number;
  /** 窄屏底部抽屉（§8.2） */
  compact?: boolean;
  onGroupChange?: (field: 'name' | 'description' | 'prompt', value: string) => void;
  onSelect?: (selection: FlowSelection) => void;
  onNodeFieldChange?: (nodeId: string, field: 'title' | 'prompt', value: string) => void;
  onNodeFieldBlur?: (nodeId: string, field: 'title' | 'prompt') => void;
  onNodeTypeChange?: (nodeId: string, type: FlowNodeType) => void;
  onNodeRoleAdd?: (nodeId: string, roleId: string) => void;
  onNodeRoleRemove?: (nodeId: string, roleId: string) => void;
  onNodeRoleKeepSession?: (nodeId: string, roleId: string, keepSession: boolean) => void;
  onNodeOutletAdd?: (nodeId: string, targetId: string) => void;
  onNodeDelete?: (nodeId: string) => void;
  onMultiDelete?: () => void;
  onEdgeFieldChange?: (edgeId: string, field: 'branchKey' | 'label' | 'description', value: string) => void;
  onEdgeFieldBlur?: (edgeId: string, field: 'branchKey' | 'label' | 'description') => void;
  onEdgeSetDefault?: (edgeId: string) => void;
  onEdgeReconnect?: (edgeId: string) => void;
  onEdgeDelete?: (edgeId: string) => void;
}

/** 字段外壳（label 包住控件，读屏与点击都成立） */
function Field(props: {
  label: string;
  hint?: string;
  error?: string | null;
  count?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <label className="ta-field">
      <span className="ta-field-label">{props.label}</span>
      {props.children}
      {props.count !== undefined && <span className="ta-field-hint ta-flow-count">{props.count}</span>}
      {props.hint !== undefined && props.hint !== '' && <span className="ta-field-hint">{props.hint}</span>}
      {props.error !== undefined && props.error !== null && props.error !== '' && (
        <span className="ta-field-error">
          <span className="ta-field-error-summary">{props.error}</span>
        </span>
      )}
    </label>
  );
}

/** 只读一行（连接 / 类型） */
function ReadonlyLine({ text, mono }: { text: string; mono?: boolean }): React.ReactElement {
  return <span className={mono === true ? 'ta-flow-readonly ta-flow-mono' : 'ta-flow-readonly'}>{text}</span>;
}

/** 组信息面板（§8.12）：名称 / 身份描述 / 团队约定 + 只读成员 chips + 使用提示 */
function GroupPanel(props: {
  t: Translate;
  graph: FlowGraph;
  roles: readonly Role[];
  name: string;
  description: string;
  prompt: string;
  usedByRooms: number;
  collapsed?: boolean;
  onChange?: (field: 'name' | 'description' | 'prompt', value: string) => void;
}): React.ReactElement {
  const { t } = props;
  const roleNames = new Map(props.roles.map((role) => [role.id, role.name]));
  const members = deriveRoleIds(props.graph);
  const body = (
    <>
      <Field label={t('flow.group.name')}>
        <input
          className="ta-input"
          value={props.name}
          aria-label={t('flow.group.name')}
          maxLength={60}
          onChange={(event) => props.onChange?.('name', event.target.value)}
        />
      </Field>
      <Field label={t('flow.group.description')} hint={t('team.description.hint')}>
        <input
          className="ta-input"
          value={props.description}
          aria-label={t('flow.group.description')}
          maxLength={200}
          onChange={(event) => props.onChange?.('description', event.target.value)}
        />
      </Field>
      <Field
        label={t('team.prompt')}
        count={t('team.prompt.count', { count: props.prompt.length, max: TEAM_PROMPT_MAX })}
      >
        <textarea
          className="ta-textarea"
          rows={4}
          value={props.prompt}
          aria-label={t('team.prompt')}
          maxLength={TEAM_PROMPT_MAX}
          onChange={(event) => props.onChange?.('prompt', event.target.value)}
        />
      </Field>
      <div className="ta-flow-group-members">
        <span className="ta-field-label">{t('flow.group.members')}</span>
        {members.length === 0 ? (
          <p className="ta-field-hint">{t('flow.group.membersEmpty')}</p>
        ) : (
          <span className="ta-flow-chips">
            {members.map((roleId) => (
              <span key={roleId} className="ta-badge" data-kind="member">
                {roleNames.get(roleId) ?? roleId}
              </span>
            ))}
          </span>
        )}
        <p className="ta-field-hint">{t('flow.group.hint')}</p>
        {props.usedByRooms > 0 && <p className="ta-field-hint">{t('groups.usedBy', { count: props.usedByRooms })}</p>}
      </div>
    </>
  );
  if (props.collapsed === true) {
    return (
      <details className="ta-flow-group" data-kind="group" data-collapsed="true">
        <summary className="ta-flow-group-title">{t('flow.group.title')}</summary>
        {body}
      </details>
    );
  }
  return (
    <section className="ta-flow-group" data-kind="group">
      <h3 className="ta-flow-group-title">{t('flow.group.title')}</h3>
      {body}
    </section>
  );
}

/** 出口行（点击 = 选中该边） */
function OutletRow(props: {
  t: Translate;
  edge: FlowEdge;
  targetTitle: string;
  onSelect?: (selection: FlowSelection) => void;
}): React.ReactElement {
  const { edge, t } = props;
  return (
    <button
      type="button"
      className="ta-flow-outlet"
      data-default={edge.isDefault === true}
      onClick={() => props.onSelect?.({ kind: 'edge', id: edge.id })}
    >
      <span className="ta-flow-outlet-key">{edge.isDefault === true ? t('flow.edge.defaultBadge') : edge.branchKey}</span>
      <span className="ta-flow-outlet-arrow" aria-hidden="true">
        →
      </span>
      <span className="ta-flow-outlet-target">{props.targetTitle}</span>
      {edge.isDefault === true && <span className="ta-badge ta-flow-badge-default">{t('flow.edge.defaultBadge')}</span>}
    </button>
  );
}

/** 节点面板（§8.10）：标题 / 类型 / 提示词 / 角色 / 出口 / 危险区 */
function NodePanel(props: {
  t: Translate;
  graph: FlowGraph;
  roles: readonly Role[];
  node: FlowNode;
  drafts: FlowInspectorDrafts;
  onSelect?: (selection: FlowSelection) => void;
  onFieldChange?: (nodeId: string, field: 'title' | 'prompt', value: string) => void;
  onFieldBlur?: (nodeId: string, field: 'title' | 'prompt') => void;
  onTypeChange?: (nodeId: string, type: FlowNodeType) => void;
  onRoleAdd?: (nodeId: string, roleId: string) => void;
  onRoleRemove?: (nodeId: string, roleId: string) => void;
  onRoleKeepSession?: (nodeId: string, roleId: string, keepSession: boolean) => void;
  onOutletAdd?: (nodeId: string, targetId: string) => void;
  onDelete?: (nodeId: string) => void;
}): React.ReactElement {
  const { t, node, graph } = props;
  const title = props.drafts.title ?? node.title;
  const prompt = props.drafts.prompt ?? node.prompt;
  const typeLabel = t(`flow.node.type.${node.type}`);
  const roleNames = new Map(props.roles.map((role) => [role.id, role.name]));
  const enabledRoles = props.roles.filter((role) => role.enabled);
  const availableRoles = enabledRoles.filter((role) => !node.roles.some((entry) => entry.roleId === role.id));
  const outlets = graph.edges.filter((edge) => edge.from === node.id);
  const inlets = graph.edges.filter((edge) => edge.to === node.id);
  const targets = graph.nodes.filter((entry) => entry.id !== node.id && entry.type !== 'start');
  const promptError = (node.type === 'agent' || node.type === 'decision') && prompt.trim() === '' ? t('flow.node.promptRequired') : null;
  return (
    <section className="ta-flow-group" data-kind="node" data-node={node.id}>
      <header className="ta-flow-group-head">
        <h3 className="ta-flow-group-title">{`${t('flow.node.panelTitle')} · ${nodeLabel(node)}`}</h3>
        <span className="ta-badge" data-kind={`node-${node.type}`}>
          {typeLabel}
        </span>
      </header>

      <Field label={t('flow.node.title')} error={title.trim() === '' ? t('flow.node.titleRequired') : null}>
        <input
          className="ta-input"
          value={title}
          aria-label={t('flow.node.title')}
          maxLength={NODE_TITLE_MAX}
          onChange={(event) => props.onFieldChange?.(node.id, 'title', event.target.value)}
          onBlur={() => props.onFieldBlur?.(node.id, 'title')}
        />
      </Field>

      <div className="ta-field">
        <span className="ta-field-label">{t('flow.node.type')}</span>
        <div className="ta-flow-inline">
          <ReadonlyLine text={typeLabel} />
          <details className="ta-flow-menu" data-kind="node-type">
            <summary className="ta-btn ta-btn-mini">{t('flow.node.changeType')}</summary>
            <ul className="ta-flow-menu-list">
              {(['agent', 'decision', 'start', 'end'] as const)
                .filter((type) => type !== node.type)
                .map((type) => (
                  <li key={type}>
                    <button type="button" className="ta-flow-menu-item" onClick={() => props.onTypeChange?.(node.id, type)}>
                      {t(`flow.node.type.${type}`)}
                    </button>
                  </li>
                ))}
            </ul>
          </details>
        </div>
      </div>

      {(node.type === 'agent' || node.type === 'decision') && (
        <Field
          label={t('flow.node.prompt')}
          hint={t('flow.node.promptHint')}
          error={promptError}
          count={t('flow.node.promptCount', { count: prompt.length, max: FLOW_PROMPT_MAX })}
        >
          <textarea
            className="ta-textarea"
            rows={4}
            value={prompt}
            aria-label={t('flow.node.prompt')}
            data-invalid={promptError !== null}
            placeholder={t('flow.node.promptPlaceholder')}
            maxLength={FLOW_PROMPT_MAX}
            onChange={(event) => props.onFieldChange?.(node.id, 'prompt', event.target.value)}
            onBlur={() => props.onFieldBlur?.(node.id, 'prompt')}
          />
        </Field>
      )}

      {node.type === 'agent' && (
        <div className="ta-field" data-kind="roles">
          <span className="ta-field-label">{t('flow.node.roles')}</span>
          {node.roles.length === 0 ? (
            <>
              <p className="ta-field-error">
                <span className="ta-field-error-summary">{t('flow.node.noRoles')}</span>
              </p>
              <p className="ta-field-hint">{t('flow.node.noRolesHint')}</p>
            </>
          ) : (
            node.roles.map((role) => (
              <div key={role.roleId} className="ta-flow-role-row">
                <span className="ta-flow-role-name">{roleNames.get(role.roleId) ?? role.roleId}</span>
                <label className="ta-flow-switch">
                  <input
                    type="checkbox"
                    checked={role.keepSession}
                    onChange={(event) => props.onRoleKeepSession?.(node.id, role.roleId, event.target.checked)}
                  />
                  <span>{t('flow.node.keepSession')}</span>
                </label>
                <button
                  type="button"
                  className="ta-btn ta-btn-mini"
                  onClick={() => props.onRoleRemove?.(node.id, role.roleId)}
                >
                  {t('flow.node.removeRole')}
                </button>
              </div>
            ))
          )}
          <p className="ta-field-hint">{t('flow.node.parallelHint')}</p>
          <details className="ta-flow-menu" data-kind="add-role">
            <summary className="ta-btn ta-btn-mini">{t('flow.node.addRole')}</summary>
            <ul className="ta-flow-menu-list">
              {availableRoles.length === 0 && <li className="ta-flow-menu-empty">{t('flow.node.addRoleEmpty')}</li>}
              {availableRoles.map((role) => (
                <li key={role.id}>
                  <button type="button" className="ta-flow-menu-item" onClick={() => props.onRoleAdd?.(node.id, role.id)}>
                    {role.name}
                  </button>
                </li>
              ))}
            </ul>
          </details>
          <p className="ta-field-hint">{t('flow.node.keepSessionHint')}</p>
        </div>
      )}

      {node.type === 'decision' && (
        <p className="ta-flow-note" data-kind="decision">
          {t('flow.node.decisionHint')}
        </p>
      )}

      {node.type === 'start' && (
        <p className="ta-field-hint" data-kind="start-readonly">
          {t('flow.node.startReadonly')}
        </p>
      )}
      {node.type === 'end' && (
        <p className="ta-field-hint" data-kind="end-readonly">
          {t('flow.node.endReadonly')}
        </p>
      )}

      {node.type !== 'end' && (
        <div className="ta-field" data-kind="outlets">
          <span className="ta-field-label">{t('flow.node.outlets')}</span>
          {outlets.length === 0 ? (
            <p className="ta-field-error">
              <span className="ta-field-error-summary">{t('flow.node.noOutlets')}</span>
            </p>
          ) : (
            outlets.map((edge) => {
              const target = graph.nodes.find((entry) => entry.id === edge.to);
              return (
                <OutletRow
                  key={edge.id}
                  t={t}
                  edge={edge}
                  targetTitle={target === undefined ? edge.to : nodeLabel(target)}
                  onSelect={props.onSelect}
                />
              );
            })
          )}
          {node.type === 'decision' ? (
            <details className="ta-flow-menu" data-kind="add-outlet">
              <summary className="ta-btn ta-btn-mini">{t('flow.node.addOutlet')}</summary>
              <ul className="ta-flow-menu-list">
                {targets.length === 0 && <li className="ta-flow-menu-empty">{t('flow.node.addOutletEmpty')}</li>}
                {targets.map((target) => {
                  const check = canConnect(graph, node.id, target.id);
                  return (
                    <li key={target.id}>
                      <button
                        type="button"
                        className="ta-flow-menu-item"
                        disabled={!check.ok}
                        title={check.ok ? '' : rejectionText(check, t)}
                        onClick={() => props.onOutletAdd?.(node.id, target.id)}
                      >
                        {nodeLabel(target)}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="ta-field-hint">{t('flow.node.addOutletHint')}</p>
            </details>
          ) : node.type === 'agent' ? (
            // 只有判断节点能加出口（v1.14.7）：Agent 节点恰 1 条默认出口，分叉请在后面加判断节点
            <p className="ta-field-hint" data-kind="single-outlet">
              {t('flow.node.singleOutletHint')}
            </p>
          ) : null}
        </div>
      )}

      {node.type === 'end' && (
        <div className="ta-field" data-kind="inlets">
          <span className="ta-field-label">{t('flow.node.inlets')}</span>
          {inlets.length === 0 ? (
            <p className="ta-field-hint">{t('flow.node.noInlets')}</p>
          ) : (
            inlets.map((edge) => {
              const source = graph.nodes.find((entry) => entry.id === edge.from);
              return (
                <OutletRow
                  key={edge.id}
                  t={t}
                  edge={edge}
                  targetTitle={source === undefined ? edge.from : nodeLabel(source)}
                  onSelect={props.onSelect}
                />
              );
            })
          )}
        </div>
      )}

      <div className="ta-flow-danger" data-kind="danger">
        <span className="ta-field-label">{t('flow.node.danger')}</span>
        <button type="button" className="ta-btn ta-btn-danger" onClick={() => props.onDelete?.(node.id)}>
          {t('flow.node.delete')}
        </button>
      </div>
    </section>
  );
}

/** 边面板（§8.11）：连接 / 分支键 / 显示文案 / 分支说明 / 默认出口 / 重连 / 删除 */
function EdgePanel(props: {
  t: Translate;
  graph: FlowGraph;
  edge: FlowEdge;
  drafts: FlowInspectorDrafts;
  onFieldChange?: (edgeId: string, field: 'branchKey' | 'label' | 'description', value: string) => void;
  onFieldBlur?: (edgeId: string, field: 'branchKey' | 'label' | 'description') => void;
  onSetDefault?: (edgeId: string) => void;
  onReconnect?: (edgeId: string) => void;
  onDelete?: (edgeId: string) => void;
}): React.ReactElement {
  const { t, graph, edge } = props;
  const fromNode = graph.nodes.find((node) => node.id === edge.from);
  const toNode = graph.nodes.find((node) => node.id === edge.to);
  const fromTitle = fromNode === undefined ? edge.from : nodeLabel(fromNode);
  const toTitle = toNode === undefined ? edge.to : nodeLabel(toNode);
  const branchKey = props.drafts.branchKey ?? edge.branchKey;
  const label = props.drafts.label ?? edge.label ?? '';
  const description = props.drafts.description ?? edge.description ?? '';
  const outlets = graph.edges.filter((entry) => entry.from === edge.from);
  const needsDescription = edge.isDefault !== true && outlets.length > 1;
  const keyIssue = branchKeyIssue(graph, edge.id, branchKey);
  const keyIssueText = keyIssue === null ? null : branchKeyIssueText(keyIssue, t);
  const descriptionIssue =
    needsDescription && description.trim() === ''
      ? t('flow.edge.descriptionRequired')
      : description.length > FLOW_BRANCH_DESC_MAX
        ? t('flow.edge.descriptionTooLong', { count: description.length, max: FLOW_BRANCH_DESC_MAX })
        : null;
  const currentDefault = outlets.find((entry) => entry.isDefault === true && entry.id !== edge.id);
  const defaultTarget = currentDefault === undefined ? undefined : graph.nodes.find((node) => node.id === currentDefault.to);
  return (
    <section className="ta-flow-group" data-kind="edge" data-edge={edge.id}>
      <header className="ta-flow-group-head">
        <h3 className="ta-flow-group-title">{`${t('flow.edge.panelTitle')} · ${fromTitle} → ${toTitle}`}</h3>
        <span className="ta-badge" data-kind="edge">
          {edge.isDefault === true ? t('flow.edge.defaultBadge') : edge.branchKey}
        </span>
      </header>

      <div className="ta-field">
        <span className="ta-field-label">{t('flow.edge.connection')}</span>
        <ReadonlyLine text={`${fromTitle} → ${toTitle}`} />
      </div>

      <Field
        label={t('flow.edge.branchKey')}
        hint={
          edge.isDefault === true
            ? t('flow.edge.defaultFixed')
            : t('flow.edge.branchKeyHint', { key: branchKey.trim() === '' ? DEFAULT_BRANCH_KEY : branchKey.trim() })
        }
        error={keyIssueText}
      >
        <input
          className="ta-input ta-flow-mono"
          value={branchKey}
          aria-label={t('flow.edge.branchKey')}
          data-invalid={keyIssue !== null}
          readOnly={edge.isDefault === true}
          maxLength={24}
          onChange={(event) => props.onFieldChange?.(edge.id, 'branchKey', event.target.value)}
          onBlur={() => props.onFieldBlur?.(edge.id, 'branchKey')}
        />
      </Field>

      <Field label={t('flow.edge.label')} hint={t('flow.edge.labelHint')}>
        <input
          className="ta-input"
          value={label}
          aria-label={t('flow.edge.label')}
          placeholder={t('flow.edge.labelPlaceholder')}
          maxLength={EDGE_LABEL_MAX}
          onChange={(event) => props.onFieldChange?.(edge.id, 'label', event.target.value)}
          onBlur={() => props.onFieldBlur?.(edge.id, 'label')}
        />
      </Field>

      <Field label={t('flow.edge.description')} hint={t('flow.edge.descriptionHint')} error={descriptionIssue}>
        <textarea
          className="ta-textarea"
          rows={3}
          value={description}
          aria-label={t('flow.edge.description')}
          data-invalid={descriptionIssue !== null}
          placeholder={t('flow.edge.descriptionPlaceholder')}
          maxLength={FLOW_BRANCH_DESC_MAX}
          onChange={(event) => props.onFieldChange?.(edge.id, 'description', event.target.value)}
          onBlur={() => props.onFieldBlur?.(edge.id, 'description')}
        />
      </Field>

      <div className="ta-field" data-kind="edge-default">
        <span className="ta-field-label">{t('flow.edge.default')}</span>
        <label className="ta-flow-radio">
          <input
            type="radio"
            name="ta-flow-edge-default"
            checked={edge.isDefault === true}
            onChange={() => props.onSetDefault?.(edge.id)}
          />
          <span>{t('flow.edge.default')}</span>
        </label>
        {currentDefault !== undefined ? (
          <p className="ta-field-hint">
            {t('flow.edge.defaultOwned', {
              label: currentDefault.label?.trim() || currentDefault.branchKey,
              target: defaultTarget === undefined ? currentDefault.to : nodeLabel(defaultTarget),
            })}
          </p>
        ) : edge.isDefault !== true ? (
          <p className="ta-field-error">
            <span className="ta-field-error-summary">{t('flow.edge.defaultNone')}</span>
          </p>
        ) : null}
        <p className="ta-field-hint">{t('flow.edge.uniqueHint')}</p>
      </div>

      <div className="ta-flow-inline">
        <button type="button" className="ta-btn" onClick={() => props.onReconnect?.(edge.id)}>
          {t('flow.edge.reconnect')}
        </button>
        <button type="button" className="ta-btn ta-btn-danger" onClick={() => props.onDelete?.(edge.id)}>
          {t('flow.edge.delete')}
        </button>
      </div>
    </section>
  );
}

/**
 * 属性面板（§8.10–§8.13）：多选 → 节点 → 边 → 组信息，四态互斥；
 * 选中对象时把「组信息」折到下方（`<details>`，默认收起）。
 */
export function FlowInspectorView(props: FlowInspectorViewProps): React.ReactElement {
  const { t, graph, selection, multi } = props;
  const drafts = props.drafts ?? {};
  const selectedNode =
    selection !== null && selection.kind === 'node' ? graph.nodes.find((node) => node.id === selection.id) : undefined;
  const selectedEdge =
    selection !== null && selection.kind === 'edge' ? graph.edges.find((edge) => edge.id === selection.id) : undefined;
  const group = (
    <GroupPanel
      t={t}
      graph={graph}
      roles={props.roles}
      name={props.name}
      description={props.description}
      prompt={props.prompt}
      usedByRooms={props.usedByRooms ?? 0}
      collapsed={selection !== null && multi.length <= 1}
      onChange={props.onGroupChange}
    />
  );

  let body: React.ReactElement;
  let showGroup = true;
  if (multi.length > 1) {
    body = (
      <section className="ta-flow-group" data-kind="multi">
        <h3 className="ta-flow-group-title">{t('flow.node.selectedMulti', { count: multi.length })}</h3>
        <p className="ta-field-hint">{t('flow.node.multiHint')}</p>
        <button type="button" className="ta-btn ta-btn-danger" onClick={() => props.onMultiDelete?.()}>
          {t('flow.node.deleteMulti')}
        </button>
      </section>
    );
    showGroup = false;
  } else if (selectedNode !== undefined) {
    body = (
      <NodePanel
        t={t}
        graph={graph}
        roles={props.roles}
        node={selectedNode}
        drafts={drafts}
        onSelect={props.onSelect}
        onFieldChange={props.onNodeFieldChange}
        onFieldBlur={props.onNodeFieldBlur}
        onTypeChange={props.onNodeTypeChange}
        onRoleAdd={props.onNodeRoleAdd}
        onRoleRemove={props.onNodeRoleRemove}
        onRoleKeepSession={props.onNodeRoleKeepSession}
        onOutletAdd={props.onNodeOutletAdd}
        onDelete={props.onNodeDelete}
      />
    );
  } else if (selectedEdge !== undefined) {
    body = (
      <EdgePanel
        t={t}
        graph={graph}
        edge={selectedEdge}
        drafts={drafts}
        onFieldChange={props.onEdgeFieldChange}
        onFieldBlur={props.onEdgeFieldBlur}
        onSetDefault={props.onEdgeSetDefault}
        onReconnect={props.onEdgeReconnect}
        onDelete={props.onEdgeDelete}
      />
    );
  } else {
    body = group;
    showGroup = false;
  }

  return (
    <aside className="ta-flow-inspector" data-compact={props.compact === true} aria-label={t('flow.inspector.label')}>
      {body}
      {showGroup && group}
    </aside>
  );
}
