// TeamAgents 主面板（main 槽位，root 作用域、无会话）：页面壳 = 状态探测（GET /state，
// available=false → 诊断空态）+ 左侧两视图导航（角色 / 分组）+ 数据装载与变更入口。
// 数据只经 REST（taJson）；列表由 Host 排序（roles 按 sort 升序、teams 按 created_at 升序）。
//
// v1.14 / M28-4（flow-dev-plan §7.1）：
// - 视图 'teams' 改名 'groups'（分组视图内部再分普通/流程两区块，见 groups-view.tsx）；
// - `viewDirty` 两个视图各自脏；编辑器打开时**整页替换** `.ta-layout`（保留页头、隐藏左导航）；
// - 打开流程编辑器：`GET /teams/:id` → loading 骨架 → 就绪；失败 → 顶部 ErrorBanner + 空画布
//   （创建态没有内容，编辑态失败则画布保持空，不把列表/表单内容写进去）；
// - 返回：编辑器自己管未保存修改的确认（FlowEditor 内 `ConfirmDialog`），这里只负责关掉整页。
import * as React from 'react';

import type { FlowGraph, Role, Team } from '../db.js';
import { Styles } from '../styles.js';
import type { Translate } from './i18n.js';
import {
  classifyTaError,
  duplicateTeamVia,
  isLatestLoad,
  type ApiResult,
  type ConfigApi,
  type DeleteRoleResult,
  type ModelCatalogEntry,
  type RoleDraft,
} from './logic.js';
import { taJson } from './ta-fetch.js';
import { FlowEditor, FlowEditorSkeleton, type FlowEditorApi, type FlowSaveApiResult, type FlowTeamDraft } from './flow-editor.js';
import { GroupsSkeleton, GroupsView, isFlowGraphBroken, teamSectionOf, type TeamListRow } from './groups-view.js';
import { PATH_TOAST_CLEAR_MS, copyTextToClipboard, resolveClipboard } from './clipboard.js';
import type { ConfigSessionApi, ConfigSnapshot } from './config-session.js';
import { RolesView } from './roles-view.js';
import { ConfirmDialog, ErrorBanner, LoadingState } from './widgets.js';

/** GET /teamagents/state 的响应体（REST 契约） */
interface StatePayload {
  available: boolean;
  counts: { roles: number; teams: number };
  db: { version: number | null };
  reason: string | null;
}

/** 页面相位：首载中 / 就绪 / 库不可用（诊断空态）/ 装载失败（网络等） */
export type PagePhase = 'loading' | 'ready' | 'unavailable' | 'failed';

/** 配置页的两个视图：角色 / 分组（分组内部再分两个区块，视图层不再有第三种「流程」视图） */
export type View = 'roles' | 'groups';

/**
 * 流程编辑器的打开目标（§7.1 原样）：`null` = 列表态；`create` = 新建（不发请求，直接进空图
 * 编辑器）；`edit` = 编辑既有 flow 组（`GET /teams/:id` 装图）。
 */
export type EditorState = { mode: 'create' } | { mode: 'edit'; teamId: string } | null;

/** 非 null 的打开目标（打开动作的入参；state 本身允许 null = 列表态） */
type EditorTarget = Exclude<EditorState, null>;

/** 编辑器相位：装载中 / 就绪 / 装载失败（顶部 banner + 空画布） */
type EditorPhase = 'loading' | 'ready' | 'failed';

/**
 * `GET /teamagents/teams/:id` 的行（§6.3）：列表行 + 可选 `graph`。
 * flow 组的图可解析时带 `graph`；坏图组只有 `graphError`（`storedKind:'flow'`、`kind` 降级成 plain）。
 */
export type TeamDetailRow = TeamListRow & { graph?: FlowGraph | null };

/**
 * 诊断空态（available=false）：Host 给的 reason 原样展示 + 重试。
 * 独立导出便于渲染回归测试（不依赖 fetch 装载流程）。
 */
