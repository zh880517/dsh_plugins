// 产物路径识别（M8 / T3，设计 §19.3 / D34）：从群聊投影消息正文里认出「本会话临时目录
// 下的产物路径」，并入 room_messages.meta.artifacts（群聊页签据此渲染产物 chip）。
//
// 口径（D34：不做「任意路径都算产物」的猜测）：
// - 只认两类：①以 room.scratchDir（绝对路径）开头、其后紧跟 `/` 或 `\` 的路径；
//   ②以 `.teamagents/<roomSessionId>/` 开头的相对路径（归一到 `<scratchDir>/<剩余>`）。
// - 绝对前缀匹配做**分隔符归一**（`/` 与 `\` 等价）与**盘符大小写不敏感**（Windows）：
//   模型常把 Windows 路径写成正斜杠（`C:/Users/...`），不能因此漏认产物。命中后返回
//   正文里的**原文 token**（chip 复制的是模型/用户写下的形态），只对相对写法做绝对归一。
// - 代码块 / 行内代码里不识别：先 stripCodeSpans 再扫描（与 @ 路由、展示层同边界）。
// - token 在空白、引号、中文标点、全角/半角括号与角引号（`（）「」『』`）等处终止；尾部
//   标点（`.,;:!?` 与省略号）及尾部路径分隔符剥掉——模型/用户常写成「……out.md。」
//   「（产物：..out.md）」，产物本体不能被标点污染（同 D19 文件链接的剥尾口径）。
// - 相对路径归一后必须仍在临时目录内：`.teamagents/<roomId>/../other/a.md` 这类逃出
//   `scratchDir` 的路径丢弃（不给 chip 一个临时目录之外的文件）。
// - 去重保序（同一路径多次出现只留第一次，顺序 = 正文出现顺序）；scratchDir 未就绪
//   （NULL，创建失败降级）→ 无临时目录语义，一律 []。
// - 已知限制（T3 复审第 6 条，取舍而非缺陷）：绝对前缀按「无空白 token」读取——会话 cwd
//   含空格（如 `C:\Users\me\my project`）时，正文里的绝对路径会在空格处截断、永远匹配不上
//   整段前缀，所以绝对写法不识别；**相对写法 `.teamagents/<roomId>/...` 不受影响**（章程
//   要求成员列绝对路径，实际宿主 cwd 通常无空格）。
// Host 专用：可 import node:path（join 归一相对路径；本文件只被 project.ts 引用，client 半
// 只消费 room_messages.meta.artifacts，不引用本模块）。
import path from 'node:path';
import { stripCodeSpans } from './message-text.js';

/**
 * token 终止字符：空白、引号（含全角引号/角引号「」『』）、中文标点、全角/半角括号类与
 * glob/表格符号。刻意**不含** `.`、`:`、`,`、`;`、`!`、`?`——Windows 路径里 `.`/`:` 是合法
 * 字符（`C:\`、`v1.2.md`），只可能在 token 尾部当标点剥掉（见 TRAILING_PUNCT）。
 */
