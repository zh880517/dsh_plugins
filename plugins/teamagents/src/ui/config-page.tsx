// TeamAgents 主面板（main 槽位，root 作用域、无会话）：页面壳 = 状态探测（GET /state，
// available=false → 诊断空态）+ 左侧两视图导航（角色 / 预分组）+ 数据装载与变更入口。
// 数据只经 REST（taJson）；列表由 Host 排序（roles 按 sort 升序、teams 按 created_at 升序）。
import * as React from 'react';

import type { Role, Team } from '../db.js';
import { Styles } from '../styles.js';
import type { Translate } from './i18n.js';
import {
  classifyTaError,
  isLatestLoad,
  type ApiResult,
  type ConfigApi,
  type DeleteRoleResult,
  type ModelCatalogEntry,
  type RoleDraft,
  type TeamDraft,
} from './logic.js';
import { taJson } from './ta-fetch.js';
import { RolesView } from './roles-view.js';
import { TeamsView } from './teams-view.js';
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

/**
 * TeamAgents 配置页根组件。
 * @param props - `t` 由 main 槽位按 `locale: NS` 下发（translateOf 包过兜底）。
 */
export function TeamAgentsConfigPage(props: { t: Translate }): React.ReactElement {
  const { t } = props;
  const [phase, setPhase] = React.useState<PagePhase>('loading');
  const [stateInfo, setStateInfo] = React.useState<StatePayload | null>(null);
  const [roles, setRoles] = React.useState<Role[]>([]);
  const [teams, setTeams] = React.useState<Team[]>([]);
  const [models, setModels] = React.useState<ModelCatalogEntry[]>([]);
  const [view, setView] = React.useState<'roles' | 'teams'>('roles');
  const [loadError, setLoadError] = React.useState<unknown>(null);
  /** 手动刷新的 in-flight 标记（M5-2 P2 #7：ready 态连点「刷新」不再交错两批 allSettled） */
  const [refreshing, setRefreshing] = React.useState(false);
  const refreshInFlight = React.useRef(false);
  /** 装载轮次序号：只有最新一轮的响应允许落地（过期批次丢弃，防混批） */
  const loadSeq = React.useRef(0);
  /** 两个视图各自的「有未保存表单」状态（M5-2 M5：切视图会卸载视图 → 表单静默消失） */
  const [viewDirty, setViewDirty] = React.useState<{ roles: boolean; teams: boolean }>({ roles: false, teams: false });
  /** 等确认的视图切换目标（null = 没有待确认） */
  const [pendingView, setPendingView] = React.useState<'roles' | 'teams' | null>(null);
  const onRolesDirty = React.useCallback((dirty: boolean) => {
    setViewDirty((current) => (current.roles === dirty ? current : { ...current, roles: dirty }));
  }, []);
  const onTeamsDirty = React.useCallback((dirty: boolean) => {
    setViewDirty((current) => (current.teams === dirty ? current : { ...current, teams: dirty }));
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
      taJson<{ teams: Team[] }>('/teams'),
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

  /** 真正切视图：重置两侧脏标记（旧视图即将卸载，表单随组件销毁） */
  const switchView = (next: 'roles' | 'teams'): void => {
    setViewDirty({ roles: false, teams: false });
    setView(next);
  };

  /** 导航点击：当前视图有未保存表单时先确认（M5-2 M5，与 P1-7 同主题） */
  const requestView = (next: 'roles' | 'teams'): void => {
    if (next === view) return;
    if (viewDirty[view]) {
      setPendingView(next);
      return;
    }
    switchView(next);
  };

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
    };
  }, [load]);

  return (
    <div className="ta-page">
      <Styles />
      <header className="ta-header">
        <div className="ta-header-main">
          <h2 className="ta-title">{t('page.title')}</h2>
          <p className="ta-subtitle">{t('page.subtitle')}</p>
        </div>
        <div className="ta-header-side">
          {phase === 'ready' && stateInfo !== null && (
            <span className="ta-stat">
              {/* P2：配置页 header 不暴露 schema 版本（开发者信息；诊断空态里的 reason 仍保留） */}
              {t('page.statLine', { roles: stateInfo.counts.roles, teams: stateInfo.counts.teams })}
            </span>
          )}
          <button
            type="button"
            className="ta-btn"
            onClick={() => void refresh()}
            disabled={phase === 'loading' || refreshing}
            aria-busy={refreshing}
          >
            {refreshing ? t('page.refreshing') : t('page.refresh')}
          </button>
        </div>
      </header>

      {phase === 'failed' && (
        <div className="ta-phase-error">
          <ErrorBanner view={classifyTaError(loadError)} t={t} />
          <button type="button" className="ta-btn ta-btn-primary" onClick={() => void load(true)}>
            {t('page.retry')}
          </button>
        </div>
      )}

      {phase === 'loading' && <LoadingState text={t('page.loading')} />}

      {phase === 'unavailable' && <UnavailablePanel t={t} reason={stateInfo?.reason ?? null} onRetry={() => void load(true)} />}

      {phase === 'ready' && (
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
              data-active={view === 'teams'}
              onClick={() => requestView('teams')}
            >
              <span className="ta-nav-label">{t('nav.teams')}</span>
              <span className="ta-nav-count">{teams.length}</span>
            </button>
          </nav>
          <section className="ta-content">
            {view === 'roles' ? (
              <RolesView t={t} roles={roles} models={models} api={api} onDirtyChange={onRolesDirty} />
            ) : (
              <TeamsView t={t} roles={roles} teams={teams} api={api} onDirtyChange={onTeamsDirty} />
            )}
          </section>
        </div>
      )}

      {/* M5-2 M5：切视图会卸载当前视图 → 有未保存表单时先确认（与 P1-7 同一主题） */}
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
    </div>
  );
}
