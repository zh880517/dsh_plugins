// 最小 Markdown 渲染的数据面（M2-3 群聊气泡正文；M28-0 扩到「报告常用」块，规格见
// flow-dev-plan §18）：解析成结构化块/段，渲染层据此出 React 元素（不用
// dangerouslySetInnerHTML——React 文本节点天然转义，结构化解析即安全）。
//
// 范围：
// - 块级：``` 围栏代码块（等宽、语言标签）、ATX 标题（`#`1–6）、GFM 表格（必须有分隔行）、
//   有序/无序列表（缩进最多 2 层）、`>` 引用、分隔线、普通段落（段内换行保留，渲染层 pre-wrap）；
// - 行内：`code` 行内代码、**bold**、~~del~~、*em* / _em_、[text](url) 链接、裸 http(s) 自动链接、
//   文件路径（M5 P1-11）。
// 不做（设计 §35.2）：图片、原始 HTML（含 `<br>`）、脚注、数学公式、表格合并单元格、
// 表格内换行/代码块、任务列表勾选、超过 2 层的列表嵌套。
// 无先例可抄（仓库内插件均不渲染 markdown；宿主的 markdown 组件不在 Client 插件可用的
// 模块表里），选择在报告里留痕；M5 打磨再对齐宿主渲染细节。

/** 标题级别：`#######`（7 个）不是标题（`#{1,6}` 后必须紧跟空白） */
export type MarkdownHeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export type MarkdownBlock =
  // 既有：段内换行保留（渲染层 pre-wrap）
  | { kind: 'para'; text: string }
  // 既有：围栏代码块
  | { kind: 'code'; lang: string; code: string }
  // M28-0：ATX 标题（`text` 已去掉尾部闭合 `#`）
  | { kind: 'heading'; level: MarkdownHeadingLevel; text: string }
  // M28-0：列表——同块内连续的列表行；`depth` 只支持 0/1（2 空格一层），`ordered` 由首项决定
  | { kind: 'list'; ordered: boolean; items: Array<{ depth: 0 | 1; text: string }> }
  // M28-0：GFM 表格——首行表头，`align` 与 `header` 等长；每行已按表头列数补齐/截断
  | { kind: 'table'; align: Array<'left' | 'center' | 'right'>; header: string[]; rows: string[][] }
  // M28-0：引用——连续 `>` 行合并，内部换行保留
  | { kind: 'quote'; text: string }
  // M28-0：分隔线
  | { kind: 'hr' };

export type MarkdownInline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'link'; text: string; href: string }
  | { kind: 'path'; text: string }
  // M28-0：`*x*` / `_x_`
  | { kind: 'em'; text: string }
  // M28-0：`~~x~~`
  | { kind: 'del'; text: string };

