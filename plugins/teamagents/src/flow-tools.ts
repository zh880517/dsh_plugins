// 流程结构编辑工具（§37 / D91）：teamagents_flow。
// 形态：read 当前图 → 纯函数变换（flow-ops.ts）→ 校验（updateTeam 内部同一套 12 条）→ 整图写回。
// 不新增写路径：所有 op 最终都走 db.updateTeam；画布/复制/导入继续走整图 PUT。
// 错误一律三段式：summary（错在哪）/ hint（正确姿势）/ state（当前图状态）。
import {
  FlowGraphInvalidError,
  createTeam,
  deriveMembersFromGraph,
  getTeam,
  listRoles,
  updateTeam,
  type FlowGraph,
  type IdGen,
  type SqlDatabase,
  type SqlWriter,
  type Team,
} from './db.js';
import { readTeamStoredShape, type StoredTeamShape } from './config-tools.js';
import {
  FlowOpReject,
  addEdge,
  addNode,
  removeEdge,
  removeNode,
  updateEdge,
  updateNode,
  type FlowIdGen,
} from './flow-ops.js';
import { isRoomMemberSession } from './rooms.js';
import { autoLayout } from './ui/flow-logic.js';
import { FieldValidationError, validateFlowGraph, type FlowIssue } from './validation.js';

/** 注册所需能力（host.ts 装配；flowIds 与画布 id 形状一致：n_<8hex> / e_<8hex>） */
export interface FlowToolsDeps {
  openDb: () => SqlWriter;
  gen: IdGen;
  flowIds: FlowIdGen;
}

interface ToolExec {
  readonly agent?: { readonly id?: unknown };
}

interface FlowToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  readonly output: {
    readonly schema: Record<string, unknown>;
    readonly render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }>;
  };
  execute(args: unknown, exec: ToolExec): Promise<unknown>;
}

const ACTIONS = [
  'create',
  'get',
  'add-node',
  'update-node',
  'remove-node',
  'add-edge',
  'update-edge',
  'remove-edge',
  'layout',
  'validate',
] as const;
type Action = (typeof ACTIONS)[number];

/** 动作清单（说明书与一致性测试共用；新增 action 必须同时补 guide 的 flow-ops 章） */
export const FLOW_ACTIONS = ACTIONS;

const ACTION_DESCRIPTION =
  '动作：create 新建流程组（只传 name，Host 建 start→end 最小图）；get 读图摘要；add-node / update-node / remove-node 改节点；add-edge / update-edge / remove-edge 改连线；layout 自动布局；validate 只校验不写。所有写动作成功后返回最新图摘要，不需要再 get。';

/**
 * 注册 teamagents_flow（§37）。与配置工具同口径：非房间成员子代理可见（D26），
 * 库不可用时按「不是成员」→ 可见（不静默隐藏）。
 */
export function registerFlowTools(
  ctx: {
    tools: {
      register(
        definition: FlowToolDefinition,
        options: { when: (context: { agent?: { id?: unknown } }) => boolean },
      ): () => void;
    };
  },
  deps: FlowToolsDeps,
): () => void {
  const when = ({ agent }: { agent?: { id?: unknown } }): boolean => {
    if (typeof agent?.id !== 'string' || agent.id === '') return true;
    try {
      return !isRoomMemberSession(deps.openDb(), agent.id);
    } catch {
      return true;
    }
  };
  const dispose = ctx.tools.register(flowTool(deps), { when });
  return () => {
    try {
      dispose();
    } catch {
      // 重复释放忽略
    }
  };
}

