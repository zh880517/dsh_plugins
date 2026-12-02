// @ 插入（M4-2 输入侧）：@按钮浮层确认与成员栏行点击都走这里，保证「同一插入姿势」。
//
// 宿主契约（asar 源码核实，报告 §一）：
// - `InputActions` 由 `ctx.uiSession.provide({props:['inputActions']})` 作为 **session 作用域标准 prop**
//   下发给每个 session 槽位（slots.ts:395-402 SessionStandardProps；input.ts:258-293 InputActions）；
// - `captureInsertion()` 取当前选区 + draftRev，`insertText(text, span)` 在 **光标处** 插一段可撤销文本；
//   `insertText` 的注释明说「draft changed or submission locked → false」，此时不覆盖用户草稿；
// - `setDraft(text)` 会 **清掉引用 chips**（设计 §9.1 明确不用它）——只在 captureInsertion/insertText
//   都不可用的退化宿主里做「追加到草稿末尾」兜底，报告留痕。
// 不碰 React / DOM，测试用 fake inputActions 直测调用形状。

/** 插入结果：光标处插入 / 退化追加草稿 / 失败（调用方决定是否提示） */
export type MentionInsertOutcome = 'inserted' | 'replaced' | 'failed';

/** 特殊 @ 目标在输入框里的书写形式（与 Host 解析词表一致：`所有人` / `Lead`） */
export const MENTION_ALL_TOKEN = '所有人';
export const MENTION_LEAD_TOKEN = 'Lead';

/**
 * 选中项 → 插入文本：`@A @B `（保序；多选以空格分隔、末尾留一个空格——与手打 `@名 ` 后继续
 * 输入的自然形态一致）。空选中/空名 → ''。
 */
export function mentionSequence(names: readonly string[]): string {
  const tokens = names.filter((name) => typeof name === 'string' && name !== '').map((name) => `@${name}`);
  return tokens.length === 0 ? '' : `${tokens.join(' ')} `;
}

/** 退化兜底：草稿末尾追加（草稿非空且不以空白结尾时补一个空格分隔） */
export function appendDraft(draft: string, text: string): string {
  if (draft === '') return text;
  return /\s$/.test(draft) ? `${draft}${text}` : `${draft} ${text}`;
}

/** InputActions 的最小消费面（形状防御；真实对象见 input.ts:264-293） */
interface InputActionsLike {
  captureInsertion?: unknown;
  insertText?: unknown;
  setDraft?: unknown;
}

/** 一次尝试：抛错/返回非 true 都按未成功处理（绝不把异常抛给点击处理方） */
function attempt(run: () => boolean): boolean {
  try {
    return run();
  } catch {
    return false;
  }
}

/**
 * 把 `text` 插到输入框光标处（首选 captureInsertion + insertText，保留引用 chips 与光标位置）。
 *
 * 降级链（报告 §一 记录）：
 * 1. `insertText(text, span)` 返回 true → 'inserted'（正常路径；返回 false = 草稿已变/发送锁定，
 *    **不再 setDraft**——那会用陈旧草稿覆盖用户内容，直接 'failed' 让 UI 提示重试）；
 * 2. captureInsertion 不可用但 insertText 在 → 不带 span 试一次（宿主兼容性未知的降级）；
 * 3. insertText 也不可用 → setDraft(appendDraft(draft, text)) 追加（会清 chips，退化宿主才走）；
 * 4. 全不可用 / 抛错 → 'failed'。
 * @param actions 槽位下发的 inputActions（形状异常按不可用处理）
 * @param text mentionSequence 产出的插入文本
 * @param draft 当前草稿（仅退化追加分支使用）
 */
export function insertMentions(actions: unknown, text: string, draft = ''): MentionInsertOutcome {
  if (text === '') return 'failed';
  if (typeof actions !== 'object' || actions === null) return 'failed';
  const face = actions as InputActionsLike;
  const capture = typeof face.captureInsertion === 'function' ? (face.captureInsertion as () => unknown) : null;
  const insert = typeof face.insertText === 'function' ? (face.insertText as (value: string, span: unknown) => unknown) : null;

  if (capture !== null && insert !== null) {
    let span: unknown;
    if (attempt(() => {
      span = capture();
      return true;
    }) && attempt(() => insert(text, span) === true)) {
      return 'inserted';
    }
    return 'failed';
  }
  if (insert !== null && attempt(() => insert(text, undefined) === true)) return 'inserted';
  const setDraft = typeof face.setDraft === 'function' ? (face.setDraft as (value: string) => void) : null;
  if (setDraft !== null && attempt(() => {
    setDraft(appendDraft(draft, text));
    return true;
  })) {
    return 'replaced';
  }
  return 'failed';
}

/**
 * 选中项直接插入（@按钮浮层与成员栏行点击共用）：mentionSequence + insertMentions。
 * @param actions 槽位下发的 inputActions
 * @param draft 当前草稿（退化追加分支用）
 * @param names 选中目标（名册规范名 / `所有人` / `Lead`；保序）
 */
export function insertMentionTokens(actions: unknown, draft: string, names: readonly string[]): MentionInsertOutcome {
  return insertMentions(actions, mentionSequence(names), draft);
}

// ———————— 当前草稿读取（退化追加分支用；session 标准 prop useInput） ————————

/** InputState 的最小消费面（input.ts:306-326：draft 是编辑器文本投影） */
const selectDraft = (state: unknown): unknown => {
  if (state === null || typeof state !== 'object') return undefined;
  const draft = (state as { draft?: unknown }).draft;
  return typeof draft === 'string' ? draft : undefined;
};

/** 桥缺席时的占位 hook：没有内部 hook，调用序稳定（只把 undefined 透给 selector） */
const absentSelectorHook = (selector: (state: unknown) => unknown): unknown => selector(undefined);

/** 读当前草稿：session 作用域标准 prop `useInput` 是 selector hook（slots.ts:398-399），
 * 在组件渲染期无条件调用一次。`useInput` 的在场与否由槽位作用域决定、挂载期内不会翻转
 * （成员栏/输入按钮同属 session 作用域），因此这里用「桥缺席 → 占位 hook」的分支是安全的
 * （与 member-bar.tsx 的 SessionRunningBadge 同一论证）。
 * @returns 草稿字符串；读不到（桥缺席/快照形状异常）→ ''
 */
export function readDraft(useInput: unknown): string {
  const hook = typeof useInput === 'function'
    ? (useInput as (selector: (state: unknown) => unknown) => unknown)
    : absentSelectorHook;
  const draft = hook(selectDraft);
  return typeof draft === 'string' ? draft : '';
}
