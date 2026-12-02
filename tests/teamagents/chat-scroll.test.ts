// 群聊消息流滚动跟随的纯逻辑矩阵（M5 P1-4）：距底判定 / 跟随开关 / 「有新消息」标记。
// 不引入 jsdom（无 scroll 布局），DOM 接线部分由 chat-render 的静态渲染兜底。
import { describe, expect, it } from 'vitest';

import {
  applyNewMessages,
  applyScroll,
  distanceToBottom,
  FOLLOWING_CHAT_SCROLL,
  FOLLOW_THRESHOLD_PX,
  INITIAL_CHAT_SCROLL,
  isNearBottom,
} from '../../plugins/teamagents/src/ui/chat-scroll.js';

describe('距底判定', () => {
  it('distanceToBottom = scrollHeight - scrollTop - clientHeight；负值收敛为 0', () => {
    expect(distanceToBottom({ scrollTop: 100, scrollHeight: 500, clientHeight: 400 })).toBe(0);
    expect(distanceToBottom({ scrollTop: 0, scrollHeight: 500, clientHeight: 400 })).toBe(100);
    // 亚像素/取整导致的负数不参与判定
    expect(distanceToBottom({ scrollTop: 120.5, scrollHeight: 500, clientHeight: 400 })).toBe(0);
  });

  it('阈值 8px：≤8 算贴底，>8 算上翻（scrollbar-gutter 的取整误差被吸收）', () => {
    expect(FOLLOW_THRESHOLD_PX).toBe(8);
    expect(isNearBottom({ scrollTop: 92, scrollHeight: 500, clientHeight: 400 })).toBe(true); // 距底 8
    expect(isNearBottom({ scrollTop: 91, scrollHeight: 500, clientHeight: 400 })).toBe(false); // 距底 9
    expect(isNearBottom({ scrollTop: 0, scrollHeight: 500, clientHeight: 400 }, 120)).toBe(true); // 自定义阈值
  });

  it('异常度量（NaN）按 Infinity 距离处理：绝不误判为贴底', () => {
    expect(distanceToBottom({ scrollTop: Number.NaN, scrollHeight: 500, clientHeight: 400 })).toBe(Number.POSITIVE_INFINITY);
    expect(isNearBottom({ scrollTop: 0, scrollHeight: Number.NaN, clientHeight: 400 })).toBe(false);
  });
});

describe('滚动状态迁移', () => {
  it('初始态贴底跟随；回到底部即清「有新消息」', () => {
    expect(INITIAL_CHAT_SCROLL).toEqual({ nearBottom: true, hasNew: false });
    expect(FOLLOWING_CHAT_SCROLL).toEqual({ nearBottom: true, hasNew: false });
    const scrolled = applyScroll({ nearBottom: true, hasNew: false }, { scrollTop: 0, scrollHeight: 500, clientHeight: 400 });
    expect(scrolled).toEqual({ nearBottom: false, hasNew: false });
    const back = applyScroll({ nearBottom: false, hasNew: true }, { scrollTop: 100, scrollHeight: 500, clientHeight: 400 });
    expect(back).toEqual({ nearBottom: true, hasNew: false });
  });

  it('离开底部不会自己点亮「有新消息」（只有新消息到达才点亮）', () => {
    const state = applyScroll(INITIAL_CHAT_SCROLL, { scrollTop: 0, scrollHeight: 500, clientHeight: 400 });
    expect(state.hasNew).toBe(false);
    // 上翻时再次滚动：状态未变 → 返回原引用（滚动事件不触发无谓重渲染）
    const again = applyScroll(state, { scrollTop: 10, scrollHeight: 500, clientHeight: 400 });
    expect(again).toBe(state);
  });

  it('贴底时新消息只保持跟随（不点亮「有新消息」）', () => {
    expect(applyNewMessages(INITIAL_CHAT_SCROLL)).toBe(INITIAL_CHAT_SCROLL);
  });

  it('不在底部时新消息 → 点亮「有新消息 ↓」；重复到达保持原引用', () => {
    const scrolled = { nearBottom: false, hasNew: false } as const;
    const marked = applyNewMessages(scrolled);
    expect(marked).toEqual({ nearBottom: false, hasNew: true });
    expect(applyNewMessages(marked)).toBe(marked);
  });

  it('完整往返：上翻 → 来新消息（标记）→ 滚回底部（清标记并恢复跟随）', () => {
    let state = applyScroll(INITIAL_CHAT_SCROLL, { scrollTop: 200, scrollHeight: 800, clientHeight: 400 });
    expect(state.nearBottom).toBe(false);
    state = applyNewMessages(state);
    expect(state).toEqual({ nearBottom: false, hasNew: true });
    state = applyScroll(state, { scrollTop: 400, scrollHeight: 800, clientHeight: 400 });
    expect(state).toEqual({ nearBottom: true, hasNew: false });
  });
});