// —— 块级行模式（逐行状态机；行首最多容忍 3 个空格，§18.4）——
const FENCE_OPEN = /^ {0,3}```[ \t]*([^\n`]*)[ \t]*$/;
const FENCE_CLOSE = /^ {0,3}```[ \t]*$/;
/** ATX 标题：`#`1–6 + 空白 + 文本；`#######` 七个 # 因「6 个之后还要求空白」而不成标题 */
const HEADING = /^ {0,3}(#{1,6})\s+(.*)$/;
/** 分隔线：同一字符 ×3 以上，整行只有它。`- 项` 不是 hr（`-` 后是空白而非第二个 `-`） */
const HR = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
/** 列表项：`-` / `*` / `+` 或 `1.`；第 1 组缩进（≥2 空格算第 2 层），第 3 组文本 */
const LIST_ITEM = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;
/** 引用行：最多 3 个前导空格 + `>` + 可选一个空格 */
const QUOTE_LINE = /^ {0,3}>\s?(.*)$/;
/**
 * 表格分隔行（GFM 口径，design §35.2 的 `|:--|`、ux 样张的 `|:--|:--|:--|`）：
 * 两侧管道可省，每列 `:?-+:?`（**1 个连字符起**），列数 ≥1——所以 `| a |` + `| --- |`
 * 这种单列表也是表。`isTableStart` 另外要求这一行至少有一个未转义的 `|`：裸 `---` 行
 * 不当作分隔行（否则 `文字 | 文字` 后跟一条分隔线会被误判成表，与 setext 标题/分隔线撞车）。
 */
const TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
/** 标题尾部闭合 `#` 序列：GFM 要求它前面有空白，`C#` 这类正文原样保留 */
const HEADING_CLOSING = /^(.*?)\s+#+$/;

/**
 * 正文 → 块序列（逐行状态机，优先级 fence > heading > hr > table > list > quote > para，§18.4）。
 *
 * - 换行：入口先把 CRLF / 裸 CR 归一成 LF（复审 P2）——否则 Windows 回传的正文里标题行尾挂着
 *   `\r`，`## 标题` / 列表 / 引用会静默不渲染（表格反而正常，最难排查）；
 * - 围栏：闭合行或 EOF 收尾；未闭合把余文全当代码（「写一半的代码块」容错，既有行为）；
 * - 段落：空行或任一上表块的起始行收尾；段内换行保留（渲染层 pre-wrap）；
 * - 表格：表头与下一行分隔行都要有未转义的 `|` 才成表——`a | b` 这类普通文本仍是段落；
 * - 引用：连续 `>` 行合并（`\n` 连接），空行结束；合并后为空的畸形引用直接丢弃。
 */
export function splitMarkdownBlocks(text: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    // 空行只是块分隔符，本身不产出块
    if (line.trim() === '') {
      index += 1;
      continue;
    }
    // —— 1. 围栏（优先级最高：围栏内的 `##` / `|` / `- ` 都是代码原文）——
    const fence = FENCE_OPEN.exec(line);
    if (fence !== null) {
      let close = index + 1;
      while (close < lines.length && !FENCE_CLOSE.test(lines[close]!)) close += 1;
      const closed = close < lines.length;
      const code = lines.slice(index + 1, closed ? close : lines.length).join('\n');
      blocks.push({ kind: 'code', lang: fence[1]?.trim() ?? '', code });
      index = closed ? close + 1 : lines.length;
      continue;
    }
    // —— 2. 标题 ——
    const heading = HEADING.exec(line);
    if (heading !== null) {
      blocks.push({
        kind: 'heading',
        level: heading[1]!.length as MarkdownHeadingLevel,
        text: headingText(heading[2]!),
      });
      index += 1;
      continue;
    }
    // —— 3. 分隔线（必须在列表前：`---` 与 `- 项` 靠「后面不是空白」区分）——
    if (HR.test(line)) {
      blocks.push({ kind: 'hr' });
      index += 1;
      continue;
    }
    // —— 4. 表格（必须有分隔行；列数以表头为准，行短补齐、行多截断）——
    if (isTableStart(lines, index)) {
      const header = splitTableRow(line);
      const separatorCells = splitTableRow(lines[index + 1]!);
      const align = header.map((_cell, column) => tableAlignOf(separatorCells[column] ?? ''));
      const rows: string[][] = [];
      let cursor = index + 2;
      while (cursor < lines.length) {
        const row = lines[cursor]!;
        // 行也必须含**未转义**的 `|`：只有 `\|` 的行是表格后的正文（否则会被补成一行空单元格）
        if (row.trim() === '' || !hasUnescapedPipe(row)) break;
        const cells = splitTableRow(row);
        rows.push(header.map((_headerCell, column) => cells[column] ?? ''));
        cursor += 1;
      }
      blocks.push({ kind: 'table', align, header, rows });
      index = cursor;
      continue;
    }
    // —— 5. 列表（同块内连续列表行；空行或非列表行结束）——
    const item = LIST_ITEM.exec(line);
    if (item !== null) {
      const ordered = !/^[-*+]$/.test(item[2]!);
      const items: Array<{ depth: 0 | 1; text: string }> = [];
      let cursor = index;
      while (cursor < lines.length) {
        const current = LIST_ITEM.exec(lines[cursor]!);
        if (current === null) break;
        items.push({ depth: current[1]!.length >= 2 ? 1 : 0, text: current[3]! });
        cursor += 1;
      }
      blocks.push({ kind: 'list', ordered, items });
      index = cursor;
      continue;
    }
    // —— 6. 引用（连续 `>` 行合并；空行或非 `>` 行结束）——
    const quote = QUOTE_LINE.exec(line);
    if (quote !== null) {
      const parts: string[] = [];
      let cursor = index;
      while (cursor < lines.length) {
        const current = QUOTE_LINE.exec(lines[cursor]!);
        if (current === null) break;
        parts.push(current[1]!);
        cursor += 1;
      }
      const quoteText = parts.join('\n');
      // 复审 P2：孤立 `>` / `> ` 是畸形输入（design §35.3：降级不抛错）——丢弃，不渲染空竖条
      if (quoteText.trim() !== '') blocks.push({ kind: 'quote', text: quoteText });
      index = cursor;
      continue;
    }
    // —— 7. 段落（空行或任一上表块的起始行结束；起始行本身已排除所有块起始）——
    const start = index;
    let end = index;
    while (end < lines.length) {
      const current = lines[end]!;
      if (current.trim() === '') break;
      if (end > start && isBlockStart(lines, end)) break;
      end += 1;
    }
    const paragraph = lines.slice(start, end).join('\n');
    if (paragraph.trim() !== '') blocks.push({ kind: 'para', text: paragraph });
    index = end;
  }
  return blocks;
}

