// 建议性写域（M14-3 / D65，设计 §24.6）：纯逻辑模块——规范化 + 重叠判定 + 提示文案。
// **「只提示不阻止」是硬约束**：本模块不写库、不拦派发、不约束任何实际写入（Bash / formatter /
// 直接文件写入都能绕过），只把 Lead 声明的写域整理成可比较的工作区相对路径，找出与其它
// running 成员的重叠并渲染一行建议（警告附在 teamagents_dispatch 的工具结果里，不写群消息）。
// 校验失败沿用既有三段式口径：FieldValidationError 产出 summary（错在哪）+ hint（正确姿势），
// state 段（请求未被处理，数据未改动）由工具层补。
import { FieldValidationError } from './validation.js';

/** 单次派发最多声明的写域条数（设计 §24.6） */
export const WRITE_SCOPE_LIMIT = 20;
/** 单个写域的最大字符数（规范化后计；设计 §24.6） */
export const WRITE_SCOPE_MAX_CHARS = 200;

/** 一处跨成员写域重叠：`mine` 是本次声明，`theirs` 是该成员已声明的路径 */
export interface ScopeConflict {
  name: string;
  mine: string;
  theirs: string;
}

function fail(summary: string, hint: string): never {
  throw new FieldValidationError({ field: 'writeScopes', summary, hint });
}

/**
 * 校验 + 规范化写域声明（设计 §24.6）：
 * - `undefined` / 空数组 → `[]`（= 不参与比较）；
 * - 每项按**路径等价**归一：trim → `\` → `/` → 按 `/` 切段丢弃空段与 `.` 段（合并重复 `/`、
 *   去前导 `./`、去尾 `/` 都是它的推论）→ 拼回；
 * - **拒绝**绝对路径（`/` 开头或盘符开头）与任何 `..` 段（写域必须落在工作区内）；
 * - 拒绝非数组 / 含非字符串 / 归一后为空项；≤20 条、每条 ≤200 字符；最后去重（保序）。
 */
export function normalizeWriteScopes(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    fail(
      'writeScopes 必须是字符串数组（工作区相对路径）',
      '传字符串数组，例如 ["plugins/teamagents/src/tools.ts"]；不声明就省略该参数或传 []。',
    );
  }
  if (raw.length > WRITE_SCOPE_LIMIT) {
    fail(
      `writeScopes 最多 ${WRITE_SCOPE_LIMIT} 条（收到 ${raw.length} 条）`,
      '只声明本次真正会改的目录/文件（到目录层级即可）；写得越粗，重叠提示越容易命中。',
    );
  }
  const normalized = raw.map((entry, index) => {
    if (typeof entry !== 'string') {
      fail(
        `writeScopes 第 ${index + 1} 项不是字符串（收到 ${JSON.stringify(entry)}）`,
        'writeScopes 是字符串数组，每项传工作区相对路径，例如 "src/scopes.ts"。',
      );
    }
    return normalizeOne(entry, index);
  });
  return [...new Set(normalized)];
}

/**
 * 单项归一（M14-3 修复轮 1 口径：按路径等价归一，不再只做字面处理）：
 * trim → `\`→`/` → 判绝对路径 → 按 `/` 切段丢弃空段与 `.` 段 → 判 `..` 段 → 拼回 →
 * 空项拒绝 → 长度上限。
 * `..` 段在**归一之前**判定（先判后拼）：`a/../b`、`../x` 都是拒绝而非静默解析成上级引用。
 * 绝对路径也在切段之前判定：`/abs` 丢空段后会变成 `abs`，不能等到拼回再判。
 */
