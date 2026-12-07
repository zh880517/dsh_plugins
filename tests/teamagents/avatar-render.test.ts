// M11 / T2：客户端角色头像（卡通人头像线稿 + 表单选择器 + 七处展示面）的守门测试（设计 §21.1、D40–D42）。
// 覆盖五块：
// ① `resolveAvatar` 纯逻辑——8 个合法 id 直通、非法/空串按角色名稳定散列（同名恒定、空名固定 short）、
//    分布不塌缩（不允许多数名字挤到同一个头像）、FNV-1a 的回归锚点（改散列算法这里先红）；
// ② `RoleAvatar` 渲染——data-avatar/data-color/size/title、svg 的 viewBox/线稿口径（fill="none"、
//    stroke="currentColor"、圆形端帽、眼睛是唯一实心点）、尺寸收口 16–48、未知颜色退中性色；
//    8 个造型的 SVG 两两不同（不是同一套发型复制八份）；
// ③ 角色表单头像选择器——**9 个选项**（第 9 项「自动」+ 8 个内置头像，radiogroup 语义），自动项
//    **独立选中**（只有 avatar === '' 才是自动，不再拿散列结果冒充显式选择）+ 40px 染色预览 + 自动态说明行；
// ④ 选择器交互与提交接线——`RoleAvatarPicker` 元素树直调（点自动 → onChange('')、点内置 → onChange(id)）、
//    提交 payload 带 avatar（真实表单提交闭包）、脏检查（显式 ↔ 自动两向都算改动）、非法 avatar 归一成自动；
// ⑤ 七处展示面在各自测试文件里断言（本文件只补表单与组件本体）+ i18n（8 个头像名 + 选择区标签 zh/en
//    双侧）+ 样式护栏（新类名都有 CSS、选中态可辨性）。
// 手法同 panel-render.test.ts：renderToStaticMarkup + 真字典 t，不引入 jsdom。
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import type { Role } from '../../plugins/teamagents/src/db.js';
import { ROLE_AVATARS } from '../../plugins/teamagents/src/constants.js';
import {
  AVATAR_SIZE_DEFAULT,
  AVATAR_SIZE_MAX,
  AVATAR_SIZE_MIN,
  RoleAvatar,
  RoleAvatarPicker,
  resolveAvatar,
} from '../../plugins/teamagents/src/ui/avatar.js';
import { RoleForm } from '../../plugins/teamagents/src/ui/roles-view.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { isRoleFormDirty, normalizeRoleAvatar, roleDraftOf, roleFormValues, type ModelCatalogEntry, type RoleDraft } from '../../plugins/teamagents/src/ui/logic.js';

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}

