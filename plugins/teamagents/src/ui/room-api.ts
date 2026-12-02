// Room/Hero/Member 三个 IO 面的默认实现：全部走 taJson（/teamagents 前缀 + 三协议基址解析）。
// 组件与追踪器只依赖接口（room-store.ts 的 RoomApi / hero-logic.ts 的 HeroRoomApi /
// room-logic.ts 的 MemberInterruptApi），测试注入假件；本文件是唯一的 fetch 接线处。
import type { Role, Team } from '../db.js';
import type { MemberInterruptApi, RoomEnableBody } from './room-logic.js';
import type { RoomApi } from './room-store.js';
import { taJson } from './ta-fetch.js';

function sessionPath(sessionId: string, suffix: string): string {
  return `/sessions/${encodeURIComponent(sessionId)}${suffix}`;
}

/** 房间轮询 IO（RoomTracker 用；返回原始体，tracker 防御解析） */
export function createTaRoomApi(): RoomApi {
  return {
    fetchState: (sessionId) => taJson(sessionPath(sessionId, '')),
    fetchMessages: (sessionId, after) => taJson(`${sessionPath(sessionId, '/messages')}?after=${after}`),
  };
}

/** hero 选择器 IO（浮层数据 + enable/disable 动作）；fetchState 返回原始体，组件防御解析 */
export interface HeroRoomApi {
  fetchState(sessionId: string): Promise<unknown>;
  fetchTeams(): Promise<{ teams: Team[] }>;
  fetchRoles(): Promise<{ roles: Role[] }>;
  enable(sessionId: string, body: RoomEnableBody): Promise<unknown>;
  disable(sessionId: string): Promise<unknown>;
}

export function createTaHeroApi(): HeroRoomApi {
  return {
    fetchState: (sessionId) => taJson(sessionPath(sessionId, '')),
    fetchTeams: () => taJson('/teams'),
    fetchRoles: () => taJson('/roles'),
    enable: (sessionId, body) => taJson(sessionPath(sessionId, '/enable'), { method: 'POST', body }),
    disable: (sessionId) => taJson(sessionPath(sessionId, '/disable'), { method: 'POST' }),
  };
}

/**
 * 成员操作 IO（M4-2 成员栏停止按钮）：POST /sessions/:id/interrupt {roleId}。
 * 返回原始体，由 room-logic.parseInterruptResult 防御解析。
 */
export function createTaMemberApi(): MemberInterruptApi {
  return {
    interrupt: (sessionId, roleId) => taJson(sessionPath(sessionId, '/interrupt'), { method: 'POST', body: { roleId } }),
  };
}
