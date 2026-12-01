// 房间服务（M2-1）：enable/disable 校验链、房间行 + 成员快照落库、Lead 三件工具的数据面。
// 纯逻辑：不 import node:；数据库访问只经 SqlWriter 接口；时钟由 IdGen 注入；
// 会话存在/空白判定由 Host 注入回调（sessionLookup / sessionBlankCheck）——宿主的官方
// 只读面（sessionQuery）不进本层，测试给确定性假件。三段式报错的 summary/hint 在本层产出，
// state 段由 describeRoomError 统一补齐（路由与 Agent 工具共用一份文案）。
import {
  assertRolesExist,
  getRole,
  getTeam,
  type IdGen,
  type Role,
  type SqlDatabase,
  type SqlWriter,
  type Team,
} from './db.js';

/** 房间成员快照（enable 时从角色库复制；此后角色库编辑不影响房间，设计 §4.3） */
export interface RoomMemberSnapshot {
  name: string;
  description: string;
  prompt: string;
  provider: string;
  model: string;
  reasoningEffort: string;
  color: string;
}

/** REST/工具输出的名册行（GET /teamagents/sessions/:id 的 roster 契约形状） */
export interface RoomRosterEntry {
  roleId: string;
  name: string;
  description: string;
  color: string;
  memberStatus: string;
}

/** enable 成功后回给路由的房间摘要 */
export interface EnabledRoom {
  sessionId: string;
  teamName: string | null;
  memberCount: number;
}

/** 章程渲染所需的房间输入（lead-scope.ts / charter.ts 消费） */
export interface LeadRoom {
  sessionId: string;
  teamName: string | null;
  members: Array<RoomMemberSnapshot & { roleId: string }>;
}

/** 房间操作的可预期失败：400 三段式；code 供路由与工具选 state 文案 */
export type RoomErrorCode =
  | 'session-not-found'
  | 'session-not-blank'
  | 'already-enabled'
  | 'team-not-found'
  | 'team-empty'
  | 'roles-empty'
  | 'roles-duplicate'
  | 'room-not-enabled'
  | 'room-locked';

/** 房间层错误（summary/hint 在本层，state 由 describeRoomError 按 code + sessionId 补） */
export class RoomError extends Error {
  constructor(
    readonly code: RoomErrorCode,
    readonly sessionId: string,
    readonly summary: string,
    readonly hint: string,
  ) {
    super(summary);
  }
}

/** enable 的外部能力注入（Host 装配用 sessionQuery 实现，测试给假件） */
export interface RoomEnableDeps {
  /** 会话存在（宿主只读面；找不到返回 false） */
  sessionLookup: (sessionId: string) => Promise<boolean>;
  /** 会话空白（尚无任何 user/message 事件） */
  sessionBlankCheck: (sessionId: string) => Promise<boolean>;
  /** 时钟（IdGen.now） */
  gen: IdGen;
}

interface RoomRow {
  id: string;
  team_id: string | null;
  team_name: string | null;
  status: string;
  enabled_at: string;
  last_activity: string;
}

interface RoomMemberRow {
  room_id: string;
  role_id: string;
  snapshot: string;
  child_session_id: string | null;
  child_name: string | null;
  member_status: string;
  joined_at: string | null;
  last_active_at: string | null;
  dispatch_count: number;
}

interface RoomMessageRow {
  room_id: string;
  seq: number;
  kind: string;
  author_role_id: string | null;
  author_name: string;
  content: string;
  ts: string;
  source_session: string | null;
  source_seq: number | null;
  meta: string | null;
}

/** 快照列的 json 键序与 Role 字段一一对应（camelCase 出接口，设计 §4.3） */
function snapshotOfRole(role: Role): string {
  return JSON.stringify({
    name: role.name,
    description: role.description,
    prompt: role.prompt,
    provider: role.provider,
    model: role.model,
    reasoningEffort: role.reasoningEffort,
    color: role.color,
  });
}

