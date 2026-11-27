// 右侧面板正文：连接状态 + 实盘摘要 + 「实时推送 / 历史记录」两个分段。
//
// 数据来源（Host 半注册在 webServer 根部的同源路由）：
// - `GET /stock-push/feed?since=<seq>`：每 2s 增量拉一次。`reset:true` 表示整体替换（首次 / 游标过期 /
//   宿主重启），否则按 seq 去重追加；items / summary / tasks 每次都是最新快照，直接替换。
// - `GET /stock-push/history?offset=&limit=&taskId=`：分页 30 条/页，Host 代转服务器历史接口；
//   状态过滤（pending/sold/all）按 Host 工具同语义只作用于当前页。
//
// 生命周期：轮询用 setTimeout 串行（不重叠），卸载时清定时器并 abort 在飞请求；
// 历史请求也各自带 AbortController，切任务/翻页会取消上一页的请求。
import * as React from 'react';

import type { AiSelectionHistoryPayload, AiSelectionItem, AiSelectionTask } from './contract.js';
import { resolveEndpoint } from './endpoint.js';
import {
  HISTORY_PAGE_SIZE,
  formatCount,
  formatNumber,
  formatPercent,
  formatSignedPercent,
  mergeEvents,
  mergeTasks,
  normalizeFeed,
  parseHistoryResponse,
  returnTone,
  shortStamp,
  type FeedBody,
  type FeedEvent,
  type HistoryFilterStatus,
} from './feed.js';
import type { Translate } from './i18n.js';
import { describeError } from './runtime.js';
import { Styles } from './styles.js';

/** feed 路由（同源，Host 半注册）。 */
const FEED_PATH = '/stock-push/feed';

/** 历史代转路由（同源，Host 半注册）。 */
const HISTORY_PATH = '/stock-push/history';

/** 轮询间隔（spec 2.3：每 2s 一次）。 */
const POLL_MS = 2_000;

/** 面板分段。 */
type Section = 'realtime' | 'history';

/** 历史列表的加载态。 */
interface HistoryState {
  readonly status: 'loading' | 'ready' | 'error';
  readonly payload: AiSelectionHistoryPayload | null;
  readonly error: string;
}

/** 面板 props：`t` 由槽位按 `locale: NS` 下发。 */
export interface StockPushPanelProps {
  readonly t: Translate;
}

/**
 * 面板正文：订阅 feed、维护增量事件、按需翻历史。
 * @param props - 本地化翻译函数。
 * @returns 右侧面板根节点。
 */
