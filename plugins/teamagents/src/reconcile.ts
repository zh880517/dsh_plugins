// 房间活性对账（M14 / D63，设计 §24.4）：用宿主 `subagents.listDescendants(roomSessionId)`
// 做**唯一**活性兜底，解掉「漏 subagent/end 事件 → 成员行卡 running、只能人工干预」这条债务。
//
// 证据口径（保守，只认强证据；不可自行放宽）：
// - 一次列举，只认 `kind:'child'` 行的 `id` + `activity`；`kind:'diagnostic'`（坏分支诊断）
//   忽略，未知 activity 形态也不猜。
// - 只有 `activity === 'inactive'` 算有效证据，其口径是「**未在运行（非驻留）**」——只说明
//   当下没有在跑的 run，不保证会话已结束、更不携带结束原因（收口按「未知结束原因」处理）：
//   成员行 `running` 且 child 命中 → 一律置 `idle`（对账不是用户动作，不能替用户结束一轮），
//   并播报一条 system「<名> 已失联（对账纠正）：按结束处理」。
// - child **不在列表里**（宿主明确「缺失的 Session 被省略」）→ 不作为证据，状态不动
//   （目录不可达 / 宿主版本差异都会造成缺失，避免误杀）。
// - 列举抛错 / 服务缺失 / 超时 / 调用取消 → 整体 `unavailable`，**零写入**。
// - 行不是 `running` → 不动作（对账可重复调用、幂等）。
//
// v1.14（M28）：流水线已被删除，对账只剩成员行收口（不再有阶段的兜底暂停）。
// M28-3（§6.6）起有流程结算兜底；v1.16（W1）改为**按失败结算**：`flow_run.pending` 里已经
// `ended` / 失联（本次从 running 纠正为 idle）的成员不再当成成功推进节点，而是调用
// `onMemberSettled(ok=false, reason='对账：成员失联/已结束', kind='lost')`——由引擎等其余在跑
// 成员结算后把流程暂停（`pauseKind=member-failure|lost-members`），由 Lead `flow_run retry` 恢复。
// 只在 reconcile 工具被调用时执行（无定时器/轮询）；派发/中断能力由调用方注入
// （`ReconcileDeps.flow`），没注入就只做成员对账（绝不半残推进）。
//
// 成本纪律：每次触发 ≤1 次 `listDescendants`（读会话目录、不加载/不恢复 Agent），带 5s
// 超时（AbortSignal）；无定时器/轮询。纯逻辑：不 import node:；数据库访问只经
// SqlDatabase/SqlWriter；时钟由 IdGen 注入。
import type { IdGen, SqlWriter } from './db.js';
import { onMemberSettled, readFlowState, type FlowDeps } from './flow.js';
import {
  loadDispatchRoom,
  markMemberInactive,
  postSystemMessage,
  RoomError,
  type DispatchMember,
  type DispatchRoom,
} from './rooms.js';

/**
 * 宿主 `subagents.listDescendants` 的插件侧消费面：返回行形状不在此处钉死（宿主
 * `SubagentDescendantListEntry[]`），本模块只窄化 `kind/id/activity` 三键，其余键忽略。
 * `signal` 由宿主在每次目录读之间检查，取消 → 整个列举 reject。
 */
export type ListDescendantsFn = (rootSessionId: string, signal?: AbortSignal) => Promise<readonly unknown[]>;

/** 对账的外部能力（Host 装配传 ctx.subagents；测试给假件——假件可省略 listDescendants） */
export interface ReconcileDeps {
  readonly openDb: () => SqlWriter;
  /** 系统播报的时间戳来源（与 rooms.ts 的 IdGen 同口径） */
  readonly gen: IdGen;
  /**
   * 宿主 subagents 服务的只读活性面。`listDescendants` 是**可选成员**（M14 / D63）：
   * 旧宿主 / 测试假件不实现时对账返回 `unavailable` 且零写入，调用方沿用旧状态。
   */
  readonly subagents?: { readonly listDescendants?: ListDescendantsFn } | undefined;
  /**
   * 流程结算兜底的推进能力（M28-3 / §6.6）：与 `teamagents_flow_run` 同一组注入（派发 + 中断）。
   * **缺失 = 不做流程结算**：`dispatch.ts` 的自动对账（`refreshRunningMember`，投递前复核 running）
   * 不注入本字段——流程结算只在 Lead 调 `teamagents_reconcile` 时发生；「结算了但不派发」更糟
   * （引擎会把整条后续节点按派发失败快速走完，等于把房间推进成坏状态）。
   */
  readonly flow?: Pick<FlowDeps, 'dispatch' | 'interrupt'> | undefined;
}