/** 标题文本：去掉尾部闭合 `#`（`## 标题 ##` → `标题`；`C#` 不动） */
function headingText(raw: string): string {
  const trimmed = raw.trim();
  const closing = HEADING_CLOSING.exec(trimmed);
  return (closing === null ? trimmed : closing[1]!).trim();
}

/** 这一行是不是某个块的起始（段落收集时用来决定何时收尾） */
function isBlockStart(lines: readonly string[], index: number): boolean {
  const line = lines[index]!;
  if (FENCE_OPEN.test(line)) return true;
  if (HEADING.test(line)) return true;
  if (HR.test(line)) return true;
  if (isTableStart(lines, index)) return true;
  if (LIST_ITEM.test(line)) return true;
  return QUOTE_LINE.test(line);
}

/** 表格起始（§18.4 + 复审 P1/P2：GFM 1 连字符起、允许单列、按**未转义**竖线计数列数） */
function isTableStart(lines: readonly string[], index: number): boolean {
  const header = lines[index]!;
  const separator = lines[index + 1];
  if (separator === undefined) return false;
  // 表头与分隔行都要有未转义的 `|`：`\|` 是单元格内的字面竖线，不算列分隔
  if (!hasUnescapedPipe(header) || !hasUnescapedPipe(separator)) return false;
  if (!TABLE_SEPARATOR.test(separator)) return false;
  // 表头单元格数必须不少于分隔行列数（`| a \| b |` 只有 1 列，后面跟 2 列分隔行 → 段落）
  return splitTableRow(header).length >= splitTableRow(separator).length;
}

/** 这一行有没有未转义的 `|`（与 splitTableRow 同一口径：`\|` 跳过） */
function hasUnescapedPipe(line: string): boolean {
  for (let cursor = 0; cursor < line.length; cursor += 1) {
    if (line[cursor] === '\\' && line[cursor + 1] === '|') {
      cursor += 1;
      continue;
    }
    if (line[cursor] === '|') return true;
  }
  return false;
}

/**
 * 表格行 → 单元格：按**未转义**的 `|` 切分（`\|` → 字面 `|`），去掉首尾空段（外框管道），
 * 每个单元格去首尾空白。
 */