export function StockPushPanel({ t }: StockPushPanelProps): React.ReactElement {
  const [feed, setFeed] = React.useState<FeedBody | null>(null);
  const [events, setEvents] = React.useState<FeedEvent[]>([]);
  const [feedError, setFeedError] = React.useState('');
  const [syncing, setSyncing] = React.useState(false);
  const [section, setSection] = React.useState<Section>('realtime');

  const [historyOffset, setHistoryOffset] = React.useState(0);
  const [taskId, setTaskId] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<HistoryFilterStatus>('all');
  const [historyTick, setHistoryTick] = React.useState(0);
  const [history, setHistory] = React.useState<HistoryState>({
    status: 'loading',
    payload: null,
    error: '',
  });

  // 分段 ARIA 的 id 必须按面板实例唯一：同一页签可能同时出现在两个 pane、dock 与 float 里，
  // 静态 id 会重复。useId 每个组件实例稳定且唯一，aria-controls / aria-labelledby 仍成对。
  const tabIdBase = React.useId();
  const realtimeTabId = `${tabIdBase}-tab-realtime`;
  const historyTabId = `${tabIdBase}-tab-history`;
  const tabpanelId = `${tabIdBase}-tabpanel`;

  const alive = React.useRef(true);
  const cursor = React.useRef(0);
  const pollInFlight = React.useRef(false);
  const feedAbort = React.useRef<AbortController | null>(null);
  // 分段按钮的 roving tabindex：只有当前选中的 tab 在 Tab 序列里，左右方向键切换并移动焦点。
  const realtimeTabRef = React.useRef<HTMLButtonElement | null>(null);
  const historyTabRef = React.useRef<HTMLButtonElement | null>(null);

  // 卸载标记：轮询/历史请求的异步回调据此放弃 setState。
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      feedAbort.current?.abort();
      feedAbort.current = null;
    };
  }, []);

  /**
   * 拉一次 feed：带 `since` 游标，reset 时整体替换事件，否则按 seq 去重追加。
   * 同时更新 items / summary / tasks / 连接态（它们每次都是全量快照）。
   */
  const pollFeed = React.useCallback(async (): Promise<void> => {
    if (pollInFlight.current) return;
    pollInFlight.current = true;
    setSyncing(true);
    const controller = new AbortController();
    feedAbort.current?.abort();
    feedAbort.current = controller;
    try {
      const response = await fetch(resolveEndpoint(`${FEED_PATH}?since=${cursor.current}`), {
        headers: { accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body: unknown = await response.json().catch(() => undefined);
      const next = normalizeFeed(body);
      if (next === undefined) throw new Error(t('panel.invalid'));
      if (!alive.current) return;
      cursor.current = next.cursor;
      setFeed(next);
      setEvents((previous) => mergeEvents(previous, next.events, next.reset));
      setFeedError('');
    } catch (error) {
      if (!alive.current || controller.signal.aborted) return;
      setFeedError(describeError(error));
    } finally {
      pollInFlight.current = false;
      if (alive.current) setSyncing(false);
      if (feedAbort.current === controller) feedAbort.current = null;
    }
  }, [t]);

  // 串行轮询：上一轮结束才排下一次，避免慢请求叠成并发风暴。
  React.useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const loop = async (): Promise<void> => {
      await pollFeed();
      if (stopped) return;
      timer = window.setTimeout(() => {
        void loop();
      }, POLL_MS);
    };
    void loop();
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
      feedAbort.current?.abort();
      feedAbort.current = null;
    };
  }, [pollFeed]);

  // 历史分页：任务或页码变化、或手动刷新时重新请求。
  React.useEffect(() => {
    const controller = new AbortController();
    setHistory((previous) => ({ status: 'loading', payload: previous.payload, error: '' }));
    const query = new URLSearchParams({
      offset: String(historyOffset),
      limit: String(HISTORY_PAGE_SIZE),
    });
    if (taskId !== '') query.set('taskId', taskId);
    void (async () => {
      try {
        const response = await fetch(resolveEndpoint(`${HISTORY_PATH}?${query.toString()}`), {
          headers: { accept: 'application/json' },
          cache: 'no-store',
          signal: controller.signal,
        });
        const body: unknown = await response.json().catch(() => undefined);
        const payload = parseHistoryResponse(body);
        if (!alive.current) return;
        setHistory({ status: 'ready', payload, error: '' });
      } catch (error) {
        if (controller.signal.aborted || !alive.current) return;
        setHistory((previous) => ({
          status: 'error',
          payload: previous.payload,
          error: describeError(error),
        }));
      }
    })();
    return () => {
      controller.abort();
    };
  }, [historyOffset, taskId, historyTick]);

  /** 手动刷新：feed 立即拉一次（不等下一轮定时器）+ 历史重新请求。 */
  const refresh = (): void => {
    void pollFeed();
    setHistoryTick((value) => value + 1);
  };

  /** 切换任务过滤时回到第一页，避免落在越界 offset 上。 */
  const changeTask = (nextTaskId: string): void => {
    setTaskId(nextTaskId);
    setHistoryOffset(0);
  };

  /** 分段按钮上的左右方向键：切换分段并把焦点移到新选中的 tab。 */
  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next: Section = section === 'realtime' ? 'history' : 'realtime';
    setSection(next);
    (next === 'realtime' ? realtimeTabRef : historyTabRef).current?.focus();
  };

  const tasks = mergeTasks(feed?.tasks ?? [], history.payload?.tasks ?? []);
  const connection = feed?.connection ?? null;

  return (
    <div className="dsp-panel">
      <Styles />
      <header className="dsp-head">
        <div className="dsp-head-main">
          <div className="dsp-title-row">
            <span className="dsp-title">{t('title')}</span>
            <span className="dsp-conn">
              <span className="dsp-dot" data-state={connection?.state ?? 'connecting'} aria-hidden="true" />
              {t(connectionKey(connection?.state))}
            </span>
          </div>
          <div className="dsp-sub">
            {t('conn.lastEvent')} {shortStamp(connection?.lastEventAt ?? null)} · {t('conn.serverTime')}{' '}
            {shortStamp(feed?.serverTime ?? null)}
          </div>
          {connection !== null && connection.lastError !== null && (
            <div className="dsp-sub" data-tone="error" title={connection.lastError}>
              {t('conn.lastError')} · {connection.lastError}
            </div>
          )}
        </div>
        <button
          type="button"
          className="dsp-icon-btn"
          title={t('panel.refresh')}
          aria-label={t('panel.refresh')}
          disabled={syncing}
          onClick={refresh}
        >
          <RefreshIcon />
        </button>
      </header>

      {feedError !== '' && (
        <div className="dsp-inline-error" role="alert">
          <span className="dsp-inline-error-text">{feedError}</span>
          <button
            type="button"
            className="dsp-btn"
            onClick={() => {
              void pollFeed();
            }}
          >
            {t('panel.retry')}
          </button>
        </div>
      )}

      <SummaryCard t={t} feed={feed} />

      <div className="dsp-tabs" role="tablist" aria-label={t('section.label')}>
        <button
          ref={realtimeTabRef}
          type="button"
          id={realtimeTabId}
          className="dsp-tab"
          role="tab"
          aria-selected={section === 'realtime'}
          aria-controls={tabpanelId}
          tabIndex={section === 'realtime' ? 0 : -1}
          onClick={() => setSection('realtime')}
          onKeyDown={onTabKeyDown}
        >
          {t('section.realtime')}
          {events.length > 0 ? ` (${events.length})` : ''}
        </button>
        <button
          ref={historyTabRef}
          type="button"
          id={historyTabId}
          className="dsp-tab"
          role="tab"
          aria-selected={section === 'history'}
          aria-controls={tabpanelId}
          tabIndex={section === 'history' ? 0 : -1}
          onClick={() => setSection('history')}
          onKeyDown={onTabKeyDown}
        >
          {t('section.history')}
        </button>
      </div>

      <div
        className="dsp-body"
        role="tabpanel"
        id={tabpanelId}
        aria-labelledby={section === 'realtime' ? realtimeTabId : historyTabId}
      >
        {section === 'realtime' ? (
          <RealtimePane t={t} feed={feed} events={events} error={feedError} onRetry={() => void pollFeed()} />
        ) : (
          <HistoryPane
            t={t}
            history={history}
            tasks={tasks}
            taskId={taskId}
            statusFilter={statusFilter}
            onTaskChange={changeTask}
            onStatusChange={setStatusFilter}
            onOffset={setHistoryOffset}
            onRetry={refresh}
          />
        )}
      </div>
    </div>
  );
}