/**
 * 活性列举的**服务对象**形状（P0 / 修复轮 3）：只允许传服务对象、以方法调用消费；
 * 不要把 `listDescendants` 解构出来裸调用（宿主实现依赖 `this`，见 readActivities 注释）。
 */
type SubagentsActivitySource = NonNullable<ReconcileDeps['subagents']>;

/** 对账调用的可选参数 */
export interface ReconcileOptions {
  /** 调用方取消信号（Lead 工具传 exec.signal）；已取消 → unavailable 零写入 */
  readonly signal?: AbortSignal;
  /** 列举超时毫秒（缺省 {@link RECONCILE_TIMEOUT_MS}；测试可缩小，生产不传） */
  readonly timeoutMs?: number;
}

/** 列举超时（设计 §24.4「带 5s 超时」——超时即按不可用处理，绝不以猜测替代证据） */
export const RECONCILE_TIMEOUT_MS = 5000;

/** 对账结论：ok = 已按证据处理（可能 0 处改动）；unavailable = 列举不可用、零写入 */
export type ReconcileStatus = 'ok' | 'unavailable';

/** 对账结果（Lead 工具的三态计数直接由此投影） */
export interface ReconcileResult {
  readonly status: ReconcileStatus;
  /** 被纠正的成员行数（一律置回 idle） */
  readonly correctedMembers: number;
  /** 被纠正的成员名（按名册顺序；播报已落库，这里供工具结果与诊断回显） */
  readonly correctedMemberNames: readonly string[];
  /**
   * 流程房间里按「成功/普通结算」处理的成员数（v1.16 起对账不再把 pending 成员当成功结算，
   * 保留该字段与回执兼容；正常恒 0）。
   */
  readonly settledFlowMembers: number;
  /**
   * 流程房间里被对账按**失败**处理（`pending` 中已 `ended` / 失联；v1.16 / W1）的成员数。
   * 0 = 没有卡住的节点（或不是流程房间 / 调用方没注入流程推进能力）。
   */
  readonly failedFlowMembers: number;
  /** unavailable 的原因（status='ok' 时为空串）；调用方据此如实回报「仍按旧状态」 */
  readonly reason: string;
}

/** 零写入的不可用结论 */
function unavailable(reason: string): ReconcileResult {
  return {
    status: 'unavailable',
    correctedMembers: 0,
    correctedMemberNames: [],
    settledFlowMembers: 0,
    failedFlowMembers: 0,
    reason,
  };
}

/** 零改动的成功结论（对账跑通、没有需要纠正的行） */
function nothingToDo(): ReconcileResult {
  return {
    status: 'ok',
    correctedMembers: 0,
    correctedMemberNames: [],
    settledFlowMembers: 0,
    failedFlowMembers: 0,
    reason: '',
  };
}

/**
 * 宿主列举行 → childId → activity 索引：
 * - 只收 `kind === 'child'` 的行（`diagnostic` 是坏分支诊断，不是活性证据）；
 * - `id` 非空字符串、`activity` 是 `running|inactive` 才进索引（未知形态不猜）。
 */
function activityIndex(entries: readonly unknown[]): Map<string, 'running' | 'inactive'> {
  const index = new Map<string, 'running' | 'inactive'>();
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object') continue;
    const row = entry as { kind?: unknown; id?: unknown; activity?: unknown };
    if (row.kind !== 'child') continue;
    if (typeof row.id !== 'string' || row.id === '') continue;
    if (row.activity !== 'running' && row.activity !== 'inactive') continue;
    index.set(row.id, row.activity);
  }
  return index;
}

/** 错误摘要（与 dispatch.ts 的 errorText 同风格：typed 错误附带 code 便于定位） */
function errorText(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' && code !== '' ? `${error.message}（${code}）` : error.message;
  }
  return String(error);
}

/** 调用方信号是否已取消（包一层：避免同一函数里两处直接比较被 TS 窄化掉） */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal !== undefined && signal.aborted;
}

/**
 * 列举的子会话活性：成功给出索引，失败给出不可用原因（绝不抛错、绝不写库）。
 *
 * **P0 纪律（修复轮 3）**：接收 subagents **服务对象**而不是解构出来的裸函数，并且必须
 * **方法调用** `subagents.listDescendants(...)`。宿主 `ctx.subagents` 是 Cordis traceable
 * service proxy，其方法实现（dsh-subagent 运行时 `listDescendants(rootSessionId, signal)`)
 * 内部读 `this.ctx`——只有方法调用才绑定 `this`；解构后裸调用在生产会
 * `TypeError: Cannot read properties of undefined (reading 'ctx')`，被本文件的 catch 吞成
 * 永久 `unavailable`（测试假件若是 arrow function 则永远发现不了）。测试假件已改为依赖
 * `this` 的对象方法，把这一条钉成回归闸门。
 */
