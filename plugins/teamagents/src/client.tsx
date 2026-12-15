// Client 半入口：TeamAgents 的五个 Client 面 ——
// 1. M1-2 配置页：`sidebar.panellist` 出导航行（id `teamagents`）+ `main` 槽同 id 整页面板；
// 2. M2-3 会话捕获：`conversation.session.header.utilities` 渲染空组件，把当前 sessionId
//    喂给 RoomTracker（kinemesh SessionCapture / aiworkflow 胶囊同款机制）；
// 3. M2-3 hero 分组选择：`conversation.hero.options`（空白相位新建会话行右侧的紧凑选项区，
//    session 作用域 list 槽；无宿主占用者，本插件是第一个）——选分组开启房间；
// 4. M2-3 群聊页签：`conversation.view` 条件注册（房间 enabled 才注册，aiworkflow
//    syncRunTab / kinemesh syncPreviewTab 同款动态注册范式）；M3-2 页签内渲染成员栏
//    （Lead 行状态优先读 standardProps 的 useSession 桥，缺席时组件内降级推导）；
// 5. M4-2 @按钮：`conversation.composer.dock` 条件注册（同一 enabled 状态驱动）——输入框
//    卡片下方条目区的 @ 按钮 + 成员选择浮层，插入姿势 captureInsertion+insertText（见
//    ui/mention-dock.tsx）；dock 天然只在非 hero 相位渲染（InputBar.tsx:597-599）。
//
// - React 只从宿主拿（`import * as React from 'react'`），禁止 `react/jsx-runtime`
//   （构建已 alias 到 shim；tsx 全部走 React.createElement 经典转换）；浮层 portal 用的
//   `react-dom` 同样由宿主模块表提供（构建已 external，scripts/build-plugin.mjs:87）；
// - RoomTracker 是全局单例（当前会话的房间状态 + 消息轮询，2s/6s/暂停三档节奏）；
// - conversation.view / composer.dock 都是 session 作用域：槽位运行时下发的 standardProps
//   含 `sessionId` / `useInput` / `inputActions`（slots.ts:395-402 + input.ts:258-293），
//   本文件把同一份 `inputActions`/`useInput` 原样透传给页签与 @ 按钮（同一 per-session 面，
//   不需要跨槽位桥接——报告 §一.2 记录核实链）；
// - 文案在 ui/i18n.ts，REST 走 ui/ta-fetch.ts（ta-fetch 封装）+ ui/room-api.ts；
// - keyed/list 槽用 try/catch 注册（冲突不影响其余插槽，stock-push/kinemesh 同款）。
import * as React from 'react';

import { TeamAgentsGlyph } from './ui/glyph.js';
import { NS, bindTranslate, registerTexts, translateOf } from './ui/i18n.js';
import { TeamAgentsConfigPage } from './ui/config-page.js';
import { HeroOption } from './ui/hero-option.js';
import { TeamChatView } from './ui/chat-view.js';
import { MentionDock } from './ui/mention-dock.js';
import { createTaFlowApi, createTaHeroApi, createTaMemberApi, createTaResetTeamApi, createTaRoomApi, type HeroRoomApi } from './ui/room-api.js';
import { createConfigSessionApi } from './ui/config-session.js';
import type { MemberInterruptApi, ResetTeamApi } from './ui/room-logic.js';
import type { FlowStopApi } from './ui/flow-status.js';
import { createRoomTracker, type RoomTracker } from './ui/room-store.js';

/** 需要的 Client 服务；缺任一服务时插件根不激活（DSH 约定）。 */
export const inject = ['slots', 'locale'];

/** 左侧主导航的面板图标列表槽位。 */
const SIDEBAR_LIST_SLOT = 'sidebar.panellist';

/** 主区域的面板槽位（keyed by 面板 id）。 */
const MAIN_SLOT = 'main';

/** 左侧导航面板 id，必须与 main 槽位的 key 完全一致。 */
const PANEL_ID = 'teamagents';

