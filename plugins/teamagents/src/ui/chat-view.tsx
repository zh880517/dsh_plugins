// 群聊页签内容（`conversation.view` 槽位条目，M2-3）：消息流主区 + 为 M3 成员栏预留的右侧
// 栏位（本里程碑不渲染成员栏——布局是 flex 行 + 主区 flex:1，M3 追加 aside 免重构）。
//
// - 数据全部来自 RoomTracker（useSyncExternalStore；挂载即 setViewOpen(true)，切页签降 6s）；
// - 气泡：user 右侧主色；lead 左侧带 Lead 标识；member 左侧带角色色边；system 居中灰字；
//   meta.to_role → 「→ @名」小标；meta.mentions → @小 chip（纯展示，点击交互 M5）；
// - 正文走 markdown.ts 的最小渲染（代码块等宽；行内代码/粗体/链接）；无宿主先例，报告留痕；
// - 滚动：新消息到达始终跟随到底部（M2 简化，M5 打磨「在底部才跟随」）；
// - 连续失败 ≥3 轮显示 ErrorBanner（成功即消）；空态 = 房间已开启但尚无群消息的窗口期。
import * as React from 'react';

import { Styles } from '../styles.js';
import { ErrorBanner, LoadingState } from './widgets.js';
import type { Translate } from './i18n.js';
import { classifyTaError } from './logic.js';
import { pollErrorVisible, type RoomMessage } from './room-logic.js';
import type { RoomTracker } from './room-store.js';
import { parseMarkdownInline, splitMarkdownBlocks, type MarkdownInline } from './markdown.js';

/** 行内段渲染（结构化解析即安全：React 文本节点转义，无 dangerouslySetInnerHTML） */
function InlineSegments({ segments }: { segments: readonly MarkdownInline[] }): React.ReactElement {
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.kind === 'code') return <code key={index} className="ta-md-code">{segment.text}</code>;
        if (segment.kind === 'bold') return <strong key={index}>{segment.text}</strong>;
        if (segment.kind === 'link') {
          return (
            <a key={index} className="ta-md-link" href={segment.href} target="_blank" rel="noreferrer noopener">
              {segment.text}
            </a>
          );
        }
        return <React.Fragment key={index}>{segment.text}</React.Fragment>;
      })}
    </>
  );
}

/** 正文渲染：围栏代码块（等宽 + 语言标签）+ 段落（pre-wrap 保留换行） */
export function MessageContent({ content }: { content: string }): React.ReactElement {
  const blocks = React.useMemo(() => splitMarkdownBlocks(content), [content]);
  return (
    <div className="ta-md">
      {blocks.map((block, index) => {
        if (block.kind === 'code') {
          return (
            <pre key={index} className="ta-md-fence">
              {block.lang !== '' && <span className="ta-md-lang">{block.lang}</span>}
              <code>{block.code}</code>
            </pre>
          );
        }
        const segments = parseMarkdownInline(block.text);
        return (
          <p key={index} className="ta-md-para">
            <InlineSegments segments={segments} />
          </p>
        );
      })}
    </div>
  );
}

/** meta.to_role 的「→ @名」小标 + meta.mentions 的 @小 chip（纯展示，M5 才有交互） */
export function MessageMetaChips({ message }: { message: RoomMessage }): React.ReactElement | null {
  const meta = message.meta;
  if (meta === null) return null;
  const toRole = typeof meta.to_role === 'string' && meta.to_role !== '' ? meta.to_role : null;
  const mentions = Array.isArray(meta.mentions) ? meta.mentions.filter((name) => name !== '') : [];
  if (toRole === null && mentions.length === 0) return null;
  return (
    <span className="ta-bubble-meta">
      {toRole !== null && <span className="ta-meta-to">→ @{toRole}</span>}
      {mentions.map((name) => (
        <span key={name} className="ta-meta-mention">@{name}</span>
      ))}
    </span>
  );
}