/** 快照 json → 成员视图（坏 json 不抛：缺字段退回空值，名册不崩） */
function memberSnapshotOf(row: RoomMemberRow): RoomMemberSnapshot {
  let parsed: Partial<RoomMemberSnapshot> = {};
  try {
    parsed = JSON.parse(row.snapshot) as Partial<RoomMemberSnapshot>;
  } catch {
    // 历史坏数据退回空快照，读路径不因此崩溃
  }
  return {
    name: typeof parsed.name === 'string' ? parsed.name : '',
    description: typeof parsed.description === 'string' ? parsed.description : '',
    prompt: typeof parsed.prompt === 'string' ? parsed.prompt : '',
    provider: typeof parsed.provider === 'string' ? parsed.provider : '',
    model: typeof parsed.model === 'string' ? parsed.model : '',
    reasoningEffort: typeof parsed.reasoningEffort === 'string' ? parsed.reasoningEffort : '',
    color: typeof parsed.color === 'string' ? parsed.color : '',
  };
}

function getRoomRow(db: SqlDatabase, sessionId: string): RoomRow | undefined {
  return db.prepare('SELECT id, team_id, team_name, status, enabled_at, last_activity FROM rooms WHERE id = ?').get(
    sessionId,
  ) as RoomRow | undefined;
}

function listRoomMemberRows(db: SqlDatabase, roomId: string): RoomMemberRow[] {
  return db
    .prepare('SELECT room_id, role_id, snapshot, child_session_id, child_name, member_status, joined_at, last_active_at, dispatch_count FROM room_members WHERE room_id = ? ORDER BY role_id ASC')
    .all(roomId) as RoomMemberRow[];
}

/** 房间是否存在（工具 when 条件每 step 派生 Lead 集合用，设计 §6.2） */
export function roomExists(db: SqlDatabase, sessionId: string): boolean {
  return getRoomRow(db, sessionId) !== undefined;
}

/** 读章程所需的房间（rooms + 成员快照投影）；未开启返回 undefined */
export function loadLeadRoom(db: SqlDatabase, sessionId: string): LeadRoom | undefined {
  const row = getRoomRow(db, sessionId);
  if (row === undefined) return undefined;
  return {
    sessionId: row.id,
    teamName: row.team_name,
    members: listRoomMemberRows(db, row.id).map((member) => ({
      roleId: member.role_id,
      ...memberSnapshotOf(member),
    })),
  };
}

/** 已开启过的统一拒绝文案（外层检查与事务内并发复查共用，避免两份漂移） */
function raiseAlreadyEnabled(sessionId: string): never {
  throw new RoomError(
    'already-enabled',
    sessionId,
    `会话 ${sessionId} 已开启过 TeamAgents 群聊`,
    '先 POST /teamagents/sessions/' + sessionId + '/disable 取消当前房间（仅首条用户消息前可取消），再重新开启。',
  );
}

/**
 * 开启房间（校验链全 400 三段式，顺序固定：会话存在 → 空白 → 未开启过 → 分组/角色有效）。
 * 动作（单事务）：插 rooms 行 + room_members 快照（全员 not_started，**不拉起任何子代理**，
 * D13 惰性）+ 落一条 system 消息「群聊已开启，共 N 名成员」。
 */
