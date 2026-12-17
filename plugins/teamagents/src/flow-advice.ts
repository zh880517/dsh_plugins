// 流程配置预检与开房快照差异提示（v1.16 / W2）。
//
// 事实口径（2026-12-16 真实运行复盘）：
// - `rooms.flow_graph` 与 `room_members.snapshot` 在开房时固化（D3）；修改团队流程图或角色库
//   不会回溯已开房间，需要新开房间重建快照。
// - 角色绑定的 Agent preset 只在派发时由宿主解析；修复 preset 后重启 DSH 再试。
// 本模块只产出**可读提示**，不自动修改快照/共享配置，也不阻塞流程启动（宿主未暴露 preset
// 清单时直接跳过 preset 存在性检查；派发失败仍会走 W1 的失败暂停与原因链路）。
import { getTeam, listRoles, parseFlowGraph, type SqlDatabase } from './db.js';
import { loadDispatchRoom, loadRoomFlowRow } from './rooms.js';

/** preset 清单的最小投影（Host GET /teamagents/presets 与测试假件共用；`broken` 是激活失败诊断原文） */
export interface RoomPresetCatalogEntry {
  id: string;
  broken?: string | null;
}

/** preset 清单（`available:false` = 宿主未提供 agentPresets 服务；此时跳过存在性检查） */
export interface RoomPresetCatalog {
  available: boolean;
  presets: readonly RoomPresetCatalogEntry[];
  reason?: string;
}

/** preset 展示文案（空串 = 继承 Lead，避免输出中留下难以理解的空值） */
function presetLabel(value: string): string {
  return value === '' ? '（继承 Lead）' : value;
}

/** 递归键排序的稳定 JSON（快照图与实时图语义比较；键顺序不同不算改动） */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((entry) => stableJson(entry)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * 房间配置提示（W2，只读、best-effort）：
 * 1. 名册快照 `agentPreset` 与角色库当前值不一致 → 说明修改不回溯本房间、需新开房间；
 * 2. 流程快照与团队当前流程图不一致 → 同上；
 * 3. 宿主暴露了 preset 清单时，对名册快照里的 `agentPreset` 做存在性/可部署性检查。
 * 不抛错之外的副作用；调用方可再包一层容错（提示失败不应阻塞 enable/start/status）。
 */
export function roomConfigWarnings(
  db: SqlDatabase,
  roomId: string,
  catalog?: RoomPresetCatalog | null,
): string[] {
  const row = loadRoomFlowRow(db, roomId);
  if (row === undefined) return [];
  const room = loadDispatchRoom(db, roomId);
  if (room === undefined) return [];
  const liveRoles = new Map(listRoles(db).map((role) => [role.id, role]));
  const warnings: string[] = [];

  // 1. 名册快照 vs 角色库当前 agentPreset（名册快照是开房时固化的）
  for (const member of room.members) {
    const live = liveRoles.get(member.roleId);
    if (live === undefined) {
      warnings.push(
        `本房间名册使用开房快照：角色「${member.name}」在角色库中已不存在；修改角色库不会影响本房间，需要新开房间重建名册快照。`,
      );
      continue;
    }
    if (member.agentPreset !== live.agentPreset) {
      warnings.push(
        `本房间名册使用开房快照：角色「${member.name}」的快照 agentPreset=${presetLabel(member.agentPreset)} 与角色库当前值 agentPreset=${presetLabel(live.agentPreset)} 不一致；修改角色库不会影响本房间，需要新开房间（disable 后再 enable 会重建名册快照）。`,
      );
    }
  }

  // 2. 流程快照 vs 团队当前流程图（只有流程房间有图快照）
  if (row.flowGraph !== '') {
    const snapshot = parseFlowGraph(row.flowGraph);
    if (row.teamId === null) {
      warnings.push('本房间带流程快照但没有所属任务组记录；修改团队配置不会影响本房间，需要新开房间重建快照。');
    } else {
      const team = getTeam(db, row.teamId);
      if (team === undefined) {
        warnings.push(
          `本房间流程图使用开房快照，但所属任务组 ${row.teamId} 已不存在；修改/重建团队不会影响本房间，需要新开房间重建快照。`,
        );
      } else if (team.kind !== 'flow' || team.graph === null) {
        warnings.push(
          `本房间流程图使用开房快照，但团队「${team.name}」当前没有可用的流程图；修改流程图不会影响本房间，需要新开房间重建快照。`,
        );
      } else if (snapshot !== null && stableJson(snapshot) !== stableJson(team.graph)) {
        warnings.push(
          `本房间流程图使用开房快照，与团队「${team.name}」当前流程图不一致；修改流程图不会影响本房间，需要新开房间重建快照。`,
        );
      }
    }
  }

  // 3. preset 存在性/可部署性检查（只认宿主实际提供的清单；不暴露服务时跳过）
  if (catalog !== null && catalog !== undefined && catalog.available === true) {
    const byId = new Map(catalog.presets.map((entry) => [entry.id, entry]));
    for (const member of room.members) {
      if (member.agentPreset === '') continue;
      const entry = byId.get(member.agentPreset);
      if (entry === undefined) {
        warnings.push(
          `角色「${member.name}」绑定的 Agent preset「${member.agentPreset}」在当前 DSH 中不存在；该角色派发会失败。请修正角色配置后新开房间（修改角色库不影响本房间），或修复 preset 后重启 DSH 再试。`,
        );
        continue;
      }
      if (typeof entry.broken === 'string' && entry.broken.trim() !== '') {
        warnings.push(
          `角色「${member.name}」绑定的 Agent preset「${member.agentPreset}」当前不可部署（${entry.broken.trim()}）；该角色派发会失败。请修复 preset 后重启 DSH，并在配置页确认后新开房间。`,
        );
      }
    }
  }

  return warnings;
}