async function readActivities(
  subagents: SubagentsActivitySource,
  roomId: string,
  opts: ReconcileOptions,
): Promise<{ ok: true; activities: Map<string, 'running' | 'inactive'> } | { ok: false; reason: string }> {
  const callerSignal = opts.signal;
  if (isAborted(callerSignal)) return { ok: false, reason: '调用已取消，未做任何改动' };
  // 方法存在性检查仍做一次（旧宿主 / 测试假件可缺省）；后续调用点必须经对象方法。
  if (typeof subagents.listDescendants !== 'function') {
    return { ok: false, reason: '宿主 subagents 服务未提供 listDescendants（读不到子会话活性）' };
  }
  const timeoutMs = opts.timeoutMs ?? RECONCILE_TIMEOUT_MS;
  const controller = new AbortController();
  let cancelledByCaller = false;
  const onCallerAbort = (): void => {
    cancelledByCaller = true;
    controller.abort();
  };
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        // 让宿主在下一个目录读之间看到取消（拿不到就等 race 的拒绝兜底）
        controller.abort();
        reject(new Error(`listDescendants 超时（${timeoutMs}ms）`));
      }, timeoutMs);
    });
    // 方法调用（不是解构裸函数）：宿主实现依赖 this，这一点是线上正确性的前提。
    const entries = await Promise.race([subagents.listDescendants(roomId, controller.signal), timeout]);
    // M3 修复轮 2：列举可能在 abort 的同一 tick 内成功返回——返回前再复检一次调用方信号，
    // 命中即按「调用取消」处理，把「取消 → 零写入」的语义补严（不留成功返回的竞态窗口）。
    if (isAborted(callerSignal)) return { ok: false, reason: '调用已取消，未做任何改动' };
    return { ok: true, activities: activityIndex(entries) };
  } catch (error) {
    const reason = timedOut
      ? `宿主列举子会话超时（${timeoutMs}ms）`
      : cancelledByCaller
        ? '调用已取消，未做任何改动'
        : `宿主列举子会话失败：${errorText(error)}`;
    return { ok: false, reason };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
}

/**
 * 流程失败兜底（M28-3 / §6.6 → v1.16 / W1）：flow 房间 `flow_run.pending` 里**已经不再运行**
 * （`ended` / 本次失联纠正为 `idle` / 其它非 running、非 not_started 状态）的成员按失败结算
 * （`onMemberSettled(ok=false, kind='lost')`）——成员被外部中断 / 漏 `subagent/end` 事件时，
 * 节点会永远等一个不会再来事件的成员；对账是这类卡死的唯一人工出口，且绝不把失败当成功推进。
 * - `pending` 里没有可结算的成员 → 0（幂等，可重复调用）；
 * - 调用方没注入推进能力（`ReconcileDeps.flow`）→ 0（不做半残推进，见该字段注释）；
 * - 单条结算抛错只影响该条（引擎事务回滚），不拖垮同一房间的其它对账工作；
 * - 还有其它 running 成员时，引擎只记录失败、不立即暂停；它们结算后按 W1 进入暂停。
 * @returns `{ settled, failed }`（settled 保留为 0；failed 如实回报给工具的 failedFlowMembers）
 */
function settleFlowPending(
  deps: ReconcileDeps,
  room: DispatchRoom,
  lostRoleIds: ReadonlySet<string>,
): { settled: number; failed: number } {
  const capability = deps.flow;
  if (capability === undefined) return { settled: 0, failed: 0 };
  const db = deps.openDb();
  const run = readFlowState(db, room.sessionId);
  if (run === null || run.pending.length === 0) return { settled: 0, failed: 0 };
  // 证据口径：pending 说明流程在等这个角色结算；成员行不再是 running / not_started 说明它
  // 不会再有事件（not_started 可能是派发链还在 await startActivation，保守跳过，避免误杀）。
  const settleable = new Set(
    room.members
      .filter((member) => member.memberStatus !== 'running' && member.memberStatus !== 'not_started')
      .map((member) => member.roleId),
  );
  const targets = run.pending.filter((roleId) => lostRoleIds.has(roleId) || settleable.has(roleId));
  if (targets.length === 0) return { settled: 0, failed: 0 };
  const flowDeps: FlowDeps = { db, now: () => deps.gen.now(), ...capability };
  let failed = 0;
  for (const roleId of targets) {
    try {
      onMemberSettled(flowDeps, {
        roomId: room.sessionId,
        roleId,
        ok: false,
        reason: '对账：成员失联/已结束',
        kind: 'lost',
      });
      failed += 1;
    } catch {
      // 单条结算失败（库异常等）：这一条留给下一次对账，其余成员照常
    }
  }
  return { settled: 0, failed };
}