/** 导航行在 Plugins（5）/ stock-push 之后、aiworkflow（40）之后的顺序位。 */
const PANEL_ORDER = 45;

/** 会话标题栏右侧 utilities 槽（捕获当前 sessionId；kinemesh/aiworkflow 同款）。 */
const HEADER_UTILITIES_SLOT = 'conversation.session.header.utilities';

/** 空白相位新建会话行右侧的紧凑选项区槽（session 作用域 list；宿主无占用者）。 */
const HERO_OPTIONS_SLOT = 'conversation.hero.options';

/** 会话页顶部页签槽（条件注册的群聊页签）。 */
const CONVERSATION_VIEW_SLOT = 'conversation.view';

/** 输入框卡片下方条目区槽（M4-2 条件注册的 @按钮；list 槽，宿主自己的统计胶囊也在这）。 */
const COMPOSER_DOCK_SLOT = 'conversation.composer.dock';

/** 会话捕获条目 id（utilities 槽内不渲染可见节点，顺序位随意——照 kinemesh 取 45）。 */
const SESSION_CAPTURE_ID = 'teamagents-session';

/** hero 选项条目 id（`ta-` 之外条目级命名仍带 teamagents 前缀防撞）。 */
const HERO_ENTRY_ID = 'teamagents-hero';

/** 群聊页签条目 id（conversation.view 的 ViewTab 身份，进 per-session 页签偏好存储）。 */
const CHAT_TAB_ID = 'teamagents-chat';

/** @按钮条目 id（composer.dock 的 list 条目身份；`ta-` 之外条目级命名带 teamagents 前缀防撞）。 */
const MENTION_DOCK_ID = 'teamagents-mention';

/** @按钮在 dock 条目区的顺序位（宿主统计胶囊占 0/1，本插件排在它们之后）。 */
const MENTION_DOCK_ORDER = 20;

/**
 * 页签顺序位：排在原生对话页签（chat=0）与 trajectory（10）之后、aiworkflow 运行图（20）
 * 之前（宿主注册位实测：dsh-client-ui-chat apply.ts / dsh-client-ui-trajectory index.ts）。
 */
const CHAT_TAB_ORDER = 15;

/** hero 选项条目在 options 列表里的顺序位（列表当前无其它占用者，取常规 10）。 */
const HERO_ENTRY_ORDER = 10;

/** 隐形捕获组件：把槽位下发的 sessionId 喂给 tracker（渲染 null，不占布局）。 */
function SessionCapture(props: { sessionId: string | null; tracker: RoomTracker }): null {
  React.useEffect(() => {
    props.tracker.setSession(props.sessionId);
  }, [props.sessionId, props.tracker]);
  return null;
}

/** 测试注入的依赖：只由 {@link applyWithDeps} 接受，生产入口 {@link apply} 一律自建。 */
export interface ApplyDeps {
  tracker?: RoomTracker;
  heroApi?: HeroRoomApi;
  memberApi?: MemberInterruptApi;
  /** 流程运行 IO（状态条「结束流程」；M28-6 替代原 pipelineApi） */
  flowApi?: FlowStopApi;
  /** 团队重置 IO（成员栏头部按钮） */
  resetTeamApi?: ResetTeamApi;
}

/**
 * 插件入口：注册字典、左侧导航行、主区域面板、会话捕获、hero 分组选择与（条件的）群聊页签 / @按钮。
 *
 * **第二个参数一律忽略**（v1.14.8 事故修复）：DSH 0.3.0 起 `apply(ctx, config)` 的 config 是
 * `@deepseek-ai/dsh-client-modules` 的 synced-config Proxy
 * （`src/client/synced-config.ts` 的 `SyncedConfigActivation.config`）——任意**字符串**属性都返回一个
 * `SyncedConfigReference`（`{ get, getSnapshot, subscribe }`），不存在「未配置就是 undefined」。
 * 旧写法 `deps?.tracker ?? createRoomTracker(...)` 会把这个 ref 当成注入的 tracker，
 * `ref.getSnapshot()` 返回 `values['tracker']`（undefined），随后 `undefined.enabled`
 * → `TypeError: Cannot read properties of undefined (reading 'enabled')`，整个
 * `@teamagents/dsh-plugin` client 条目同步失败（插件页「本页面的插件未能完成同步」）。
 * 测试注入改走 {@link applyWithDeps}，生产路径不再读 config 的任何字段。
 *
 * @param ctx - Client 上下文（依赖的服务已注入）。
 * @param _config - DSH 下发的 Config 对象；本插件不声明 Config，值一律不读（见上）。
 */
