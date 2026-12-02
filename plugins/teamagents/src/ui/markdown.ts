// 最小 Markdown 渲染的数据面（M2-3 群聊气泡正文）：解析成结构化块/段，渲染层据此出
// React 元素（不用 dangerouslySetInnerHTML——React 文本节点天然转义，结构化解析即安全）。
//
// 范围刻意最小（brief 允许的「四件」）：
// - 块级：``` 围栏代码块（等宽、语言标签）+ 普通段落（按空行切分）；
// - 行内：`code` 行内代码、**bold**、[text](url) 链接与裸 http(s) 自动链接。
// 无先例可抄（仓库内插件均不渲染 markdown；宿主的 markdown 组件不在 Client 插件可用的
// 模块表里），选择在报告里留痕；M5 打磨再对齐宿主渲染细节。
export type MarkdownBlock = { kind: 'code'; lang: string; code: string } | { kind: 'para'; text: string };

export type MarkdownInline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'link'; text: string; href: string }
  | { kind: 'path'; text: string };

const FENCE_OPEN = /^```[ \t]*([^\n`]*)[ \t]*$/;
const FENCE_CLOSE = /^```[ \t]*$/;

/**
 * 正文 → 块序列：``` 围栏内的原文整块进 code（未闭合的围栏把余文全部当代码，对齐
 * 「写一半的代码块」容错）；其余按空行分段，段内换行保留（渲染层 pre-wrap）。
 */
export function splitMarkdownBlocks(text: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = text.split('\n');
  let index = 0;
  while (index < lines.length) {
    const open = FENCE_OPEN.exec(lines[index]!);
    if (open === null) {
      // 普通段：收集到下一个围栏或末尾
      const start = index;
      let end = index;
      while (end < lines.length && FENCE_OPEN.exec(lines[end]!) === null) end += 1;
      const para = lines.slice(start, end).join('\n');
      if (para.trim() !== '') blocks.push({ kind: 'para', text: para });
      index = end;
      continue;
    }
    // 围栏：找闭合行；没找到就把余文当代码（容错）
    let close = index + 1;
    while (close < lines.length && FENCE_CLOSE.exec(lines[close]!) === null) close += 1;
    const closed = close < lines.length;
    const code = lines.slice(index + 1, closed ? close : lines.length).join('\n');
    blocks.push({ kind: 'code', lang: open[1]?.trim() ?? '', code });
    index = closed ? close + 1 : lines.length;
  }
  return blocks;
}

// 行内 token 的合并扫描：`code` 优先（内部不解析其余标记），其后 **bold**、链接、自动链接
// （自动链接不吞空白与 ASCII `)`——成对的闭符/句读允许进匹配，由尾部剥离规则收口），
// 最后才是文件路径（M5 P1-11）。顺序关键：URL 的备选在前，因此 `https://a/b` 永远按链接解析，
// 不会被「含分隔符的相对路径」规则抢走。
const INLINE_CORE = /(`([^`\n]+)`)|(\*\*([^*\n]+)\*\*)|(\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\))|(https?:\/\/[^\s)]+)/;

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

/** 合并扫描正则：原有四件 + 路径（最后一条备选，URL 优先） */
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
    const [whole, , codeText, , boldText, , linkText, linkHref, autoHref, pathText] = match;
    if (codeText !== undefined) {
      segments.push({ kind: 'code', text: codeText });
    } else if (boldText !== undefined) {
      segments.push({ kind: 'bold', text: boldText });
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
