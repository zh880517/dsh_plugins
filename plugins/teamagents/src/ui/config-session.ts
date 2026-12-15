// 「新建配置会话」入口（v1.15.2 / §39 / D93）：配置页右上角按钮 → 在**创造模式（cordis preset）**
// 新建一个空白会话、跳过去、并把「配置提示词 + 当前配置快照」预填进输入框。
//
// 为什么这么做（D93）：teamagents_guide / flow / role / team 这些工具是给「配 TeamAgents」用的，
// 没必要在每个会话里都出现。与其全局注入，不如给一个显式入口：只有点了这个按钮才进入配置场景。
//
// 依赖 DSH Client 的 `uiWorkspace.startSession(workspaceId, { agentPreset, prompt, whenDraftExists })`
// （`@deepseek-ai/dsh-client-ui-workspace`：建空白会话 + 导航 + requestDraftInitialization）。
// 老版本 DSH 没有该方法时返回 'unsupported'，由调用方退化成「复制提示词」。
//
// 本模块不碰 React / DOM / 时钟：纯逻辑，测试注入假 ctx 与假 clipboard。

/** 配置页当前快照（按钮点击时由页面状态提供） */
export interface ConfigSnapshot {
  roleCount: number;
  teamCount: number;
  /** 流程组：名称 + 节点数（普通组不列） */
  flows: Array<{ name: string; nodeCount: number }>;
}

/** 配置会话使用的 Agent preset：创造模式（DSH 内置 `cordis` 预设，显示名「创造模式」） */
export const CONFIG_SESSION_PRESET = 'cordis';

/** `uiWorkspace.startSession` 的最小消费面（只用到我们传的那几个字段） */
export interface UiWorkspaceSessionLike {
  startSession?: (
    workspaceId: string | undefined,
    options: { agentPreset?: string; prompt?: string; whenDraftExists?: 'replace' | 'append' | 'keep' },
  ) => void;
}

/** Client 上下文的最小消费面（真实 ctx 有 get，测试传假件） */
export interface ClientContextLike {
  get?: (name: string) => unknown;
}

/** 按钮点击的结果：已开新会话 / 当前 DSH 不支持（调用方复制提示词兜底） */
export type ConfigSessionOutcome = 'started' | 'unsupported';

export interface ConfigSessionApi {
  /** 新开一个创造模式会话并预填提示词；返回是否开成功 */
  start(snapshot: ConfigSnapshot): ConfigSessionOutcome;
  /** 兜底用：同一份提示词（复制到剪贴板/展示） */
  prompt(snapshot: ConfigSnapshot): string;
}

/**
 * 生成配置提示词：先给快照（AI 不用先 list 一遍），再给四步做法（取说明书 → 问需求 → 只用工具改 → 汇报）。
 * 快照是「打开会话那一刻」的状态，提示词里明确要求以实际 list 为准，避免陈旧数据误导。
 * @param snapshot - 配置页当前的角色/分组/流程计数
 * @returns 预填进输入框的提示词全文
 */
export function buildConfigSessionPrompt(snapshot: ConfigSnapshot): string {
  const flows =
    snapshot.flows.length === 0
      ? '暂无流程组'
      : `流程组：${snapshot.flows.map((flow) => `${flow.name}（${flow.nodeCount} 节点）`).join('、')}`;
  return [
    `我要用 TeamAgents 调整配置。当前快照：角色 ${snapshot.roleCount} 个 · 分组 ${snapshot.teamCount} 个；${flows}。`,
    '',
    '请按这个顺序做：',
    '1. 先调 teamagents_guide {action:"list"} 看目录，取 overview；需要时再取 roles / teams-plain / teams-flow / flow-ops。',
    '2. 先问我这次要改什么（加或改哪个角色、哪条流程、哪段团队约定），不要自行猜测改动范围。',
    '3. 改动只用工具：角色用 teamagents_role、普通组用 teamagents_team、流程组的节点与连线用 teamagents_flow（不要手写整图 JSON）。',
    '4. 改完告诉我：改了什么（对象与字段）、影响哪些分组、以及怎么用（新开会话时选哪个分组；已开启的房间需要重开才生效）。',
    '',
    '快照来自打开这个会话的时刻；如果你 list 到的与它不一致，以实际数据为准。',
  ].join('\n');
}

/**
 * 建配置会话的适配器：从 Client 上下文取 `uiWorkspace` 并调用 `startSession`。
 * 取不到服务、方法缺失、调用抛错一律返回 'unsupported'（绝不把异常抛给按钮）。
 * @param getContext - 返回当前 Client 上下文（可为 null：插件未就绪）
 * @returns 供配置页调用的 API
 */
export function createConfigSessionApi(getContext: () => ClientContextLike | null | undefined): ConfigSessionApi {
  return {
    prompt: buildConfigSessionPrompt,
    start(snapshot: ConfigSnapshot): ConfigSessionOutcome {
      const context = getContext();
      const workspace = context?.get?.('uiWorkspace') as UiWorkspaceSessionLike | undefined;
      if (workspace === undefined || typeof workspace.startSession !== 'function') return 'unsupported';
      try {
        workspace.startSession(undefined, {
          agentPreset: CONFIG_SESSION_PRESET,
          prompt: buildConfigSessionPrompt(snapshot),
          // 新会话通常是空草稿；显式 replace 保证旧草稿不会和新提示词拼在一起
          whenDraftExists: 'replace',
        });
        return 'started';
      } catch {
        return 'unsupported';
      }
    },
  };
}