function normalizeOne(raw: string, index: number): string {
  const where = `writeScopes 第 ${index + 1} 项`;
  const value = raw.trim().replace(/\\/g, '/');
  const failAbsolute = (): never =>
    fail(
      `${where}「${raw.trim()}」是绝对路径`,
      '写域是**工作区相对路径**（如 plugins/teamagents/src/tools.ts），不要用 / 开头或盘符开头；无法表达成相对路径的写域就不要声明。',
    );
  // `/` 开头必须在丢空段之前判：`/abs` 丢掉前导空段后会变成 `abs`，绝对路径被误当成相对路径。
  if (value.startsWith('/')) failAbsolute();
  // 丢空段 = 合并重复 `/` + 去尾 `/`；丢 `.` 段 = 去前导 `./` 与路径中间的 `./`。
  const segments = value.split('/').filter((segment) => segment !== '' && segment !== '.');
  if (segments.includes('..')) {
    fail(
      `${where}「${raw.trim()}」含 .. 段`,
      '写域必须落在工作区内：用工作区相对路径，不要用 .. 向上跳出；越界路径不参与重叠比较。',
    );
  }
  const normalized = segments.join('/');
  if (normalized === '') {
    fail(
      `${where}「${raw.trim()}」归一后为空`,
      '写域要有具体的目录或文件名（例如 src）；空项没有意义，直接省略。',
    );
  }
  // 盘符开头在归一之后仍要判：`./C:/x` 的 `.` 段丢掉后才露出盘符。
  if (/^[A-Za-z]:/.test(normalized)) failAbsolute();
  if (normalized.length > WRITE_SCOPE_MAX_CHARS) {
    fail(
      `${where}过长（${normalized.length} 字符，上限 ${WRITE_SCOPE_MAX_CHARS}）`,
      '写域只到目录或文件层级，别把整段路径说明塞进来；超出范围的改动写在 task 正文里。',
    );
  }
  return normalized;
}

/**
 * 两个规范化写域是否重叠（设计 §24.6）：相等，或一方是另一方以 `/` 为边界的目录前缀。
 * `src` vs `src/a.ts` 重叠；`srcx` vs `src/a` 不重叠。空串（validate 已拒绝，防御性处理）不重叠。
 */
export function overlaps(a: string, b: string): boolean {
  if (a === '' || b === '') return false;
  if (a === b) return true;
  const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
  return longer.startsWith(`${shorter}/`);
}

/**
 * 本次声明与「其它 running 成员」的逐对重叠（设计 §24.6）：按 others 顺序、其声明顺序、
 * 本次声明顺序产出；同一 (成员, mine, theirs) 只出现一次（稳定顺序，便于提示文案稳定）。
 * 调用方负责只传入「其它」成员（目标成员自身不比较）且只传 running 行。
 */
export function findScopeConflicts(
  mine: readonly string[],
  others: ReadonlyArray<{ name: string; scopes: readonly string[] }>,
): ScopeConflict[] {
  const conflicts: ScopeConflict[] = [];
  const seen = new Set<string>();
  for (const other of others) {
    for (const theirs of other.scopes) {
      for (const myScope of mine) {
        if (!overlaps(myScope, theirs)) continue;
        const key = `${other.name}\u0000${myScope}\u0000${theirs}`;
        if (seen.has(key)) continue;
        seen.add(key);
        conflicts.push({ name: other.name, mine: myScope, theirs });
      }
    }
  }
  return conflicts;
}

/**
 * 重叠提示的一行文案（附在 teamagents_dispatch 工具结果 `writeScopeNotice` 里，不写群消息）：
 * 按成员分组列出「本次声明 ↔ 对方声明」的重叠对，并明确「只提示不阻止」与「最终 diff 由 Lead 复核」。
 * 空冲突返回空串（调用方据此不带该键）。
 */
export function formatWriteScopeNotice(conflicts: readonly ScopeConflict[]): string {
  if (conflicts.length === 0) return '';
  const byName = new Map<string, string[]>();
  for (const conflict of conflicts) {
    const pairs = byName.get(conflict.name) ?? [];
    pairs.push(`${conflict.mine} ↔ ${conflict.theirs}`);
    byName.set(conflict.name, pairs);
  }
  const parts = [...byName].map(([name, pairs]) => `${name}（${pairs.join('、')}）`);
  return `写域重叠（建议性提示，不阻止派发）：${parts.join('；')}。只提示不阻止，最终 diff 仍由 Lead 复核。`;
}
