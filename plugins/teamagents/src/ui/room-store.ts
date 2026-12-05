// 房间追踪器（M2-3 群聊页签的数据源 + M3-2 roster 新鲜度）：跟踪「当前会话」的房间状态
// 与群消息流，驱动 conversation.view 页签的条件注册（enabled 才注册）与消息轮询。
//
// 节奏（设计 §8.4，aiworkflow store.ts 同款实现策略）：
// - 房间开启 + 页签打开：2000ms 一拍，每拍 state（roster/成员状态，M3-2）+ messages 两请求
//   （同拍；追赶轮被 state 时间闸跳过——积压优先）；页签未选：6000ms 只轮 messages
//   （游标保持新鲜，切页签即满屏；roster 靠打开页签时的 state 轮刷新）；
// - 房间未开启：6000ms 状态探测（外部 enable 也能被发现）；
// - 窗口隐藏 / 无会话：暂停（清定时器，visibilitychange / 会话切换 / 动作通知唤醒）。
// - 游标 = 响应 lastSeq（空批时服务端回房内 MAX，无条件采纳）。正确性依赖「观察到 enabled
//   翻转」：探测轮看到未开启、或 messages 404 → 房间面复位（含 roster）、游标归零重拉全量；
//   未锁定的房间才能删（disable 拒 locked）、重建后 seq 从 1 重新单调，归零重拉自然对齐。
//   不依赖该翻转的深层游标交叉校验（按消息 seq / 去重键核对，同一探测间隙内 disable+enable
//   的竞态）留 M3；dropped > 0 立即再拉一轮（积压追赶，天然有界：每轮至少推进一页）；
// - 连续失败 3 轮（parse 失败按失败计——一轮内任一请求失败即算失败轮；两请求都成功才复位）
//   才向视图暴露 ErrorBanner；messages 404 不算失败——按「房间已被外部 disable」对齐状态。
// 会话身份：sessionId 由 header utilities 槽的捕获组件写入（kinemesh SessionCapture 同款）。
import {
  mergeMessages,
  parseMessagesPage,
  parseRoomState,
  pollDelayOf,
  pollRhythm,
  POLL_OPEN_MS,
  type MemberBarEntry,
  type MessagesPage,
  type RoomMessage,
  type RoomState,
} from './room-logic.js';
import { parsePipelineSnapshot, type PipelineSnapshot } from './pipeline-logic.js';
import { TaHttpError } from './ta-fetch.js';

/**
 * dropped 追赶的连续立即轮上限（防御：服务端异常时「每轮都声称有积压」不应造成紧循环；
 * 200 条/页 → 万条积压才触顶，触顶后回正常节奏继续推进）。
 */
const CATCHUP_MAX_ROUNDS = 50;

/**
 * state 轮的同拍间隔闸（页签打开态）：与 messages 同拍 2s，留 250ms 定时器抖动余量——
 * 距上次成功探测不足间隔的轮（追赶链 / 紧邻翻转的补拉）跳过 state，积压追赶不叠状态请求。
 */
const STATE_POLL_MIN_GAP_MS = POLL_OPEN_MS - 250;

/** 轮询用最小 IO 面（默认实现见 room-api.ts；测试注入假件） */
export interface RoomApi {
  fetchState(sessionId: string): Promise<unknown>;
  fetchMessages(sessionId: string, after: number): Promise<unknown>;
  /**
   * M12：GET /pipeline（可选——旧假件/旧宿主没有该请求面时流水线 UI 不出现）。
   * 只在「房间开启 + 群聊页签打开」时与 state 同拍调用（设计 §22.9：页签未选中不拉）。
   */
  fetchPipeline?(sessionId: string): Promise<unknown>;
}