export async function enableRoom(
  db: SqlWriter,
  input: { sessionId: string; teamId?: string; roleIds?: string[] },
  deps: RoomEnableDeps,
): Promise<EnabledRoom> {
  const sessionId = input.sessionId;
  if (!(await deps.sessionLookup(sessionId))) {
    throw new RoomError(
      'session-not-found',
      sessionId,
      `会话 ${sessionId} 不存在`,
      '确认会话 id 无误（它必须是一个已存在的 DSH 会话）后再开启。',
    );
  }
  if (!(await deps.sessionBlankCheck(sessionId))) {
    throw new RoomError(
      'session-not-blank',
      sessionId,
      `会话 ${sessionId} 不是空白会话（已有用户消息）`,
      'TeamAgents 只能在新建的空白会话上开启；请换一个新建会话操作。',
    );
  }
  if (getRoomRow(db, sessionId) !== undefined) raiseAlreadyEnabled(sessionId);

  let teamId: string | null;
  let teamName: string | null;
  let roleIds: readonly string[];
  if (input.teamId !== undefined) {
    const team: Team | undefined = getTeam(db, input.teamId);
    if (team === undefined) {
      throw new RoomError(
        'team-not-found',
        sessionId,
        `预分组 ${input.teamId} 不存在`,
        '它可能已被删除；GET /teamagents/teams 查看当前列表后换一个分组。',
      );
    }
    if (team.roles.length === 0) {
      throw new RoomError(
        'team-empty',
        sessionId,
        `预分组「${team.name}」名册为空`,
        '空分组无法建群；先 PUT /teamagents/teams/' + team.id + ' 给它配置 roleIds，或改用手选角色方式开启。',
      );
    }
    teamId = team.id;
    teamName = team.name;
    roleIds = team.roles.map((entry) => entry.roleId);
  } else {
    teamId = null;
    teamName = null;
    roleIds = input.roleIds ?? [];
    // 服务层防线：REST 层的 readRoomEnableInput 只挡得住走路由的请求；直调本函数
    // （M3 工具/内部装配）也得满足校验链的「roleIds 非空且全部存在」——空名单会建出
    // 0 成员房间，重复项会撞 PK(room_id, role_id) 裸 500。
    if (roleIds.length === 0) {
      throw new RoomError(
        'roles-empty',
        sessionId,
        '手选角色清单（roleIds）为空',
        '开启房间至少要选一个角色；GET /teamagents/roles 查看有效 id 后按期望顺序提交。',
      );
    }
    const seen = new Set<string>();
    for (const roleId of roleIds) {
      if (seen.has(roleId)) {
        throw new RoomError(
          'roles-duplicate',
          sessionId,
          `roleIds 含重复项：${roleId}`,
          '同一角色在一个房间里只能出现一次；去掉重复 id 后按期望顺序重排提交。',
        );
      }
      seen.add(roleId);
    }
    assertRolesExist(db, roleIds); // 无效 id → UnknownRoleIdsError（路由已有 400 映射）
  }

  const now = deps.gen.now();
  return db.transaction(() => {
    // 并发兜底复查：两个 enable 在 await 边界交错、都通过外层检查时（未来在检查与
    // 事务之间插入 await 即可出现），输家在这里得到 400 三段式，而不是撞 PRIMARY KEY。
    if (getRoomRow(db, sessionId) !== undefined) raiseAlreadyEnabled(sessionId);
    db.prepare('INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity) VALUES (?, ?, ?, ?, ?, ?)').run(
      sessionId,
      teamId,
      teamName,
      'active',
      now,
      now,
    );
    const insertMember = db.prepare(
      'INSERT INTO room_members (room_id, role_id, snapshot, child_session_id, child_name, member_status, joined_at, last_active_at, dispatch_count) VALUES (?, ?, ?, NULL, NULL, ?, NULL, NULL, 0)',
    );
    for (const roleId of roleIds) {
      insertMember.run(sessionId, roleId, snapshotOfRole(getRole(db, roleId)!), 'not_started');
    }
    insertRoomMessage(db, {
      roomId: sessionId,
      kind: 'system',
      authorRoleId: null,
      authorName: 'TeamAgents',
      content: `群聊已开启，共 ${roleIds.length} 名成员`,
      ts: now,
      sourceSession: null,
      sourceSeq: null,
      meta: null,
    });
    return { sessionId, teamName, memberCount: roleIds.length };
  })();
}

/**
 * 取消房间（仅未锁定时）：删 rooms + room_members + room_messages（未锁定的房间没有
 * 有价值的投影，全删）；已锁定（存在 kind=user 的消息行）→ 400 三段式。
 */
export function disableRoom(db: SqlWriter, sessionId: string): void {
  if (getRoomRow(db, sessionId) === undefined) {
    throw new RoomError(
      'room-not-enabled',
      sessionId,
      `会话 ${sessionId} 未开启 TeamAgents 群聊`,
      '没有可取消的房间；GET /teamagents/sessions/' + sessionId + ' 确认当前状态。',
    );
  }
  if (isRoomLocked(db, sessionId)) {
    throw new RoomError(
      'room-locked',
      sessionId,
      `房间 ${sessionId} 已锁定（已有用户消息）`,
      '首条用户消息后名册锁定，不能再取消分组；房间会随会话自然归档。',
    );
  }
  db.transaction(() => {
    db.prepare('DELETE FROM room_messages WHERE room_id = ?').run(sessionId);
    db.prepare('DELETE FROM room_members WHERE room_id = ?').run(sessionId);
    db.prepare('DELETE FROM rooms WHERE id = ?').run(sessionId);
  })();
}

