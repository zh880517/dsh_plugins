// 群聊页签内容（`conversation.view` 槽位条目，M2-3 + M3-2 + M4-2）：消息流主区 + 右侧成员栏
// （TeamMemberBar：Lead 置顶行 + 名册行，member-bar.tsx）。
//
// - 数据全部来自 RoomTracker（useSyncExternalStore；挂载即 setViewOpen(true)，切页签降 6s）；
// - Lead 行状态：conversation.view standardProps 的 useSession 桥经 client.tsx 透传进来
//   （会话运行态；桥缺席时组件内部降级消息活跃度推导，见 member-bar.tsx 头注）；
// - M4-2：conversation.view 同属 session 作用域，standardProps 还含 `inputActions` / `useInput`
//   （slots.ts:395-402）——原样透传给成员栏做行点击快捷 @ 与停止按钮，不需要跨槽位桥接
//   （核实结论见任务报告 §一）。成员操作 IO（interrupt）由 client.tsx 注入；
// - M4-2 @高亮：正文文本节点里的 @token 按名册解析为 ta-md-mention chip（代码块/行内代码不解析，
//   与 markdown 自渲染协同）；点击成员/Lead chip 弹成员卡片浮层（成员卡片数据来自 roster）；
// - 气泡：user 右侧主色；lead 左侧带 Lead 标识；member 左侧带角色色边；system 居中灰字；
//   meta.to_role → 「→ @名」小标；meta.mentions → @小 chip（M2-3 口径保留，不受 @高亮影响）；
// - 正文走 markdown.ts 的最小渲染（代码块等宽；行内代码/粗体/链接）；无宿主先例，报告留痕；
// - 滚动：新消息到达始终跟随到底部（M2 简化，M5 打磨「在底部才跟随」）；
// - 连续失败 ≥3 轮显示 ErrorBanner（成功即消）；空态 = 房间已开启但尚无群消息的窗口期。
import * as React from 'react';

import { Styles } from '../styles.js';
import { ErrorBanner, LoadingState } from './widgets.js';
import type { Translate } from './i18n.js';
import { classifyTaError } from './logic.js';
import { pollErrorVisible, type MemberInterruptApi, type RoomMessage } from './room-logic.js';
import { TeamMemberBar } from './member-bar.js';
import { createMentionLookup, scanMentionTokens, type MentionLookup, type MentionTarget } from './mention-logic.js';
import { MemberCardDialog, MentionChip } from './mention-view.js';
import { OverlayLayer } from './overlay.js';
import type { RoomTracker } from './room-store.js';
import { parseMarkdownInline, splitMarkdownBlocks, type MarkdownInline } from './markdown.js';

/** 行内段渲染（结构化解析即安全：React 文本节点转义，无 dangerouslySetInnerHTML） */
function InlineSegments(props: {
  segments: readonly MarkdownInline[];
  mentionLookup: MentionLookup | undefined;
  onMentionOpen: ((target: MentionTarget, text: string) => void) | undefined;
}): React.ReactElement {
  const { mentionLookup, onMentionOpen } = props;
  return (
    <>
      {props.segments.flatMap((segment, index) => {
        if (segment.kind === 'code') return [<code key={index} className="ta-md-code">{segment.text}</code>];
        if (segment.kind === 'bold') return [<strong key={index}>{segment.text}</strong>];
        if (segment.kind === 'link') {
          return [
            <a key={index} className="ta-md-link" href={segment.href} target="_blank" rel="noreferrer noopener">
              {segment.text}
            </a>,
          ];
        }
        // 纯文本节点 → @token 高亮（代码块/行内代码/粗体内部不解析，保持原样文本）
        if (mentionLookup === undefined) return [<React.Fragment key={index}>{segment.text}</React.Fragment>];
        return scanMentionTokens(segment.text, mentionLookup).map((piece, pieceIndex) =>
          piece.kind === 'mention' ? (
            <MentionChip key={`${index}-${pieceIndex}`} text={piece.text} target={piece.target} onOpen={onMentionOpen} />
          ) : (
            <React.Fragment key={`${index}-${pieceIndex}`}>{piece.text}</React.Fragment>
          ),
        );
      })}
    </>
  );
}

