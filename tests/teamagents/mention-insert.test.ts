// @插入姿势（M4-2）：@按钮浮层确认与成员栏行点击共用一套插入逻辑（mention-insert.ts）。
// 覆盖：序列拼接（保序 + 末尾空格）、captureInsertion+insertText 的调用形状（fake inputActions，
// **断言不走 setDraft**）、insertText 拒绝时不覆盖草稿、降级链（无 span / setDraft 追加 / 全不可用）、
// 异常吞掉不抛给点击处理方。vitest 只收 *.test.ts，无 DOM。
import { describe, expect, it } from 'vitest';

import {
  MENTION_LEAD_TOKEN,
  MENTION_ALL_TOKEN,
  appendDraft,
  insertMentionTokens,
  insertMentions,
  mentionSequence,
  readDraft,
} from '../../plugins/teamagents/src/ui/mention-insert.js';

interface Call {
  kind: 'capture' | 'insert' | 'setDraft';
  text?: string;
  span?: unknown;
}

/** 真实 TokenSpan 形状（宿主 draft-editor.ts:7-12：{start, end, draftRev}；不带 from/to） */
const CAPTURED_SPAN = { start: 2, end: 2, draftRev: 7 } as const;

/** 记录调用形状的假 inputActions；insertResult 控制 insertText 的返回值 */
function fakeActions(options: { insertResult?: boolean | (() => boolean); withCapture?: boolean; withInsert?: boolean; withSetDraft?: boolean } = {}): {
  calls: Call[];
  actions: Record<string, unknown>;
  span: typeof CAPTURED_SPAN;
} {
  const calls: Call[] = [];
  const withCapture = options.withCapture ?? true;
  const withInsert = options.withInsert ?? true;
  const withSetDraft = options.withSetDraft ?? true;
  const insertResult = options.insertResult ?? true;
  const actions: Record<string, unknown> = {};
  if (withCapture) {
    actions.captureInsertion = (): unknown => {
      calls.push({ kind: 'capture' });
      return CAPTURED_SPAN;
    };
  }
  if (withInsert) {
    actions.insertText = (text: string, span: unknown): boolean => {
      calls.push({ kind: 'insert', text, span });
      return typeof insertResult === 'function' ? insertResult() : insertResult;
    };
  }
  if (withSetDraft) {
    actions.setDraft = (text: string): void => {
      calls.push({ kind: 'setDraft', text });
    };
  }
  return { calls, actions, span: CAPTURED_SPAN };
}

describe('mentionSequence：选中项 → 插入文本', () => {
  it('单选：@名 + 末尾一个空格（与手打 @名 后继续输入的自然形态一致）', () => {
    expect(mentionSequence(['Dev'])).toBe('@Dev ');
  });

  it('多选保序：空格分隔 + 末尾一个空格', () => {
    expect(mentionSequence(['QA', 'Dev', 'Reviewer'])).toBe('@QA @Dev @Reviewer ');
  });

  it('快捷项：所有人 / Lead 原样成 token；与名册成员混排保序', () => {
    expect(mentionSequence([MENTION_ALL_TOKEN])).toBe('@所有人 ');
    expect(mentionSequence([MENTION_LEAD_TOKEN])).toBe('@Lead ');
    expect(mentionSequence([MENTION_ALL_TOKEN, 'Dev', MENTION_LEAD_TOKEN])).toBe('@所有人 @Dev @Lead ');
  });

  it('空选中 / 全空名 → 空串', () => {
    expect(mentionSequence([])).toBe('');
    expect(mentionSequence(['', ''])).toBe('');
  });
});

describe('appendDraft：退化追加', () => {
  it('空草稿 → 直接是插入文本；没有尾空白补一个空格', () => {
    expect(appendDraft('', '@Dev ')).toBe('@Dev ');
    expect(appendDraft('看下这个', '@Dev ')).toBe('看下这个 @Dev ');
    expect(appendDraft('看下这个\n', '@Dev ')).toBe('看下这个\n@Dev ');
  });
});

