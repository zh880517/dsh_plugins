// 浏览器安全常量：零 node: import，Client 半可以直接引用（设计 §11 工程纪律）。
// 颜色 token 对齐宿主主题的 --dsw-static-<family>-<shade> 色族名，M2 的 Client 任务把 token 映射成 CSS 变量。

/** 角色头像/气泡颜色 token allowlist（值即主题静态色族名） */
export const ROLE_COLORS = ['blue', 'violet', 'green', 'amber', 'red', 'deepseek'] as const;

export type RoleColor = (typeof ROLE_COLORS)[number];

/** 新建角色未指定 color 时的缺省 token */
export const DEFAULT_ROLE_COLOR: RoleColor = 'blue';

/**
 * 内置卡通**人头像** id allowlist（M11，设计 §21 / D40）：头像不是图片文件，而是随 client bundle
 * 内联发布的单色线稿 SVG（Host/Client 共用这份 id 表）；空串 = **自动**——由客户端按角色名稳定
 * 散列取一个内置头像，Host 侧不做自动选择，也不为老角色回填。
 * 造型全部是「卡通人头/半身像」（短发 / 长发 / 丸子头 / 卷发 / 鸭舌帽 / 眼镜 / 胡子 / 耳机），
 * 按用户反馈不使用动物造型；v1.5.0 尚未推送，id 集合直接整体替换（旧值不兼容，DB 里若残留旧 id
 * 由客户端 normalizeRoleAvatar / resolveAvatar 归一成「自动」）。
 */
export const ROLE_AVATARS = ['short', 'long', 'bun', 'curly', 'cap', 'glasses', 'beard', 'headset'] as const;

export type RoleAvatar = (typeof ROLE_AVATARS)[number];

/** 头像 id 是否在 allowlist 内（空串不在此列：「自动」由校验层单独放行，这里只认 8 个 id） */
export function isRoleAvatar(value: string): value is RoleAvatar {
  return (ROLE_AVATARS as readonly string[]).includes(value);
}

/** 实体 id 前缀：Host 生成 id 时拼接；Client 仅用于展示与格式校验 */
export const ROLE_ID_PREFIX = 'role-';
export const TEAM_ID_PREFIX = 'team-';

/** Host REST 路由前缀（不以 `/` 结尾，宿主按前缀路由匹配）；Client fetch 也用它拼路径 */
export const ROUTE_PREFIX = '/teamagents';

/** 颜色 token 是否在 allowlist 内 */
export function isRoleColor(value: string): value is RoleColor {
  return (ROLE_COLORS as readonly string[]).includes(value);
}

/**
 * 真实用户发言的 source.kind 集合（设计 §8.3/§9.2 的既有口径，M2-2 投影与 M4 pre-step
 * 路由共用）：只有这三类进 @ 解析与路由；subagent-settled / agent-message / 注入等一律
 * 放行给 Lead（投影路径同样只把它们当用户气泡）。
 */
export const USER_MESSAGE_SOURCE_KINDS = ['user', 'user-rpc', 'retry-rpc'] as const;