function flowTool(deps: FlowToolsDeps): FlowToolDefinition {
  return {
    name: 'teamagents_flow',
    description:
      '流程任务组的结构化编辑接口（不要手写整图 JSON）：一次改一个节点/一条边，Host 管 id、默认出口与坐标。create 建组 → add-node 加步骤 → add-edge 加分支 → layout 布局；每次返回最新图摘要与 issues。流程的语义、12 条校验与示例见 teamagents_guide（topic: "flow-ops"）。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: [...ACTIONS], description: ACTION_DESCRIPTION },
        teamId: { type: 'string', description: '流程组 id（team-<uuid>）；除 create 外都必填。先 teamagents_team {action:"list"} 取' },
        name: { type: 'string', description: 'create：流程组名（必填）' },
        description: { type: 'string', description: 'create：分组说明（可选，展示用）' },
        prompt: { type: 'string', description: 'create：团队约定（可选，≤4000；开房时注入 Lead 与每个成员章程）' },
        includePrompt: { type: 'boolean', description: 'get：是否带每个节点的提示词全文（缺省 false，只给 promptLength）' },
        type: { type: 'string', enum: ['agent', 'decision'], description: 'add-node：节点类型（agent 派发角色 / decision 由 Lead 选分支）；end 由 create 建' },
        nodeId: { type: 'string', description: 'update-node / remove-node：节点 id（n_<8hex>，从 get 取）' },
        nodeTitle: { type: 'string', description: 'add-node / update-node：节点标题（缺省按类型给「Agent 节点 / 判断节点」）' },
        nodePrompt: { type: 'string', description: 'add-node / update-node：节点提示词（agent/decision 必填；进入节点时注入角色）' },
        roleIds: { type: 'array', items: { type: 'string' }, description: 'add-node / update-node：agent 节点绑定的角色 id（≥1，先 teamagents_role {action:"list"}）' },
        keepSession: { type: 'boolean', description: 'add-node / update-node：这些角色离开本节点后是否保留会话（缺省 false）' },
        maxParallel: {
          type: 'integer',
          minimum: 1,
          maximum: 20,
          description: 'add-node / update-node：同一节点最多同时派发的角色数（1..20，缺省 2）；超出的角色排队，前面的角色成功结算后按顺序补位',
        },
        after: { type: 'string', description: 'add-node：插到哪个节点之后（缺省 = 默认链末端）；Host 把 after→原目标 拆成 after→新节点→原目标' },
        edgeId: { type: 'string', description: 'update-edge / remove-edge：边 id（e_<8hex>，从 get 取）' },
        from: { type: 'string', description: 'add-edge：源节点 id（不能是 end）' },
        to: { type: 'string', description: 'add-edge：目标节点 id（不能是 start）' },
        branchKey: { type: 'string', description: 'add-edge / update-edge：分支键（同源唯一；默认出口恒为 default，其余如 pass/fail）' },
        label: { type: 'string', description: 'add-edge / update-edge：画布与状态条短文案' },
        branchDescription: { type: 'string', description: 'add-edge / update-edge：分支说明（多出口的非默认边必填：什么情况走这条）' },
        isDefault: { type: 'boolean', description: 'add-edge / update-edge：是否设为默认出口（源节点还没有默认出口时自动成为默认）' },
        graph: { type: 'object', description: 'validate：直接校验一份图（不读库、不写库）；省略则校验 teamId 指向的图' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
          teamId: { type: 'string' },
          changed: { type: 'array', items: { type: 'string' } },
          node: { type: 'object', additionalProperties: true },
          edge: { type: 'object', additionalProperties: true },
          issues: { type: 'array', items: { type: 'object', additionalProperties: true } },
          graph: { type: 'object', additionalProperties: true },
        },
        required: ['ok', 'action'],
        additionalProperties: true,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      rejectRoomMemberCaller(deps, exec);
      const input = argsOf(args);
      const action = actionOf(input);
      const db = openOrExplain(deps);
      try {
        if (action === 'create') return createFlow(deps, db, input);
        if (action === 'validate') return validateOnly(deps, db, input);
        const teamId = requiredTeamId(input);
        const loaded = loadFlow(db, teamId);
        if (action === 'get') return jsonSafe({ ok: true, action, teamId, graph: digest(db, loaded.team, loaded.graph, input.includePrompt === true), issues: issuesOf(db, loaded.graph) });
        if (action === 'layout') {
          const next = commitGraph(db, teamId, loaded.graph, deps.gen, true);
          return ok(deps, db, action, teamId, next, { changed: ['layout'] });
        }
        if (action === 'add-node') {
          const result = addNode(loaded.graph, nodeInputOf(input), deps.flowIds);
          const next = commitGraph(db, teamId, result.graph, deps.gen, true);
          return ok(deps, db, action, teamId, next, { changed: ['add-node'], node: nodeView(next, result.node.id) });
        }
        if (action === 'update-node') {
          const result = updateNode(loaded.graph, nodeInputOfUpdate(input));
          const next = commitGraph(db, teamId, result.graph, deps.gen);
          return ok(deps, db, action, teamId, next, { changed: ['update-node'], node: nodeView(next, result.node.id) });
        }
        if (action === 'remove-node') {
          const result = removeNode(loaded.graph, requiredNodeId(input));
          const next = commitGraph(db, teamId, result.graph, deps.gen, true);
          return ok(deps, db, action, teamId, next, { changed: ['remove-node'], node: { id: result.removed.id, title: result.removed.title } });
        }
        if (action === 'add-edge') {
          const result = addEdge(loaded.graph, edgeInputOf(input), deps.flowIds);
          const next = commitGraph(db, teamId, result.graph, deps.gen);
          return ok(deps, db, action, teamId, next, { changed: ['add-edge'], edge: { id: result.edge.id, from: result.edge.from, to: result.edge.to } });
        }
        if (action === 'update-edge') {
          const result = updateEdge(loaded.graph, edgeInputOfUpdate(input));
          const next = commitGraph(db, teamId, result.graph, deps.gen);
          return ok(deps, db, action, teamId, next, { changed: ['update-edge'], edge: { id: result.edge.id, from: result.edge.from, to: result.edge.to } });
        }
        const result = removeEdge(loaded.graph, requiredEdgeId(input));
        const next = commitGraph(db, teamId, result.graph, deps.gen);
        return ok(deps, db, action, teamId, next, { changed: ['remove-edge'], edge: { id: result.removed.id } });
      } catch (error) {
        adaptFlowError(error, db);
      }
    },
  };
}