function role(overrides: Partial<Role> = {}): Role {
  return {
    id: 'role-a',
    name: 'Reviewer',
    description: '只读代码审查',
    prompt: '职责章程',
    provider: 'deepseek',
    model: 'glm-5',
    reasoningEffort: 'high',
    color: 'blue',
    avatar: '',
    sort: 10,
    enabled: true,
    // M24（D80）：角色不再有 lifecycle
    agentPreset: '',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

const CATALOG: ModelCatalogEntry[] = [{ provider: 'deepseek', model: 'glm-5', reasoningEfforts: ['low', 'high'] }];

function render(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

/** 取一段标记里的 <svg>…</svg>（八头像互异断言用） */
function svgOf(html: string): string {
  const match = /<svg[\s\S]*?<\/svg>/.exec(html);
  if (match === null) throw new Error('没有渲染出 svg');
  return match[0];
}

function renderAvatar(overrides: Partial<Parameters<typeof RoleAvatar>[0]> = {}): string {
  return render(
    React.createElement(RoleAvatar, {
      avatar: '',
      name: 'Reviewer',
      color: 'blue',
      ...overrides,
    }),
  );
}

// ———————————————— ① resolveAvatar：合法直通 / 自动散列 / 分布 ————————————————

describe('resolveAvatar（存储值 + 名字 → 实际头像）', () => {
  it('8 个 allowlist id 直通（名字即使会散列到别的头像也不改变显式选择）', () => {
    for (const avatar of ROLE_AVATARS) {
      expect(resolveAvatar(avatar, 'Reviewer'), avatar).toBe(avatar);
      expect(resolveAvatar(avatar, ''), avatar).toBe(avatar);
    }
  });

  it('空串 / 未知值 / 大小写不符 → 按名字稳定散列，且同名恒定', () => {
    for (const stored of ['', 'dog', 'Panda', ' cat ']) {
      const first = resolveAvatar(stored, 'Reviewer');
      expect(first, stored).toBe('bun');
      expect(resolveAvatar(stored, 'Reviewer'), stored).toBe(first);
    }
    // 不同名字允许落在同一个头像（8 桶），但同一名字跨调用/跨轮询必须一模一样
    expect(resolveAvatar('', 'Dev')).toBe(resolveAvatar('', 'Dev'));
  });

  it('FNV-1a 回归锚点：改散列算法会让同一角色换头像（老角色观感跳变），这里锁死', () => {
    expect(resolveAvatar('', 'Reviewer')).toBe('bun');
    expect(resolveAvatar('', 'Dev')).toBe('cap');
    expect(resolveAvatar('', 'QA')).toBe('headset');
    expect(resolveAvatar('', 'DocReader')).toBe('beard');
  });

  it('空名字固定 short（新建角色未命名阶段不闪变）；结果恒在 allowlist 内', () => {
    expect(resolveAvatar('', '')).toBe('short');
    expect(resolveAvatar('dog', '')).toBe('short');
    const names = ['Reviewer', 'Dev', 'QA', 'OneShot', '运营', '熊', 'a', 'Z'];
    for (const name of names) {
      expect(ROLE_AVATARS.includes(resolveAvatar('', name)), name).toBe(true);
    }
  });

  it('分布不塌缩：64 个名字覆盖 8 个头像（否则「自动头像」等于人人一样）', () => {
    const names = Array.from({ length: 64 }, (_, index) => `Role-${index}`);
    const hits = new Set(names.map((name) => resolveAvatar('', name)));
    expect(hits.size).toBe(8);
  });
});

// ———————————————— ② RoleAvatar：渲染契约 + 八形状互异 ————————————————

describe('RoleAvatar（只展示的头像组件）', () => {
  it('外层 span：ta-avatar + data-avatar/data-color + 缺省 24px + title=名字；内部 svg 是单色线稿', () => {
    const html = renderAvatar({ avatar: 'long', name: 'Reviewer', color: 'violet' });
    expect(html).toContain('class="ta-avatar"');
    expect(html).toContain('data-avatar="long"');
    expect(html).toContain('data-color="violet"');
    expect(html).toContain('style="width:24px;height:24px"');
    expect(html).toContain('title="Reviewer"');
    const svg = svgOf(html);
    expect(svg).toContain('viewBox="0 0 24 24"');
    // 线稿口径（用户要求：卡通人头像线稿，不再是动物剪影）：描边当前色、圆头圆角、无填充
    expect(svg).toContain('fill="none"');
    expect(svg).toContain('stroke="currentColor"');
    expect(svg).toContain('stroke-width="1.7"');
    expect(svg).toContain('stroke-linecap="round"');
    expect(svg).toContain('stroke-linejoin="round"');
    expect(svg).toContain('aria-hidden="true"');
    expect(svg).not.toContain('fill-rule'); // 线稿口径：不再用 evenodd 镂空（眼睛是唯一实心点）
    // 眼睛是唯一实心块（小圆点，不描边，24px 下才不会糊成黑块）
    expect(svg).toMatch(/<circle cx="9\.9" cy="10\.8" r="0\.62" fill="currentColor" stroke="none"/);
    // 只有一个颜色来源：不出现写死色值 / 渐变 / 外部引用（随主题染色才成立）
    expect(html).not.toContain('url(');
    expect(html).not.toContain('#fff');
    expect(svg).toMatch(/<path d="M /);
  });

  it('非法/未知颜色 → data-color=""（退中性色），尺寸收口在 16–48', () => {
    const unknownColor = renderAvatar({ color: 'pink' });
    expect(unknownColor).toContain('data-color=""');
    expect(renderAvatar({ size: 8 })).toContain(`style="width:${AVATAR_SIZE_MIN}px;height:${AVATAR_SIZE_MIN}px"`);
    expect(renderAvatar({ size: 64 })).toContain(`style="width:${AVATAR_SIZE_MAX}px;height:${AVATAR_SIZE_MAX}px"`);
    expect(renderAvatar({ size: 40 })).toContain('style="width:40px;height:40px"');
    expect(renderAvatar({ size: Number.NaN })).toContain(`style="width:${AVATAR_SIZE_DEFAULT}px;height:${AVATAR_SIZE_DEFAULT}px"`);
  });

  it('title：缺省用名字；显式传空串则省略（旁边已有名字时不重复念一遍）；className 可追加', () => {
    expect(renderAvatar({ title: '' })).not.toContain('title=');
    expect(renderAvatar({ title: '自定义' })).toContain('title="自定义"');
    expect(renderAvatar({ className: 'ta-bubble-author-avatar' })).toContain('class="ta-avatar ta-bubble-author-avatar"');
  });

  it('8 个头像的 SVG 两两不同（每个形状单独一套 path，不是同一形状复制八份）', () => {
    const svgs = new Map<string, string>();
    const pathSets = new Map<string, string>();
    for (const avatar of ROLE_AVATARS) {
      const html = renderAvatar({ avatar, name: 'X' });
      const svg = svgOf(html);
      svgs.set(avatar, svg);
      const paths = [...svg.matchAll(/d="([^"]+)"/g)].map((match) => match[1]!).join('|');
      expect(paths.length, avatar).toBeGreaterThan(20);
      pathSets.set(avatar, paths);
    }
    expect(new Set(svgs.values()).size).toBe(8);
    expect(new Set(pathSets.values()).size).toBe(8);
  });

  it('每个头像都有线稿基础结构（头 + 肩 + 两眼）与自己的造型 path；8 份造型两两不同', () => {
    const featureSets = new Set<string>();
    for (const avatar of ROLE_AVATARS) {
      const svg = svgOf(renderAvatar({ avatar }));
      // 基础结构：head / shoulders 两条 path + 两只实心眼
      expect((svg.match(/<path /g) ?? []).length, avatar).toBeGreaterThanOrEqual(3);
      expect((svg.match(/<circle /g) ?? []).length, avatar).toBe(2);
      expect(svg, avatar).toMatch(/d="M /);
      // 造型独有 path 的集合（去头部/肩部后剩下的 d）应两两不同——不是同一套发型复制八份
      const ds = [...svg.matchAll(/d="([^"]+)"/g)].map((match) => match[1]!);
      expect(ds.length, avatar).toBeGreaterThanOrEqual(3);
      featureSets.add(ds.slice(2).join('|'));
    }
    expect(featureSets.size).toBe(8);
  });

  it('小尺寸辨识度：配饰可显式加粗（帽檐/镜框/耳罩/头带/胡子）——不全部吃 svg 的 1.7', () => {
    const strokeWidths = (avatar: (typeof ROLE_AVATARS)[number]): string[] =>
      [...svgOf(renderAvatar({ avatar })).matchAll(/stroke-width="([^"]+)"/g)].map((match) => match[1]!);
    expect(strokeWidths('cap')).toContain('2.8'); // 帽檐加粗
    expect(strokeWidths('glasses')).toContain('2.4'); // 镜框/鼻梁/镜腿加粗
    expect(strokeWidths('headset')).toContain('2.6'); // 头带/耳罩加粗
    expect(strokeWidths('beard')).toContain('2.2'); // 络腮胡外缘加粗
    expect(strokeWidths('beard')).toContain('2.4'); // 小胡子加粗
    // 普通发型/配饰仍继承 svg 的 1.7；short 的粗锯齿刘海是显式 2（否则小尺寸看不见）
    expect(strokeWidths('short')).toContain('1.7');
    expect(strokeWidths('short')).toContain('2');
  });
});

// ———————————————— ③ 角色表单：头像网格 / 选中态 / 预览 / 提交 / 脏检查 ————————————————

describe('角色表单「头像」选择网格（M11）', () => {
  function formHtml(initial?: Role | null): string {
    return render(
      React.createElement(RoleForm, { t: tr(), models: CATALOG, initial, onSubmit: async () => true, onCancel: () => undefined }),
    );
  }

  /** 取某个 radio（按 value）的完整开始标签（属性顺序不稳，整段匹配后看 checked） */
  function radioTag(html: string, value: string): string {
    const match = new RegExp(`<input[^>]*value="${value}"[^>]*>`).exec(html);
    if (match === null) throw new Error(`没有 value=${JSON.stringify(value)} 的 radio`);
    return match[0];
  }

  /** 头像网格段（表单里还有生命周期 radio / 启用 checkbox 也带 checked，全局数会数串） */
  function gridHtml(html: string): string {
    const start = html.indexOf('class="ta-avatar-grid"');
    const end = html.indexOf('class="ta-avatar-preview"');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return html.slice(start, end);
  }

  it('9 个选项 = 「自动」+ 8 个内置头像：radiogroup 语义、radio 有本地化可读名、显式头像只选中它自己', () => {
    const html = formHtml(role({ avatar: 'long' }));
    expect(html).toContain('class="ta-avatar-grid"');
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-label="头像"');
    expect(html.match(/name="ta-role-avatar"/g)?.length).toBe(9);
    // 第 9 项在网格最前面：自动（可见文字 + 散列说明 title）
    const autoLabel = /<label[^>]*class="ta-avatar-option ta-avatar-option-auto"[^>]*>/.exec(html);
    expect(autoLabel?.[0]).toContain('title="按名字自动：丸子头"');
    expect(html).toContain('class="ta-avatar-option-label">自动</span>');
    // 可读名：自动 + 8 个内置人头像
    for (const label of ['自动', '短发', '长发', '丸子头', '卷发', '鸭舌帽', '眼镜', '胡子', '耳机']) {
      expect(html, label).toContain(`aria-label="${label}"`);
    }
    // 选择器里的头像放大到 30px（发型/配饰在小尺寸下也要看得清），9 个选项都放大
    expect(gridHtml(html).match(/style="width:30px;height:30px"/g)?.length).toBe(9);
    // 网格里只有一个选中（原生 radio 的 checked 只出现在一个 input 上）
    expect(gridHtml(html).match(/checked=""/g)?.length).toBe(1);
    expect(radioTag(html, 'long')).toContain('checked=""');
    expect(radioTag(html, '')).not.toContain('checked=""');
    expect(radioTag(html, 'bun')).not.toContain('checked=""');
  });

  it('自动态：选中「自动」（不再把散列结果冒充显式选择）+ 预览画出散列头像 + 一行「按名字自动：<头像名>」', () => {
    const html = formHtml(role({ avatar: '' }));
    expect(radioTag(html, '')).toContain('checked=""');
    // 自动态下 8 个显式头像都不选中
    expect(gridHtml(html).match(/checked=""/g)?.length).toBe(1);
    const previewAt = html.indexOf('class="ta-avatar-preview"');
    const preview = html.slice(previewAt, html.indexOf('ta-avatar-auto-note', previewAt));
    expect(preview).toContain('data-avatar="bun"'); // Reviewer → bun（丸子头）
    expect(preview).toContain('style="width:40px;height:40px"');
    expect(html).toContain('按名字自动：丸子头');
  });

  it('显式头像态：只选中该头像、「自动」不选中、不渲染自动说明行', () => {
    const html = formHtml(role({ avatar: 'curly' }));
    expect(radioTag(html, 'curly')).toContain('checked=""');
    expect(radioTag(html, '')).not.toContain('checked=""');
    // 自动项仍常驻（可随时点回自动），但当前不是选中态、也不再显示预览下方那行说明
    expect(html).toContain('ta-avatar-option-auto');
    expect(html).not.toContain('ta-avatar-auto-note');
  });

  it('40px 染色预览：用当前颜色 + 当前头像，并带名字（未命名走占位文案）', () => {
    const html = formHtml(role({ avatar: 'curly', color: 'amber' }));
    const previewAt = html.indexOf('class="ta-avatar-preview"');
    expect(previewAt).toBeGreaterThan(-1);
    const preview = html.slice(previewAt, html.indexOf('ta-field-hint', previewAt));
    expect(preview).toContain('data-avatar="curly"');
    expect(preview).toContain('data-color="amber"');
    expect(preview).toContain('style="width:40px;height:40px"');
    expect(preview).toContain('>Reviewer<');
    // 未命名（新建）→ 占位文案，不渲染空的名字节点
    expect(formHtml(null)).toContain('未命名');
    // 英文界面走 en 字典
    const en = render(
      React.createElement(RoleForm, { t: tr('en'), models: CATALOG, initial: role({ avatar: 'short' }), onSubmit: async () => true, onCancel: () => undefined }),
    );
    expect(en).toContain('Avatar');
    expect(en).toContain('Tinted preview');
    expect(en).toContain('aria-label="Short hair"');
    expect(en).toContain('aria-label="Auto"');
  });
});

// ———————————————— ③b RoleAvatarPicker：无 hook，元素树直调验证「点击 → onChange」接线 ————————————————

/** 遍历元素树（只递归 props.children，不执行组件——RoleAvatarPicker 无 hook，直接调用安全） */
function collect(element: unknown, out: React.ReactElement[] = []): React.ReactElement[] {
  if (element === null || element === undefined || typeof element === 'boolean') return out;
  if (Array.isArray(element)) {
    for (const child of element) collect(child, out);
    return out;
  }
  if (typeof element !== 'object') return out;
  const node = element as React.ReactElement;
  out.push(node);
  collect((node.props as { children?: unknown }).children, out);
  return out;
}

describe('RoleAvatarPicker：第 9 项「自动」的点击接线（M11 交互缺口收口）', () => {
  function pickerElement(avatar: string, onChange: (next: string) => void): React.ReactElement {
    return RoleAvatarPicker({ t: tr(), avatar, name: 'Reviewer', color: 'blue', onChange });
  }

  it('点「自动」→ onChange(\'\')（存储值回空串，自动散列重新生效）', () => {
    const onChange = vi.fn();
    const inputs = collect(pickerElement('long', onChange)).filter((element) => element.type === 'input');
    const auto = inputs.find((element) => (element.props as { value: unknown }).value === '');
    expect(auto).toBeDefined();
    (auto!.props as { onChange: () => void }).onChange();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('点某个内置头像 → onChange(该 id)；radio 的 checked 由受控值决定', () => {
    const onChange = vi.fn();
    const elements = collect(pickerElement('long', onChange));
    const inputs = elements.filter((element) => element.type === 'input');
    expect(inputs).toHaveLength(9);
    const short = inputs.find((element) => (element.props as { value: unknown }).value === 'short');
    (short!.props as { onChange: () => void }).onChange();
    expect(onChange).toHaveBeenCalledWith('short');
    // 受控值 = long → 只有 long 的 radio checked；自动与其它头像都不是
    const checkedValues = inputs
      .filter((element) => (element.props as { checked?: boolean }).checked === true)
      .map((element) => (element.props as { value: string }).value);
    expect(checkedValues).toEqual(['long']);
  });

  it('自动态：选中「自动」并给散列说明；disabled 透传给全部 9 个 radio', () => {
    const autoValue = render(pickerElement('', () => undefined));
    expect(autoValue).toContain('按名字自动：丸子头');
    expect(autoValue).toContain('class="ta-avatar-auto-note"');
    const disabled = render(
      RoleAvatarPicker({ t: tr(), avatar: 'long', name: 'Reviewer', color: 'blue', disabled: true, onChange: () => undefined }),
    );
    expect(disabled.match(/disabled=""/g)?.length).toBe(9);
  });
});

describe('角色表单提交端到端：payload 带 avatar（M11 字段接线）', () => {
  type SubmitEvent = { preventDefault: () => void };
  type FormElement = React.ReactElement<{ onSubmit: (event: SubmitEvent) => Promise<void> }>;

  /** 照 roles-view-lifecycle.test.ts 的探针手法：真实渲染期调用 RoleForm，再走组件自己的提交闭包 */
  async function submitPayload(initial: Role | null | undefined): Promise<RoleDraft> {
    let submitted: RoleDraft | null = null;
    let form: FormElement | null = null;
    function Probe(): React.ReactElement {
      form = RoleForm({
        t: tr(),
        models: CATALOG,
        initial,
        onSubmit: async (draft) => {
          submitted = draft;
          return true;
        },
        onCancel: () => undefined,
      }) as unknown as FormElement;
      return form;
    }
    renderToStaticMarkup(React.createElement(Probe));
    const captured = form as FormElement | null;
    if (captured === null) throw new Error('RoleForm 未被渲染');
    await captured.props.onSubmit({ preventDefault: () => undefined });
    const draft = submitted as RoleDraft | null;
    if (draft === null) throw new Error('onSubmit 未被调用');
    return draft;
  }

  it('编辑显式头像的角色 → payload.avatar 原样带上（不是回落自动）', async () => {
    const draft = await submitPayload(role({ avatar: 'cap' }));
    expect(draft.avatar).toBe('cap');
    // M24（D80）：角色提交 payload 不再带 lifecycle
    expect(draft).toMatchObject({ name: 'Reviewer', color: 'blue', agentPreset: '' });
    expect(draft).not.toHaveProperty('lifecycle');
  });

  it('自动头像（空串）角色 → payload.avatar 仍是空串（保存后继续按名字散列）', async () => {
    expect((await submitPayload(role({ avatar: '' }))).avatar).toBe('');
  });

  it('选中「自动」→ 表单状态回空串 → 提交 payload.avatar = \'\'（选择器 onChange 接线）', () => {
    // RoleForm 内含 hook（不能直调），用探针在真实渲染期把它的元素树留下来；
    // 从树里找到 RoleAvatarPicker，确认它拿到的是表单 state 值 + setState，而不是写死的初值。
    let tree: React.ReactElement | null = null;
    function Probe(): React.ReactElement {
      tree = RoleForm({
        t: tr(),
        models: CATALOG,
        initial: role({ avatar: 'cap' }),
        onSubmit: async () => true,
        onCancel: () => undefined,
      });
      return tree;
    }
    renderToStaticMarkup(React.createElement(Probe));
    const nodes = collect(tree);
    const picker = nodes.find((element) => element.type === RoleAvatarPicker);
    expect(picker).toBeDefined();
    const pickerProps = picker!.props as { avatar: string; onChange: (next: string) => void };
    expect(pickerProps.avatar).toBe('cap'); // 受控值来自表单 state
    expect(typeof pickerProps.onChange).toBe('function'); // 点击自动 → setAvatar('')
    // 选择器把「自动」点击翻译成 ''（见 RoleAvatarPicker 的交互测试），state 写回 '' 后草稿即空串：
    expect(roleDraftOf({ ...roleFormValues(role({ avatar: 'cap' })), avatar: '' }, 0).avatar).toBe('');
  });
});

describe('roleFormValues / isRoleFormDirty / roleDraftOf：avatar 字段（M11）', () => {
  it('初值：显式头像带出；老数据/旧服务端缺字段 → 空串（自动）', () => {
    expect(roleFormValues(role({ avatar: 'headset' })).avatar).toBe('headset');
    expect(roleFormValues(role({ avatar: undefined })).avatar).toBe('');
    expect(roleFormValues(null).avatar).toBe('');
  });

  it('M5：非空但非法的 avatar 归一成「自动」（空串）——网格选自动、预览散列、提交不带非法值', () => {
    const invalid = role({ avatar: 'dragon' });
    expect(normalizeRoleAvatar('dragon')).toBe('');
    expect(normalizeRoleAvatar('long')).toBe('long');
    expect(normalizeRoleAvatar(undefined)).toBe('');
    // 表单初值 / 脏检查 / 提交草稿三处都按归一后的空串走（与 agentPreset 的防御口径一致）
    expect(roleFormValues(invalid).avatar).toBe('');
    const base = roleFormValues(invalid);
    expect(isRoleFormDirty(invalid, base)).toBe(false); // 归一后与初值同为空串：打开表单不算改动
    expect(isRoleFormDirty(invalid, { ...base, avatar: 'short' })).toBe(true);
    expect(roleDraftOf(base, 0).avatar).toBe('');
    // 渲染层：非法值进表单 → 「自动」项选中（不会出现 9 项全不选中的空状态）
    const html = render(
      React.createElement(RoleForm, { t: tr(), models: CATALOG, initial: invalid, onSubmit: async () => true, onCancel: () => undefined }),
    );
    const autoInput = /<input[^>]*value=""[^>]*>/.exec(html);
    expect(autoInput?.[0]).toContain('checked=""');
    expect(html).toContain('按名字自动：丸子头'); // Reviewer → bun，预览走散列
  });

  it('脏检查：只改头像也算未保存修改（切换编辑对象前会先确认）', () => {
    const initial = role({ avatar: 'short' });
    const base = roleFormValues(initial);
    expect(isRoleFormDirty(initial, base)).toBe(false);
    expect(isRoleFormDirty(initial, { ...base, avatar: 'long' })).toBe(true);
    // 自动 → 显式选一个同样算改动
    const auto = role({ avatar: '' });
    expect(isRoleFormDirty(auto, { ...roleFormValues(auto), avatar: 'short' })).toBe(true);
    // 显式 → 改回「自动」（空串）同样是改动（否则用户点自动后切换编辑对象会静默丢修改）
    const explicit = role({ avatar: 'cap' });
    expect(isRoleFormDirty(explicit, { ...roleFormValues(explicit), avatar: '' })).toBe(true);
  });

  it('roleDraftOf：avatar 逐字段进入提交草稿', () => {
    expect(roleDraftOf({ ...roleFormValues(role()), avatar: 'bun' }, 0).avatar).toBe('bun');
    expect(roleDraftOf({ ...roleFormValues(role({ avatar: 'long' })), avatar: '' }, 0).avatar).toBe('');
  });
});

// ———————————————— ⑤ i18n 与样式护栏 ————————————————

describe('M11 客户端新增文案（zh/en 双字典）', () => {
  it('选择区标签 / 提示 / 预览 / 自动 / 自动说明 + 8 个头像名两侧都有且非空', () => {
    const keys = [
      'roles.avatar',
      'roles.avatar.hint',
      'roles.avatar.preview',
      'roles.avatar.previewEmpty',
      'roles.avatar.auto',
      'roles.avatar.autoHint',
    ] as const;
    for (const key of keys) {
      expect(TEXTS.zh[key]?.trim(), `zh:${key}`).not.toBe('');
      expect(TEXTS.en[key]?.trim(), `en:${key}`).not.toBe('');
    }
    for (const avatar of ROLE_AVATARS) {
      expect(TEXTS.zh[`roles.avatar.${avatar}`]?.trim(), `zh:${avatar}`).not.toBe('');
      expect(TEXTS.en[`roles.avatar.${avatar}`]?.trim(), `en:${avatar}`).not.toBe('');
    }
    // 自动说明的占位符两侧都插得进头像名
    expect(interpolate(TEXTS.zh['roles.avatar.autoHint']!, { name: '丸子头' })).toBe('按名字自动：丸子头');
    expect(interpolate(TEXTS.en['roles.avatar.autoHint']!, { name: 'Bun' })).toBe('Auto from name: Bun');
  });

  it('8 个头像名中文侧各自可辨（不重复、不退回 key）', () => {
    const names = ROLE_AVATARS.map((avatar) => TEXTS.zh[`roles.avatar.${avatar}`]!);
    expect(new Set(names).size).toBe(8);
    expect(names).toEqual(['短发', '长发', '丸子头', '卷发', '鸭舌帽', '眼镜', '胡子', '耳机']);
  });

  it('颜色 hint 如实描述新用途（头像染色 + 预分组卡片色点 + 气泡边）', () => {
    expect(TEXTS.zh['form.color.hint']).toContain('头像染色');
    expect(TEXTS.en['form.color.hint']).toContain('avatar');
  });
});

describe('M11 样式护栏（styles.tsx）', () => {
  function stylesSource(): string {
    return fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'),
      'utf8',
    );
  }

  /** 取一条 CSS 规则原文（按选择器起始定位到第一个 }） */
  function ruleOf(styles: string, selector: string): string {
    const start = styles.indexOf(`${selector}{`);
    expect(start, selector).toBeGreaterThan(-1);
    const end = styles.indexOf('}', start);
    return styles.slice(start, end + 1);
  }

  it('头像基础类 / 六色映射 / 空色中性色 / 选择网格 / 染色预览 / 气泡作者行都有 CSS 规则', () => {
    const styles = stylesSource();
    for (const selector of [
      '.ta-avatar{',
      '.ta-avatar[data-color="blue"]{',
      '.ta-avatar[data-color="violet"]{',
      '.ta-avatar[data-color="green"]{',
      '.ta-avatar[data-color="amber"]{',
      '.ta-avatar[data-color="red"]{',
      '.ta-avatar[data-color="deepseek"]{',
      '.ta-avatar[data-color=""]{',
      '.ta-avatar svg{',
      '.ta-avatar-grid{',
      '.ta-avatar-option{',
      '.ta-avatar-option input{',
      '.ta-avatar-option[data-selected="true"]{',
      '.ta-avatar-option:has(input:focus-visible){',
      '.ta-avatar-option-auto{',
      '.ta-avatar-option-auto[data-selected="false"]{',
      '.ta-avatar-option-label{',
      '.ta-avatar-preview{',
      '.ta-avatar-auto-note{',
      '.ta-bubble-author-member{',
    ]) {
      expect(styles, selector).toContain(selector);
    }
    // 底色是 color-mix 的同色淡底（色块头像），不是写死灰底
    expect(ruleOf(styles, '.ta-avatar')).toContain('color-mix(in srgb, currentColor');
    // 选择器选项放大到 44px（内部头像 30px），网格可换行
    expect(ruleOf(styles, '.ta-avatar-option')).toContain('width:44px');
    expect(ruleOf(styles, '.ta-avatar-grid')).toContain('gap:8px');
    expect(ruleOf(styles, '.ta-avatar-grid')).toContain('flex-wrap:wrap');
  });

  it('选中态一眼可辨：2px 品牌色外环 + 提亮底色（暗色底也看得出）', () => {
    const selected = ruleOf(stylesSource(), '.ta-avatar-option[data-selected="true"]');
    expect(selected).toContain('box-shadow:0 0 0 2px var(--dsw-alias-brand-primary)');
    expect(selected).toContain('background:color-mix(in srgb, var(--dsw-alias-brand-primary) 20%');
    expect(selected).toContain('border-color:var(--dsw-alias-brand-primary)');
  });

  it('「自动」项的虚线只在未选中时出现（显式选中别的头像时不会被误读成选中）', () => {
    const styles = stylesSource();
    // 基础类不再带 border-style（否则选中态仍是虚线）
    expect(ruleOf(styles, '.ta-avatar-option-auto')).not.toContain('border-style:dashed');
    // 虚线只挂在 [data-selected="false"] 上；选中态继承实线 + 环
    expect(ruleOf(styles, '.ta-avatar-option-auto[data-selected="false"]')).toContain('border-style:dashed');
    expect(styles).not.toContain('.ta-avatar-option-auto[data-selected="true"]{border-style:dashed');
  });
});