/** 视图消费的快照（不可变；publish 时换新引用）。 */
export interface RoomTrackerSnapshot {
  sessionId: string | null;
  /** 房间状态：最后一次成功状态探测的结果（false = 未开启/未知） */
  enabled: boolean;
  teamName: string | null;
  memberCount: number;
  /**
   * 名册（成员栏数据源，M3-2）：开启态随 state 轮刷新（页签打开 2s 同拍）；未开启/复位恒 []。
   * 内容未变的 state 轮沿用旧引用（成员行 memo 不闪），变化即换引用驱动重渲染。
   */
  roster: readonly MemberBarEntry[];
  locked: boolean;
  /** 累积群消息（客户端缓冲上限见 room-logic.MESSAGE_BUFFER_LIMIT） */
  messages: readonly RoomMessage[];
  /**
   * M12 流水线快照（开发流水线进度条数据源）：房间开启 + 群聊页签打开时与 state 同拍拉取；
   * null/缺省 = 未拉取（或房间未开启/已复位）；`{enabled:false}` = 已拉取但该房间未声明流水线。
   * 可选字段：旧 tracker 假件/旧快照没有它时按「无流水线」处理（普通房间零变化）。
   */
  pipeline?: PipelineSnapshot | null;
  /**
   * M12-N1：`pipeline` 是否为「上次刷新失败保留的旧快照」（瞬时网络错误/5xx）。
   * true 时进度条淡化展示并要求「上次刷新失败」提示；下一次成功拉取即复位。
   * 404（路由缺失/房间不存在）与契约体畸形不走此标记——直接清空（见 fetchPipeline）。
   */
  pipelineStale?: boolean;
  /** 轮询游标 */
  lastSeq: number;
  /** 本会话房间首轮消息拉取已完成（空态 vs 加载态的依据） */
  initialLoaded: boolean;
  /** 连续失败轮数 */
  failureCount: number;
  /** 最近一次失败（视图层 classifyTaError 分类展示） */
  lastError: unknown;
}

export interface RoomTrackerOptions {
  api: RoomApi;
  /** true = 窗口隐藏；缺省读 document.visibilityState（无 document 的环境恒 visible） */
  hidden?: () => boolean;
}

export interface RoomTracker {
  subscribe(listener: () => void): () => void;
  getSnapshot(): RoomTrackerSnapshot;
  /** 当前会话切换（header 捕获组件驱动）：重置房间面并立即探测 */
  setSession(sessionId: string | null): void;
  /** 群聊页签挂载/卸载（= 页签选中/离开）：true 立即拉一轮 */
  setViewOpen(open: boolean): void;
  /** 立即做一次状态探测（enable/disable 动作成功后由 hero 通知） */
  refresh(): void;
  dispose(): void;
}

/**
 * 建一个追踪器。轮询随第一个订阅者启动、最后一个退订即停（aiworkflow 同款）；
 * dispose 永久停止并摘除 visibilitychange 监听。
 */