// ---- 动作实现 ------------------------------------------------------------------

function createFlow(deps: FlowToolsDeps, db: SqlWriter, input: Record<string, unknown>): unknown {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name === '') {
    throw new FlowOpReject('create 需要 name（流程组名）。', '传一个名字，例如 {"action":"create","name":"我的流程"}；建好后再用 add-node 逐步加步骤。');
  }
  const startId = deps.flowIds.nodeId();
  const endId = deps.flowIds.nodeId();
  const graph: FlowGraph = {
    nodes: [
      { id: startId, type: 'start', title: '开始', prompt: '', roles: [], position: { x: 60, y: 140 } },
      { id: endId, type: 'end', title: '结束', prompt: '', roles: [], position: { x: 310, y: 140 } },
    ],
    edges: [{ id: deps.flowIds.edgeId(), from: startId, to: endId, branchKey: 'default', isDefault: true }],
  };
  const team = createTeam(
    db,
    {
      name,
      kind: 'flow',
      graph,
      ...(typeof input.description === 'string' ? { description: input.description } : {}),
      ...(typeof input.prompt === 'string' ? { prompt: input.prompt } : {}),
    },
    deps.gen,
  );
  return jsonSafe({
    ok: true,
    action: 'create',
    teamId: team.id,
    changed: ['create'],
    graph: digest(db, team, graph, false),
    issues: [],
  });
}

function validateOnly(deps: FlowToolsDeps, db: SqlWriter, input: Record<string, unknown>): unknown {
  const raw = input.graph;
  if (raw !== undefined) {
    const graph = parseGraphInput(raw);
    return jsonSafe({ ok: true, action: 'validate', changed: [], issues: issuesOf(db, graph), graph: digest(db, undefined, graph, false) });
  }
  const teamId = requiredTeamId(input);
  const loaded = loadFlow(db, teamId);
  return jsonSafe({ ok: true, action: 'validate', teamId, changed: [], issues: issuesOf(db, loaded.graph), graph: digest(db, loaded.team, loaded.graph, false) });
}

/**
 * 提交：整图写回（updateTeam 内部跑同一套 12 条校验）。
 * `layout=true` 时先自动布局——只有**结构变更**（create / add-node / remove-node / layout）才重排坐标，
 * 改提示词或分支说明不碰画布上用户拖好的位置。
 * 布局复用画布那一份 `ui/flow-logic.autoLayout`（纯函数、确定性）——不另写一套坐标算法。
 */
function commitGraph(db: SqlWriter, teamId: string, graph: FlowGraph, gen: IdGen, layout = false): FlowGraph {
  return updateTeam(db, teamId, { graph: layout ? autoLayout(graph) : graph }, gen)?.graph ?? graph;
}

