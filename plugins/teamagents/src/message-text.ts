// 消息 content 块 → 纯文本（M2-2 投影与 M4 pre-step 路由共用同一抽取口径）：
// text 块按行拼接；reasoning/image/file/tool-call 块降噪丢弃。relay 前缀（宿主
// createAgentMessage 的首块 `Agent <名> sent a message: `）按需剥掉——群聊视图与
// @ 路由都只关心成员/用户自己写的话。
// 纯逻辑零依赖（不 import node:）：Host/Client 两半都可引用。

/** relay 前缀（宿主 createAgentMessage 拼的首块：`Agent <名> sent a message: `） */
const RELAY_PREFIX_PATTERN = /^Agent .+ sent a message: $/;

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
