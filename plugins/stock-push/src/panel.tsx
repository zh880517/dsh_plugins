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
  formatPercent,
  formatPrice,
  formatShanghaiClock,
  formatShanghaiTime,
  formatSignedPercent,
  mergeEvents,
  mergeTasks,
  normalizeFeed,
  parseHistoryResponse,
  returnTone,
  shanghaiToday,
  todayPushCards,
  type FeedBody,
  type FeedEvent,
  type HistoryFilterStatus,
  type TodayPushCard,
} from './feed.js';
import type { Translate } from './i18n.js';
import { describeError } from './runtime.js';
import { Styles } from './styles.js';
import { getPushPresence, setPanelVisibility, subscribePushPresence } from './unread.js';

/** feed 路由（同源，Host 半注册）。 */
const FEED_PATH = '/stock-push/feed';

/** 历史代转路由（同源，Host 半注册）。 */
const HISTORY_PATH = '/stock-push/history';

/** 轮询间隔（spec 2.3：每 2s 一次）。 */
const POLL_MS = 2_000;

/** feed 尚未加载时的今日卡片占位（保持引用稳定，避免每次渲染新建数组）。 */
const EMPTY_TODAY_CARDS: readonly TodayPushCard[] = [];

/** 面板分段：今日推送（默认）/ 历史记录（全量分页）。 */
type Section = 'today' | 'history';

/** 历史列表的加载态。 */
interface HistoryState {
  readonly status: 'loading' | 'ready' | 'error';
  readonly payload: AiSelectionHistoryPayload | null;
  readonly error: string;
}

/** `sidebar.right.pane.tab` 宿主下发的页签信息 selector hook 的返回形状。 */
export interface TabVisibleInfo {
  readonly tab?: {
    /** 宿主已算好：active && (float || (expanded && (title || activeTabId === tab.id)))。 */
    readonly visible?: boolean;
  };
}

/** 宿主下发的 `useTabInfo`；缺失时走「挂载即可见」的回退分支。 */
export type TabInfoHook = () => TabVisibleInfo | undefined;

/** 缺失 `useTabInfo` 时的占位：普通函数、不含 hook，调用安全，返回「不知道可见性」。 */
const NO_TAB_INFO: TabInfoHook = () => ({ tab: undefined });

/** 面板 props：`t` 由槽位按 `locale: NS` 下发。 */
export interface StockPushPanelProps {
  readonly t: Translate;
  /**
   * 宿主 `sidebar.right.pane.tab` 下发的 `useTabInfo`：用 `tab.visible` 判断面板是否真的可见。
   * 收起右侧边栏时 docked 正文不会卸载（只是 translateX），所以不能拿 mount/unmount 当可见性；
   * 缺失时（旧宿主）回退为「挂载即可见」的近似行为。
   */
  readonly useTabInfo?: TabInfoHook;
}

/**
 * 面板正文：订阅 feed、维护增量事件、按需翻历史。
 * @param props - 本地化翻译函数。
 * @returns 右侧面板根节点。
 */
