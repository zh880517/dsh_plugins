// 流程任务组编辑器（v1.14 / M28）——**M28-4 只交付可用的最小壳**：
// 整页替换配置页的 `.ta-layout`（保留页头、隐藏左导航），工具条「← 返回」+ 名称 + 状态字，
// body 一句「流程编辑器（M28-5）」占位。返回走脏检查确认（复用 `form.discard.*` 文案）。
//
// 本文件是 M28-5 的挂载点：props 形状按 flow-dev-plan §8.1 固定
// （`{ t, roles, team?, mode: 'create'|'edit', api, onClose, onSaved }`），M28-5 在同一个
// 组件里补画布/节点/边/校验/自动布局/撤销与保存，**不改调用方签名**。
// 画布、节点、连线、校验、布局、撤销栈一律不在本里程碑实现——这里只有外壳。
import * as React from 'react';

import type { FlowGraph, Role, Team } from '../db.js';
import type { Translate } from './i18n.js';
import type { ApiResult } from './logic.js';
import { ConfirmDialog } from './widgets.js';

/**
 * flow 组的提交草稿（M28-5 接保存用）：与 Host `POST/PUT /teamagents/teams` 的输入契约一致
 * （v1.14 / M28-3）——`kind:'flow'` + 完整图；名册由节点角色推导，**不带 roleIds**。
 * 回执恒带 graph（`{ team: {...graph} }`），M28-5 用它覆盖本地图状态。
 */
export interface FlowTeamDraft {
  name: string;
  description: string;
  prompt: string;
  kind: 'flow';
  graph: FlowGraph;
}

/**
 * 流程编辑器的写入口（§8.1 的 `api`）：只做 POST/PUT `/teams` 的搬运，错误原样带回
 * （展示层用 `classifyTaError` 分类）。M28-4 不调用它——挂在这里是为 M28-5 的「保存」预留接线。
 */
export interface FlowEditorApi {
  createFlowTeam(draft: FlowTeamDraft): Promise<ApiResult>;
  updateFlowTeam(id: string, draft: FlowTeamDraft): Promise<ApiResult>;
}

/** 编辑器入参（§8.1 原样）：`team` 缺省 = 新建；`mode` 决定文案与保存动作（create → POST） */
export interface FlowEditorProps {
  t: Translate;
  /** 角色库（M28-5 的节点角色下拉只列启用角色；本里程碑只挂在 props 上） */
  roles: Role[];
  /** 编辑中的 flow 组（新建态缺省）。坏图组的 `graph` 为 null，由 config-page 用 banner 说明 */
  team?: Team;
  mode: 'create' | 'edit';
  api: FlowEditorApi;
  /** 关闭编辑器（调用方回到分组列表；脏检查在编辑器内先做） */
  onClose: () => void;
  /** 保存成功（M28-5 接：留驻编辑器 + toast，列表静默刷新） */
  onSaved: () => void;
}

/**
 * 流程编辑器外壳（M28-4）：
 * - 工具条：`← 返回` + 名称输入 + 状态字「就绪」+ 「保存」（恒禁用，M28-5 接）；
 * - body：一句占位文案（M28-5 换成画布 / 左栏 / 右面板）；
 * - 返回：名称有未保存改动 → `ConfirmDialog`（`form.discard.*`），否则直接 `onClose`。
 *
 * 名称输入是脏检查的**唯一来源**（M28-5 把图/描述/约定也纳入同一判定：`applyGraph` 后置脏）。
 */
export function FlowEditor(props: FlowEditorProps): React.ReactElement {
  const { t, team } = props;
  /** 组名（新建 = 空串）；M28-5 的组信息面板与工具条共用同一份状态 */
  const [name, setName] = React.useState(team?.name ?? '');
  /** 等确认的关闭（有未保存改动时） */
  const [pendingClose, setPendingClose] = React.useState(false);
  const initialName = team?.name ?? '';
  // 脏判定：名称（去首尾空白比较，与提交口径一致）与初值不同即算改动。
  // M28-5 追加图/描述/约定时只扩这一处，返回路径无需再改。
  const dirty = name.trim() !== initialName.trim();

  /** 返回：脏则先确认（复用既有 discard 文案），不脏直接回列表 */
  const requestClose = (): void => {
    if (dirty) {
      setPendingClose(true);
      return;
    }
    props.onClose();
  };

  return (
    <div className="ta-flow-editor" data-mode={props.mode}>
      <div className="ta-flow-toolbar">
        <button type="button" className="ta-btn" onClick={requestClose}>
          {t('flow.editor.back')}
        </button>
        <input
          className="ta-input ta-flow-name"
          value={name}
          placeholder={t('flow.editor.namePlaceholder')}
          aria-label={t('flow.editor.name')}
          onChange={(event) => setName(event.target.value)}
        />
        <span className="ta-flow-status" role="status">
          {t('flow.editor.ready')}
        </span>
        {/* 保存：M28-5 接保存逻辑（校验 issue banner + 回执处理）。本里程碑恒禁用——
            §7.4「编辑器装载失败 → 保存禁用」在这里天然成立，函数形状也先钉住，避免 M28-5 改工具条结构。 */}
        <button type="button" className="ta-btn ta-btn-primary" disabled>
          {t('flow.editor.save')}
        </button>
      </div>
      <div className="ta-flow-body">
        <p className="ta-flow-empty">{t('flow.editor.placeholder')}</p>
      </div>
      {pendingClose && (
        <ConfirmDialog
          title={t('form.discard.title')}
          body={t('form.discard.body')}
          confirmLabel={t('form.discard.confirm')}
          cancelLabel={t('form.discard.cancel')}
          onConfirm={() => {
            setPendingClose(false);
            props.onClose();
          }}
          onCancel={() => setPendingClose(false)}
        />
      )}
    </div>
  );
}

/**
 * 编辑器装载骨架（§7.1 / §7.4）：`GET /teams/:id` 在飞时整页占位（工具条条 + 画布块），
 * 避免先闪一个空画布再被真实图替换。
 */
export function FlowEditorSkeleton({ t }: { t: Translate }): React.ReactElement {
  return (
    <div className="ta-flow-skeleton" role="status" aria-busy="true" aria-label={t('flow.editor.loading')}>
      <div className="ta-flow-skeleton-bar" />
      <div className="ta-flow-skeleton-body" />
    </div>
  );
}