/**
 * 一条群消息的气泡。四 kind 布局（设计 §11.3）：user 右侧主色（不署名——就是本用户）；
 * lead 左侧带 Lead 徽标；member 左侧带角色色边（角色色走 CSS 变量映射）；system 居中灰字。
 */
export function MessageBubble({ message }: { message: RoomMessage }): React.ReactElement {
  if (message.kind === 'system') {
    return (
      <div className="ta-bubble ta-bubble-system" data-seq={message.seq}>
        {message.content}
      </div>
    );
  }
  const isUser = message.kind === 'user';
  return (
    <div className={`ta-bubble-row${isUser ? ' ta-bubble-row-self' : ''}`} data-seq={message.seq}>
      {!isUser && (
        <span className="ta-bubble-author" data-color={message.kind === 'member' ? message.authorColor : undefined}>
          {message.kind === 'lead' ? <span className="ta-bubble-lead-badge">Lead</span> : <span className="ta-bubble-author-name">{message.authorName}</span>}
        </span>
      )}
      <div className={`ta-bubble ta-bubble-${message.kind}`} data-color={message.kind === 'member' ? message.authorColor : undefined}>
        <MessageContent content={message.content} />
        <MessageMetaChips message={message} />
      </div>
    </div>
  );
}

/**
 * 群聊页签根组件（conversation.view 槽位渲染）。
 * @param props.t - locale 座位（translateOf 包过兜底）
 * @param props.sessionId - 槽位下发的当前会话（挂载效应按它对齐页签打开状态）
 * @param props.tracker - RoomTracker（client.tsx 建的实例）
 */
export function TeamChatView(props: { t: Translate; sessionId: string | undefined; tracker: RoomTracker }): React.ReactElement {
  const { t, tracker } = props;
  // getSnapshot 兼作 getServerSnapshot：快照恒可同步读取，静态渲染（renderToStaticMarkup）
  // 无订阅语义，直接读当前值（React SSR 要求三参形态）。
  const snapshot = React.useSyncExternalStore(tracker.subscribe, tracker.getSnapshot, tracker.getSnapshot);
  const listRef = React.useRef<HTMLDivElement | null>(null);

  // 挂载 = 页签被选中（conversation.view 只渲染当前选中页签——DefaultConversationViews.tsx:33-41）；
  // 卸载（切页签/切面板/切会话）即离开，tracker 降回 6s 节奏。
  React.useEffect(() => {
    if (props.sessionId === undefined) return;
    tracker.setViewOpen(true);
    return () => {
      tracker.setViewOpen(false);
    };
  }, [tracker, props.sessionId]);

  // M2 简化：新消息到达始终跟随到底部（M5 打磨「在底部才跟随，不在底部不抢滚动」）
  React.useEffect(() => {
    const element = listRef.current;
    if (element !== null) element.scrollTop = element.scrollHeight;
  }, [snapshot.messages]);

  return (
    <div className="ta-chat">
      <Styles />
      {pollErrorVisible(snapshot.failureCount) && (
        <div className="ta-chat-error">
          <ErrorBanner view={classifyTaError(snapshot.lastError)} t={t} />
        </div>
      )}
      <section className="ta-chat-stream" data-conversation-region="teamagents-chat">
        <div className="ta-chat-list" ref={listRef}>
          {!snapshot.initialLoaded && snapshot.messages.length === 0 && <LoadingState text={t('chat.loading')} />}
          {snapshot.initialLoaded && snapshot.messages.length === 0 && (
            <div className="ta-empty ta-chat-empty">
              <p className="ta-empty-title">{t('chat.empty.title')}</p>
              <p className="ta-empty-hint">{t('chat.empty.hint')}</p>
            </div>
          )}
          {snapshot.messages.map((message) => (
            <MessageBubble key={message.seq} message={message} />
          ))}
        </div>
      </section>
      {/* M3 预留：右侧成员栏 aside 追加在这里（色点+状态徽标+快捷 @），本里程碑不渲染 */}
    </div>
  );
}
