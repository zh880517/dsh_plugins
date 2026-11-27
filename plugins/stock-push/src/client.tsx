// Client 半入口：把「股票推送」接进 DSH 的右侧栏与左侧主导航。
//
// 注册项全部挂在 ctx.effect 上、随插件卸载撤销：
// 1. 页签类型：ctx.sidebarRightTabs.register（id = 包名、kind = `stock-push`，含引导页入口）；
// 2. 面板正文：sidebar.right.pane.tab，key 必须是页签类型的 id，`locale: NS` 拿绑定到本插件命名空间的 t；
// 3. 侧栏底部入口：sidebar.footer.action（宽栏图标+文字，窄栏只有图标）。点击只在右侧栏
//    openTab 打开本插件的页签（面板自带展示模式按钮切全屏）；没有会话时右侧栏不存在，
//    点击直接返回、不抛错。
// 4. 左侧主导航入口（0.3.2）：sidebar.panellist 出「股票推送」行（Plugins 之后），main 槽按同一 id
//    在主区域渲染独立整页面板——不依赖会话、不依赖右侧栏是否展开；点击行由宿主自己 selectPanel。
//
// 为什么多给一个主区域入口：右侧栏只在有会话时存在、且宽度有限；常驻看板需要一个「任何页面都能从
// 左侧导航点开的大视图」，和「定时任务」「动析」的交互一致。两个入口共用同一套面板与数据源。
//
// 0.3.0 起还负责两件后台能力（都不依赖面板是否挂载）：
// - 常驻 feed watcher（`feed-watch.ts`）：每 2s 拉 `/stock-push/feed?since=`，把新事件推进共享 store；
// - 未读红点 + 系统通知：入口图标上的未读数来自 `unread.ts`，通知由 `notify.ts` 的 3s 合并窗口投递。
// 面板自己的轮询继续存在，但它只负责列表展示，不写未读、不弹通知——两处不会重复计数。
import * as React from 'react';

import { resolveEndpoint } from './endpoint.js';
import { FeedWatcher } from './feed-watch.js';
import { formatPrice, formatSignedPercent, normalizeFeed } from './feed.js';
import { NS, registerTexts, type Translate } from './i18n.js';
import { StockPushMainPage } from './main-page.js';
import {
  NotificationCenter,
  notificationPermission,
  planNotification,
  requestNotificationPermission,
  showSystemNotification,
  type NotificationPlan,
} from './notify.js';
import { StockPushPanel, type TabInfoHook } from './panel.js';
import { Styles } from './styles.js';
import {
  getPushPresence,
  isPanelOpen,
  pushFreshEvents,
  replaceEvents,
  subscribePushPresence,
  unreadBadgeText,
} from './unread.js';

/** 需要的 Client 服务；缺任一服务时插件根不激活（DSH 约定）。 */
export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight'];

/** 页签类型在 tab 系统里的唯一标识（也是正文注册的 key），用包名。 */
const TAB_ID = '@stock-push/dsh-plugin';

/** 页签的 kind，`ctx.sidebarRight.openTab` 用它定位类型。 */
const TAB_KIND = 'stock-push';

/** 侧栏底部入口按钮的 id。 */
const ENTRY_ID = 'stock-push';

/** 面板正文注册的槽位。 */
const BODY_SLOT = 'sidebar.right.pane.tab';

/** 侧栏底部动作注册的槽位。 */
const ENTRY_SLOT = 'sidebar.footer.action';

/** 左侧主导航的面板图标列表槽位。 */
const SIDEBAR_LIST_SLOT = 'sidebar.panellist';

/** 主区域的面板槽位（keyed by 面板 id）。 */
const MAIN_SLOT = 'main';

/** 左侧导航面板 id，必须与 main 槽位的 key 完全一致。 */
const PANEL_ID = 'stock-push';

/** feed 路由（同源，Host 半注册；watcher 与面板轮询共用）。 */
const FEED_PATH = '/stock-push/feed';

/** 从槽位 props 里取翻译函数；没有时退回「显示 key」的兜底。 */
function translateOf(props: Record<string, unknown>): Translate {
  const candidate = props['t'];
  if (typeof candidate === 'function') return candidate as Translate;
  return (key: string): string => key;
}

/**
 * 从 `sidebar.right.pane.tab` 的槽位 props 里取宿主下发的 `useTabInfo`。
 * 面板用它拿 `tab.visible`：收起右侧边栏时 docked 正文不会卸载（只是 translateX），
 * 只能靠宿主算好的可见性判断「用户是不是真的在看」。
 * @param props - 正文槽位下发的 props。
 * @returns 宿主 hook；旧宿主没有该 props 时 undefined（面板回退到挂载即可见）。
 */
function tabInfoHookOf(props: Record<string, unknown>): TabInfoHook | undefined {
  const candidate = props['useTabInfo'];
  return typeof candidate === 'function' ? (candidate as TabInfoHook) : undefined;
}

