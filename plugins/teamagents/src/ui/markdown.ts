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
  | { kind: 'link'; text: string; href: string };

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
// （自动链接不吞空白与 ASCII `)`——成对的闭符/句读允许进匹配，由尾部剥离规则收口）
const INLINE_TOKEN = /(`([^`\n]+)`)|(\*\*([^*\n]+)\*\*)|(\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\))|(https?:\/\/[^\s)]+)/;

/** 尾部句读（含全角闭符）：不算 URL 的一部分，剥离后回填为纯文本 */
const TRAILING_PUNCTUATION = /[.,;:!?'")\]）」』】》〉〕，。；：！？、…]+$/u;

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
  let rest = text;
  while (rest !== '') {
    const match = INLINE_TOKEN.exec(rest);
    if (match === null) {
      segments.push({ kind: 'text', text: rest });
      break;
    }
    const before = rest.slice(0, match.index);
    if (before !== '') segments.push({ kind: 'text', text: before });
    const [whole, , codeText, , boldText, , linkText, linkHref, autoHref] = match;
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
    } else {
      segments.push({ kind: 'text', text: whole });
    }
    rest = rest.slice(match.index + whole.length);
  }
  return segments;
}