function ok(
  deps: FlowToolsDeps,
  db: SqlWriter,
  action: Action,
  teamId: string,
  graph: FlowGraph,
  extra: { changed: string[]; node?: unknown; edge?: unknown },
): unknown {
  const team = getTeam(db, teamId);
  if (team === undefined) throw new FlowOpReject(`流程组「${teamId}」写回后读不到了。`, '先 teamagents_team {action:"list"} 确认分组还在。');
  return jsonSafe({
    ok: true,
    action,
    teamId,
    changed: extra.changed,
    ...(extra.node !== undefined ? { node: extra.node } : {}),
    ...(extra.edge !== undefined ? { edge: extra.edge } : {}),
    graph: digest(db, team, graph, false),
    issues: [],
  });
}

// ---- 读图与摘要 ----------------------------------------------------------------

interface LoadedFlow {
  team: Team;
  graph: FlowGraph;
}

function loadFlow(db: SqlDatabase, teamId: string): LoadedFlow {
  const team = getTeam(db, teamId);
  if (team === undefined) {
    throw new FlowOpReject(
      `未找到流程组「${teamId}」。`,
      '先 teamagents_team {action:"list"} 取分组 id（team-<uuid>）；新建用 teamagents_flow {action:"create"}。',
    );
  }
  const stored: StoredTeamShape | undefined = readTeamStoredShape(db, teamId);
  if ((stored?.storedKind ?? team.kind) !== 'flow') {
    throw new FlowOpReject(
      `「${team.name}」是普通任务组，没有流程图。`,
      '普通任务组改成员用 teamagents_team {roleIds}；要流程图请用 teamagents_flow {action:"create"} 新建一个流程组（模式不可互转）。',
    );
  }
  if (stored?.graph === null || stored?.graph === undefined) {
    throw new FlowOpReject(
      `「${team.name}」的流程图数据无法读取。`,
      `原因：${stored?.graphError ?? '图列为空或解析失败'}。用 teamagents_team {action:"update", graph} 重传一份合法图修复，或删了重建。`,
    );
  }
  return { team, graph: stored.graph };
}

function issuesOf(db: SqlDatabase, graph: FlowGraph): FlowIssue[] {
  return validateFlowGraph(graph, new Map(listRoles(db).map((role) => [role.id, role])));
}

function nodeView(graph: FlowGraph, nodeId: string): unknown {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  if (node === undefined) return { id: nodeId };
  return {
    id: node.id,
    type: node.type,
    title: node.title,
    promptLength: node.prompt.length,
    roleIds: node.roles.map((role) => role.roleId),
    ...(node.maxParallel === undefined ? {} : { maxParallel: node.maxParallel }),
  };
}

/** 图摘要（§37.3：每次返回都带，AI 不用再 get；默认不带提示词全文） */
function digest(db: SqlDatabase, team: Team | undefined, graph: FlowGraph, includePrompt: boolean): unknown {
  const names = new Map(listRoles(db).map((role) => [role.id, role.name]));
  return {
    ...(team !== undefined ? { teamId: team.id, name: team.name } : {}),
    nodeCount: graph.nodes.length,
    edgeCount: graph.edges.length,
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      title: node.title,
      roles: node.roles.map((role) => names.get(role.roleId) ?? role.roleId),
      keepSession: node.roles.map((role) => role.keepSession),
      ...(node.maxParallel === undefined ? {} : { maxParallel: node.maxParallel }),
      ...(includePrompt ? { prompt: node.prompt } : { promptLength: node.prompt.length }),
      position: node.position,
    })),
    edges: graph.edges.map((edge) => ({
      id: edge.id,
      from: edge.from,
      to: edge.to,
      branchKey: edge.branchKey,
      isDefault: edge.isDefault === true,
      ...(edge.label !== undefined ? { label: edge.label } : {}),
      ...(edge.description !== undefined ? { description: edge.description } : {}),
    })),
    members: deriveMembersFromGraph(graph).map((roleId) => names.get(roleId) ?? roleId),
  };
}

// ---- 入参归一与错误映射 --------------------------------------------------------

function argsOf(args: unknown): Record<string, unknown> {
  if (args !== null && typeof args === 'object' && !Array.isArray(args)) return args as Record<string, unknown>;
  return {};
}