export function createRoomTracker(options: RoomTrackerOptions): RoomTracker {
  const { api } = options;
  const hidden = options.hidden ?? (() => (typeof document === 'undefined' ? false : document.visibilityState === 'hidden'));

  let state: RoomTrackerSnapshot = {
    sessionId: null,
    enabled: false,
    teamName: null,
    memberCount: 0,
    roster: [],
    locked: false,
    messages: [],
    pipeline: null,
    pipelineStale: false,
    lastSeq: 0,
    initialLoaded: false,
    failureCount: 0,
    lastError: null,
  };
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let polling = false;
  let viewOpen = false;
  let inFlight = false;
  let wake = false;
  let catchUp = false;
  let catchUpRounds = 0;
  let forceState = false;
  /**
   * 最近一次成功 state 探测的单调时刻（同拍闸用；M3-2 审查 Minor#23：不能用 wall clock——
   * 系统时钟回拨会让 `now - lastStatePollAt >= 闸` 恒 false、roster 静默停刷。performance.now()
   * 单调不受回拨影响；无 performance 的环境回落 Date.now（仅 old-browser 兜底，正常宿主都有）。
   */
  let lastStatePollAt = 0;

  /** 单调时钟（同拍闸专用） */
  const monotonicNow = (): number =>
    typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();

  const publish = (patch: Partial<RoomTrackerSnapshot>): void => {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  };

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const schedule = (): void => {
    clearTimer();
    if (disposed || !polling) return;
    const rhythm = pollRhythm({
      hasSession: state.sessionId !== null,
      enabled: state.enabled,
      viewOpen,
      hidden: hidden(),
    });
    const delay = pollDelayOf(rhythm);
    if (delay === null) return; // paused：清掉定时器，靠驱动事件唤醒
    timer = setTimeout(() => {
      timer = null;
      void tick();
    }, delay);
  };

  // ———— 状态探测 ————

  /** roster 内容比对（引用稳定用：未变沿用旧引用，成员行 memo 不闪） */
  const sameRoster = (left: readonly MemberBarEntry[], right: readonly MemberBarEntry[]): boolean => {
    if (left.length !== right.length) return false;
    return left.every((entry, index) => {
      const other = right[index]!;
      return (
        entry.roleId === other.roleId
        && entry.name === other.name
        && entry.description === other.description
        && entry.color === other.color
        && entry.memberStatus === other.memberStatus
        // M23：statusKind 参与比对——reset_team 后 memberStatus 仍是 not_started，只有 statusKind
        // 从 not_started 变 reset；不比较会让「已重置（还未激活）」徽标滞后到下一次状态变化。
        && entry.statusKind === other.statusKind
        && entry.model === other.model
        // M8：lifecycle 也参与比对——D3 快照语义下房间内一般不变，但一次探测间隙内
        // disable+enable 改选到生命周期不同的同名册时，不比较会让「一次性」小标/「已退场」文案滞留旧值。
        && entry.lifecycle === other.lifecycle
      );
    });
  };

  const applyRoomState = (sessionId: string, parsed: RoomState): void => {
    if (state.sessionId !== sessionId) return; // 迟到响应：会话已切走，丢弃
    if (parsed.enabled) {
      const rosterCount = parsed.roster.length;
      if (!state.enabled) {
        // 新开启（或本会话首见开启）：游标归零重拉全量；本轮直接补拉首屏消息
        //（wake 置位——本探测轮结束后马上跟进，不用等下一档节奏）
        publish({
          enabled: true,
          teamName: parsed.teamName,
          memberCount: rosterCount,
          roster: parsed.roster,
          locked: parsed.locked,
          messages: [],
          pipeline: null,
          pipelineStale: false,
          lastSeq: 0,
          initialLoaded: false,
          failureCount: 0,
          lastError: null,
        });
        wake = true;
      } else {
        // 稳态：roster 进快照（成员状态变化驱动成员栏重渲染）；内容未变沿用旧引用
        const roster = sameRoster(state.roster, parsed.roster) ? state.roster : parsed.roster;
        if (parsed.teamName !== state.teamName || rosterCount !== state.memberCount) {
          // C3：稳态里分组名/人数变了 = 改选分组（disable+enable 落在两次 state 探测之间，
          // 客户端没观察到 enabled 翻转）。旧房间行已被 disable 删掉、新房间 seq 从 1 重来；
          // 不清消息面就会保留旧「群聊已开启，共 N 名成员」system 行，且游标停在旧 lastSeq
          // （新消息 seq 更小，永远拉不到）。复位后同一轮 fetchMessages 会按 lastSeq=0 拉新首屏。
          // （同分组重选：名册快照相同，旧行与新行内容一致，不复位也不可见——不额外放宽条件。）
          publish({
            teamName: parsed.teamName,
            memberCount: rosterCount,
            roster,
            locked: parsed.locked,
            messages: [],
            pipeline: null,
            pipelineStale: false,
            lastSeq: 0,
            initialLoaded: false,
          });
          return;
        }
        publish({ teamName: parsed.teamName, memberCount: rosterCount, roster, locked: parsed.locked });
      }
    } else if (state.enabled) {
      // 外部 disable（另一窗口等）：房间面整体复位
      publish({
        enabled: false,
        teamName: null,
        memberCount: 0,
        roster: [],
        locked: false,
        messages: [],
        pipeline: null,
        pipelineStale: false,
        lastSeq: 0,
        initialLoaded: false,
      });
    }
  };

  // ———— M12 流水线轮询 ————

  /**
   * GET /pipeline（与 state 同拍，仅页签打开态）。失败**静默**：不占用房间失败计数/ErrorBanner
   * （流水线是展示增强，路由缺失/瞬时网络错误不该把整个群聊页签标成故障）。
   *
   * M12-N1 失败分级（避免 2s 轮询下进度条闪断）：
   * - **瞬时网络错误 / 5xx**：保留旧快照并置 `pipelineStale=true`（渲染层淡化 + 「上次刷新失败」
   *   提示）；下一拍成功即复位。无旧快照时什么也不做（等成功）。
   * - **404**（路由缺失/房间不存在）与**契约体畸形**：立即清空（`pipeline=null`）——前者是
   *   「该宿主没有流水线」，后者宁可不显示也不渲染半截/陈旧结构。
   */
  const fetchPipeline = async (sessionId: string): Promise<void> => {
    const fetcher = api.fetchPipeline;
    if (fetcher === undefined) return;
    let body: unknown;
    try {
      body = await fetcher(sessionId);
    } catch (error) {
      if (state.sessionId !== sessionId) return; // 迟到失败：会话已切走
      if (error instanceof TaHttpError && error.status === 404) {
        if (state.pipeline != null || state.pipelineStale === true) publish({ pipeline: null, pipelineStale: false });
        return;
      }
      // 瞬时失败：保留旧快照、标记 stale（无旧快照就保持 null，等下一拍成功）
      if (state.pipeline != null && state.pipelineStale !== true) publish({ pipelineStale: true });
      return;
    }
    if (state.sessionId !== sessionId) return; // 迟到响应：会话已切走，丢弃
    const parsed = parsePipelineSnapshot(body);
    if (parsed === null) {
      // 契约体畸形：立即清空（与 404 同口径）
      if (state.pipeline != null || state.pipelineStale === true) publish({ pipeline: null, pipelineStale: false });
      return;
    }
    publish({ pipeline: parsed, pipelineStale: false });
  };

  const probeState = async (sessionId: string): Promise<void> => {
    const body = await api.fetchState(sessionId);
    const parsed = parseRoomState(body);
    if (parsed === null) throw new Error('无法识别的房间状态响应');
    applyRoomState(sessionId, parsed);
    lastStatePollAt = monotonicNow();
  };

  // ———— 消息拉取 ————

  const fetchMessages = async (sessionId: string, after: number): Promise<void> => {
    const body = await api.fetchMessages(sessionId, after);
    const page: MessagesPage | null = parseMessagesPage(body);
    if (page === null) throw new Error('无法识别的群消息响应');
    if (state.sessionId !== sessionId) return; // 迟到响应：会话已切走，丢弃
    const merged = mergeMessages(state.messages, page.messages);
    publish({
      messages: merged,
      lastSeq: page.lastSeq,
      initialLoaded: true, // 成功一轮即算装载完成（空批也是答案）
    });
    if (page.dropped > 0) catchUp = true; // 积压追赶：下一轮立即
  };

  // ———— 主循环 ————

  /**
   * 一轮 = 状态探测（未开启：唯一请求；开启：页签打开态按同拍闸 2s + forceState 即时）+
   * 消息增量（仅开启态）。两请求独立尝试、统一失败计数：一轮内任一请求失败即失败轮；
   * 全部成功才复位（复位集中在这里，fetchMessages 的成功 publish 不再承担）。
   */
  const runOnce = async (): Promise<void> => {
    catchUp = false; // 本轮消费追赶标记；本轮若再发现 dropped 会重新置位
    const sessionId = state.sessionId;
    if (sessionId === null || hidden()) return;
    const wasEnabled = state.enabled;

    const stateDue =
      !state.enabled
      || forceState
      || (viewOpen && monotonicNow() - lastStatePollAt >= STATE_POLL_MIN_GAP_MS);
    const errors: unknown[] = [];
    if (stateDue) {
      forceState = false;
      try {
        await probeState(sessionId);
      } catch (error) {
        errors.push(error);
      }
      // M12：与 state 同拍拉流水线（仅页签打开态；页签未选中不拉）。失败静默、不占失败计数。
      if (state.sessionId === sessionId && state.enabled && viewOpen) {
        await fetchPipeline(sessionId);
      }
    }
    if (state.enabled) {
      try {
        await fetchMessages(sessionId, state.lastSeq);
        if (!wasEnabled) wake = false; // 翻转轮已在本轮拉过首屏，取消翻转触发的补拉
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length === 0) {
      if (state.failureCount !== 0 || state.lastError !== null) {
        publish({ failureCount: 0, lastError: null }); // 成功轮复位（静默轮不打扰订阅者）
      }
      return;
    }
    const error = errors[0]!;
    if (state.sessionId !== sessionId) return; // 迟到失败：会话已切走
    if (error instanceof TaHttpError && error.status === 404) {
      // 404（messages，或房间已删时的 state）：不是失败，是「房间已被外部删掉」的信号——
      // 复位房间面并对齐状态
      publish({
        enabled: false,
        teamName: null,
        memberCount: 0,
        roster: [],
        locked: false,
        messages: [],
        pipeline: null,
        pipelineStale: false,
        lastSeq: 0,
        initialLoaded: false,
      });
      return;
    }
    publish({ failureCount: state.failureCount + 1, lastError: error });
  };

  const tick = async (): Promise<void> => {
    if (disposed || !polling) return;
    if (inFlight) {
      wake = true; // 一轮在飞：跑完立刻补一轮（refresh/切页签不丢即时性）
      return;
    }
    inFlight = true;
    try {
      await runOnce();
    } finally {
      inFlight = false;
      const catchUpNow = catchUp;
      catchUpRounds = catchUpNow ? catchUpRounds + 1 : 0;
      const immediate = wake || (catchUpNow && catchUpRounds <= CATCHUP_MAX_ROUNDS);
      wake = false;
      if (immediate) void tick(); // 即时补一轮（dropped 追赶或驱动事件）
      else schedule();
    }
  };

  const start = (): void => {
    if (polling) return;
    polling = true;
    void tick();
  };

  const stop = (): void => {
    polling = false;
    clearTimer();
  };

  const onVisibility = (): void => {
    if (!disposed && polling && !hidden()) void tick();
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      if (listeners.size === 1) start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) stop();
      };
    },
    getSnapshot(): RoomTrackerSnapshot {
      return state;
    },
    setSession(sessionId: string | null): void {
      const next = sessionId === null || sessionId === '' ? null : sessionId;
      if (state.sessionId === next) return;
      // 先复位再探测：切会话绝不把上一个房间的消息/页签状态带给下一个；
      // 清掉旧节奏定时器，探测走立即轮（不等旧定时器到点）。
      clearTimer();
      publish({
        sessionId: next,
        enabled: false,
        teamName: null,
        memberCount: 0,
        roster: [],
        locked: false,
        messages: [],
        pipeline: null,
        pipelineStale: false,
        lastSeq: 0,
        initialLoaded: false,
        failureCount: 0,
        lastError: null,
      });
      void tick();
    },
    setViewOpen(open: boolean): void {
      if (viewOpen === open) return;
      viewOpen = open;
      clearTimer(); // 旧节奏的定时器作废，按新状态重排
      if (open) void tick(); // 切进页签立即拉一轮（state 同拍闸会给出新鲜的 roster）
      else schedule(); // 离开页签降回 6s 消息节奏（state 不再轮询）
    },
    refresh(): void {
      forceState = true;
      clearTimer();
      void tick();
    },
    dispose(): void {
      disposed = true;
      stop();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      listeners.clear();
    },
  };
}