/** 正文渲染：围栏代码块（等宽 + 语言标签）+ 段落（pre-wrap 保留换行）+ 段落内 @高亮 */
export function MessageContent(props: {
  content: string;
  /** @ 解析器（chat-view 由 roster 构建；缺省不解析——静态渲染/孤立调用保持纯文本） */
  mentionLookup?: MentionLookup;
  /** 点击 @chip 开成员卡片（缺省 chip 只高亮不可点） */
  onMentionOpen?: (target: MentionTarget, text: string) => void;
}): React.ReactElement {
  const blocks = React.useMemo(() => splitMarkdownBlocks(props.content), [props.content]);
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
            <InlineSegments segments={segments} mentionLookup={props.mentionLookup} onMentionOpen={props.onMentionOpen} />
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
 * M4-2：正文接 @解析器（文本节点高亮，代码块不解析）。
 */
export function MessageBubble(props: {
  message: RoomMessage;
  /** @ 解析器（成员卡片数据源）；缺省不解析 */
  mentionLookup?: MentionLookup;
  /** 点击 @chip 开成员卡片 */
  onMentionOpen?: (target: MentionTarget, text: string) => void;
}): React.ReactElement {
  const { message } = props;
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
        <MessageContent content={message.content} mentionLookup={props.mentionLookup} onMentionOpen={props.onMentionOpen} />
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
 * @param props.useSession - 槽位 standardProps 的会话快照 selector 桥（Lead 行状态；
 *   桥缺席时成员栏内部降级消息活跃度推导）
 * @param props.inputActions - 槽位 standardProps 的输入动作面（成员栏行点击快捷 @；
 *   与 composer.dock 是同一份 per-session 对象，不需要跨槽位桥接）
 * @param props.useInput - 槽位 standardProps 的输入快照 selector 桥（读草稿供退化追加）
 * @param props.memberApi - 成员操作 IO（停止按钮；client.tsx 注入，缺省时按钮不显示）
 */
export function TeamChatView(props: {
  t: Translate;
  sessionId: string | undefined;
  tracker: RoomTracker;
  useSession?: unknown;
  inputActions?: unknown;
  useInput?: unknown;
  memberApi?: MemberInterruptApi;
}): React.ReactElement {
  const { t, tracker } = props;
  // getSnapshot 兼作 getServerSnapshot：快照恒可同步读取，静态渲染（renderToStaticMarkup）
  // 无订阅语义，直接读当前值（React SSR 要求三参形态）。
  const snapshot = React.useSyncExternalStore(tracker.subscribe, tracker.getSnapshot, tracker.getSnapshot);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  // 成员卡片浮层：{ 原文 token, 解析目标 }；roster 引用随 state 轮刷新，@解析器跟着重建
  const [card, setCard] = React.useState<{ text: string; target: MentionTarget } | null>(null);
  const mentionLookup = React.useMemo(() => createMentionLookup(snapshot.roster), [snapshot.roster]);
  const openCard = React.useCallback((target: MentionTarget, text: string) => {
    if (target.kind === 'all') return; // 组提及没有单人卡片（chip 本身也不是按钮）
    setCard({ text, target });
  }, []);
  const closeCard = React.useCallback(() => {
    setCard(null);
  }, []);
  // tracker 引用稳定 → 回调引用稳定（成员行 memo 不被轮询刷新打穿）
  const onMemberChanged = React.useCallback(() => {
    tracker.refresh();
  }, [tracker]);

  // 会话切换：关掉上一个房间的成员卡片（component 若未按会话重挂载也不把浮层带过去）
  React.useEffect(() => {
    setCard(null);
  }, [props.sessionId]);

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
      <div className="ta-chat-main">
        {pollErrorVisible(snapshot.failureCount) && (
          <div className="ta-chat-error">
            <ErrorBanner view={classifyTaError(snapshot.lastError)} t={t} />
          </div>
        )}
        <section className="ta-chat-stream">
          <div className="ta-chat-list" ref={listRef}>
            {!snapshot.initialLoaded && snapshot.messages.length === 0 && <LoadingState text={t('chat.loading')} />}
            {snapshot.initialLoaded && snapshot.messages.length === 0 && (
              <div className="ta-empty ta-chat-empty">
                <p className="ta-empty-title">{t('chat.empty.title')}</p>
                <p className="ta-empty-hint">{t('chat.empty.hint')}</p>
              </div>
            )}
            {snapshot.messages.map((message) => (
              <MessageBubble key={message.seq} message={message} mentionLookup={mentionLookup} onMentionOpen={openCard} />
            ))}
          </div>
        </section>
      </div>
      {/* M3-2 成员栏：M2-3 预留的右侧栏位（布局 flex 行 + 主区 flex:1）；M4-2 接行点击/停止 */}
      <TeamMemberBar
        t={t}
        roster={snapshot.roster}
        messages={snapshot.messages}
        useSession={props.useSession}
        sessionId={props.sessionId}
        inputActions={props.inputActions}
        useInput={props.useInput}
        api={props.memberApi}
        onChanged={onMemberChanged}
      />
      {card !== null && (
        <OverlayLayer>
          <MemberCardDialog
            t={t}
            target={card.target}
            useSession={props.useSession}
            messages={snapshot.messages}
            onClose={closeCard}
          />
        </OverlayLayer>
      )}
    </div>
  );
}