/** 锁定判定：存在 kind=user 的 room_messages 行（M2-2 投影落地前恒 false，本函数是唯一判定口径） */
export function isRoomLocked(db: SqlDatabase, sessionId: string): boolean {
  return db.prepare('SELECT 1 AS one FROM room_messages WHERE room_id = ? AND kind = ? LIMIT 1').get(sessionId, 'user') !== undefined;
}

/** 房间消息总数（state 路由的 counts.messages） */
export function countRoomMessages(db: SqlDatabase, sessionId: string): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM room_messages WHERE room_id = ?').get(sessionId) as { n: number };
  return row.n;
}

/** GET /teamagents/sessions/:id 的两态契约：未开启 {enabled:false}；已开启见 RoomStateEnabled */
export type RoomState = { enabled: false } | RoomStateEnabled;

export interface RoomStateEnabled {
  enabled: true;
  teamName: string | null;
  roster: RoomRosterEntry[];
  locked: boolean;
  counts: { messages: number };
}

/** 房间状态（页签 sync 与成员栏数据源，设计 §13.2） */
export function getRoomState(db: SqlDatabase, sessionId: string): RoomState {
  const row = getRoomRow(db, sessionId);
  if (row === undefined) return { enabled: false };
  const members = listRoomMemberRows(db, row.id);
  return {
    enabled: true,
    teamName: row.team_name,
    roster: members.map((member) => {
      const snapshot = memberSnapshotOf(member);
      return {
        roleId: member.role_id,
        name: snapshot.name,
        description: snapshot.description,
        color: snapshot.color,
        memberStatus: member.member_status,
      };
    }),
    locked: isRoomLocked(db, row.id),
    counts: { messages: countRoomMessages(db, row.id) },
  };
}

interface RoomMessageInsert {
  roomId: string;
  kind: 'user' | 'lead' | 'member' | 'system';
  authorRoleId: string | null;
  authorName: string;
  content: string;
  ts: string;
  sourceSession: string | null;
  sourceSeq: number | null;
  meta: string | null;
}

/** 插一条房间消息：seq 取房内 MAX(seq)+1（单连接 Host 半，无并发竞争） */
function insertRoomMessage(db: SqlWriter, message: RoomMessageInsert): number {
  const max = db.prepare('SELECT COALESCE(MAX(seq), 0) AS max FROM room_messages WHERE room_id = ?').get(
    message.roomId,
  ) as { max: number };
  const seq = max.max + 1;
  db.prepare(
    'INSERT INTO room_messages (room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    message.roomId,
    seq,
    message.kind,
    message.authorRoleId,
    message.authorName,
    message.content,
    message.ts,
    message.sourceSession,
    message.sourceSeq,
    message.meta,
  );
  db.prepare('UPDATE rooms SET last_activity = ? WHERE id = ?').run(message.ts, message.roomId);
  return seq;
}

/** Lead 群内发言（teamagents_post 的数据面）：落 lead 气泡，source 空、meta 无，返回房内 seq */
export function postLeadMessage(db: SqlWriter, sessionId: string, content: string, gen: IdGen): number {
  if (getRoomRow(db, sessionId) === undefined) {
    throw new RoomError(
      'room-not-enabled',
      sessionId,
      `会话 ${sessionId} 未开启 TeamAgents 群聊`,
      '只有房间的 Lead 能调用 teamagents_post；先在该会话上开启群聊再发言。',
    );
  }
  return db.transaction(() =>
    insertRoomMessage(db, {
      roomId: sessionId,
      kind: 'lead',
      authorRoleId: null,
      authorName: 'Lead',
      content,
      ts: gen.now(),
      sourceSession: null,
      sourceSeq: null,
      meta: null,
    }),
  )();
}

/** rosterSummary 输出的名册行（teamagents_roster 契约） */
export interface RosterSummaryEntry extends RoomRosterEntry {
  dispatchCount: number;
  lastMessage: { seq: number; kind: string; ts: string; content: string } | null;
}