function actionOf(input: Record<string, unknown>): Action {
  const action = input.action;
  if (typeof action === 'string' && (ACTIONS as readonly string[]).includes(action)) return action as Action;
  if (action === undefined) {
    throw new FlowOpReject('缺少 action。', `action 必填，可选：${ACTIONS.join(' / ')}。`);
  }
  throw new FlowOpReject(
    `未知 action「${String(action)}」。`,
    `action 只能是 ${ACTIONS.join(' / ')} 之一；新建流程组从 create 开始。`,
  );
}

function requiredTeamId(input: Record<string, unknown>): string {
  const teamId = typeof input.teamId === 'string' ? input.teamId.trim() : '';
  if (teamId === '') {
    throw new FlowOpReject('该动作需要 teamId。', 'teamId 形如 team-<uuid>；先 teamagents_team {action:"list"} 或 teamagents_flow {action:"create"}。');
  }
  return teamId;
}

function requiredNodeId(input: Record<string, unknown>): string {
  const nodeId = typeof input.nodeId === 'string' ? input.nodeId.trim() : '';
  if (nodeId === '') {
    throw new FlowOpReject('该动作需要 nodeId。', 'nodeId 形如 n_1a2b3c4d；先 action:get 看当前节点。');
  }
  return nodeId;
}

function requiredEdgeId(input: Record<string, unknown>): string {
  const edgeId = typeof input.edgeId === 'string' ? input.edgeId.trim() : '';
  if (edgeId === '') {
    throw new FlowOpReject('该动作需要 edgeId。', 'edgeId 形如 e_1a2b3c4d；先 action:get 看当前连线。');
  }
  return edgeId;
}

function stringArrayOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((entry): entry is string => typeof entry === 'string');
}

/** maxParallel 入参归一：非数字交给调用方拒绝（范围由 flow-ops 统一校验） */
function maxParallelInputOf(input: Record<string, unknown>): number | undefined {
  const value = input.maxParallel;
  if (value === undefined) return undefined;
  if (typeof value !== 'number') {
    throw new FlowOpReject('maxParallel 必须是 1..20 的整数。', 'maxParallel 传 1..20 的整数（缺省 2）；不要传字符串或布尔值。');
  }
  return value;
}

function nodeInputOf(input: Record<string, unknown>): Parameters<typeof addNode>[1] {
  const maxParallel = maxParallelInputOf(input);
  return {
    type: input.type === 'decision' ? 'decision' : 'agent',
    ...(typeof input.nodeTitle === 'string' ? { title: input.nodeTitle } : {}),
    ...(typeof input.nodePrompt === 'string' ? { prompt: input.nodePrompt } : {}),
    ...(stringArrayOf(input.roleIds) !== undefined ? { roleIds: stringArrayOf(input.roleIds)! } : {}),
    ...(typeof input.keepSession === 'boolean' ? { keepSession: input.keepSession } : {}),
    ...(maxParallel === undefined ? {} : { maxParallel }),
    ...(typeof input.after === 'string' ? { after: input.after } : {}),
  };
}

function nodeInputOfUpdate(input: Record<string, unknown>): Parameters<typeof updateNode>[1] {
  const maxParallel = maxParallelInputOf(input);
  return {
    nodeId: requiredNodeId(input),
    ...(typeof input.nodeTitle === 'string' ? { title: input.nodeTitle } : {}),
    ...(typeof input.nodePrompt === 'string' ? { prompt: input.nodePrompt } : {}),
    ...(stringArrayOf(input.roleIds) !== undefined ? { roleIds: stringArrayOf(input.roleIds)! } : {}),
    ...(typeof input.keepSession === 'boolean' ? { keepSession: input.keepSession } : {}),
    ...(maxParallel === undefined ? {} : { maxParallel }),
  };
}

function edgeInputOf(input: Record<string, unknown>): Parameters<typeof addEdge>[1] {
  const from = typeof input.from === 'string' ? input.from.trim() : '';
  const to = typeof input.to === 'string' ? input.to.trim() : '';
  if (from === '' || to === '') {
    throw new FlowOpReject('add-edge 需要 from 与 to（节点 id）。', '两个 id 都从 action:get 的 nodes 里取。');
  }
  return {
    from,
    to,
    ...(typeof input.branchKey === 'string' ? { branchKey: input.branchKey } : {}),
    ...(typeof input.label === 'string' ? { label: input.label } : {}),
    ...(typeof input.branchDescription === 'string' ? { description: input.branchDescription } : {}),
    ...(typeof input.isDefault === 'boolean' ? { isDefault: input.isDefault } : {}),
  };
}