function splitTableRow(line: string): string[] {
  const source = line.trim();
  const cells: string[] = [];
  let current = '';
  for (let cursor = 0; cursor < source.length; cursor += 1) {
    const char = source[cursor]!;
    if (char === '\\' && source[cursor + 1] === '|') {
      current += '|';
      cursor += 1;
      continue;
    }
    if (char === '|') {
      cells.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current);
  if (cells.length > 0 && cells[0]!.trim() === '') cells.shift();
  if (cells.length > 0 && cells[cells.length - 1]!.trim() === '') cells.pop();
  return cells.map((cell) => cell.trim());
}

/** 分隔行单元格 → 对齐：`:--:` 居中 / `--:` 右 / `:--` 左 / 其余左 */
function tableAlignOf(cell: string): 'left' | 'center' | 'right' {
  if (/^:-+:$/.test(cell)) return 'center';
  if (/^-+:$/.test(cell)) return 'right';
  return 'left';
}

// 行内 token 的合并扫描：`code` 优先（内部不解析其余标记），其后 **bold**、~~del~~、*em* / _em_、
// 链接、自动链接（自动链接不吞空白与 ASCII `)`——成对的闭符/句读允许进匹配，由尾部剥离规则收口），
// 最后才是文件路径（M5 P1-11）。顺序关键：URL 的备选在前，因此 `https://a/b` 永远按链接解析，
// 不会被「含分隔符的相对路径」规则抢走。
//
// M28-0（§18.4）：新增 ~~del~~ 与 *em* / _em_。三条备选都界住量词（{0,510}，避免长串回溯）；
// 强调符内侧首尾都不能是空白（`2 * 3` 不成对），外侧必须是词边界（前/后不是 ASCII 字母数字，
// 连同类标记也排除）——`snake_case`、`a*b*` 这类词内标记不动，`**bold**` 仍由前一条备选优先吃掉。
const INLINE_CORE =
  /(`([^`\n]+)`)|(\*\*([^*\n]+)\*\*)|(~~([^\s~](?:[^~\n]{0,510}[^\s~])?)~~)|((?<![A-Za-z0-9_*])\*([^\s*](?:[^*\n]{0,510}[^\s*])?)\*(?![A-Za-z0-9_*]))|((?<![A-Za-z0-9_])_([^\s_](?:[^_\n]{0,510}[^\s_])?)_(?![A-Za-z0-9_]))|(\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\))|(https?:\/\/[^\s)]+)/;

/** 尾部句读（含全角闭符）：不算 URL / 路径的一部分，剥离后回填为纯文本 */
const TRAILING_PUNCTUATION = /[.,;:!?'")\]）」』】》〉〕，。；：！？、…]+$/u;

// —— 文件路径 token（M5 P1-11，设计 §11.3「文件链接」；I1/M3 复审修）——
// 识别四类（裸词必须带已知扩展名，避免把普通英文单词当路径）：
// 1. Windows 盘符绝对路径：`F:\mltrunk\Battle\Skill.cs`、`C:/a/b.ts`（可带 `:120` / `:120:5` 行号）；
// 2. `./` `../` 开头的相对路径；
// 3. 含分隔符的相对路径：**末段必须带已知扩展名**（`src/ui/chat-view.tsx`）——这条收口把
//    `and/or`、`on/off`、`1/2`、`example.com/a/b` 之类的 prose 斜杠/域名片段挡在路径之外；
// 4. 无分隔符但带已知扩展名——`README.md`、`main.ts:12`（前置守卫：不粘在单词/@/点后，防邮箱 a@b.com）。
// 性能（I1）：所有量词都界住（`{1,N}`）——此前 `SEG+...(?:/SEG+)+` 在「长无空白串」上逐位置
// 回溯，20k 字要 193ms、50k 要 1.2s。另外 parseMarkdownInline 先做 O(n) 预判：没有 `/` `\`
// 也没有「点+已知扩展名形状」的文本直接走不带路径备选的 INLINE_CORE（长中文回复的常态）。
const PATH_LINE_SUFFIX = '(?::\\d+(?::\\d+)?)?';
/** 绝对路径可含任意非空白字符（中文目录名也算）；排除引号/分隔符与 markdown 结构符 `[]()` */
const PATH_ANY = '[^\\s`"\'<>|?*\\[\\]()]{1,512}';
/** 相对路径的一段：排除空白、冒号、路径分隔符本身与 markdown 结构符 `[]()` */
const PATH_SEGMENT = '[^\\s`"\'<>|?*:\\\\/\\[\\]()]{1,128}';
/** 路径末段：文件名 + 已知扩展名（大小写不敏感由整条正则的 i 标志覆盖） */
const PATH_FILE_END = '[A-Za-z0-9_.\\-]{1,128}\\.(?:';
// 长扩展名在前（tsx 先于 ts、csproj 先于 cs、hpp 先于 h），否则 `chat-view.tsx` 会被截成 `.ts`+`x`
const PATH_EXTENSIONS =
  'tsx|ts|jsx|js|mjs|cjs|json|markdown|md|txt|py|csproj|cs|cpp|hpp|h|sln|yaml|yml|toml|ini|cfg|conf|sh|ps1|bat|cmd|html|css|scss|less|sql|xml|proto|go|rs|java|kt|lua|asset|prefab|unity|meta|fbx|png|jpg|jpeg|gif|svg|log|csv';

const PATH_TOKEN_SOURCE =
  '(?:'
  // 1. Windows 盘符绝对路径
  + '[A-Za-z]:[\\\\/]' + PATH_ANY + PATH_LINE_SUFFIX
  // 2. ./ 或 ../ 开头
  + '|\\.{1,2}[\\\\/]' + PATH_ANY + PATH_LINE_SUFFIX
  // 3. 含分隔符的相对路径：至少两段，且末段必须带已知扩展名，或以 `/` 结尾且后面不再接词
  //    （`src/ui/ 目录` 算目录路径；`and/or`、`1/2`、`example.com/a/b` 这类 prose 斜杠不算）
  + '|' + PATH_SEGMENT + '(?:[\\\\/]' + PATH_SEGMENT + ')*[\\\\/]' + PATH_FILE_END + PATH_EXTENSIONS + ')' + PATH_LINE_SUFFIX
  + '|' + PATH_SEGMENT + '(?:[\\\\/]' + PATH_SEGMENT + ')*[\\\\/](?![A-Za-z0-9_\\u4e00-\\u9fff])'
  // 4. 已知扩展名的裸文件名（不粘在单词/@/点后，防邮箱 a@b.com 与词中片段）
  + '|(?<![A-Za-z0-9_@.])[A-Za-z0-9_.\\-]{1,128}\\.(?:' + PATH_EXTENSIONS + ')' + PATH_LINE_SUFFIX
  + ')';

