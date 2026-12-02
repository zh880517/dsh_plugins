// 共用小部件：色点、三段式错误横幅、确认对话框、空态。只做展示，数据与规则在 logic.ts。
// 类名统一 `ta-` 前缀（样式见 src/styles.tsx）。
import * as React from 'react';

import { isRoleColor } from '../constants.js';
import type { Translate } from './i18n.js';
import type { ErrorView } from './logic.js';
import { useOverlayFocus } from './overlay-focus.js';

/** 角色色点：色族走 CSS 变量映射（styles.tsx 的 [data-color] 表）；未知 token 退中性色 */
export function ColorDot({ color, title }: { color: string; title?: string }): React.ReactElement {
  const known = isRoleColor(color) ? color : '';
  if (title === undefined) {
    return <span className="ta-dot" data-color={known} aria-hidden="true" />;
  }
  return <span className="ta-dot" data-color={known} title={title} />;
}

/**
 * 三段式错误横幅：triple → 服务端「错在哪 + 正确姿势 + 当前状态」原文逐行展示；
 * network / unrecognized / unknown → locale 兜底文案（+ HTTP 状态行）。绝不弹原始 JSON。
 */
export function ErrorBanner({ view, t }: { view: ErrorView; t: Translate }): React.ReactElement {
  let summary = '';
  let detail = '';
  if (view.kind === 'triple') {
    summary = view.summary;
    detail = [view.hint, view.state].filter((line) => line !== '').join('\n');
  } else if (view.kind === 'network') {
    summary = t('error.network');
  } else if (view.kind === 'unrecognized') {
    summary = t('error.unrecognized', { status: view.status });
  } else {
    summary = t('error.unknown');
    detail = view.summary;
  }
  return (
    <div className="ta-error" role="alert">
      <p className="ta-error-summary">{summary}</p>
      {detail !== '' && <p className="ta-error-detail">{detail}</p>}
    </div>
  );
}

/** 一次性操作结果行（删除成功等；成功色，几秒后由调用方清除或一直留到下次操作） */
export function NoticeLine({ text }: { text: string }): React.ReactElement {
  return (
    <div className="ta-notice" role="status">
      {text}
    </div>
  );
}

/** 一次性结果提示的自动清除时长（P2：删除成功的 notice 不再永久占位） */
export const NOTICE_CLEAR_MS = 3000;

/**
 * 一次性结果提示（删除成功等）：文案设定后 3s 自动清。
 * 用 P2 「notice 永不过期」的收口——视图层不必自己写定时器。
 * @returns [当前文案, 设置函数]（设 null 立即清）
 */
export function useTransientNotice(timeoutMs = NOTICE_CLEAR_MS): [string | null, (text: string | null) => void] {
  const [notice, setNotice] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => {
      setNotice(null);
    }, timeoutMs);
    return () => {
      clearTimeout(timer);
    };
  }, [notice, timeoutMs]);
  return [notice, setNotice];
}

/**
 * 确认对话框：遮罩 + 卡片 + 取消/确认。确认按钮可置 busy（删除请求在飞时防双击）。
 * 点击遮罩或取消即退出；键盘/焦点（Esc 关闭、聚焦首个按钮、Tab 循环、关闭后焦点回归
 * 触发元素）由 P1-8 的 useOverlayFocus 统一接管——busy 期间 Esc 不动作（与遮罩点击同口径）。
 */
export function ConfirmDialog(props: {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}): React.ReactElement {
  const dialogRef = React.useRef<HTMLDivElement | null>(null);
  useOverlayFocus({
    active: true,
    rootRef: dialogRef,
    onClose: props.busy === true ? undefined : props.onCancel,
  });
  return (
    <div className="ta-dialog-mask" onClick={props.busy === true ? undefined : props.onCancel}>
      <div
        ref={dialogRef}
        className="ta-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={props.title}
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        <h3 className="ta-dialog-title">{props.title}</h3>
        <p className="ta-dialog-body">{props.body}</p>
        <div className="ta-dialog-actions">
          <button type="button" className="ta-btn" onClick={props.onCancel} disabled={props.busy === true}>
            {props.cancelLabel}
          </button>
          <button type="button" className="ta-btn ta-btn-danger" onClick={props.onConfirm} disabled={props.busy === true}>
            {props.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 空态：标题 + 引导文案 +（可选）主行动按钮 */
export function EmptyState(props: { title: string; hint: string; actionLabel?: string; onAction?: () => void }): React.ReactElement {
  return (
    <div className="ta-empty">
      <p className="ta-empty-title">{props.title}</p>
      <p className="ta-empty-hint">{props.hint}</p>
      {props.actionLabel !== undefined && props.onAction !== undefined && (
        <button type="button" className="ta-btn ta-btn-primary" onClick={props.onAction}>
          {props.actionLabel}
        </button>
      )}
    </div>
  );
}

/** 加载态：转圈 + 一行文字（页面首载 / 刷新在飞时） */
export function LoadingState({ text }: { text: string }): React.ReactElement {
  return (
    <div className="ta-loading" role="status">
      <span className="ta-spinner" aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}