export function UnavailablePanel(props: { t: Translate; reason: string | null; onRetry: () => void }): React.ReactElement {
  const { t } = props;
  return (
    <div className="ta-state" data-kind="unavailable">
      <p className="ta-state-title">{t('page.unavailable.title')}</p>
      <p className="ta-state-hint">{t('page.unavailable.hint')}</p>
      {props.reason !== null && props.reason !== '' && (
        <p className="ta-state-reason">{t('page.unavailable.reason', { reason: props.reason })}</p>
      )}
      <button type="button" className="ta-btn ta-btn-primary" onClick={props.onRetry}>
        {t('page.retry')}
      </button>
    </div>
  );
}

/** 详情行 → Team（编辑器 props 要 Team 形状；坏图组没有 graph，按 null 传） */
function teamOfDetail(row: TeamDetailRow): Team {
  return { ...row, graph: row.graph ?? null };
}

/**
 * TeamAgents 配置页根组件。
 * @param props - `t` 由 main 槽位按 `locale: NS` 下发（translateOf 包过兜底）；
 *   `sessionApi` 由 client 注入（新建配置会话；省略 = 不渲染该按钮，测试/旧宿主安全）。
 */
export function TeamAgentsConfigPage(props: { t: Translate; sessionApi?: ConfigSessionApi }): React.ReactElement {
  const { t, sessionApi } = props;
  const [phase, setPhase] = React.useState<PagePhase>('loading');
  const [stateInfo, setStateInfo] = React.useState<StatePayload | null>(null);
  const [roles, setRoles] = React.useState<Role[]>([]);
  const [teams, setTeams] = React.useState<TeamListRow[]>([]);
  const [models, setModels] = React.useState<ModelCatalogEntry[]>([]);
  const [view, setView] = React.useState<View>('roles');
  const [loadError, setLoadError] = React.useState<unknown>(null);
  /** 手动刷新的 in-flight 标记（M5-2 P2 #7：ready 态连点「刷新」不再交错两批 allSettled） */
  const [refreshing, setRefreshing] = React.useState(false);
  const refreshInFlight = React.useRef(false);
  /** 装载轮次序号：只有最新一轮的响应允许落地（过期批次丢弃，防混批） */
  const loadSeq = React.useRef(0);
  /** 两个视图各自的「有未保存表单」状态（切视图会卸载视图 → 表单静默消失） */
  const [viewDirty, setViewDirty] = React.useState<{ roles: boolean; groups: boolean }>({ roles: false, groups: false });
  /** 等确认的视图切换目标（null = 没有待确认） */
  const [pendingView, setPendingView] = React.useState<View | null>(null);
  /** 整页流程编辑器（null = 列表态；非 null 时 `.ta-layout` 被编辑器整页替换，页头保留） */
  const [editor, setEditor] = React.useState<EditorState>(null);
  const [editorPhase, setEditorPhase] = React.useState<EditorPhase>('ready');
  const [editorTeam, setEditorTeam] = React.useState<TeamDetailRow | null>(null);
  const [editorError, setEditorError] = React.useState<unknown>(null);
  /** 等确认的「打开编辑器」（普通组表单有未保存修改时先确认，卸载会丢表单） */
  const [pendingEditor, setPendingEditor] = React.useState<EditorState>(null);
  /** 「新建配置会话」的兜底提示（当前 DSH 不支持直接开新会话时复制提示词的结果） */
  const [sessionNotice, setSessionNotice] = React.useState<'copied' | 'failed' | null>(null);
  /** 编辑器装载轮次：关闭/换目标后，在飞的 GET 响应作废 */
  const editorSeq = React.useRef(0);
  const onRolesDirty = React.useCallback((dirty: boolean) => {
    setViewDirty((current) => (current.roles === dirty ? current : { ...current, roles: dirty }));
  }, []);
  const onGroupsDirty = React.useCallback((dirty: boolean) => {
    setViewDirty((current) => (current.groups === dirty ? current : { ...current, groups: dirty }));
  }, []);

  /**
   * 装载：四路并发（allSettled，一路失败不拖垮其余的诊断）。
   * state 不可用 → unavailable；state 或 roles/teams 失败 → failed；models 失败按空目录降级。
   * @param initial - true = 首载（显示 loading 相位）；false = 刷新（保留现有数据，静默换新）
   */
  const load = React.useCallback(async (initial: boolean): Promise<void> => {
    const seq = ++loadSeq.current;
    if (initial) setPhase('loading');
    const [stateRes, rolesRes, teamsRes, modelsRes] = await Promise.allSettled([
      taJson<StatePayload>('/state'),
      taJson<{ roles: Role[] }>('/roles'),
      taJson<{ teams: TeamListRow[] }>('/teams'),
      taJson<{ models: ModelCatalogEntry[] }>('/models'),
    ]);
    // M5-2 #7：期间又发起了新一轮装载 → 本批 allSettled 已过期，丢弃（否则会把新数据盖回旧值）
    if (!isLatestLoad(seq, loadSeq.current)) return;
    if (stateRes.status === 'rejected') {
      setLoadError(stateRes.reason);
      setPhase('failed');
      return;
    }
    const state = stateRes.value;
    setStateInfo(state);
    if (!state.available) {
      // 库打不开：其余请求必然 503，直接进诊断空态（重试 = 重新探测）
      setPhase('unavailable');
      return;
    }
    if (rolesRes.status === 'rejected') {
      setLoadError(rolesRes.reason);
      setPhase('failed');
      return;
    }
    if (teamsRes.status === 'rejected') {
      setLoadError(teamsRes.reason);
      setPhase('failed');
      return;
    }
    // models 失败 = 目录不可得：按空目录降级（表单转自由文本），不当错误
    setModels(modelsRes.status === 'fulfilled' ? (modelsRes.value.models ?? []) : []);
    setRoles(rolesRes.value.roles ?? []);
    setTeams(teamsRes.value.teams ?? []);
    setLoadError(null);
    setPhase('ready');
  }, []);

  React.useEffect(() => {
    void load(true);
  }, [load]);

  /** 手动刷新（工具栏按钮）：in-flight 标记 + 连点守卫（M5-2 #7） */
  const refresh = React.useCallback(async (): Promise<void> => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    setRefreshing(true);
    try {
      await load(false);
    } finally {
      refreshInFlight.current = false;
      setRefreshing(false);
    }
  }, [load]);

  /** 兜底提示 3 秒后自动消失（与复制路径同一节奏） */
  React.useEffect(() => {
    if (sessionNotice === null) return;
    const timer = setTimeout(() => setSessionNotice(null), PATH_TOAST_CLEAR_MS);
    return () => clearTimeout(timer);
  }, [sessionNotice]);

  /**
   * 「新建配置会话」（§39）：在创造模式开一个空白会话并预填提示词。
   * 旧宿主没有 `uiWorkspace.startSession` 时退化成复制提示词，并给出提示。
   */
  const startConfigSession = React.useCallback((): void => {
    if (sessionApi === undefined) return;
    const snapshot: ConfigSnapshot = {
      roleCount: roles.length,
      teamCount: teams.length,
      flows: teams
        .filter((team) => teamSectionOf(team) === 'flow')
        .map((team) => ({ name: team.name, nodeCount: team.nodeCount ?? 0 })),
    };
    if (sessionApi.start(snapshot) === 'started') return;
    void (async () => {
      const outcome = await copyTextToClipboard(sessionApi.prompt(snapshot), resolveClipboard());
      setSessionNotice(outcome === 'copied' ? 'copied' : 'failed');
    })();
  }, [sessionApi, roles.length, teams]);

  /** 真正切视图：重置两侧脏标记（旧视图即将卸载，表单随组件销毁） */
  const switchView = (next: View): void => {
    setViewDirty({ roles: false, groups: false });
    setView(next);
  };

  /** 导航点击：当前视图有未保存表单时先确认（与 P1-7 同主题） */
  const requestView = (next: View): void => {
    if (next === view) return;
    if (viewDirty[view]) {
      setPendingView(next);
      return;
    }
    switchView(next);
  };

  /**
   * 真正打开编辑器：先切到整页（置 `editor`），编辑态再 `GET /teams/:id` 装图。
   * - 创建态：**不发请求**，直接进空图编辑器（§7.1）；
   * - 装载中：`FlowEditorSkeleton`（§7.4）；
   * - 失败：顶部 ErrorBanner + 空画布（不把列表内容写进编辑器）。
   */
  const openEditorNow = React.useCallback(async (target: EditorTarget): Promise<void> => {
    const seq = ++editorSeq.current;
    // 分组视图随整页替换卸载 → 普通组表单的脏标记作废（开编辑器前已确认过丢弃）
    setViewDirty({ roles: false, groups: false });
    setEditor(target);
    setEditorTeam(null);
    setEditorError(null);
    if (target.mode === 'create') {
      setEditorPhase('ready');
      return;
    }
    setEditorPhase('loading');
    try {
      const response = await taJson<{ team: TeamDetailRow }>(`/teams/${encodeURIComponent(target.teamId)}`);
      if (seq !== editorSeq.current) return;
      setEditorTeam(response.team ?? null);
      setEditorPhase('ready');
    } catch (error) {
      if (seq !== editorSeq.current) return;
      setEditorError(error);
      setEditorPhase('failed');
    }
  }, []);

  /** 打开编辑器的入口：普通组表单有未保存修改时先确认（整页替换会卸载它） */
  const requestOpenEditor = (target: EditorTarget): void => {
    if (viewDirty.groups) {
      setPendingEditor(target);
      return;
    }
    void openEditorNow(target);
  };

  /** 关闭编辑器：回分组列表（编辑器内的未保存修改确认已由 FlowEditor 自己做） */
  const closeEditor = React.useCallback((): void => {
    editorSeq.current += 1; // 作废在飞的装载
    setEditor(null);
    setEditorTeam(null);
    setEditorError(null);
    setEditorPhase('ready');
    setViewDirty({ roles: false, groups: false });
  }, []);

  /** 变更入口：成功后静默刷新列表；失败原样带回错误（视图层分类成三段式/兜底文案） */
  const api = React.useMemo<ConfigApi>(() => {
    const mutate = async (suffix: string, method: string, body?: unknown): Promise<ApiResult> => {
      try {
        await taJson(suffix, { method, ...(body === undefined ? {} : { body }) });
      } catch (error) {
        return { ok: false, error };
      }
      await load(false);
      return { ok: true };
    };
    return {
      createRole: (draft) => mutate('/roles', 'POST', draft),
      updateRole: (id, draft) => mutate(`/roles/${encodeURIComponent(id)}`, 'PUT', draft),
      deleteRole: async (id): Promise<DeleteRoleResult> => {
        try {
          const response = await taJson<{ ok: boolean; removedFromTeams: string[] }>(
            `/roles/${encodeURIComponent(id)}`,
            { method: 'DELETE' },
          );
          const removed = Array.isArray(response?.removedFromTeams) ? response.removedFromTeams.length : 0;
          await load(false);
          return { ok: true, removedFromTeams: removed };
        } catch (error) {
          return { ok: false, error };
        }
      },
      createTeam: (draft) => mutate('/teams', 'POST', draft),
      updateTeam: (id, draft) => mutate(`/teams/${encodeURIComponent(id)}`, 'PUT', draft),
      deleteTeam: (id) => mutate(`/teams/${encodeURIComponent(id)}`, 'DELETE'),
      // M28-4（§7.2 / §2.4）：flow 卡片的「复制」= Host 立即深拷贝（图 + 节点/边 id 重生 + 名册推导）。
      // 请求分派在 logic.duplicateTeamVia（URL/body 可直测）；这里只补 taJson 与列表静默刷新。
      duplicateTeam: async (sourceId) => {
        const result = await duplicateTeamVia(
          (suffix, body) => taJson<{ team: Team }>(suffix, { method: 'POST', body }),
          sourceId,
        );
        if (result.ok) await load(false);
        return result;
      },
    };
  }, [load]);

  /**
   * 流程编辑器的写入口（§8.1 的 `api`）：`POST/PUT /teams` 带 `kind:'flow'` + graph。
   * P1-1：create 的回执必须把 `team.id` 带回来，编辑器保存成功后切到 PUT 同一 id
   * （否则「新建 → 保存 → 再保存」会 POST 出第二条同名流程组）。
   */
  const flowApi = React.useMemo<FlowEditorApi>(() => {
    const createFlowTeam = async (draft: FlowTeamDraft): Promise<FlowSaveApiResult> => {
      try {
        const response = await taJson<{ team?: { id?: unknown } }>('/teams', { method: 'POST', body: draft });
        await load(false);
        const id = response?.team?.id;
        return { ok: true, teamId: typeof id === 'string' && id !== '' ? id : null };
      } catch (error) {
        return { ok: false, error };
      }
    };
    const updateFlowTeam = async (id: string, draft: FlowTeamDraft): Promise<FlowSaveApiResult> => {
      try {
        await taJson(`/teams/${encodeURIComponent(id)}`, { method: 'PUT', body: draft });
        await load(false);
        return { ok: true, teamId: id };
      } catch (error) {
        return { ok: false, error };
      }
    };
    return { createFlowTeam, updateFlowTeam };
  }, [load]);

  /** 编辑器的图坏了（detail 只有 graphError）：空画布 + 顶部红色 banner（§7.4） */
  const editorGraphError =
    editorTeam !== null && isFlowGraphBroken(editorTeam) && typeof editorTeam.graphError === 'string'
      ? editorTeam.graphError
      : null;

  const inEditor = editor !== null;

  return (
    <div className="ta-page">
      <Styles />
      <header className="ta-header">
        <div className="ta-header-main">
          <h2 className="ta-title">{t('page.title')}</h2>
          <p className="ta-subtitle">{t('page.subtitle')}</p>
        </div>
        <div className="ta-header-side">
          {sessionApi !== undefined && !inEditor && (
            <button
              type="button"
              className="ta-btn"
              onClick={startConfigSession}
              disabled={phase !== 'ready'}
              title={t('page.newSessionHint')}
            >
              {t('page.newSession')}
            </button>
          )}
          {sessionNotice !== null && (
            <span className="ta-stat" role="status">
              {t(sessionNotice === 'copied' ? 'page.newSessionCopied' : 'page.newSessionCopyFailed')}
            </span>
          )}
          {phase === 'ready' && stateInfo !== null && !inEditor && (
            <span className="ta-stat">
              {/* P2：配置页 header 不暴露 schema 版本（开发者信息；诊断空态里的 reason 仍保留） */}
              {t('page.statLine', { roles: stateInfo.counts.roles, teams: stateInfo.counts.teams })}
            </span>
          )}
          <button
            type="button"
            className="ta-btn"
            onClick={() => void refresh()}
            disabled={phase === 'loading' || refreshing || inEditor}
            aria-busy={refreshing}
          >
            {refreshing ? t('page.refreshing') : t('page.refresh')}
          </button>
        </div>
      </header>

      {inEditor ? (
        // §7.1：编辑器整页替换 `.ta-layout`（页头保留、左侧导航隐藏）
        <div className="ta-editor-page">
          {editorError !== null && <ErrorBanner view={classifyTaError(editorError)} t={t} />}
          {editorGraphError !== null && (
            <div className="ta-error" role="alert">
              <p className="ta-error-summary">{t('groups.flow.broken')}</p>
              <p className="ta-error-detail">{`${editorGraphError}\n${t('flow.editor.graphBrokenHint')}`}</p>
            </div>
          )}
          {editorPhase === 'loading' ? (
            <FlowEditorSkeleton t={t} />
          ) : (
            <FlowEditor
              t={t}
              roles={roles}
              team={editorTeam === null ? undefined : teamOfDetail(editorTeam)}
              mode={editor.mode}
              api={flowApi}
              onClose={closeEditor}
              onSaved={() => void load(false)}
              // M28-5：库里的原始模式优先（坏图组保存仍必须是 flow）；graphError 非空 → 保存禁用
              storedKind={editorTeam?.storedKind ?? editorTeam?.kind}
              graphError={editorGraphError}
              usedByRooms={editorTeam?.usedByRooms ?? 0}
            />
          )}
        </div>
      ) : (
        <>
          {phase === 'failed' && (
            <div className="ta-phase-error">
              <ErrorBanner view={classifyTaError(loadError)} t={t} />
              <button type="button" className="ta-btn ta-btn-primary" onClick={() => void load(true)}>
                {t('page.retry')}
              </button>
            </div>
          )}

          {phase === 'unavailable' && <UnavailablePanel t={t} reason={stateInfo?.reason ?? null} onRetry={() => void load(true)} />}

          {(phase === 'loading' || phase === 'ready') && (
            <div className="ta-layout">
              <nav className="ta-sidenav" aria-label={t('page.title')}>
                <button
                  type="button"
                  className="ta-nav-item"
                  data-active={view === 'roles'}
                  onClick={() => requestView('roles')}
                >
                  <span className="ta-nav-label">{t('nav.roles')}</span>
                  <span className="ta-nav-count">{roles.length}</span>
                </button>
                <button
                  type="button"
                  className="ta-nav-item"
                  data-active={view === 'groups'}
                  onClick={() => requestView('groups')}
                >
                  <span className="ta-nav-label">{t('nav.groups')}</span>
                  <span className="ta-nav-count">{teams.length}</span>
                </button>
              </nav>
              <section className="ta-content">
                {/* §7.4：列表加载 = 分组视图的 2 行骨架（角色视图仍是页面级 loading 文案） */}
                {phase === 'loading' ? (
                  view === 'roles' ? (
                    <LoadingState text={t('page.loading')} />
                  ) : (
                    <GroupsSkeleton t={t} />
                  )
                ) : view === 'roles' ? (
                  <RolesView t={t} roles={roles} models={models} api={api} onDirtyChange={onRolesDirty} />
                ) : (
                  <GroupsView
                    t={t}
                    roles={roles}
                    teams={teams}
                    api={api}
                    onDirtyChange={onGroupsDirty}
                    onOpenFlowEditor={requestOpenEditor}
                  />
                )}
              </section>
            </div>
          )}
        </>
      )}

      {/* 切视图会卸载当前视图 → 有未保存表单时先确认（与 P1-7 同一主题） */}
      {pendingView !== null && (
        <ConfirmDialog
          title={t('form.discard.title')}
          body={t('form.discard.body')}
          confirmLabel={t('form.discard.confirm')}
          cancelLabel={t('form.discard.cancel')}
          onConfirm={() => {
            const next = pendingView;
            setPendingView(null);
            switchView(next);
          }}
          onCancel={() => setPendingView(null)}
        />
      )}

      {/* 打开整页编辑器会卸载分组视图（内联表单随之销毁）→ 同样先确认 */}
      {pendingEditor !== null && (
        <ConfirmDialog
          title={t('form.discard.title')}
          body={t('form.discard.body')}
          confirmLabel={t('form.discard.confirm')}
          cancelLabel={t('form.discard.cancel')}
          onConfirm={() => {
            const next = pendingEditor;
            setPendingEditor(null);
            void openEditorNow(next);
          }}
          onCancel={() => setPendingEditor(null)}
        />
      )}
    </div>
  );
}