// ---- 头部摘要 --------------------------------------------------------------

/** 连接态 → 文案 key（未知状态按 connecting 展示）。 */
function connectionKey(state: FeedBody['connection']['state'] | undefined): string {
  if (state === 'connected' || state === 'reconnecting' || state === 'offline' || state === 'connecting') {
    return `conn.${state}`;
  }
  return 'conn.connecting';
}

/** 顶部摘要卡：实盘口径四个指标 + 回填口径一行小字。 */
function SummaryCard({ t, feed }: { t: Translate; feed: FeedBody | null }): React.ReactElement {
  const summary = feed?.summary ?? null;
  const total = summary?.totalReturnPercent ?? null;
  const average = summary?.averageReturnPercent ?? null;
  const pending = summary === null ? null : summary.pendingCount;
  const backfill = feed?.backfillSummary ?? null;
  return (
    <section className="dsp-summary" aria-label={t('summary.title')}>
      <div className="dsp-summary-head">{t('summary.title')}</div>
      <div className="dsp-summary-grid">
        <div className="dsp-cell">
          <span className="dsp-cell-label">{t('summary.totalReturn')}</span>
          <span className="dsp-cell-value" data-tone={returnTone(total)}>
            {formatSignedPercent(total)}
          </span>
        </div>
        <div className="dsp-cell">
          <span className="dsp-cell-label">{t('summary.averageReturn')}</span>
          <span className="dsp-cell-value" data-tone={returnTone(average)}>
            {formatSignedPercent(average)}
          </span>
        </div>
        <div className="dsp-cell">
          <span className="dsp-cell-label">{t('summary.winRate')}</span>
          <span className="dsp-cell-value">{formatPercent(summary?.winRatePercent ?? null)}</span>
        </div>
        <div className="dsp-cell">
          <span className="dsp-cell-label">{t('summary.pending')}</span>
          <span className="dsp-cell-value">{formatCount(pending)}</span>
        </div>
      </div>
      {backfill !== null && (
        <div className="dsp-backfill">
          {t('summary.backfill')} · {t('summary.totalReturn')} {formatSignedPercent(backfill.totalReturnPercent)} ·{' '}
          {t('summary.averageReturn')} {formatSignedPercent(backfill.averageReturnPercent)} ·{' '}
          {t('summary.winRate')} {formatPercent(backfill.winRatePercent)} · {t('summary.pending')}{' '}
          {formatCount(backfill.pendingCount)}
        </div>
      )}
    </section>
  );
}