/**
 * 在右侧栏打开股票推送页签。
 *
 * 只调 sidebar-right 的公开导航命令：页签打开后右侧栏会展开；全屏是面板自带的展示模式按钮
 * 负责的事，插件不去改 frame 的呈现状态（`ctx.layout.openRightbar` 是 sidebar-right 席位向
 * frame 的「报告」接口，不是外部控制命令——首次打开会被席位自身在同一 commit 覆盖，
 * 面板已展开时调用还会写坏 track/fullscreen 状态）。
 *
 * 没有会话时右侧栏没有 dock surface，`openTab` 会抛；直接 return，不做任何其它调用，
 * 按钮点击不冒泡成未捕获错误。
 * @param ctx - Client 上下文（`sidebarRight` 已注入）。
 */
function openStockPanel(ctx: any): void {
  try {
    ctx.sidebarRight.openTab(TAB_KIND);
  } catch {
    // 无会话（右侧栏不存在）：点击无副作用
    return;
  }
}

/**
 * 投递一条系统通知：点击时回焦页面并打开本插件页签。
 *
 * 权限/环境不满足时 `showSystemNotification` 返回 false，调用方无需处理——
 * 未读红点已经承担了「有新推送」的提示，通知只是增强。
 * @param plan - 通知标题、正文与去重 tag。
 * @param ctx - Client 上下文（`sidebarRight` 已注入）。
 */
function deliverNotification(plan: NotificationPlan, ctx: any): void {
  showSystemNotification(plan, () => {
    try {
      window.focus();
    } catch {
      // 某些壳里不允许聚焦窗口：忽略，页签仍会打开
    }
    openStockPanel(ctx);
  });
}

/**
 * 入口 / guide / 左侧导航共用图标：折线 + 信号点（描边 currentColor，尺寸随宿主传入）。
 *
 * 左侧导航行会按选中态传 `active`：选中用品牌色、未选中用次级文字色（与宿主其它面板图标一致）；
 * footer 与 guide 不传 active，按未选中色画。
 * @param props - 尺寸与选中态。
 * @returns SVG 图标。
 */
function StockPushGlyph({ size = 18, active = false }: { size?: number; active?: boolean }): React.ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{
        display: 'block',
        color: active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)',
      }}
    >
      {/* 底部基准线 */}
      <path d="M3.5 20h17" />
      {/* 股票折线 */}
      <path d="M5 15.8 9.3 11l3.1 2.7L18.2 7" />
      {/* 末尾的信号点 */}
      <circle cx="18.6" cy="6.4" r="2" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * 侧栏底部入口按钮：宽栏（图标 + 文字）与窄栏（只有图标，带 aria-label）。
 *
 * 图标右上角的未读红点来自共享 store（`unread.ts`），因此面板关着时也会随 watcher 实时变化；
 * 红点是 `pointer-events:none` 的纯展示层，不挡按钮点击。0 条时完全不渲染。
 * @param props - 侧栏下发的宽窄状态、翻译与点击回调。
 * @returns 入口按钮。
 */
function FooterEntry({
  wide,
  t,
  onOpen,
}: {
  wide: boolean;
  t: Translate;
  onOpen: () => void;
}): React.ReactElement {
  const presence = React.useSyncExternalStore(
    subscribePushPresence,
    getPushPresence,
    getPushPresence,
  );
  const badge = unreadBadgeText(presence.unread);
  // 有未读时把条数并进可访问名，读屏用户在窄栏（只有图标）也能听到「N 条未读」。
  const label =
    presence.unread > 0
      ? t('entry.unreadAria', { label: t('entry.label'), count: presence.unread })
      : t('entry.label');
  return (
    <React.Fragment>
      {/* 按钮自带一份样式：面板没打开时入口也不会裸样式 */}
      <Styles />
      <button
        type="button"
        className="dsp-entry"
        data-wide={wide ? 'true' : 'false'}
        aria-label={label}
        title={presence.unread > 0 ? label : t('entry.tooltip')}
        onClick={() => {
          // 首次点击入口就是用户手势：在这里请求通知权限（granted/denied 后不会再请求）
          requestNotificationPermission();
          onOpen();
        }}
      >
        <span className="dsp-entry-icon">
          <StockPushGlyph size={18} />
          {badge !== '' && (
            <span className="dsp-entry-badge" aria-hidden="true">
              {badge}
            </span>
          )}
        </span>
        {wide && <span className="dsp-entry-label">{t('entry.label')}</span>}
      </button>
    </React.Fragment>
  );
}

/**
 * 插件入口：注册文案、页签类型、面板正文与侧栏入口按钮。
 * @param ctx - Client 上下文（依赖的服务已注入）。
 */