const TOKEN_STOP = /[\s"'`“”‘’（）()\[\]{}<>【】《》〈〉「」『』〔〕》，。；：、！？…*|]/;

/** token 尾部要剥掉的 ASCII 标点（`.`/`,`/`:` 等出现在路径内部是合法的，只可能在尾部当标点剥） */
const TRAILING_PUNCT = /[.,;:!?…]+$/;

/** 路径 token 的延续字符：前缀必须处在 token 起点（前面不能再接路径字符，防 `foo/x` 误认） */
const PATH_CHAR = /[A-Za-z0-9_\-./\\]/;

/** 路径分隔符（Windows 反斜杠 / POSIX 斜杠都算） */
const SEPARATOR = /[\\/]/;

/** 盘符前缀（`C:`）判定：Windows 盘符大小写不敏感，其余字符仍按原样比较 */
const DRIVE_PREFIX = /^[A-Za-z]:/;

/** 从一个 token 起点读到 token 结尾，并剥掉尾部标点与尾部路径分隔符 */
function readToken(text: string, start: number): string {
  let end = start;
  while (end < text.length && !TOKEN_STOP.test(text[end]!)) end += 1;
  let token = text.slice(start, end).replace(TRAILING_PUNCT, '');
  while (token.length > 0 && SEPARATOR.test(token[token.length - 1]!)) token = token.slice(0, -1);
  return token;
}

/** 去重键：分隔符归一成 `/`（同一条路径被写成反斜杠/斜杠两种形态时只留第一次出现的原样值） */
function dedupeKey(value: string): string {
  return value.replace(/\\/g, '/');
}

/** 相对路径归一后是否仍在临时目录内（`base` 已去尾分隔符；candidate 是 path.join 的产物） */
function isWithinBase(base: string, candidate: string): boolean {
  const root = dedupeKey(base);
  const value = dedupeKey(candidate);
  return value.length > root.length && value.startsWith(`${root}/`);
}

/**
 * `text` 在 `at` 处是否以 `prefix` 开头：分隔符归一（`/` ↔ `\`）、盘符大小写不敏感
 * （其余字符区分大小写）。逐个字符比较，避免把 prefix 当正则拼（临时目录名可能含元字符）。
 */
function matchesPrefixAt(text: string, at: number, prefix: string): boolean {
  if (at + prefix.length > text.length) return false;
  const drivePrefix = DRIVE_PREFIX.test(prefix);
  for (let index = 0; index < prefix.length; index += 1) {
    let actual = text[at + index]!;
    let expected = prefix[index]!;
    if (actual === '\\') actual = '/';
    if (expected === '\\') expected = '/';
    if (index === 0 && drivePrefix) {
      if (actual.toLowerCase() !== expected.toLowerCase()) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

/**
 * 扫描正文里所有「以绝对前缀 base 开头」的 token 起点（分隔符归一 + 盘符大小写不敏感）。
 * token 起点须满足：prefix 前一个字符不是路径延续字符（更长的 token 中间不算）。
 */
function scanAbsolutePrefix(stripped: string, base: string, onHit: (at: number) => void): void {
  for (let at = 0; at + base.length <= stripped.length; at += 1) {
    if (!matchesPrefixAt(stripped, at, base)) continue;
    const before = at === 0 ? '' : stripped[at - 1]!;
    if (before !== '' && PATH_CHAR.test(before)) continue;
    onHit(at);
  }
}

/**
 * 扫描一段正文里所有「以 prefix 开头的 token 起点」并交给 onHit（相对前缀用：字面匹配，
 * 两种分隔符变体由调用方分别给出）。
 */
function scanPrefix(stripped: string, prefix: string, onHit: (at: number, token: string) => void): void {
  if (prefix === '') return;
  let from = 0;
  while (from <= stripped.length) {
    const at = stripped.indexOf(prefix, from);
    if (at < 0) return;
    from = at + 1;
    const before = at === 0 ? '' : stripped[at - 1]!;
    if (before !== '' && PATH_CHAR.test(before)) continue; // 处在更长 token 中间，不是路径起点
    onHit(at, readToken(stripped, at));
  }
}

/**
 * 从消息正文里提取「本会话临时目录下的产物路径」（设计 §19.3 / D34）。
 * @param text 消息正文（textOfMessageContent 的产物；代码段在内部剥掉）
 * @param scratchDir 房间会话临时目录绝对路径（rooms.scratch_dir；NULL = 未就绪 → []）
 * @param roomSessionId 房间 Lead 会话 id（相对前缀 `.teamagents/<id>/` 的判别依据）
 * @returns 绝对形态、去重保序的产物路径（绝对写法保持原文 token，相对写法归一成绝对路径）；无命中 []
 */
export function extractArtifacts(text: string, scratchDir: string | null, roomSessionId: string): string[] {
  // 临时目录未就绪（创建失败降级 / 迁移前旧房间）：没有「本会话临时目录」语义，不猜
  if (typeof scratchDir !== 'string' || scratchDir === '') return [];
  const stripped = stripCodeSpans(text);
  if (stripped === '') return [];

  // 绝对前缀去掉尾部路径分隔符后匹配（host 用 path.join 拼，正常无尾分隔符；防御性处理）
  const base = scratchDir.replace(/[\\/]+$/, '');
  if (base === '') return [];

  /** 命中项：按正文出现位置排序后去重，保证「顺序 = 正文出现顺序」 */
  const hits: Array<{ at: number; value: string }> = [];

  // ① 绝对前缀：token 必须从 base 之后紧跟分隔符开始（base 本身不算产物）
  scanAbsolutePrefix(stripped, base, (at) => {
    const token = readToken(stripped, at);
    if (token.length > base.length && SEPARATOR.test(token[base.length]!)) {
      hits.push({ at, value: token });
    }
  });

  // ② 相对前缀 `.teamagents/<roomId>/`（`\` 分隔符同样接受）：归一成 <scratchDir>/<剩余>；
  //    归一后逃出临时目录（`../`）的丢弃。
  const relativePrefixes = [`.teamagents/${roomSessionId}`, `.teamagents\\${roomSessionId}`];
  for (const prefix of relativePrefixes) {
    scanPrefix(stripped, prefix, (at, token) => {
      if (!SEPARATOR.test(token[prefix.length] ?? '')) return;
      const rest = token.slice(prefix.length).replace(/^[\\/]+/, '');
      const segments = rest.split(/[\\/]+/).filter((segment) => segment !== '');
      if (segments.length === 0) return; // 只写了临时目录本身，不算产物
      const value = path.join(base, ...segments);
      if (!isWithinBase(base, value)) return; // `../` 归一后跑出临时目录：不是本房间产物
      hits.push({ at, value });
    });
  }

  hits.sort((left, right) => left.at - right.at);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const hit of hits) {
    const key = dedupeKey(hit.value);
    if (seen.has(key) || key === dedupeKey(base)) continue;
    seen.add(key);
    out.push(hit.value);
  }
  return out;
}