// ---- 实时推送 --------------------------------------------------------------

/** 实时推送分段：事件倒序卡片；加载 / 错误 / 空态齐全。 */
function RealtimePane({
  t,
  feed,
  events,
  error,
  onRetry,
}: {
  t: Translate;
  feed: FeedBody | null;
  events: readonly FeedEvent[];
  error: string;
  onRetry: () => void;
}): React.ReactElement {
  if (feed === null) {
    if (error !== '') {
      return <StateBox kind="error" title={t('panel.error')} hint={error} actionLabel={t('panel.retry')} onAction={onRetry} />;
    }
    return <StateBox kind="loading" title={t('panel.loading')} hint="" />;
  }
  if (events.length === 0) {
    return <StateBox kind="empty" title={t('realtime.emptyTitle')} hint={t('realtime.emptyHint')} />;
  }
  // 接口按 seq 升序给事件；页面最新在前。
  const ordered = [...events].reverse();
  return (
    <>
      <div className="dsp-section-label">
        <span>{t('section.realtime')}</span>
        <span>{t('realtime.count', { count: ordered.length })}</span>
      </div>
      {ordered.map((event) => (
        <EventCard key={event.seq} t={t} event={event} />
      ))}
    </>
  );
}

/** 一条推送事件卡片：类型/状态徽标、名称代码、价格/收益率（卖出）或选股日（推荐）、任务名。 */
function EventCard({ t, event }: { t: Translate; event: FeedEvent }): React.ReactElement {
  const item = event.item;
  const isPick = event.type === 'pick';
  return (
    <article className="dsp-card">
      <div className="dsp-card-top">
        <span className="dsp-badge" data-kind={event.type}>
          {isPick ? t('realtime.badge.pick') : t('realtime.badge.sell')}
        </span>
        <span className="dsp-badge" data-status={item.status}>
          {item.status === 'sold' ? t('status.sold') : t('status.pending')}
        </span>
        {item.sourceKind === 'backfill' && (
          <span className="dsp-badge" data-kind="backfill">
            {t('source.backfill')}
          </span>
        )}
        <span className="dsp-stamp" title={event.at}>
          {shortStamp(event.at)}
        </span>
      </div>
      <NameRow item={item} />
      <div className="dsp-metrics">
        {isPick ? (
          // 待卖行的 entryClosePrice / returnRatePercent 契约上恒 null，不展示恒空字段；
          // 改给来源口径（选股日），卖出事件的字段在下面按真实值展示。
          <Metric
            label={t('metric.screeningDate')}
            value={item.sourceScreeningDate === '' ? '—' : item.sourceScreeningDate}
          />
        ) : (
          <>
            <Metric label={t('metric.sellPrice')} value={formatNumber(item.aiSellPrice)} />
            <Metric
              label={t('metric.returnRate')}
              value={formatSignedPercent(item.returnRatePercent)}
              tone={returnTone(item.returnRatePercent)}
            />
            {item.sellTradingDate !== null && <Metric label={t('metric.sellDate')} value={item.sellTradingDate} />}
          </>
        )}
      </div>
      <CardFoot label={t('metric.task')} text={item.taskName === '' ? item.taskId : item.taskName} />
    </article>
  );
}

