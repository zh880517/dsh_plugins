// attachLeadScope（M2-1 章程 + M4 pre-step @ 路由）：把两样东西挂到 live Agent 的
// per-agent 作用域，同一 disposer 生命周期：
// - agent.ctx.systemPrompt.section(...) 在调用方上下文的作用域注册（agent scope shadow
//   全局同名段，dsh-system-prompt/src/index.ts:414-422/485-494）；返回的即 Cordis effect
//   disposer，由 agent.ctx.effect 包装持有（设计 §6.1 原姿势）。
// - agent.ctx.on('agent/pre-step', router)（M4，设计 §5.2/§6.1）：宿主事件是 agent-scope
//   过滤的 waterfall（dsh-agent/src/runtime-types.ts:339-351；dispatch.ts:94-96/107-118），
//   agent-scoped 监听只收自己 agent 的 step（dsh-scope/src/index.ts:32-38），无需手动过滤。
//   router 由 route.ts 的 createPreStepRouter 造，依赖（库/subagents/时钟）由 Host 注入。
// - LeadScopeRegistry 按 roomId 持有 disposer：同 sessionId 先 dispose 旧注册再挂新
//   （幂等，防 agent 重建后旧 disposer 悬空——startup/resume/clear/compact 全触发源
//   都经 agent/created 重挂）；attachAgentIfRoom 是 agent/created 的过滤入口（在 rooms
//   的挂、不在的不挂）。
import { renderLeadCharter } from './charter.js';
import type { LeadRoom } from './rooms.js';
import { createPreStepRouter, type PreStepHandler, type PreStepRouteDeps } from './route.js';

/** live Agent 的最小形状（ReactLoopAgent 有 id + agent-scoped ctx；宿主源码核实 dsh-agent-loop/src/agent.ts:112-149） */
export interface LeadAgent {
  readonly id: string;
  /**
   * 宿主会话头（M8 / D32）：`header.cwd` 是会话工作区，Host 用它解析临时目录
   * `<cwd>/.teamagents/<roomSessionId>/`。形状按宿主源码核实（bundle 内含
   * `header.cwd`），**可选且全部字段 unknown**——fake ctx / 早期 Agent 可能没有。
   */
  readonly session?: {
    readonly header?: {
      readonly cwd?: unknown;
    };
  };
  readonly ctx: {
    effect(fn: () => unknown): () => void;
    on(event: 'agent/pre-step', handler: PreStepHandler, options?: { prepend?: boolean }): () => void;
    systemPrompt: {
      section(input: { name: string; order: number; text: string }): () => void;
      getSectionOrder(name: string): number;
    };
  };
}

/** attachLeadScope 的依赖：pre-step 路由的库/投递能力（Host 装配，测试给假件） */
export interface LeadScopeDeps {
  readonly route: PreStepRouteDeps;
}

/** 章程段名（agent scope 内注册；与其它段以 name 区分，同名重复注册会抛错——幂等由 registry 保证） */
const CHARTER_SECTION_NAME = 'teamagents:lead-charter';

/**
 * 把章程段与 pre-step @ 路由挂到 live Agent（设计 §6.1：同 disposer 生命周期）。
 * @returns disposer（dispose 章程段 + 摘 pre-step 监听器）
 */
export function attachLeadScope(agent: LeadAgent, room: LeadRoom, deps: LeadScopeDeps): () => void {
  const router = createPreStepRouter(deps.route);
  const disposeSection = agent.ctx.effect(() =>
    agent.ctx.systemPrompt.section({
      name: CHARTER_SECTION_NAME,
      // 槽位按源码核实：TEAM_POLICY 是宿主为中心分配的团队协作段位（SECTION_ORDERS，
      // dsh-system-prompt/src/index.ts:136-173；Agent Teams 的 team:policy 同位）。
      order: agent.ctx.systemPrompt.getSectionOrder('TEAM_POLICY'),
      text: renderLeadCharter(room, room.members),
    }),
  );
  const disposePreStep = agent.ctx.on('agent/pre-step', router);
  return () => {
    disposeSection();
    disposePreStep();
  };
}

/** 按 roomId 持有 disposer 的双保险注册表（Host 装配用；幂等 attach） */
export class LeadScopeRegistry {
  private readonly disposers = new Map<string, () => void>();

  /** 幂等挂载：同 sessionId 先 dispose 旧注册再挂新 */
  attach(agent: LeadAgent, room: LeadRoom, deps: LeadScopeDeps): void {
    this.detach(room.sessionId);
    this.disposers.set(room.sessionId, attachLeadScope(agent, room, deps));
  }

  /** dispose 并移除该房间的挂载（未挂载时是 no-op） */
  detach(sessionId: string): void {
    const dispose = this.disposers.get(sessionId);
    if (dispose === undefined) return;
    this.disposers.delete(sessionId);
    try {
      dispose();
    } catch {
      // 重复释放/宿主已自行清理：忽略（Cordis effect disposer 单发）
    }
  }

  /** 全部卸载（插件停用） */
  detachAll(): void {
    for (const sessionId of [...this.disposers.keys()]) this.detach(sessionId);
  }
}

/** agent/created 过滤重挂的依赖（loadRoom 由 Host 用 rooms.ts 提供） */
export interface AgentAttachDeps {
  loadRoom: (sessionId: string) => LeadRoom | undefined;
  registry: LeadScopeRegistry;
  /** pre-step 路由依赖（Host 装配；同一份给 registry.attach） */
  route: PreStepRouteDeps;
}

/**
 * agent/created 的过滤逻辑：会话是房间才（幂等）重挂章程与 pre-step 路由，不是房间直接
 * 放行不管。触发源覆盖 SessionStartSource 全集（'startup'|'resume'|'clear'|'compact'）。
 */
export function attachAgentIfRoom(agent: LeadAgent, deps: AgentAttachDeps): void {
  const room = deps.loadRoom(agent.id);
  if (room === undefined) return;
  deps.registry.attach(agent, room, { route: deps.route });
}