function edgeInputOfUpdate(input: Record<string, unknown>): Parameters<typeof updateEdge>[1] {
  return {
    edgeId: requiredEdgeId(input),
    ...(typeof input.branchKey === 'string' ? { branchKey: input.branchKey } : {}),
    ...(typeof input.label === 'string' ? { label: input.label } : {}),
    ...(typeof input.branchDescription === 'string' ? { description: input.branchDescription } : {}),
    ...(typeof input.isDefault === 'boolean' ? { isDefault: input.isDefault } : {}),
  };
}

/** validate 的直传图：只认 {nodes, edges} 形状（结构细节交给 validateFlowGraph 判） */
function parseGraphInput(raw: unknown): FlowGraph {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new FlowOpReject('graph 必须是对象。', '形状 {nodes:[…], edges:[…]}；不写图时用 teamId 校验库里那份。');
  }
  const candidate = raw as { nodes?: unknown; edges?: unknown };
  if (!Array.isArray(candidate.nodes) || !Array.isArray(candidate.edges)) {
    throw new FlowOpReject('graph 缺少 nodes / edges 数组。', '形状 {nodes:[{id,type,title,prompt,roles,position}], edges:[{id,from,to,branchKey,isDefault}]}。');
  }
  return candidate as unknown as FlowGraph;
}

function textResult(value: unknown): Array<{ type: 'text'; text: string }> {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }];
}

function jsonSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function openOrExplain(deps: FlowToolsDeps): SqlWriter {
  try {
    return deps.openDb();
  } catch {
    throw new FlowOpReject(
      'TeamAgents 数据库不可用（打开失败）。',
      '先 GET /teamagents/state 看 available / reason；修复后重试。请求未被处理，数据未改动。',
    );
  }
}

function rejectRoomMemberCaller(deps: FlowToolsDeps, exec: ToolExec): void {
  const agentId = exec.agent?.id;
  if (typeof agentId !== 'string' || agentId === '') return;
  try {
    if (isRoomMemberSession(deps.openDb(), agentId)) {
      throw new FlowOpReject(
        '房间成员子代理不能改流程配置。',
        '让 Lead（房间主会话）或普通会话调用 teamagents_flow；成员只处理被派发的任务。',
      );
    }
  } catch (error) {
    if (error instanceof FlowOpReject) throw error;
    // 库不可用：按「不是成员」放行（openOrExplain 会给出三段式）
  }
}

/** 三段式第三段：库状态（计数） */
function libraryState(deps: FlowToolsDeps): string {
  try {
    const db = deps.openDb();
    const teams = db.prepare('SELECT COUNT(*) AS n FROM teams').get() as { n: number };
    const roles = db.prepare('SELECT COUNT(*) AS n FROM roles').get() as { n: number };
    return `当前 ${teams.n} 个分组 · ${roles.n} 个角色；请求未被处理，数据未改动。`;
  } catch {
    return '当前库状态不可读；请求未被处理，数据未改动。';
  }
}

/**
 * 错误 → 三段式。图校验错误优先（第三段用图自身状态），其次是 FlowOpReject，
 * 再是字段校验（第三段用库状态）。
 */
function adaptFlowError(error: unknown, db: SqlWriter): never {
  if (error instanceof FlowGraphInvalidError) {
    throw new Error([error.issue.summary, error.issue.hint, error.graphState].join('\n'));
  }
  if (error instanceof FlowOpReject) {
    const state = graphStateOf(db);
    throw new Error([error.summary, error.hint, state].join('\n'));
  }
  if (error instanceof FieldValidationError) {
    throw new Error([error.issue.summary, error.issue.hint, '请求未被处理，数据未改动。'].join('\n'));
  }
  throw error;
}

function graphStateOf(db: SqlWriter): string {
  const row = db.prepare('SELECT COUNT(*) AS n FROM teams').get() as { n: number };
  return `当前 ${row.n} 个分组；请求未被处理，数据未改动。`;
}