/** 合并扫描正则：原有四件 + ~~del~~ / *em* / _em_ + 路径（最后一条备选，URL 优先） */
const INLINE_TOKEN = new RegExp(INLINE_CORE.source + '|(' + PATH_TOKEN_SOURCE + ')');

/**
 * 路径预判（O(n)，I1）：四类路径一定含 `/`、`\` 或「点 + 扩展名形状」。
 * 都不含 → 不可能出现路径，用不带路径备选的 INLINE_CORE 扫描（长中文无空白串的常态路径）。
 */
const PATH_HINT = /[\\/]|\.[A-Za-z0-9]{1,8}(?![A-Za-z0-9])/;

/** 文本里可能有路径 token 吗（预判只做保守判定：可能 → 走完整正则，不可能 → 走快速分支） */
export function hasPathHint(text: string): boolean {
  return PATH_HINT.test(text);
}

/** 链接 href 只放行 http(s)（渲染 <a> 前的协议白名单） */
function safeHref(href: string): string | null {
  if (!/^https?:\/\//i.test(href)) return null;
  return href;
}

/**
 * 一段（无围栏）文本 → 行内段序列：从左到右取最早出现的标记，未命中部分作纯文本。
 * 不做嵌套（粗体里套链接等）——最小集语义，安全且可预测。
 */
export function parseMarkdownInline(text: string): MarkdownInline[] {
  const segments: MarkdownInline[] = [];
  // I1：预判无路径可能时用快速正则（无路径备选），避免长无空白串上的路径回溯
  const token = hasPathHint(text) ? INLINE_TOKEN : INLINE_CORE;
  let rest = text;
  while (rest !== '') {
    const match = token.exec(rest);
    if (match === null) {
      segments.push({ kind: 'text', text: rest });
      break;
    }
    const before = rest.slice(0, match.index);
    if (before !== '') segments.push({ kind: 'text', text: before });
    // 分组序号与 INLINE_CORE 的备选顺序一一对应：
    // 1/2 code、3/4 bold、5/6 del、7/8 em(*)、9/10 em(_)、11/12/13 链接、14 自动链接、15 路径
    const [
      whole, ,
      codeText, ,
      boldText, ,
      delText, ,
      emStarText, ,
      emUnderText, ,
      linkText, linkHref,
      autoHref,
      pathText,
    ] = match;
    if (codeText !== undefined) {
      segments.push({ kind: 'code', text: codeText });
    } else if (boldText !== undefined) {
      segments.push({ kind: 'bold', text: boldText });
    } else if (delText !== undefined) {
      segments.push({ kind: 'del', text: delText });
    } else if (emStarText !== undefined || emUnderText !== undefined) {
      segments.push({ kind: 'em', text: emStarText ?? emUnderText! });
    } else if (linkText !== undefined && linkHref !== undefined) {
      const href = safeHref(linkHref);
      segments.push(href === null ? { kind: 'text', text: whole } : { kind: 'link', text: linkText, href });
    } else if (autoHref !== undefined) {
      // 尾部句读不算 URL 的一部分
      const href = safeHref(autoHref);
      const trimmed = href === null ? null : href.replace(TRAILING_PUNCTUATION, '');
      if (trimmed === null || trimmed === '') {
        segments.push({ kind: 'text', text: whole });
      } else {
        segments.push({ kind: 'link', text: trimmed, href: trimmed });
        const tail = href!.slice(trimmed.length);
        if (tail !== '') segments.push({ kind: 'text', text: tail });
      }
    } else if (pathText !== undefined) {
      // 路径：尾部句读剥离后回填为纯文本（`F:\a\b.cs。` 的「。」不属于路径）
      const path = pathText.replace(TRAILING_PUNCTUATION, '');
      if (path === '') {
        segments.push({ kind: 'text', text: whole });
      } else {
        segments.push({ kind: 'path', text: path });
        const tail = whole.slice(path.length);
        if (tail !== '') segments.push({ kind: 'text', text: tail });
      }
    } else {
      segments.push({ kind: 'text', text: whole });
    }
    rest = rest.slice(match.index + whole.length);
  }
  return segments;
}
