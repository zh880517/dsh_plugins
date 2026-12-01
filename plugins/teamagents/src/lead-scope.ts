// attachLeadScope（M2-1，设计 §6.1）：把 Lead 章程挂到 live Agent 的 per-agent 作用域。
// - agent.ctx.systemPrompt.section(...) 在调用方上下文的作用域注册（agent scope shadow
//   全局同名段，dsh-system-prompt/src/index.ts:414-422/485-494）；返回的即 Cordis effect
//   disposer，由 agent.ctx.effect 包装持有（设计 §6.1 原姿势）。
// - 本任务不挂 pre-step 监听（@路由是 M4；设计 §6.1 的 disposePreStep 部分留到 M4 再加）。
// - LeadScopeRegistry 按 roomId 持有 disposer：同 sessionId 先 dispose 旧注册再挂新
//   （幂等，防 agent 重建后旧 disposer 悬空——startup/resume/clear/compact 全触发源
//   都经 agent/created 重挂）；attachAgentIfRoom 是 agent/created 的过滤入口（在 rooms
//   的挂、不在的不挂）。
import { renderLeadCharter } from './charter.js';
import type { LeadRoom } from './rooms.js';

/** live Agent 的最小形状（ReactLoopAgent 有 id + agent-scoped ctx；宿主源码核实 dsh-agent-loop/src/agent.ts:112-120） */
export interface LeadAgent {
  readonly id: string;
  readonly ctx: {
    effect(fn: () => unknown): () => void;
    systemPrompt: {
      section(input: { name: string; order: number; text: string }): () => void;
      getSectionOrder(name: string): number;
    };
  };
}

/** 章程段名（agent scope 内注册；与其它段以 name 区分，同名重复注册会抛错——幂等由 registry 保证） */
const CHARTER_SECTION_NAME = 'teamagents:lead-charter';

/**
 * 把章程挂到 live Agent（设计 §6.1 的当前形态：只挂 section；pre-step 监听 M4 追加）。
 * @returns disposer（dispose 章程段）。
 */
export function attachLeadScope(agent: LeadAgent, room: LeadRoom): () => void {
  return agent.ctx.effect(() =>
    agent.ctx.systemPrompt.section({
      name: CHARTER_SECTION_NAME,
      // 槽位按源码核实：TEAM_POLICY 是宿主为中心分配的团队协作段位（SECTION_ORDERS，
      // dsh-system-prompt/src/index.ts:136-173；Agent Teams 的 team:policy 同位）。
      order: agent.ctx.systemPrompt.getSectionOrder('TEAM_POLICY'),
      text: renderLeadCharter(room, room.members),
    }),
  );
}

/** 按 roomId 持有 disposer 的双保险注册表（Host 装配用；幂等 attach） */
export class LeadScopeRegistry {
  private readonly disposers = new Map<string, () => void>();

  /** 幂等挂载：同 sessionId 先 dispose 旧注册再挂新 */
  attach(agent: LeadAgent, room: LeadRoom): void {
    this.detach(room.sessionId);
    this.disposers.set(room.sessionId, attachLeadScope(agent, room));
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
}

/**
 * agent/created 的过滤逻辑：会话是房间才（幂等）重挂章程，不是房间直接放行不管。
 * 触发源覆盖 SessionStartSource 全集（'startup'|'resume'|'clear'|'compact'）。
 */
export function attachAgentIfRoom(agent: LeadAgent, deps: AgentAttachDeps): void {
  const room = deps.loadRoom(agent.id);
  if (room === undefined) return;
  deps.registry.attach(agent, room);
}
