// 群聊页签内容（`conversation.view` 槽位条目，M2-3 + M3-2 + M4-2）：消息流主区 + 右侧成员栏
// （TeamMemberBar：Lead 置顶行 + 名册行，member-bar.tsx）。
//
// - 数据全部来自 RoomTracker（useSyncExternalStore；挂载即 setViewOpen(true)，切页签降 6s）；
// - Lead 行状态：conversation.view standardProps 的 useSession 桥经 client.tsx 透传进来
//   （会话运行态；桥缺席时组件内部降级消息活跃度推导，见 member-bar.tsx 头注）；
// - M4-2：conversation.view 同属 session 作用域，standardProps 还含 `inputActions` / `useInput`
//   （slots.ts:395-402）——原样透传给成员栏做行点击快捷 @ 与停止按钮，不需要跨槽位桥接
//   （核实结论见任务报告 §一）。成员操作 IO（interrupt）由 client.tsx 注入；
// - M4-2 @高亮：正文**纯文本节点**里的 @token 按名册解析为 ta-md-mention chip（代码块/行内代码/
//   粗体/链接文本不解析——Host 路由对原始文本切段，`**@Dev**` 的 token 不以 @ 开头因而不会被
//   投递，展示必须与路由同边界）；点击成员/Lead chip 弹成员卡片浮层（成员卡片数据来自 roster）；
// - 气泡：user 与 lead 同侧在右（lead 带 Lead 徽标，M19）；member 左侧带角色色边（角色色走
//   CSS 变量映射）；system 居中灰字；M11：member 气泡作者行在名字前加角色小头像（快照 avatar，
//   空串按名字自动）；
//   meta.to_role → 「→ @名」小标；meta.mentions → @小 chip（M2-3 口径保留，不受 @高亮影响）；
// - 正文走 markdown.ts 的最小渲染（代码块等宽；行内代码/粗体/链接/路径）；
// - 滚动（M5 P1-4）：只在「贴着底部」时自动跟随新消息；用户上翻读历史时不抢滚动，
//   改为浮出「有新消息 ↓」按钮（规则在 chat-scroll.ts，纯逻辑直测）；
// - 文件链接（M5 P1-11，设计 §11.3）：正文里的路径 token 渲染成 `ta-md-path` 按钮，点击复制
//   路径并 toast（clipboard 不可用/被拒 → 「复制失败，请手动选中」；见 clipboard.ts）；
// - M8 产物 chip（设计 §19.3 / D34）：Host 把「本会话临时目录下的产物路径」写进 `meta.artifacts`，
//   这里在气泡下方渲染 chip 列表——chip 文案是路径末段文件名（完整路径在 title/aria-label），
//   点击复用上一条路径复制能力（copyTextToClipboard + 同一个 toast，不新造一套交互）；
// - 连续失败 ≥3 轮显示 ErrorBanner（成功即消）；空态 = 房间已开启但尚无群消息的窗口期。
import * as React from 'react';

import { Styles } from '../styles.js';
import { ErrorBanner, LoadingState, NoticeLine } from './widgets.js';
import { RoleAvatar } from './avatar.js';
import type { Translate } from './i18n.js';
import { classifyTaError } from './logic.js';
import { PipelineBar } from './pipeline-bar.js';
import type { PipelineControlApi, PipelineMeta } from './pipeline-logic.js';
import { pollErrorVisible, type MemberInterruptApi, type RoomMessage } from './room-logic.js';
import { TeamMemberBar } from './member-bar.js';
import { createMentionLookup, resolveMentionTarget, scanMentionTokens, type MentionLookup, type MentionTarget } from './mention-logic.js';
import { MemberCardDialog, MentionChip } from './mention-view.js';
import { OverlayLayer } from './overlay.js';
import type { RoomTracker } from './room-store.js';
import {
  parseMarkdownInline,
  splitMarkdownBlocks,
  type MarkdownHeadingLevel,
  type MarkdownInline,
} from './markdown.js';
import {
  applyNewMessages,
  applyScroll,
  FOLLOWING_CHAT_SCROLL,
  INITIAL_CHAT_SCROLL,
  type ChatScrollState,
} from './chat-scroll.js';
import { copyTextToClipboard, PATH_TOAST_CLEAR_MS, resolveClipboard } from './clipboard.js';
import { formatBubbleTime } from './time.js';