/** teamagents_roster 的数据面：名册 + 状态 + 每人最近一条消息摘要（内容截断到摘要长度） */
export function rosterSummary(db: SqlDatabase, sessionId: string): {
  room: { sessionId: string; teamName: string | null; memberCount: number };
  locked: boolean;
  roster: RosterSummaryEntry[];
} {
  const row = getRoomRow(db, sessionId);
  if (row === undefined) {
    throw new RoomError(
      'room-not-enabled',
      sessionId,
      `会话 ${sessionId} 未开启 TeamAgents 群聊`,
      '只有房间的 Lead 能查看名册；先在该会话上开启群聊。',
    );
  }
  const lastByRole = new Map<string, RoomMessageRow>();
  const messages = db
    .prepare('SELECT room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta FROM room_messages WHERE room_id = ? ORDER BY seq ASC')
    .all(sessionId) as RoomMessageRow[];
  for (const message of messages) {
    if (message.author_role_id !== null) lastByRole.set(message.author_role_id, message);
  }
  const members = listRoomMemberRows(db, row.id);
  return {
    room: { sessionId: row.id, teamName: row.team_name, memberCount: members.length },
    locked: isRoomLocked(db, row.id),
    roster: members.map((member) => {
      const snapshot = memberSnapshotOf(member);
      const last = lastByRole.get(member.role_id);
      return {
        roleId: member.role_id,
        name: snapshot.name,
        description: snapshot.description,
        color: snapshot.color,
        memberStatus: member.member_status,
        dispatchCount: member.dispatch_count,
        lastMessage:
          last === undefined
            ? null
            : { seq: last.seq, kind: last.kind, ts: last.ts, content: digest(last.content) },
      };
    }),
  };
}

/** roomContext 输出的消息行（teamagents_room_context 契约） */
export interface RoomContextMessage {
  seq: number;
  kind: string;
  authorRoleId: string | null;
  authorName: string;
  content: string;
  ts: string;
}

/** teamagents_room_context 的数据面：最近 N 条群消息（倒序取、正序返），带房间头 */
export function roomContext(
  db: SqlDatabase,
  sessionId: string,
  limit: number,
): { room: { sessionId: string; teamName: string | null }; messages: RoomContextMessage[] } {
  const row = getRoomRow(db, sessionId);
  if (row === undefined) {
    throw new RoomError(
      'room-not-enabled',
      sessionId,
      `会话 ${sessionId} 未开启 TeamAgents 群聊`,
      '只有房间的 Lead 能读取群上下文；先在该会话上开启群聊。',
    );
  }
  const rows = db
    .prepare('SELECT room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta FROM room_messages WHERE room_id = ? ORDER BY seq DESC LIMIT ?')
    .all(sessionId, limit) as RoomMessageRow[];
  return {
    room: { sessionId: row.id, teamName: row.team_name },
    messages: rows.reverse().map((message) => ({
      seq: message.seq,
      kind: message.kind,
      authorRoleId: message.author_role_id,
      authorName: message.author_name,
      content: message.content,
      ts: message.ts,
    })),
  };
}

/** 名册摘要里每条消息的内容截断（摘要语义，不搬全文） */
const ROSTER_DIGEST_CHARS = 160;

function digest(content: string): string {
  return content.length <= ROSTER_DIGEST_CHARS ? content : `${content.slice(0, ROSTER_DIGEST_CHARS - 1)}…`;
}

/** 三段式的 state 段（路由 400 与工具自愈共用同一份文案，按 code 选用） */
export function roomErrorState(code: RoomErrorCode, sessionId: string): string {
  switch (code) {
    case 'session-not-found':
      return `请求未被处理，数据未改动；宿主里没有会话 ${sessionId}。`;
    case 'session-not-blank':
      return '请求未被处理，数据未改动；该会话已有用户消息，不再空白。';
    case 'already-enabled':
      return `该会话已是 TeamAgents 房间（GET /teamagents/sessions/${sessionId} 可查看名册）。`;
    case 'team-not-found':
    case 'team-empty':
      return '请求未被处理，数据未改动；分组校验未通过。';
    case 'roles-empty':
    case 'roles-duplicate':
      return '请求未被处理，数据未改动；手选角色清单校验未通过。';
    case 'room-not-enabled':
      return `该会话尚未开启 TeamAgents 群聊（GET /teamagents/sessions/${sessionId} 返回 enabled:false）。`;
    case 'room-locked':
      return `该房间已有用户消息（锁定），无法取消；GET /teamagents/sessions/${sessionId} 可查看当前状态。`;
  }
}

/** RoomError → 完整三段式 {summary, hint, state}（路由错误出口与工具拒绝共用） */
export function describeRoomError(error: RoomError): { summary: string; hint: string; state: string } {
  return { summary: error.summary, hint: error.hint, state: roomErrorState(error.code, error.sessionId) };
}