/**
 * 房间活性对账（M14 / D63，设计 §24.4）：一次 `listDescendants(roomId)` 后按强证据纠正
 * 成员行与流水线闸门；不可用（服务缺失 / 超时 / 列举抛错 / 调用取消）返回 `unavailable`
 * 且**零写入**。可重复调用（幂等）：非 running 行、已被纠正过的行、已暂停的流水线都不再动作。
 *
 * M28-3（§6.6）：成员行收口之后再做一次流程结算兜底（只读 `flow_run` + 引擎的结算钩子），
 * 两者互不影响；都只在本次对账调用里发生。
 *
 * 房间不存在抛 `RoomError('room-not-enabled')`（与 dispatch 同口径；工具层映射三段式）。
 */
export async function reconcileRoom(
  deps: ReconcileDeps,
  roomId: string,
  opts: ReconcileOptions = {},
): Promise<ReconcileResult> {
  const db = deps.openDb();
  const room = loadDispatchRoom(db, roomId);
  if (room === undefined) {
    throw new RoomError(
      'room-not-enabled',
      roomId,
      `会话 ${roomId} 未开启 TeamAgents 群聊`,
      '活性对账只对已开启群聊的房间有意义；先在该会话上开启群聊，或确认会话 id 无误。',
    );
  }

  // 服务缺失 = 不可用（不做任何猜测，也不写库）：调用方沿用旧状态并在结果里如实回报。
  // P0：保留服务对象（不解构函数）——宿主 Cordis service 的方法只在方法调用时绑定 this。
  const subagents = deps.subagents;
  if (typeof subagents?.listDescendants !== 'function') {
    return unavailable('宿主 subagents 服务未提供 listDescendants（读不到子会话活性）');
  }

  // 证据：一次列举（≤1 次/触发）。任何失败都在此返回 unavailable，此前零写入。
  const read = await readActivities(subagents, roomId, opts);
  if (!read.ok) return unavailable(read.reason);
  const activities = read.activities;

  // 候选只在「running 且有 child」的行上取；child 缺失的行没有可核对的活性对象。
  const lostMembers: DispatchMember[] = room.members.filter(
    (member) =>
      member.memberStatus === 'running' &&
      member.childSessionId !== null &&
      activities.get(member.childSessionId) === 'inactive',
  );

  if (lostMembers.length === 0) {
    // 成员行没有可纠正的，但流程节点可能还等在已结束的成员上（M28-3 / §6.6）
    const flow = settleFlowPending(deps, room, new Set());
    return { ...nothingToDo(), settledFlowMembers: flow.settled, failedFlowMembers: flow.failed };
  }

  // 单事务：成员行收口 + 系统播报。写入前已确认证据；`markMemberInactive`
  // 带 child + running 守卫（重复调用/并发事件不覆盖新行），计数以实际落库为准。
  const outcome = db.transaction(() => {
    let correctedMembers = 0;
    const correctedMemberNames: string[] = [];
    const correctedRoleIds: string[] = [];
    for (const member of lostMembers) {
      const changed = markMemberInactive(db, {
        roomId,
        roleId: member.roleId,
        childSessionId: member.childSessionId!,
      });
      if (!changed) continue;
      correctedMembers += 1;
      correctedMemberNames.push(member.name);
      correctedRoleIds.push(member.roleId);
      postSystemMessage(db, roomId, `${member.name} 已失联（对账纠正）：按结束处理`, deps.gen);
    }
    return { correctedMembers, correctedMemberNames, correctedRoleIds };
  })();

  // 成员行已收口：再按流程结算已结束的 pending 成员（读最新名册，不用纠正前的快照）
  const fresh = loadDispatchRoom(db, roomId) ?? room;
  const flow = settleFlowPending(deps, fresh, new Set(outcome.correctedRoleIds));
  return {
    status: 'ok',
    correctedMembers: outcome.correctedMembers,
    correctedMemberNames: outcome.correctedMemberNames,
    settledFlowMembers: flow.settled,
    failedFlowMembers: flow.failed,
    reason: '',
  };
}