/**
 * layout effect 的 SSR 安全别名：静态渲染（renderToStaticMarkup，测试里大量使用）没有
 * window，直接用 useLayoutEffect 会打 React 的落盘警告；浏览器里用 layout effect 才能
 * 在首帧绘制前贴底——否则会先画在顶部再跳到底，看起来像闪一下。
 */
const useIsoLayoutEffect = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect;

/**
 * 路径 token（M5 P1-11）：<button> 而非 <a>——点击是「复制路径」，不是导航语义。
 * onCopy 缺席（孤立静态渲染）时按钮仍渲染（可聚焦），点击无效果。
 */
export function PathToken(props: { path: string; t?: Translate; onCopy?: (path: string) => void }): React.ReactElement {
  const label = props.t === undefined ? undefined : props.t('chat.path.copyAria', { path: props.path });
  return (
    <button
      type="button"
      className="ta-md-path"
      title={props.t === undefined ? undefined : props.t('chat.path.copy')}
      aria-label={label}
      onClick={() => {
        props.onCopy?.(props.path);
      }}
    >
      {props.path}
    </button>
  );
}

/** 行内段渲染（结构化解析即安全：React 文本节点转义，无 dangerouslySetInnerHTML） */
function InlineSegments(props: {
  segments: readonly MarkdownInline[];
  mentionLookup: MentionLookup | undefined;
  onMentionOpen: ((target: MentionTarget, text: string) => void) | undefined;
  t?: Translate;
  onCopyPath?: (path: string) => void;
}): React.ReactElement {
  const { mentionLookup, onMentionOpen, t, onCopyPath } = props;
  return (
    <>
      {props.segments.flatMap((segment, index) => {
        if (segment.kind === 'code') return [<code key={index} className="ta-md-code">{segment.text}</code>];
        // 粗体/强调符内部的 @ 不展示为 chip：Host 对**原始文本**按空白切段并要求 token 以 ASCII
        // `@` 开头（mentions.ts），`**@Dev**` 的 token 是 `**@Dev**` → 不路由、不投递。展示必须与
        // 路由同边界（mention-logic 的切段口径），否则会给出「可点即会被投递」的不存在暗示——
        // 与本次修掉的「@所有人 看着可点其实不可点」同类。已知边界：`**@Dev**` 不投递，
        // 用户应直接写 `@Dev`（不加粗体标记）。
        if (segment.kind === 'bold') return [<strong key={index}>{segment.text}</strong>];
        // M28-0：斜体 / 删除线——与粗体同边界（内侧文本原样，不解析 @ token）
        if (segment.kind === 'em') return [<em key={index} className="ta-md-em">{segment.text}</em>];
        if (segment.kind === 'del') return [<del key={index} className="ta-md-del">{segment.text}</del>];
        if (segment.kind === 'link') {
          return [
            <a key={index} className="ta-md-link" href={segment.href} target="_blank" rel="noreferrer noopener">
              {segment.text}
            </a>,
          ];
        }
        if (segment.kind === 'path') {
          return [<PathToken key={index} path={segment.text} t={t} onCopy={onCopyPath} />];
        }
        // 纯文本节点 → @token 高亮（代码块/行内代码/粗体/链接文本内部不解析，保持原样文本）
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

/**
 * M28-0（flow-dev-plan §18.5）：渲染用块——文本字段的行内段在这一层一次解析好，
 * 渲染时只摆元素（轮询重渲染不再跑正则）。
 */
type PreparedBlock =
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'para'; segments: MarkdownInline[] }
  | { kind: 'heading'; level: MarkdownHeadingLevel; segments: MarkdownInline[] }
  | { kind: 'list'; ordered: boolean; items: Array<{ depth: 0 | 1; segments: MarkdownInline[] }> }
  | {
      kind: 'table';
      align: Array<'left' | 'center' | 'right'>;
      header: MarkdownInline[][];
      rows: MarkdownInline[][][];
    }
  | { kind: 'quote'; segments: MarkdownInline[] }
  | { kind: 'hr' };

/**
 * 正文 → 渲染块：块切分之后，标题/段落/列表项/表格单元格的文本统一走 parseMarkdownInline
 * （新块里的粗体、行内代码、链接、路径、@ 都保留，§18.5）。
 */
function prepareBlocks(content: string): PreparedBlock[] {
  const prepared: PreparedBlock[] = [];
  for (const block of splitMarkdownBlocks(content)) {
    if (block.kind === 'code') {
      prepared.push({ kind: 'code', lang: block.lang, code: block.code });
    } else if (block.kind === 'para') {
      prepared.push({ kind: 'para', segments: parseMarkdownInline(block.text) });
    } else if (block.kind === 'heading') {
      prepared.push({ kind: 'heading', level: block.level, segments: parseMarkdownInline(block.text) });
    } else if (block.kind === 'list') {
      prepared.push({
        kind: 'list',
        ordered: block.ordered,
        items: block.items.map((item) => ({ depth: item.depth, segments: parseMarkdownInline(item.text) })),
      });
    } else if (block.kind === 'table') {
      prepared.push({
        kind: 'table',
        align: block.align,
        header: block.header.map((cell) => parseMarkdownInline(cell)),
        rows: block.rows.map((row) => row.map((cell) => parseMarkdownInline(cell))),
      });
    } else if (block.kind === 'quote') {
      prepared.push({ kind: 'quote', segments: parseMarkdownInline(block.text) });
    } else {
      prepared.push({ kind: 'hr' });
    }
  }
  return prepared;
}

/**
 * 列表容器（M28-0）：无序 `<ul>` / 有序 `<ol>`，第 2 层用同一标签再包一层（§18.5）。
 * 单独抽成组件而不是用变量当标签名——TS 对 union 标签名的 JSX 解析不友好。
 */
function MarkdownList(props: { ordered: boolean; children: React.ReactNode }): React.ReactElement {
  return props.ordered ? <ol className="ta-md-ol">{props.children}</ol> : <ul className="ta-md-ul">{props.children}</ul>;
}

/**
 * 正文渲染（M28-0 扩到「报告常用」块）：围栏代码块、标题、表格、列表、引用、分隔线、段落
 * （pre-wrap 保留换行）；每块文本内仍做 @高亮 / 行内代码 / 粗体 / 链接 / 路径。
 */
export function MessageContent(props: {
  content: string;
  /** @ 解析器（chat-view 由 roster 构建；缺省不解析——静态渲染/孤立调用保持纯文本） */
  mentionLookup?: MentionLookup;
  /** 点击 @chip 开成员卡片（缺省 chip 只高亮不可点） */
  onMentionOpen?: (target: MentionTarget, text: string) => void;
  /** locale 座位（路径按钮的 title/aria-label；缺省不渲染文案属性） */
  t?: Translate;
  /** 点击路径 token → 复制路径（缺省按钮只渲染不动作） */
  onCopyPath?: (path: string) => void;
}): React.ReactElement {
  // I1：块切分与行内解析一起 memo——轮询 publish/成员栏状态变化会重渲染气泡，
  // 但正文没变就不该重复跑 parseMarkdownInline（长文本重复解析是用户可感的卡顿来源）。
  const blocks = React.useMemo(() => prepareBlocks(props.content), [props.content]);
  // 行内段渲染（同一份 props 透传给每个块；key 由块/列位置给出）
  const inline = (segments: readonly MarkdownInline[], key: React.Key): React.ReactElement => (
    <InlineSegments
      key={key}
      segments={segments}
      mentionLookup={props.mentionLookup}
      onMentionOpen={props.onMentionOpen}
      t={props.t}
      onCopyPath={props.onCopyPath}
    />
  );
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
        if (block.kind === 'hr') return <hr key={index} className="ta-md-hr" />;
        if (block.kind === 'heading') {
          return (
            <div key={index} className="ta-md-h" data-level={block.level} role="heading" aria-level={block.level}>
              {inline(block.segments, `${index}-h`)}
            </div>
          );
        }
        if (block.kind === 'quote') {
          return (
            <blockquote key={index} className="ta-md-quote">
              {inline(block.segments, `${index}-q`)}
            </blockquote>
          );
        }
        if (block.kind === 'table') {
          return (
            <div key={index} className="ta-md-table-wrap">
              <table className="ta-md-table">
                <thead>
                  <tr>
                    {block.header.map((cell, column) => (
                      <th key={column} className="ta-md-th" style={{ textAlign: block.align[column] ?? 'left' }}>
                        {inline(cell, `${index}-th-${column}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {row.map((cell, column) => (
                        <td key={column} className="ta-md-td" style={{ textAlign: block.align[column] ?? 'left' }}>
                          {inline(cell, `${index}-td-${rowIndex}-${column}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.kind === 'list') {
          // depth 1 的项挂到上一个顶层项里；首个项就带缩进时按顶层渲染（不丢内容）
          const groups: Array<{ segments: readonly MarkdownInline[]; children: Array<readonly MarkdownInline[]> }> = [];
          for (const item of block.items) {
            const last = groups[groups.length - 1];
            if (item.depth === 1 && last !== undefined) {
              last.children.push(item.segments);
              continue;
            }
            groups.push({ segments: item.segments, children: [] });
          }
          return (
            <MarkdownList key={index} ordered={block.ordered}>
              {groups.map((group, groupIndex) => (
                <li key={groupIndex} className="ta-md-li">
                  {inline(group.segments, `${index}-li-${groupIndex}`)}
                  {group.children.length > 0 && (
                    <MarkdownList ordered={block.ordered}>
                      {group.children.map((child, childIndex) => (
                        <li key={childIndex} className="ta-md-li">
                          {inline(child, `${index}-li-${groupIndex}-${childIndex}`)}
                        </li>
                      ))}
                    </MarkdownList>
                  )}
                </li>
              ))}
            </MarkdownList>
          );
        }
        return (
          <p key={index} className="ta-md-para">
            {inline(block.segments, `${index}-p`)}
          </p>
        );
      })}
    </div>
  );
}

/**
 * meta.mentions 里的 token → 展示文案（M5 P1-3 + M7 复审修）：`lead`/`all` 是 Host 侧的归一值
 * （mentions.ts:46-49），不是角色名——原样画出来就是内部词表泄漏，映射回 Lead / 所有人（走 locale）。
 * M7：Host 解析是**名册优先**（mentions.ts:44），真有成员叫 `all`/`lead` 时 meta 里存的是该成员的
 * 规范名——所以先查名册（resolve 命中成员 → 原样展示），再退回归一值映射。
 */
export function mentionChipLabel(name: string, t: Translate, resolve?: MentionLookup): string {
  const target = resolve === undefined ? null : resolve(name);
  if (target !== null && target.kind === 'member') return name;
  if (name === 'lead') return t('chat.meta.lead');
  if (name === 'all') return t('chat.meta.all');
  return name;
}

/** meta.to_role 的「→ @名」小标 + meta.mentions 的 @小 chip（纯展示，M5 修归一 token 泄漏） */
export function MessageMetaChips(props: {
  message: RoomMessage;
  t: Translate;
  /** 名册解析器（M7：区分「成员真的叫 all」与「组提及 all」）；缺省按归一值映射 */
  mentionLookup?: MentionLookup;
}): React.ReactElement | null {
  const meta = props.message.meta;
  if (meta === null) return null;
  const toRole = typeof meta.to_role === 'string' && meta.to_role !== '' ? meta.to_role : null;
  const mentions = Array.isArray(meta.mentions) ? meta.mentions.filter((name) => name !== '') : [];
  if (toRole === null && mentions.length === 0) return null;
  return (
    <span className="ta-bubble-meta">
      {toRole !== null && <span className="ta-meta-to">→ @{toRole}</span>}
      {mentions.map((name) => (
        <span key={name} className="ta-meta-mention">@{mentionChipLabel(name, props.t, props.mentionLookup)}</span>
      ))}
    </span>
  );
}

/**
 * 产物 chip 的展示文案：路径末段文件名（`F:\mltrunk\.teamagents\s1\report.md` → `report.md`）。
 * 尾部分隔符先剥掉（`/tmp/out/` 这类目录路径不至于只剩空串）；整串没有分隔符时原样返回。
 */
export function artifactFileName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (cut === -1) return trimmed === '' ? path : trimmed;
  const name = trimmed.slice(cut + 1);
  return name === '' ? path : name;
}

/**
 * 产物 chip 行（M8，设计 §19.3 / D34）：气泡下方按 Host 给的顺序列出 `meta.artifacts`。
 * - chip 文案 = 路径末段文件名（完整路径在 title/aria-label——窄气泡里放不下长路径）；
 * - 点击 = 复制该产物路径（与正文文件链接同一个 `onCopyPath`，复用 clipboard.ts + toast）；
 * - 空数组（绝大多数消息）返回 null，不占位；同一路径重复出现去重保序（Host 已去重，客户端防御）。
 * `t` 缺席（孤立静态渲染）时仍渲染 chip，只是不带文案属性。
 */
export function ArtifactChips(props: {
  artifacts: readonly string[];
  t?: Translate;
  onCopy?: (path: string) => void;
}): React.ReactElement | null {
  const paths = [...new Set(props.artifacts.filter((path) => path !== ''))];
  if (paths.length === 0) return null;
  const t = props.t;
  return (
    <div className="ta-artifacts" role="group" aria-label={t === undefined ? undefined : t('chat.artifacts.label')}>
      {paths.map((path) => {
        const label = t === undefined ? path : t('chat.artifact.copyAria', { path });
        return (
          <button
            key={path}
            type="button"
            className="ta-artifact-chip"
            data-artifact-path={path}
            title={label}
            aria-label={label}
            onClick={() => {
              props.onCopy?.(path);
            }}
          >
            <span className="ta-artifact-name">{artifactFileName(path)}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * 流水线播报徽标（M12，设计 §22.9）：system 消息 `meta.pipeline` → 气泡旁小 chip「任务 3 · review」。
 * 纯展示；meta 缺该键（普通 system 消息）不渲染。
 */
export function PipelineBadge(props: { meta: PipelineMeta; t: Translate }): React.ReactElement {
  return (
    <span className="ta-pipeline-badge">
      {props.t('chat.pipeline.badge', { seq: props.meta.seq, stage: props.meta.stage })}
    </span>
  );
}

/**
 * 长消息折叠（M20）：气泡正文最多显示 **3 行**（CSS `max-height:4.5em`，1.5 行高 × 3），
 * 超出才在气泡内给「展开全文 / 收起」切换。
 *
 * 「是否超出」以**真实渲染高度**判定（layout effect + ResizeObserver 测
 * `scrollHeight > clientHeight`），不再用字符/行数阈值猜——3 行是视觉口径，窗口宽度、
 * 代码块行高都会影响实际折行。这里的 `isLikelyLongContent` 只用于首帧/静态渲染的
 * **初始猜测**：先按「≥120 字符或 >3 行」把切换按钮渲染出来，挂载后的测量会立刻校正
 * （layout effect 在绘制前跑，按钮不会闪）。短消息测量为不溢出 → 不渲染按钮、不渐隐。
 */
export const LIKELY_LONG_CHARS = 120;
export const LIKELY_LONG_LINES = 3;

/** 首帧猜测：这条正文大概会超过 3 行（只影响按钮的初始可见性，最终以测量为准） */
export function isLikelyLongContent(content: string): boolean {
  if (content.length > LIKELY_LONG_CHARS) return true;
  // 末尾换行不算多一行：assistant 文本常以 '\n' 收尾
  return content.replace(/\n$/, '').split('\n').length > LIKELY_LONG_LINES;
}

/**
 * 一条群消息的气泡。四 kind 布局（设计 §11.3 + §27.4）：user 右侧主色（不署名——就是本用户）；
 * lead 与 user 同侧在右（带 Lead 徽标，徽标落在气泡右侧——row-reverse 下 author 先排到主轴
 * 起点）；member 左侧带角色色边（角色色走 CSS 变量映射）；system 居中灰字。
 * M4-2：正文接 @解析器（文本节点高亮，代码块不解析）。
 * M8：非 system 气泡在 meta 小标之后渲染产物 chip（`meta.artifacts`）。
 * M12：system 播报带 `meta.pipeline` 时在气泡旁渲染「任务 N · stage」徽标。
 * M18/M20：正文最多 3 行（`.ta-bubble-clamp`），超出才在气泡内给「展开全文 / 收起」切换；
 * 是否超出按真实渲染高度测量（layout effect + ResizeObserver），`expanded` 与 `overflowing`
 * 都是气泡本地 state——轮询刷新不会把已展开的消息折回去，切页签重新挂载才复位。
 */
export function MessageBubble(props: {
  message: RoomMessage;
  /** locale 座位（meta chip 的 lead/all 映射、路径按钮文案） */
  t: Translate;
  /** @ 解析器（成员卡片数据源）；缺省不解析 */
  mentionLookup?: MentionLookup;
  /** 点击 @chip 开成员卡片 */
  onMentionOpen?: (target: MentionTarget, text: string) => void;
  /** 点击路径 token / 产物 chip → 复制路径（缺省按钮只渲染不动作） */
  onCopyPath?: (path: string) => void;
}): React.ReactElement {
  const { message, t } = props;
  // hooks 必须在 system 早退之前：同一实例的 kind 不会变，但钩子顺序不能有条件分支
  const [expanded, setExpanded] = React.useState(false);
  // 首帧按内容长度猜一次（只决定按钮初始是否渲染），挂载后的测量会在一帧内校正
  const [overflowing, setOverflowing] = React.useState(() => isLikelyLongContent(message.content));
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  // 折叠态才需要测量；展开态保留上一次的 overflowing（否则量到「不溢出」会把收起按钮弄丢）
  useIsoLayoutEffect(() => {
    if (expanded) return;
    const element = bodyRef.current;
    if (element === null) return;
    const measure = (): void => {
      setOverflowing(element.scrollHeight - element.clientHeight > 1);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => { observer.disconnect(); };
  }, [expanded, message.content]);
  if (message.kind === 'system') {
    const pipeline = message.meta?.pipeline;
    return (
      <div className="ta-bubble ta-bubble-system" data-seq={message.seq}>
        {message.content}
        {pipeline !== undefined && <PipelineBadge meta={pipeline} t={t} />}
      </div>
    );
  }
  const isUser = message.kind === 'user';
  // M19：IM 同侧语义——用户与 Lead 都是「这一侧」（右侧），其它成员在左侧。
  // Lead 仍然带 Lead 徽标；row-reverse 下 author 节点排在主轴起点，即徽标在气泡右侧
  // （与 IM「自己这侧头像在最右」一致），与用户气泡的主色填充区分。
  const isRightSide = isUser || message.kind === 'lead';
  // M25 / D81：气泡尾部时间戳（当天 HH:mm；跨日 YYYY-MM-DD HH:mm；解析失败 → 空串不渲染）
  const bubbleTime = formatBubbleTime(message.ts);
  const showToggle = overflowing || expanded;
  // M11（D42 展示面④）：成员的快照头像不在消息体里——用 @解析器（同一份 roster 建）按作者名取；
  // 名册里没有该名字（成员被移出/旧快照）→ '' 走自动散列（同名恒定，观感不会跳）。
  const authorTarget =
    message.kind === 'member' && props.mentionLookup !== undefined ? props.mentionLookup(message.authorName) : null;
  const authorAvatar = authorTarget !== null && authorTarget.kind === 'member' ? authorTarget.entry.avatar ?? '' : '';
  return (
    <div className={`ta-bubble-row${isRightSide ? ' ta-bubble-row-self' : ''}`} data-seq={message.seq}>
      {!isUser && (
        <span
          className={`ta-bubble-author${message.kind === 'member' ? ' ta-bubble-author-member' : ''}`}
          data-color={message.kind === 'member' ? message.authorColor : undefined}
        >
          {message.kind === 'lead' ? (
            <span className="ta-bubble-lead-badge">Lead</span>
          ) : (
            <>
              <RoleAvatar avatar={authorAvatar} name={message.authorName} color={message.authorColor ?? ''} size={18} title="" />
              <span className="ta-bubble-author-name">{message.authorName}</span>
            </>
          )}
        </span>
      )}
      <div
        className={`ta-bubble ta-bubble-${message.kind}`}
        data-color={message.kind === 'member' ? message.authorColor : undefined}
      >
        {/* 折叠态始终夹到 3 行；只有真溢出时才加渐隐，短消息不受影响 */}
        <div
          ref={bodyRef}
          className={`ta-bubble-body${expanded ? '' : ' ta-bubble-clamp'}${overflowing && !expanded ? ' ta-bubble-faded' : ''}`}
        >
          <MessageContent content={message.content} mentionLookup={props.mentionLookup} onMentionOpen={props.onMentionOpen} t={t} onCopyPath={props.onCopyPath} />
        </div>
        {showToggle && (
          <button
            type="button"
            className="ta-bubble-toggle"
            aria-expanded={expanded}
            data-collapsed={expanded ? 'false' : 'true'}
            onClick={() => { setExpanded((current) => !current); }}
          >
            {expanded ? t('chat.collapse') : t('chat.expand')}
          </button>
        )}
        <MessageMetaChips message={message} t={t} mentionLookup={props.mentionLookup} />
        <ArtifactChips artifacts={message.meta?.artifacts ?? []} t={t} onCopy={props.onCopyPath} />
        {/* M25 / D81：气泡尾部时间戳——当天只给 HH:mm，跨日给 YYYY-MM-DD HH:mm（24 小时制）；
            解析不出来的旧行不渲染（不留空行/假时间）。`dateTime` 供读屏与 hover 语义。 */}
        {bubbleTime !== '' && (
          <time className="ta-bubble-time" dateTime={message.ts}>
            {bubbleTime}
          </time>
        )}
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
 * @param props.pipelineApi - 流水线控制 IO（M12 进度条控制按钮 + 重置团队；缺省时只读展示）
 */
export function TeamChatView(props: {
  t: Translate;
  sessionId: string | undefined;
  tracker: RoomTracker;
  useSession?: unknown;
  inputActions?: unknown;
  useInput?: unknown;
  memberApi?: MemberInterruptApi;
  pipelineApi?: PipelineControlApi;
}): React.ReactElement {
  const { t, tracker } = props;
  // getSnapshot 兼作 getServerSnapshot：快照恒可同步读取，静态渲染（renderToStaticMarkup）
  // 无订阅语义，直接读当前值（React SSR 要求三参形态）。
  const snapshot = React.useSyncExternalStore(tracker.subscribe, tracker.getSnapshot, tracker.getSnapshot);
  // M17：老库可能还留着 v1.10.2 及更早投影出的「空正文」行（只有署名的空气泡）。展示层
  // 兜底过滤，不删除、不改库、不动轮询游标——空正文本来就不该占一个气泡。
  const visibleMessages = React.useMemo(
    () => snapshot.messages.filter((message) => message.kind === 'system' || message.content.trim() !== ''),
    [snapshot.messages],
  );
  const listRef = React.useRef<HTMLDivElement | null>(null);
  // 成员卡片浮层：{ 原文 token, 解析目标 }；roster 引用随 state 轮刷新，@解析器跟着重建
  const [card, setCard] = React.useState<{ text: string; target: MentionTarget } | null>(null);
  // M5 P1-4：滚动跟随状态（是否贴底 / 不在底部时是否来过新消息），规则在 chat-scroll.ts
  const [scrollState, setScrollState] = React.useState<ChatScrollState>(INITIAL_CHAT_SCROLL);
  // 滚动的 effect 需要同步读「当前是否跟随」，但 state 变化不应重跑 effect——用 ref 镜像
  const scrollStateRef = React.useRef(scrollState);
  scrollStateRef.current = scrollState;
  // M17：上一次渲染的会话 id——切房间时在 layout 阶段复位跟随状态并贴新房间底部
  const lastSessionRef = React.useRef(props.sessionId);
  // M5 P1-11：路径复制结果 toast（3s 自动清）
  const [toast, setToast] = React.useState<string | null>(null);
  const mentionLookup = React.useMemo(() => createMentionLookup(snapshot.roster), [snapshot.roster]);
  // P2：卡片开着时状态/模型随名册轮询刷新（用当前名册条目，找不到退回点击时捕获值）
  const cardTarget = card === null ? null : resolveMentionTarget(card.target, snapshot.roster);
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
  // 路径复制：点击 ta-md-path → clipboard.writeText；失败降级为「请手动选中」提示
  const copyPath = React.useCallback((path: string) => {
    void (async () => {
      const outcome = await copyTextToClipboard(path, resolveClipboard());
      setToast(outcome === 'copied' ? t('chat.path.copied') : t('chat.path.copyFailed'));
    })();
  }, [t]);
  React.useEffect(() => {
    if (toast === null) return;
    const timer = setTimeout(() => {
      setToast(null);
    }, PATH_TOAST_CLEAR_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [toast]);

  // 会话切换：关掉上一个房间的成员卡片与复制提示；滚动跟随状态由下面的贴底 effect
  // 在 layout 阶段一并复位（M17：切房间要直接落在新房间底部，不能先按旧状态跳过）。
  React.useEffect(() => {
    setCard(null);
    setToast(null);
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

  // M5 P1-4：滚动只报告「是否贴底」，由 applyScroll 决定跟随与「有新消息」标记
  const onListScroll = React.useCallback(() => {
    const element = listRef.current;
    if (element === null) return;
    setScrollState((current) => applyScroll(current, {
      scrollTop: element.scrollTop,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    }));
  }, []);
  const jumpToNewest = React.useCallback(() => {
    const element = listRef.current;
    if (element !== null) element.scrollTop = element.scrollHeight;
    setScrollState(FOLLOWING_CHAT_SCROLL);
  }, []);
  // 新消息到达：贴底才自动跟随滚到底；否则不抢滚动，只点亮「有新消息 ↓」。
  //
  // M17：这段必须跑在 layout 阶段（DOM 已提交、尚未绘制），并且依赖列表真的成为滚动
  // 容器——根节点声明 data-conversation-composer-overlay 后，宿主把 viewArea 换成
  // fixed-height 裁剪盒（ConversationRoot.module.css），.ta-chat-list 才有有界高度、
  // scrollTop 赋值才生效；否则滚动的是宿主 .scrollBody，本组件怎么设 scrollTop 都无效
  // （表现为「每次都要自己从上往下翻」）。
  useIsoLayoutEffect(() => {
    const element = listRef.current;
    // 会话判定先于 null 早退：列表尚未挂载时也要吃掉这次切换，避免下一次消息到达才复位
    const sessionChanged = lastSessionRef.current !== props.sessionId;
    if (sessionChanged) lastSessionRef.current = props.sessionId;
    if (element === null) return;
    // 切房间：先复位跟随状态并直接贴新房间的底（旧房间可能停在半截）
    if (sessionChanged) {
      setScrollState(FOLLOWING_CHAT_SCROLL);
      element.scrollTop = element.scrollHeight;
      return;
    }
    if (scrollStateRef.current.nearBottom) {
      element.scrollTop = element.scrollHeight;
      setScrollState((current) => (current.hasNew ? { ...current, hasNew: false } : current));
      return;
    }
    setScrollState(applyNewMessages);
  }, [snapshot.messages, props.sessionId]);

  return (
    <div className="ta-chat" data-conversation-composer-overlay="">
      <Styles />
      <div className="ta-chat-main">
        {/* M12（§22.9）：开发流水线进度条——消息流上方固定条；未声明流水线的房间整个不渲染。
            M12-N1：瞬时刷新失败时保留旧快照并淡化（stale），避免 2s 轮询下的闪断。 */}
        <PipelineBar
          t={t}
          sessionId={props.sessionId}
          pipeline={snapshot.pipeline}
          stale={snapshot.pipelineStale === true}
          api={props.pipelineApi}
          onChanged={onMemberChanged}
        />
        {/* P1-11：路径复制结果（成功/失败都出这一行，3s 自清） */}
        {toast !== null && (
          <div className="ta-chat-notice">
            <NoticeLine text={toast} />
          </div>
        )}
        {pollErrorVisible(snapshot.failureCount) && (
          <div className="ta-chat-error">
            <ErrorBanner view={classifyTaError(snapshot.lastError)} t={t} />
          </div>
        )}
        <section className="ta-chat-stream">
          <div className="ta-chat-list" ref={listRef} onScroll={onListScroll}>
            {!snapshot.initialLoaded && visibleMessages.length === 0 && <LoadingState text={t('chat.loading')} />}
            {snapshot.initialLoaded && visibleMessages.length === 0 && (
              <div className="ta-empty ta-chat-empty">
                <p className="ta-empty-title">{t('chat.empty.title')}</p>
                <p className="ta-empty-hint">{t('chat.empty.hint')}</p>
              </div>
            )}
            {visibleMessages.map((message) => (
              <MessageBubble
                key={message.seq}
                message={message}
                t={t}
                mentionLookup={mentionLookup}
                onMentionOpen={openCard}
                onCopyPath={copyPath}
              />
            ))}
          </div>
          {/* 不在底部时新消息不抢滚动，浮出回到底部的入口（M5 P1-4） */}
          {scrollState.hasNew && (
            <button type="button" className="ta-chat-jump" onClick={jumpToNewest}>
              {t('chat.newMessages')}
            </button>
          )}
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
        pipelineApi={props.pipelineApi}
        onChanged={onMemberChanged}
      />
      {card !== null && cardTarget !== null && (
        <OverlayLayer>
          <MemberCardDialog
            t={t}
            target={cardTarget}
            useSession={props.useSession}
            messages={snapshot.messages}
            onClose={closeCard}
          />
        </OverlayLayer>
      )}
    </div>
  );
}
