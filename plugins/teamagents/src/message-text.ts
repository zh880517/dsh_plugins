// 消息 content 块 → 纯文本（M2-2 投影与 M4 pre-step 路由共用同一抽取口径）：
// text 块按行拼接；reasoning/image/file/tool-call 块降噪丢弃。relay 前缀（宿主
// createAgentMessage 的首块 `Agent <名> sent a message: `）按需剥掉——群聊视图与
// @ 路由都只关心成员/用户自己写的话。
// M6 修复波（A2）：@ 解析前剥掉围栏代码块与行内代码 span，让「群聊展示不扫描代码」
// 与「路由不解析代码」真正同边界（此前围栏里的 `@Dev` 会被投递却不显示 chip）。
// 纯逻辑零依赖（不 import node:）：Host/Client 两半都可引用。

/** relay 前缀（宿主 createAgentMessage 拼的首块：`Agent <名> sent a message: `） */
const RELAY_PREFIX_PATTERN = /^Agent .+ sent a message: $/;

// 代码 span 口径与 Client 渲染层 ui/markdown.ts **逐字对齐**（两侧必须同解，否则又会出现
// 「展示不认、路由认」的边界错位）：
// - 围栏：开行 ` `` ` 后跟可选语言标签、闭行只有 ```（未闭合的围栏把余文全当代码，同渲染容错）；
// - 行内代码：一对反引号包裹的非空单行内容（渲染层 INLINE_CORE 的 `([^`\n]+)`）。
const FENCE_OPEN = /^```[ \t]*([^\n`]*)[ \t]*$/;
const FENCE_CLOSE = /^```[ \t]*$/;
const INLINE_CODE = /`[^`\n]+`/g;

/**
 * 剥掉一段正文里的围栏代码块与行内代码 span（@ 解析专用；不是通用 markdown 清理）。
 *
 * 只用于「是否 @ 了谁」的判定：展示层（ui/markdown.ts 的块/行内解析）天然不扫描代码段，
 * 路由若直接解析原文就会把代码里的 `@Dev` 当成提及投递出去（并 reject Lead step）——
 * 用户看不到 chip 却已被路由，是 A2 定义的边界不一致。剥完再 parseMentions 即与展示同边界；
 * 粗体不需要剥（token 以 `**` 开头，两侧天然都不认）。
 *
 * 被剥掉的片段替换为空格/空行（不删空），避免前后文字粘成一个 token。
 * @param text 消息纯文本（textOfMessageContent 的产物）
 * @returns 去掉代码 span 的文本（无代码时原样返回）
 */
export function stripCodeSpans(text: string): string {
  if (!text.includes('`')) return text; // 快速路径：没有反引号就不可能有代码 span
  const lines = text.split('\n');
  const kept: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    if (FENCE_OPEN.test(line)) {
      // 围栏块：连围栏行带内容整块剥掉；未闭合时余文全算代码（与 splitMarkdownBlocks 同容错）
      let close = index + 1;
      while (close < lines.length && !FENCE_CLOSE.test(lines[close]!)) close += 1;
      kept.push(''); // 留一个空行占位，保住块前后的换行边界
      index = close < lines.length ? close + 1 : lines.length;
      continue;
    }
    kept.push(line.replace(INLINE_CODE, ' '));
    index += 1;
  }
  return kept.join('\n');
}

/**
 * 从消息 content 块里抽纯文本。
 * @param content 宿主 UserMessage.content（unknown：投影/路由拿到的是事件原文）
 * @param options.stripRelayPrefix 是否剥掉首块 relay 前缀（agent-message 兜底映射用）
 * @returns text 块按 '\n' 拼接的正文；非数组/无 text 块返回 ''
 */
export function textOfMessageContent(content: unknown, options: { stripRelayPrefix?: boolean } = {}): string {
  if (!Array.isArray(content)) return '';
  const blocks: string[] = [];
  for (const block of content) {
    const record = block as { type?: unknown; text?: unknown } | null | undefined;
    if (record === null || typeof record !== 'object') continue;
    if (record.type !== 'text' || typeof record.text !== 'string') continue; // reasoning/图片/文件等不进群
    blocks.push(record.text);
  }
  if (options.stripRelayPrefix && blocks.length > 0 && RELAY_PREFIX_PATTERN.test(blocks[0]!)) {
    blocks.shift();
  }
  return blocks.join('\n');
}