export function apply(ctx: any, _config?: unknown): void {
  runApply(ctx, undefined);
}

/** 测试入口：显式注入 tracker / IO（生产入口 {@link apply} 不注入）。 */
export function applyWithDeps(ctx: any, deps?: ApplyDeps): void {
  runApply(ctx, deps);
}

/** 两个入口的共同实现。 */
function runApply(ctx: any, deps: ApplyDeps | undefined): void {
  // 先注册字典再 bind：切语言时槽位重渲染，thunk 会重新读。
  const disposeTexts = registerTexts(ctx);
  const t = bindTranslate(ctx);

  // 当前会话的房间追踪器（状态 + 消息轮询）；hero 动作成功后 refresh() 驱动页签重注册。
  const tracker = deps?.tracker ?? createRoomTracker({ api: createTaRoomApi() });
  const heroApi = deps?.heroApi ?? createTaHeroApi();
  const memberApi = deps?.memberApi ?? createTaMemberApi();
  const flowApi = deps?.flowApi ?? createTaFlowApi();
  const resetTeamApi = deps?.resetTeamApi ?? createTaResetTeamApi();
  // v1.15.2 / §39：配置页「新建配置会话」——从 Client 上下文取 uiWorkspace（没有则按钮退化成复制提示词）
  const sessionApi = createConfigSessionApi(() => ctx);

  ctx.effect(() => () => {
    tracker.dispose();
    disposeTexts();
  });

  // ———— 房间会话面（群聊页签 + @按钮）：enabled 才注册（aiworkflow syncRunTab 同款动态注册范式） ————
  // enabled 由状态探测/enable 动作/会话切换驱动（tracker 快照变更即 re-check）；未开启注销两处。
  // dock 的相位由宿主保证：composer.dock 只在非 hero 相位渲染（InputBar.tsx:597-599）。
  let chatTabDispose: (() => void) | null = null;
  let mentionDockDispose: (() => void) | null = null;
  const syncRoomSurfaces = (): void => {
    const enabled = tracker.getSnapshot().enabled;
    try {
      if (enabled) {
        if (chatTabDispose === null) {
          chatTabDispose = ctx.slots.inject(CONVERSATION_VIEW_SLOT, () =>
            ctx.slots.register(
              {
                name: CONVERSATION_VIEW_SLOT,
                id: CHAT_TAB_ID,
                order: CHAT_TAB_ORDER,
                label: () => t('chat.tab.label'),
                locale: NS,
              },
              (props: Record<string, unknown>) => (
                <TeamChatView
                  t={translateOf(props)}
                  sessionId={typeof props.sessionId === 'string' ? props.sessionId : undefined}
                  tracker={tracker}
                  useSession={typeof props.useSession === 'function' ? props.useSession : undefined}
                  inputActions={props.inputActions}
                  useInput={typeof props.useInput === 'function' ? props.useInput : undefined}
                  memberApi={memberApi}
                  flowApi={flowApi}
                  resetTeamApi={resetTeamApi}
                />
              ),
            ),
          );
        }
        if (mentionDockDispose === null) mentionDockDispose = registerMentionDock();
        return;
      }
      if (chatTabDispose !== null) {
        const dispose = chatTabDispose;
        chatTabDispose = null;
        dispose();
      }
      if (mentionDockDispose !== null) {
        const dispose = mentionDockDispose;
        mentionDockDispose = null;
        dispose();
      }
    } catch {
      // 槽位注册失败不阻塞其余插槽
    }
  };

  /** 注册 @按钮（composer.dock list 条目；inputActions/useInput 原样透传） */
  const registerMentionDock = (): () => void =>
    ctx.slots.inject(COMPOSER_DOCK_SLOT, () =>
      ctx.slots.register(
        { name: COMPOSER_DOCK_SLOT, id: MENTION_DOCK_ID, order: MENTION_DOCK_ORDER, locale: NS },
        // key 按会话重置组件状态（切会话时浮层/选中集不带到下一个房间）
        (props: Record<string, unknown>) => (
          <MentionDock
            key={typeof props.sessionId === 'string' ? props.sessionId : 'none'}
            t={translateOf(props)}
            tracker={tracker}
            inputActions={props.inputActions}
            useInput={typeof props.useInput === 'function' ? props.useInput : undefined}
          />
        ),
      ),
    );

  // 首轮（含外部 enable 被发现）与后续每次 enabled 翻转都由订阅驱动两处的注册/注销。
  ctx.effect(() => {
    syncRoomSurfaces();
    const off = tracker.subscribe(syncRoomSurfaces);
    return () => {
      off();
      if (chatTabDispose !== null) {
        const dispose = chatTabDispose;
        chatTabDispose = null;
        dispose();
      }
      if (mentionDockDispose !== null) {
        const dispose = mentionDockDispose;
        mentionDockDispose = null;
        dispose();
      }
    };
  });

  // ———— 会话捕获：utilities 槽常驻（有会话就渲染），切会话驱动 tracker 复位与重探测 ————
  ctx.effect(() =>
    ctx.slots.inject(HEADER_UTILITIES_SLOT, () =>
      ctx.slots.register({ name: HEADER_UTILITIES_SLOT, id: SESSION_CAPTURE_ID, order: 45 }, (props: Record<string, unknown>) => (
        <SessionCapture sessionId={typeof props.sessionId === 'string' ? props.sessionId : null} tracker={tracker} />
      )),
    ),
  );

  // ———— hero 分组选择：空白相位新建会话行右侧（会话有内容即整区消失，锁定天然对齐） ————
  ctx.effect(() =>
    ctx.slots.inject(HERO_OPTIONS_SLOT, () =>
      ctx.slots.register(
        { name: HERO_OPTIONS_SLOT, id: HERO_ENTRY_ID, order: HERO_ENTRY_ORDER, locale: NS },
        (props: Record<string, unknown>) => (
          <HeroOption
            t={translateOf(props)}
            sessionId={typeof props.sessionId === 'string' ? props.sessionId : ''}
            api={heroApi}
            onRoomChanged={() => tracker.refresh()}
          />
        ),
      ),
    ),
  );

  // 左侧主导航行：id 即面板 id；行的点击由宿主 sidebar 自己 selectPanel(id)，插件不调 ctx.layout。
  ctx.effect(() =>
    ctx.slots.inject(SIDEBAR_LIST_SLOT, () =>
      ctx.slots.register(
        { name: SIDEBAR_LIST_SLOT, id: PANEL_ID, order: PANEL_ORDER, label: () => t('panel.label') },
        (props: { size?: number; active?: boolean }) => (
          <TeamAgentsGlyph size={props.size} active={props.active} />
        ),
      ),
    ),
  );

  // 主区域面板：key 必须与 sidebar.panellist 的 id 完全一致；main 槽是 root 作用域，不需要会话。
  // keyed slot 用 try/catch 注册（与 stock-push/kinemesh 同款：面板冲突时不影响其余插槽）。
  ctx.effect(() =>
    ctx.slots.inject(MAIN_SLOT, () => {
      try {
        return ctx.slots.register(
          { name: MAIN_SLOT, key: PANEL_ID, locale: NS },
          (props: Record<string, unknown>) => <TeamAgentsConfigPage t={translateOf(props)} sessionApi={sessionApi} />,
        );
      } catch {
        return () => undefined;
      }
    }),
  );
}