export function StockPushPanel({ t, useTabInfo }: StockPushPanelProps): React.ReactElement {
  const [feed, setFeed] = React.useState<FeedBody | null>(null);
  const [events, setEvents] = React.useState<FeedEvent[]>([]);
  const [feedError, setFeedError] = React.useState('');
  const [syncing, setSyncing] = React.useState(false);
  // 首屏默认落在「今日推送」：用户最关心今天有没有新选股/卖出；没有今日数据时空态再指到历史。
  const [section, setSection] = React.useState<Section>('today');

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
  const todayTabId = `${tabIdBase}-tab-today`;
  const historyTabId = `${tabIdBase}-tab-history`;
  const tabpanelId = `${tabIdBase}-tabpanel`;

  const alive = React.useRef(true);
  const cursor = React.useRef(0);
  const pollInFlight = React.useRef(false);
  const feedAbort = React.useRef<AbortController | null>(null);
  // 分段按钮的 roving tabindex：只有当前选中的 tab 在 Tab 序列里，左右方向键切换并移动焦点。
  const todayTabRef = React.useRef<HTMLButtonElement | null>(null);
  const historyTabRef = React.useRef<HTMLButtonElement | null>(null);

  // 宿主下发的 useTabInfo 是正常路径（hook 调用位置固定；缺失时用不含 hook 的普通函数占位）。
  const tabInfo = (useTabInfo ?? NO_TAB_INFO)();
  const hasTabInfo = tabInfo?.tab !== undefined;
  const tabVisible = tabInfo?.tab?.visible === true;
  // 面板实例 id：同一页签可能同时开在 dock 与 float 两个 pane；复用 ARIA 用的 useId 前缀即可。
  const instanceId = tabIdBase;

  // 共享 store：watcher 收到的新事件在这里，与面板自己的轮询互为补充（按 seq 合并，不重复）。
  const presence = React.useSyncExternalStore(
    subscribePushPresence,
    getPushPresence,
    getPushPresence,
  );

  // 可见性驱动的未读清零/恢复（F1）：收起右侧边栏时 docked 正文**不会卸载**（只是 translateX），
  // 因此必须用宿主算好的 `tab.visible`，不能用 mount/unmount 近似。任一实例可见 → 清未读；
  // 全部实例都不可见 → watcher 后续的新事件才重新累计未读、才允许弹系统通知。
  React.useEffect(() => {
    setPanelVisibility(instanceId, hasTabInfo ? tabVisible : true);
  }, [instanceId, hasTabInfo, tabVisible]);
  // 卸载 = 这个实例彻底没了（不是收起），必须从可见集合移除，否则未读会永远被清成 0。
  React.useEffect(() => () => setPanelVisibility(instanceId, false), [instanceId]);

  // 后台 watcher 拿到的新事件并入列表：面板不可见时列表不刷新也没关系，重新可见会从 feed 快照补齐；
  // 面板可见时这条路径让列表在 watcher 拉到的下一帧就更新（面板自己的 2s 轮询仍继续兜底）。
  React.useEffect(() => {
    const incoming = presence.events;
    if (incoming.length === 0) return;
    setEvents((previous) => mergeEvents(previous, incoming, false));
  }, [presence.events]);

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

  /** 切到历史分段并重新取一页（今日空态的「查看历史」与摘要「待卖」明细共用）。 */
  const showHistory = (): void => {
    setSection('history');
    setHistoryTick((value) => value + 1);
  };

  /** 摘要卡「待卖」一键明细：切到历史、只看 pending、回到第一页并重取。 */
  const showPending = (): void => {
    setStatusFilter('pending');
    setHistoryOffset(0);
    setSection('history');
    setHistoryTick((value) => value + 1);
  };

  /** 分段按钮上的左右方向键：切换分段并把焦点移到新选中的 tab。 */
  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next: Section = section === 'today' ? 'history' : 'today';
    setSection(next);
    (next === 'today' ? todayTabRef : historyTabRef).current?.focus();
  };

  const tasks = mergeTasks(feed?.tasks ?? [], history.payload?.tasks ?? []);
  const connection = feed?.connection ?? null;
  // 「最近推送」只在真有事件时指事件时间；没有事件就明确标成心跳，避免 0 条事件却报最近推送。
  const lastEvent = events.length > 0 ? events[events.length - 1] : undefined;
  // 离线提示里的“最后更新”：优先快照 / 播种时间，再退事件时间；不再用 serverTime（那是 Host 当前时间）。
  const lastDataAt = feed?.snapshotAt ?? feed?.seededAt ?? lastEvent?.at ?? null;
  const stale = feed !== null && connection !== null && connection.state !== 'connected';
  const feedErrorInfo = feedError === '' ? null : friendlyError(t, feedError);
  const historyTotal = history.payload?.totalCount ?? feed?.totalCount ?? 0;
  // 今日口径按上海时区的“今天”从 feed.items 过滤；事件环只补事件时间（见 feed.ts todayPushCards）。
  // 每次渲染都重新取“今天”，面板跨午夜仍会切到新的一天。
  const today = shanghaiToday();
  const todayCards = feed === null ? EMPTY_TODAY_CARDS : todayPushCards(feed.items, events, today);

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
            {lastEvent !== undefined
              ? `${t('conn.lastEvent')} ${formatShanghaiTime(lastEvent.at)}`
              : `${t('conn.lastHeartbeat')} ${formatShanghaiTime(connection?.lastEventAt ?? null)}`}
            {' · '}
            {t('conn.serverTime')} {formatShanghaiTime(feed?.serverTime ?? null)}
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

      {/* 有数据但实时通道断了：显式提醒“可能过期”，恢复 connected 后自动消失 */}
      {stale && (
        <div className="dsp-inline-warn" role="status">
          {t('conn.stale', { time: formatShanghaiClock(lastDataAt) })}
        </div>
      )}

      {/* 错误只保留这一条（本地化 + 重试）；正文不再重复渲染错误块 */}
      {feedErrorInfo !== null && (
        <div className="dsp-inline-error" role="alert" title={feedErrorInfo.detail}>
          <span className="dsp-inline-error-text">{feedErrorInfo.text}</span>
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

      <SummaryCard t={t} feed={feed} onShowPending={showPending} />

      <div className="dsp-tabs" role="tablist" aria-label={t('section.label')}>
        <button
          ref={todayTabRef}
          type="button"
          id={todayTabId}
          className="dsp-tab"
          role="tab"
          aria-selected={section === 'today'}
          aria-controls={tabpanelId}
          tabIndex={section === 'today' ? 0 : -1}
          onClick={() => setSection('today')}
          onKeyDown={onTabKeyDown}
        >
          {todayCards.length > 0
            ? t('today.tabCount', { count: todayCards.length })
            : t('tabs.today')}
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
          onClick={showHistory}
          onKeyDown={onTabKeyDown}
        >
          {t('section.history')}
        </button>
      </div>

      <div
        className="dsp-body"
        role="tabpanel"
        id={tabpanelId}
        aria-labelledby={section === 'today' ? todayTabId : historyTabId}
      >
        {section === 'today' ? (
          <TodayPane
            t={t}
            feed={feed}
            events={events}
            error={feedErrorInfo?.text ?? ''}
            historyCount={historyTotal}
            onShowHistory={showHistory}
          />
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

/** 本地化后的错误：`text` 给用户看，`detail` 保留原始 message 供 title 诊断。 */
interface FriendlyError {
  readonly text: string;
  readonly detail: string;
}

/**
 * 把技术错误串映射成可读中文：网络失败 / 上游 5xx / 返回体异常各有专门文案，
 * 原文保留在 `title` 里，方便用户反馈“到底哪一步失败”。
 * @param t - 本地化翻译函数。
 * @param raw - `describeError` 产出的原始错误串。
 * @returns 本地化文案 + 原始细节。
 */
function friendlyError(t: Translate, raw: string): FriendlyError {
  const detail = raw.trim();
  if (/failed to fetch|networkerror|network error|load failed|fetch failed|econnrefused|enotfound/i.test(detail)) {
    return { text: t('panel.networkError'), detail };
  }
  if (/http\s*5\d\d|上游返回 HTTP 5|upstream-unavailable/i.test(detail)) {
    return { text: t('panel.upstreamError'), detail };
  }
  if (/无法解析|无法识别|缺少 items/i.test(detail)) {
    return { text: t('panel.invalid'), detail };
  }
  return { text: t('panel.error'), detail };
}

// ---- 头部摘要 --------------------------------------------------------------

/** 连接态 → 文案 key（未知状态按 connecting 展示）。 */
function connectionKey(state: FeedBody['connection']['state'] | undefined): string {
  if (state === 'connected' || state === 'reconnecting' || state === 'offline' || state === 'connecting') {
    return `conn.${state}`;
  }
  return 'conn.connecting';
}

/** 顶部摘要卡：实盘口径（不含回填）四个指标 + 回填口径一行小字。 */
function SummaryCard({
  t,
  feed,
  onShowPending,
}: {
  t: Translate;
  feed: FeedBody | null;
  onShowPending: () => void;
}): React.ReactElement {
  const summary = feed?.summary ?? null;
  const total = summary?.totalReturnPercent ?? null;
  const average = summary?.averageReturnPercent ?? null;
  const pending = summary === null ? null : summary.pendingCount;
  const backfill = feed?.backfillSummary ?? null;
  const liveCount = summary === null ? null : summary.totalCount;
  return (
    <section className="dsp-summary" aria-label={t('summary.title')}>
      <div className="dsp-summary-head">
        <span>{t('summary.title')}</span>
        {liveCount !== null && (
          <span className="dsp-summary-total">{t('summary.records', { count: liveCount })}</span>
        )}
      </div>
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
        {/* 待卖可点：一键切到历史并只看 pending，摘要数字与明细不再断链 */}
        <button
          type="button"
          className="dsp-cell dsp-cell-button"
          onClick={onShowPending}
          aria-label={t('summary.pendingAction')}
          title={t('summary.pendingAction')}
        >
          <span className="dsp-cell-label">{`${t('summary.pending')} ›`}</span>
          <span className="dsp-cell-value">{formatCount(pending)}</span>
        </button>
      </div>
      {backfill !== null && (
        <div className="dsp-backfill">
          {t('summary.backfillLine', {
            count: backfill.totalCount,
            winRate: formatPercent(backfill.winRatePercent),
          })}
        </div>
      )}
    </section>
  );
}

// ---- 今日推送 --------------------------------------------------------------

/** 今日推送分段的 props（导出供冒烟脚本直接渲染，面板内部同样用它）。 */
export interface TodayPaneProps {
  readonly t: Translate;
  readonly feed: FeedBody | null;
  readonly events: readonly FeedEvent[];
  readonly error: string;
  readonly historyCount: number;
  readonly onShowHistory: () => void;
  /** 测试注入的“今天”（上海时区 `YYYY-MM-DD`）；缺省按当前时刻计算。 */
  readonly today?: string;
}

/**
 * 今日推送分段：从 `feed.items` 过滤出上海时区今天的新推荐/卖出，按时间倒序展示。
 * 事件环只用于补事件时间（`todayPushCards` 内部匹配），不决定有没有推送。
 * @param props - 本地化、feed、事件环、历史条数与切换回调。
 * @returns 今日卡片列表；无数据时为空态（可带“查看历史”）。
 */
export function TodayPane({
  t,
  feed,
  events,
  error,
  historyCount,
  onShowHistory,
  today: todayOverride,
}: TodayPaneProps): React.ReactElement | null {
  if (feed === null) {
    // 首屏失败已经有顶部错误条（含重试），这里不再重复渲染第二个错误块。
    if (error !== '') return null;
    return <StateBox kind="loading" title={t('panel.loading')} hint="" />;
  }
  const today = todayOverride ?? shanghaiToday();
  const cards = todayPushCards(feed.items, events, today);
  if (cards.length === 0) {
    // 今天没有推送时给真实数据入口：历史里通常已有推荐/卖出记录，别让用户以为“插件没数据”。
    return (
      <StateBox
        kind="empty"
        title={t('today.emptyTitle')}
        hint={t('today.emptyHint')}
        actionLabel={historyCount > 0 ? t('today.viewHistory', { count: historyCount }) : undefined}
        onAction={historyCount > 0 ? onShowHistory : undefined}
      />
    );
  }
  return (
    <>
      <div className="dsp-section-label">
        <span>{t('tabs.today')}</span>
        <span>{t('today.count', { count: cards.length })}</span>
      </div>
      {cards.map((card) => (
        <TodayCard key={card.key} t={t} card={card} />
      ))}
    </>
  );
}

/**
 * 一条今天的推送卡片：
 * - pick：新推荐徽标、名称+代码、选股日、来源口径（live/回填）、任务名；
 * - sell：卖出确认徽标、名称+代码、卖出价、收益率（红涨绿跌）、卖出日、选股日。
 * 右上角时间优先用事件环 `at`，否则 `sellTriggeredAt` / `recordedAt`，显示 `HH:mm`（title 带完整时刻）。
 */
function TodayCard({ t, card }: { t: Translate; card: TodayPushCard }): React.ReactElement {
  const item = card.item;
  const isPick = card.type === 'pick';
  const timeText = card.timeAt === null ? '—' : formatShanghaiClock(card.timeAt);
  const timeFull = card.timeAt === null ? '' : formatShanghaiTime(card.timeAt);
  return (
    <article className="dsp-card">
      <div className="dsp-card-top">
        <span className="dsp-badge" data-kind={card.type}>
          {isPick ? t('today.badge.pick') : t('today.badge.sell')}
        </span>
        <span className="dsp-badge" data-kind={item.sourceKind}>
          {item.sourceKind === 'backfill' ? t('source.backfill') : t('source.live')}
        </span>
        <span className="dsp-stamp" title={timeFull}>
          {timeText}
        </span>
      </div>
      <NameRow item={item} />
      <div className="dsp-metrics">
        {isPick ? (
          // pending 行的 entryClosePrice / returnRatePercent 契约上恒 null，不展示恒空字段。
          <Metric
            label={t('metric.screeningDate')}
            value={item.sourceScreeningDate === '' ? '—' : item.sourceScreeningDate}
          />
        ) : (
          <>
            <Metric label={t('metric.sellPrice')} value={formatPrice(item.aiSellPrice)} />
            <Metric
              label={t('metric.returnRate')}
              value={formatSignedPercent(item.returnRatePercent)}
              tone={returnTone(item.returnRatePercent)}
            />
            <Metric label={t('metric.sellDate')} value={item.sellTradingDate ?? '—'} />
            <Metric
              label={t('metric.screeningDate')}
              value={item.sourceScreeningDate === '' ? '—' : item.sourceScreeningDate}
            />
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
  const historyErrorInfo = history.error === '' ? null : friendlyError(t, history.error);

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
      {history.status === 'error' && payload !== null && historyErrorInfo !== null && (
        <p className="dsp-note" data-kind="error" title={historyErrorInfo.detail}>
          {`${t('history.error')} · ${historyErrorInfo.text}`}
        </p>
      )}

      {payload === null ? (
        history.status === 'error' && historyErrorInfo !== null ? (
          <StateBox
            kind="error"
            title={t('history.error')}
            hint={historyErrorInfo.text}
            detail={historyErrorInfo.detail}
            actionLabel={t('panel.retry')}
            onAction={onRetry}
          />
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
          {formatShanghaiTime(item.recordedAt)}
        </span>
      </div>
      <NameRow item={item} />
      <div className="dsp-metrics">
        {sold ? (
          <>
            <Metric label={t('metric.sellPrice')} value={formatPrice(item.aiSellPrice)} />
            <Metric
              label={t('metric.returnRate')}
              value={formatSignedPercent(item.returnRatePercent)}
              tone={returnTone(item.returnRatePercent)}
            />
            {item.sellTriggeredAt !== null && (
              <Metric label={t('metric.sellTime')} value={formatShanghaiTime(item.sellTriggeredAt)} />
            )}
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
  detail,
}: {
  kind: 'loading' | 'empty' | 'error';
  title: string;
  hint: string;
  actionLabel?: string;
  onAction?: () => void;
  detail?: string;
}): React.ReactElement {
  return (
    <div className="dsp-state" data-kind={kind}>
      {kind === 'loading' && <span className="dsp-spinner" aria-hidden="true" />}
      {title !== '' && <span className="dsp-state-title">{title}</span>}
      {hint !== '' && <span title={detail}>{hint}</span>}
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