export function apply(ctx: any): void {
  // 先注册字典，再 bind：标题/引导页文案都从这里取，切换语言时 thunk 会重新读。
  ctx.effect(() => registerTexts(ctx), 'stock-push: dictionaries');
  const t = ctx.locale.bind(NS);

  // 页签类型：静态声明，仅当这个插件注册着时才在右侧栏出现该 kind。
  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: TAB_ID,
        kind: TAB_KIND,
        title: () => t('title'),
        guide: [
          {
            id: 'feed',
            order: 20,
            title: () => t('title'),
            description: () => t('guideDescription'),
            // 不给 icon 时宿主会用通用 CubeGlyph 占位，视觉上像没做完；这里给本插件的股票折线图标
            icon: StockPushGlyph,
          },
        ],
      }),
    'stock-push: tab type',
  );

  // 面板正文：key 必须等于页签类型 id；locale 让宿主下发 t（切语言时槽位重渲染）。
  ctx.effect(() =>
    ctx.slots.inject(BODY_SLOT, () =>
      ctx.slots.register(
        { name: BODY_SLOT, key: TAB_ID, locale: NS },
        (props: Record<string, unknown>) => (
          <StockPushPanel t={translateOf(props)} useTabInfo={tabInfoHookOf(props)} />
        ),
      ),
    ),
  );

  // 侧栏底部入口：宽栏图标+文字；窄栏只画图标（aria-label 保留可访问名）。
  ctx.effect(() =>
    ctx.slots.inject(ENTRY_SLOT, () =>
      ctx.slots.register(
        { name: ENTRY_SLOT, id: ENTRY_ID, order: 20, locale: NS },
        (props: Record<string, unknown>) => (
          <FooterEntry
            wide={props['wide'] !== false}
            t={translateOf(props)}
            onOpen={() => openStockPanel(ctx)}
          />
        ),
      ),
    ),
  );

  // 左侧主导航入口：Plugins 之后（order 5）、定时任务（10）之前的一行「股票推送」。
  // 行的点击由宿主 sidebar 自己 selectPanel(id)，插件不调 ctx.layout；这里只提供图标。
  ctx.effect(() =>
    ctx.slots.inject(SIDEBAR_LIST_SLOT, () =>
      ctx.slots.register(
        { name: SIDEBAR_LIST_SLOT, id: PANEL_ID, order: 5, label: () => t('title') },
        (props: { size?: number; active?: boolean }) => (
          <StockPushGlyph size={props.size} active={props.active} />
        ),
      ),
    ),
  );

  // 主区域面板：key 必须与 sidebar.panellist 的 id 完全一致；main 槽是 root 作用域，不需要会话。
  // keyed slot 用 try/catch 注册（与 kinemesh 同款：面板冲突时不影响其余插槽）。
  ctx.effect(() =>
    ctx.slots.inject(MAIN_SLOT, () => {
      try {
        return ctx.slots.register(
          { name: MAIN_SLOT, key: PANEL_ID, locale: NS },
          (props: Record<string, unknown>) => <StockPushMainPage t={translateOf(props)} />,
        );
      } catch {
        return () => undefined;
      }
    }),
  );

  // 常驻 feed watcher：面板没打开时也要知道有没有新推送（红点 + 系统通知的数据源）。
  // 与面板内的轮询并存：这里维护独立游标、只负责「新事件 → 未读/通知」；面板轮询只负责列表展示。
  // 全部资源挂在一个 effect 上，插件卸载（或 HMR 重载）时停轮询、清定时器、abort 在飞请求。
  ctx.effect(() => {
    const notifier = new NotificationCenter({
      permission: notificationPermission,
      isPanelOpen,
      plan: (events) =>
        planNotification(events, t, {
          price: formatPrice,
          signedPercent: formatSignedPercent,
        }),
      deliver: (plan) => deliverNotification(plan, ctx),
      setTimer: (callback, ms) => window.setTimeout(callback, ms),
      clearTimer: (handle) => window.clearTimeout(handle),
    });
    const watcher = new FeedWatcher({
      fetchFeed: async (since, signal) => {
        const response = await fetch(resolveEndpoint(`${FEED_PATH}?since=${since}`), {
          headers: { accept: 'application/json' },
          cache: 'no-store',
          signal,
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json().catch(() => undefined);
      },
      normalize: normalizeFeed,
      onStep: (step) => {
        // 基线 / reset：只替换列表并推进游标，不累计未读、不通知（避免启动时把旧事件弹一屏）
        if (step.replace !== null) replaceEvents(step.replace);
        if (step.fresh.length === 0) return;
        // 先计数（面板可见时 store 内部会忽略），再交给通知中心（它自己再判可见性/权限）
        pushFreshEvents(step.fresh);
        notifier.push(step.fresh);
      },
      onError: () => {
        // 单轮失败静默：下一轮自动重试；错误展示仍由面板自己的轮询负责
      },
      setTimer: (callback, ms) => window.setTimeout(callback, ms),
      clearTimer: (handle) => window.clearTimeout(handle),
    });
    watcher.start();
    return () => {
      watcher.stop();
      notifier.dispose();
    };
  }, 'stock-push: feed watcher');
}