// ---- 历史记录 --------------------------------------------------------------

/** 历史记录分段：任务/状态过滤 + 30 条/页列表 + 翻页。 */
function HistoryPane({
  t,
  history,
  tasks,
  taskId,
  statusFilter,
  onTaskChange,
  onStatusChange,
  onOffset,
  onRetry,
}: {
  t: Translate;
  history: HistoryState;
  tasks: readonly AiSelectionTask[];
  taskId: string;
  statusFilter: HistoryFilterStatus;
  onTaskChange: (taskId: string) => void;
  onStatusChange: (status: HistoryFilterStatus) => void;
  onOffset: (offset: number) => void;
  onRetry: () => void;
}): React.ReactElement {
  const payload = history.payload;
  const offset = payload?.offset ?? 0;
  const pageItems = payload?.items ?? [];
  const total = payload?.totalCount ?? 0;
  // 状态过滤只作用于当前页（服务端没有 status 参数，与 Host 工具同语义）。
  const filtered =
    statusFilter === 'all' ? pageItems : pageItems.filter((item) => item.status === statusFilter);
  const from = pageItems.length === 0 ? 0 : offset + 1;
  const to = pageItems.length === 0 ? 0 : offset + pageItems.length;
  const page = Math.floor(offset / HISTORY_PAGE_SIZE) + 1;
  const pages = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));

  // 任务下拉：feed 与历史各自可能先到，合并去重；已选任务不在列表里时补一项兜底。
  const options = mergeTasks(tasks, taskId === '' ? [] : [{ taskId, taskName: taskId }]);

  return (
    <>
      <div className="dsp-toolbar">
        <label className="dsp-field">
          <span className="dsp-field-label">{t('metric.task')}</span>
          <select
            className="dsp-select"
            value={taskId}
            aria-label={t('metric.task')}
            onChange={(event) => onTaskChange(event.target.value)}
          >
            <option value="">{t('history.taskAll')}</option>
            {options.map((task) => (
              <option key={task.taskId} value={task.taskId}>
                {task.taskName}
              </option>
            ))}
          </select>
        </label>
        <div className="dsp-filter-group" role="group" aria-label={t('history.statusLabel')}>
          {(['all', 'pending', 'sold'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className="dsp-filter"
              aria-pressed={statusFilter === value}
              onClick={() => onStatusChange(value)}
            >
              {t(`history.status.${value}`)}
            </button>
          ))}
        </div>
      </div>
      {statusFilter !== 'all' && <p className="dsp-note">{t('history.filterNote')}</p>}
      {/* payload 为空时错误由下面的 StateBox 承担，这里只报告「旧数据仍在、本次刷新失败」 */}
      {history.status === 'error' && payload !== null && (
        <p className="dsp-note" data-kind="error">{`${t('history.error')} · ${history.error}`}</p>
      )}

      {payload === null ? (
        history.status === 'error' ? (
          <StateBox kind="error" title={t('history.error')} hint={history.error} actionLabel={t('panel.retry')} onAction={onRetry} />
        ) : (
          <StateBox kind="loading" title={t('history.loading')} hint="" />
        )
      ) : filtered.length === 0 ? (
        pageItems.length === 0 ? (
          <StateBox kind="empty" title={t('history.emptyTitle')} hint={t('history.emptyHint')} />
        ) : (
          <StateBox kind="empty" title={t('history.emptyTitle')} hint={t('history.emptyFiltered')} />
        )
      ) : (
        filtered.map((item) => <HistoryCard key={`${item.taskId}:${item.sourceScreeningDate}:${item.code}`} t={t} item={item} />)
      )}

      {payload !== null && (
        <div className="dsp-pager">
          <span>{t('history.range', { from, to, total })}</span>
          <div className="dsp-pager-actions">
            <button
              type="button"
              className="dsp-btn"
              disabled={offset <= 0}
              onClick={() => onOffset(Math.max(0, offset - HISTORY_PAGE_SIZE))}
            >
              {t('history.prev')}
            </button>
            <span className="dsp-pager-page">{t('history.page', { page, pages })}</span>
            <button
              type="button"
              className="dsp-btn"
              disabled={offset + HISTORY_PAGE_SIZE >= total}
              onClick={() => onOffset(offset + HISTORY_PAGE_SIZE)}
            >
              {t('history.next')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** 一条历史记录卡片。 */
function HistoryCard({ t, item }: { t: Translate; item: AiSelectionItem }): React.ReactElement {
  const sold = item.status === 'sold';
  return (
    <article className="dsp-card">
      <div className="dsp-card-top">
        <span className="dsp-badge" data-status={item.status}>
          {sold ? t('status.sold') : t('status.pending')}
        </span>
        {item.sourceKind === 'backfill' && (
          <span className="dsp-badge" data-kind="backfill">
            {t('source.backfill')}
          </span>
        )}
        <span className="dsp-stamp" title={item.recordedAt ?? ''}>
          {shortStamp(item.recordedAt)}
        </span>
      </div>
      <NameRow item={item} />
      <div className="dsp-metrics">
        {sold ? (
          <>
            <Metric label={t('metric.sellPrice')} value={formatNumber(item.aiSellPrice)} />
            <Metric
              label={t('metric.returnRate')}
              value={formatSignedPercent(item.returnRatePercent)}
              tone={returnTone(item.returnRatePercent)}
            />
            {item.sellTradingDate !== null && <Metric label={t('metric.sellDate')} value={item.sellTradingDate} />}
          </>
        ) : (
          <Metric label={t('metric.screeningDate')} value={item.sourceScreeningDate === '' ? '—' : item.sourceScreeningDate} />
        )}
      </div>
      <CardFoot label={t('metric.task')} text={item.taskName === '' ? item.taskId : item.taskName} />
    </article>
  );
}

// ---- 小组件 ----------------------------------------------------------------

/** 名称 + 代码行（名称缺失时用代码当标题）。 */
function NameRow({ item }: { item: AiSelectionItem }): React.ReactElement {
  return (
    <div className="dsp-name-row">
      <span className="dsp-name">{item.name === '' ? item.code : item.name}</span>
      <span className="dsp-code">{item.code}</span>
    </div>
  );
}

/** 一个「标签 + 数值」指标。 */
function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'up' | 'down' | 'flat';
}): React.ReactElement {
  return (
    <span className="dsp-metric">
      {label}
      <span className="dsp-metric-value" data-tone={tone}>
        {value}
      </span>
    </span>
  );
}

/** 卡片底部的一行弱化说明（任务名等）。 */
function CardFoot({ label, text }: { label: string; text: string }): React.ReactElement {
  return (
    <div className="dsp-card-foot" title={text}>
      <span className="dsp-card-foot-text">{`${label} · ${text}`}</span>
    </div>
  );
}

/** 居中状态块：加载（spinner）/ 空态 / 错误（可带重试按钮）。 */
function StateBox({
  kind,
  title,
  hint,
  actionLabel,
  onAction,
}: {
  kind: 'loading' | 'empty' | 'error';
  title: string;
  hint: string;
  actionLabel?: string;
  onAction?: () => void;
}): React.ReactElement {
  return (
    <div className="dsp-state" data-kind={kind}>
      {kind === 'loading' && <span className="dsp-spinner" aria-hidden="true" />}
      {title !== '' && <span className="dsp-state-title">{title}</span>}
      {hint !== '' && <span>{hint}</span>}
      {actionLabel !== undefined && onAction !== undefined && (
        <button type="button" className="dsp-btn" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}

/** 刷新图标（16px 线框，随 currentColor 走主题）。 */
function RefreshIcon(): React.ReactElement {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M13.3 7.2a5.3 5.3 0 1 1-1.6-3.3" />
      <path d="M13.6 2.4v3.2h-3.2" />
    </svg>
  );
}