describe('insertMentions：首选 captureInsertion + insertText（不 setDraft）', () => {
  it('正常路径：一次 captureInsertion，随后 insertText(text, span) 返回 true → inserted；span 原样转发；setDraft 不调用', () => {
    const { calls, actions, span } = fakeActions();
    expect(insertMentions(actions, '@Dev ', '既有草稿')).toBe('inserted');
    expect(calls).toEqual([
      { kind: 'capture' },
      { kind: 'insert', text: '@Dev ', span },
    ]);
    // 捕获对象**原样**转发给 insertText（引用相等；TokenSpan 是 {start,end,draftRev} 且由宿主做 revision CAS）
    expect(calls[1]!.span).toBe(span);
    expect(calls[1]!.span).toEqual({ start: 2, end: 2, draftRev: 7 });
    // 关键断言：绝不走 setDraft（会清引用 chips，设计 §9.1）
    expect(calls.some((call) => call.kind === 'setDraft')).toBe(false);
  });

  it('多选序列整段一次插入（一个 undo step）：@A @B ', () => {
    const { calls, actions, span } = fakeActions();
    expect(insertMentionTokens(actions, '', ['A', 'B'])).toBe('inserted');
    expect(calls).toEqual([
      { kind: 'capture' },
      { kind: 'insert', text: '@A @B ', span },
    ]);
  });

  it('insertText 拒绝（返回 false：草稿已变/发送锁定）→ failed，且不 setDraft 覆盖用户草稿', () => {
    const { calls, actions } = fakeActions({ insertResult: false });
    expect(insertMentions(actions, '@Dev ', '既有草稿')).toBe('failed');
    expect(calls.map((call) => call.kind)).toEqual(['capture', 'insert']);
  });

  it('captureInsertion 抛错 → failed（异常不外抛）', () => {
    const actions = {
      captureInsertion: (): unknown => {
        throw new Error('editor gone');
      },
      insertText: (): boolean => true,
    };
    expect(insertMentions(actions, '@Dev ')).toBe('failed');
  });
});

describe('insertMentions：降级链', () => {
  it('无 captureInsertion 但 insertText 在 → 不带 span 试一次（inserted）', () => {
    const { calls, actions } = fakeActions({ withCapture: false });
    expect(insertMentions(actions, '@Dev ', '')).toBe('inserted');
    expect(calls).toEqual([{ kind: 'insert', text: '@Dev ', span: undefined }]);
    expect(calls.some((call) => call.kind === 'setDraft')).toBe(false);
  });

  it('insertText 不可用 → setDraft 追加草稿（replaced；会清 chips 的退化路径）', () => {
    const { calls, actions } = fakeActions({ withCapture: false, withInsert: false });
    expect(insertMentions(actions, '@Dev ', '看下这个')).toBe('replaced');
    expect(calls).toEqual([{ kind: 'setDraft', text: '看下这个 @Dev ' }]);
  });

  it('insertText 抛错且无 setDraft → failed；有 setDraft → replaced（异常被吞）', () => {
    const throwing = {
      insertText: (): boolean => {
        throw new Error('locked');
      },
    };
    expect(insertMentions(throwing, '@Dev ')).toBe('failed');
    const withSetDraft = {
      insertText: (): boolean => {
        throw new Error('locked');
      },
      setDraft: (): void => undefined,
    };
    expect(insertMentions(withSetDraft, '@Dev ', '')).toBe('replaced');
  });

  it('无 inputActions / 形状不对 / 空文本 → failed（不抛错）', () => {
    expect(insertMentions(undefined, '@Dev ')).toBe('failed');
    expect(insertMentions(null, '@Dev ')).toBe('failed');
    expect(insertMentions('not-actions', '@Dev ')).toBe('failed');
    expect(insertMentions({}, '@Dev ')).toBe('failed');
    expect(insertMentions(fakeActions().actions, '')).toBe('failed');
  });
});

describe('readDraft：当前草稿读取（退化追加分支用）', () => {
  it('selector 桥读到字符串 draft → 原样返回', () => {
    const useInput = (selector: (state: unknown) => unknown): unknown => selector({ draft: '看下这个', phase: 'plain' });
    expect(readDraft(useInput)).toBe('看下这个');
  });

  it('桥缺席 / 快照形状异常 → 空串', () => {
    expect(readDraft(undefined)).toBe('');
    expect(readDraft('not-a-hook')).toBe('');
    expect(readDraft(() => undefined)).toBe('');
    expect(readDraft((selector: (state: unknown) => unknown) => selector({ draft: 42 }))).toBe('');
  });
});
