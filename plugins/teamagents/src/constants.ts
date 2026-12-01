// 浏览器安全常量：零 node: import，Client 半可以直接引用（设计 §11 工程纪律）。
// 颜色 token 对齐宿主主题的 --dsw-static-<family>-<shade> 色族名，M2 的 Client 任务把 token 映射成 CSS 变量。

/** 角色头像/气泡颜色 token allowlist（值即主题静态色族名） */
export const ROLE_COLORS = ['blue', 'violet', 'green', 'amber', 'red', 'deepseek'] as const;

export type RoleColor = (typeof ROLE_COLORS)[number];

/** 新建角色未指定 color 时的缺省 token */
export const DEFAULT_ROLE_COLOR: RoleColor = 'blue';

/** 实体 id 前缀：Host 生成 id 时拼接；Client 仅用于展示与格式校验 */
export const ROLE_ID_PREFIX = 'role-';
export const TEAM_ID_PREFIX = 'team-';

/** Host REST 路由前缀（不以 `/` 结尾，宿主按前缀路由匹配）；Client fetch 也用它拼路径 */
export const ROUTE_PREFIX = '/teamagents';

/** 颜色 token 是否在 allowlist 内 */
export function isRoleColor(value: string): value is RoleColor {
  return (ROLE_COLORS as readonly string[]).includes(value);
}
