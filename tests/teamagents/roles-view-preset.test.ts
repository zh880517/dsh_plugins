// M9 / T3：客户端「Agent 组合」（Agent preset 绑定）的守门测试（设计 §20.3、D35/D38）。
// 覆盖四块：
// ① 取数契约——parseAgentPresetCatalog 的防御解析（形状不认 → null）、fetchAgentPresets 走
//    `GET /teamagents/presets` 同源路由、返回体形状不认时降级为 available:false（不抛错）；
// ② 纯逻辑——agentPresetOptions（继承项恒首位 / broken 加注并 disabled / 当前值不在列表时追加
//    防静默重置 / available:false 只留继承 + 当前值）、agentPresetBadge（name 优先、title 带描述）；
// ③ 渲染——角色表单「Agent 组合」下拉（继承项、options、降级提示不阻塞其它字段、提交 payload
//    带 agentPreset）、角色卡 preset 徽标、成员卡 preset 行；
// ④ i18n——新增 key 的 zh/en 双侧对齐。
// 手法同 roles-view-lifecycle.test.ts：renderToStaticMarkup + 真字典 t，不引入 jsdom；
// vitest 只收 *.test.ts，JSX 一律 React.createElement。
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Role } from '../../plugins/teamagents/src/db.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { RoleForm } from '../../plugins/teamagents/src/ui/roles-view.js';
import {
  agentPresetBadge,
  agentPresetOptions,
  roleDraftOf,
  roleFormValues,
  type ConfigApi,
  type ModelCatalogEntry,
  type RoleDraft,
} from '../../plugins/teamagents/src/ui/logic.js';
import { fetchAgentPresets, parseAgentPresetCatalog, TaHttpError, type AgentPresetCatalog } from '../../plugins/teamagents/src/ui/ta-fetch.js';
import { MemberCardDialog } from '../../plugins/teamagents/src/ui/mention-view.js';
import type { MemberBarEntry } from '../../plugins/teamagents/src/ui/room-logic.js';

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
    // M11：内置头像 id（空串 = 自动）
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

const noopApi: ConfigApi = {
  createRole: async () => ({ ok: true }),
  updateRole: async () => ({ ok: true }),
  deleteRole: async () => ({ ok: true, removedFromTeams: 0 }),
  createTeam: async () => ({ ok: true }),
  updateTeam: async () => ({ ok: true }),
  deleteTeam: async () => ({ ok: true }),
  duplicateTeam: async () => ({ ok: true, name: '' }),
};

/** 一份「服务可用」的目录：一条正常 preset + 一条 broken + 一条只有 id */
function availableCatalog(): AgentPresetCatalog {
  return {
    available: true,
    presets: [
      { id: 'cordis', name: 'Cordis 组合', description: '内置组合（文档检索）' },
      { id: 'docreader', broken: 'preset 激活失败：缺少 skill-filesystem' },
    ],
  };
}

function render(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

/** 取表单里「Agent 组合」那个 <select> 的 HTML 段（按标签后第一个 select 切片，避免数到模型下拉） */
function presetSelectHtml(html: string): string {
  const labelAt = html.indexOf('>Agent 组合<');
  expect(labelAt).toBeGreaterThan(-1);
  const start = html.indexOf('<select', labelAt);
  expect(start).toBeGreaterThan(-1);
  const end = html.indexOf('</select>', start);
  expect(end).toBeGreaterThan(start);
  return html.slice(start, end);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 注入同源三件套 + fetch 桩（照 client-registration.test.ts 的形状，taJson 只用 ok/status/text） */
function stubShell(body: unknown, status = 200): { fetches: string[] } {
  const fetches: string[] = [];
  vi.stubGlobal('location', { protocol: 'http:' });
  vi.stubGlobal('document', { baseURI: 'http://127.0.0.1:52684/' });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    fetches.push(String(input));
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
  });
  return { fetches };
}

// ———————————————— ① 取数契约：防御解析 + fetchAgentPresets ————————————————

describe('parseAgentPresetCatalog（GET /presets 的防御解析）', () => {
  it('available:true：保留 id/name/description/broken，形状不对的行跳过（不拖垮整包）', () => {
    const catalog = parseAgentPresetCatalog({
      available: true,
      presets: [
        { id: 'cordis', name: 'Cordis', description: '内置组合' },
        { id: 'broken-one', broken: '激活失败' },
        { id: '' }, // 空 id 跳过
        { id: 42 }, // 非字符串 id 跳过
        null,
        'not-an-object',
        { id: 'minimal' },
      ],
    });
    expect(catalog).toEqual({
      available: true,
      presets: [
        { id: 'cordis', name: 'Cordis', description: '内置组合' },
        { id: 'broken-one', broken: '激活失败' },
        { id: 'minimal' },
      ],
    });
  });

  it('available:false：presets 恒为空数组，reason 只收非空字符串', () => {
    expect(parseAgentPresetCatalog({ available: false, presets: [{ id: 'x' }], reason: '服务不可用' })).toEqual({
      available: false,
      presets: [],
      reason: '服务不可用',
    });
    expect(parseAgentPresetCatalog({ available: false, presets: [], reason: '' })).toEqual({ available: false, presets: [] });
    expect(parseAgentPresetCatalog({ available: false, presets: [], reason: 42 })).toEqual({ available: false, presets: [] });
  });

  it('形状不认 → null（available 缺失/非布尔、available:true 但 presets 非数组、非对象）', () => {
    for (const body of [
      null,
      'str',
      42,
      [],
      {},
      { available: 'yes', presets: [] },
      { presets: [] },
      { available: true },
      { available: true, presets: 'nope' },
    ]) {
      expect(parseAgentPresetCatalog(body), JSON.stringify(body)).toBeNull();
    }
  });
});

describe('fetchAgentPresets（GET /teamagents/presets）', () => {
  it('走同源 /teamagents/presets，正常解析为目录', async () => {
    const { fetches } = stubShell({
      available: true,
      presets: [{ id: 'cordis', name: 'Cordis 组合' }, { id: 'docreader', broken: '激活失败' }],
    });
    const catalog = await fetchAgentPresets();
    expect(fetches).toEqual(['http://127.0.0.1:52684/teamagents/presets']);
    expect(catalog).toEqual({
      available: true,
      presets: [{ id: 'cordis', name: 'Cordis 组合' }, { id: 'docreader', broken: '激活失败' }],
    });
  });

  it('Host 降级体（available:false + reason）原样带回（不抛错，不阻塞配置页）', async () => {
    const { fetches } = stubShell({ available: false, presets: [], reason: '当前组合没有提供 agentPresets' });
    await expect(fetchAgentPresets()).resolves.toEqual({
      available: false,
      presets: [],
      reason: '当前组合没有提供 agentPresets',
    });
    expect(fetches).toHaveLength(1);
  });

  it('返回体形状不认 → 按 available:false 降级（仍然不抛错）', async () => {
    stubShell({ hello: 'world' });
    await expect(fetchAgentPresets()).resolves.toEqual({ available: false, presets: [] });
  });

  it('网络/HTTP 失败抛 TaHttpError（由视图层 catch 后降级，不在底座吞错）', async () => {
    stubShell({ error: { summary: 'boom', hint: '', state: '' } }, 500);
    await expect(fetchAgentPresets()).rejects.toBeInstanceOf(TaHttpError);
  });
});

// ———————————————— ② 纯逻辑：选项派生 / 徽标 ————————————————

describe('agentPresetOptions（表单下拉选项）', () => {
  it('首项恒为继承 Lead（value 空串）；presets 按服务端顺序；name 优先、缺省用 id', () => {
    const options = agentPresetOptions(availableCatalog(), '', tr());
    expect(options.map((option) => option.value)).toEqual(['', 'cordis', 'docreader']);
    expect(options[0]?.label).toBe('继承 Lead 的组合');
    expect(options[0]?.disabled).toBe(false);
    expect(options[1]).toMatchObject({ value: 'cordis', label: 'Cordis 组合', disabled: false, title: '内置组合（文档检索）' });
  });

  it('broken preset：标签加注「（不可用）」、disabled、title 给诊断原文', () => {
    const broken = agentPresetOptions(availableCatalog(), '', tr())[2];
    expect(broken).toMatchObject({ value: 'docreader', label: 'docreader（不可用）', disabled: true });
    expect(broken?.title).toBe('preset 激活失败：缺少 skill-filesystem');
  });

  it('当前绑定值不在列表（preset 被移除）→ 追加一项并标「未找到」，防保存时静默重置', () => {
    const options = agentPresetOptions(availableCatalog(), 'removed-preset', tr());
    const tail = options[options.length - 1];
    expect(tail).toMatchObject({ value: 'removed-preset', label: 'removed-preset（未找到）', disabled: false });
    expect(tail?.title).toBe(TEXTS.zh['roles.preset.unknownHint']);
  });

  it('available:false → 只留继承项（+ 当前绑定值，标 raw id）；null（尚未取到）不误报未找到', () => {
    const unavailable = agentPresetOptions({ available: false, presets: [], reason: 'x' }, '', tr());
    expect(unavailable.map((option) => option.value)).toEqual(['']);
    const withCurrent = agentPresetOptions({ available: false, presets: [] }, 'cordis', tr());
    expect(withCurrent.map((option) => option.value)).toEqual(['', 'cordis']);
    expect(withCurrent[1]?.label).toBe('cordis');
    const loading = agentPresetOptions(null, 'cordis', tr());
    expect(loading.map((option) => option.value)).toEqual(['', 'cordis']);
    expect(loading[1]?.label).toBe('cordis');
  });
});

describe('agentPresetBadge（角色卡徽标）', () => {
  it('目录里有该 preset：name 优先，title = id · 描述', () => {
    expect(agentPresetBadge('cordis', availableCatalog())).toEqual({
      name: 'Cordis 组合',
      title: 'cordis · 内置组合（文档检索）',
      broken: false,
    });
  });

  it('broken：title 附诊断原文；目录里没有/目录未取到 → 退回 id 原文', () => {
    expect(agentPresetBadge('docreader', availableCatalog())).toEqual({
      name: 'docreader',
      title: 'docreader · preset 激活失败：缺少 skill-filesystem',
      broken: true,
    });
    expect(agentPresetBadge('gone', availableCatalog())).toEqual({ name: 'gone', title: 'gone', broken: false });
    expect(agentPresetBadge('cordis', null)).toEqual({ name: 'cordis', title: 'cordis', broken: false });
    expect(agentPresetBadge('cordis', { available: false, presets: [] })).toEqual({ name: 'cordis', title: 'cordis', broken: false });
  });
});

describe('roleFormValues / roleDraftOf：agentPreset 字段（M9）', () => {
  it('初值：绑定值带出、缺省/老数据按空串（继承 Lead）', () => {
    expect(roleFormValues(role({ agentPreset: 'cordis' })).agentPreset).toBe('cordis');
    expect(roleFormValues(role({ agentPreset: '' })).agentPreset).toBe('');
    expect(roleFormValues(role({ agentPreset: undefined })).agentPreset).toBe('');
  });

  it('提交草稿逐字段带 agentPreset（编辑绑定 / 改为继承两向）', () => {
    const values = { ...roleFormValues(role({ agentPreset: 'cordis' })) };
    expect(roleDraftOf(values, 0).agentPreset).toBe('cordis');
    expect(roleDraftOf({ ...values, agentPreset: '' }, 0).agentPreset).toBe('');
  });
});

// ———————————————— ③ 渲染：表单下拉 / 降级 / 角色卡 / 成员卡 ————————————————

describe('角色表单「Agent 组合」下拉（渲染）', () => {
  it('available 目录：继承项在首位、presets 按需渲染、可编辑', () => {
    const html = render(
      React.createElement(RoleForm, {
        t: tr(),
        models: CATALOG,
        initial: role(),
        presetCatalog: availableCatalog(),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(html).toContain('Agent 组合');
    expect(html.indexOf('继承 Lead 的组合')).toBeLessThan(html.indexOf('value="cordis"'));
    expect(html).toContain('Cordis 组合');
    expect(html).toContain('docreader（不可用）');
  });

  it('编辑绑定角色：当前 preset 选中（初值同源，不被重置成继承）', () => {
    const html = render(
      React.createElement(RoleForm, {
        t: tr(),
        models: CATALOG,
        initial: role({ agentPreset: 'cordis' }),
        presetCatalog: availableCatalog(),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(html).toMatch(/<option(?=[^>]*selected)(?=[^>]*value="cordis")/);
  });

  it('available:false：只留继承项 + 一行降级提示（带 reason），其它字段照常可编辑', () => {
    const html = render(
      React.createElement(RoleForm, {
        t: tr(),
        models: CATALOG,
        initial: role(),
        presetCatalog: { available: false, presets: [], reason: '当前 DSH 组合没有 agentPresets 服务' },
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(presetSelectHtml(html).match(/<option /g)?.length).toBe(1);
    expect(html).toContain('继承 Lead 的组合');
    expect(html).not.toContain('value="cordis"');
    expect(html).toContain('Agent preset 服务不可用');
    expect(html).toContain('当前 DSH 组合没有 agentPresets 服务');
    // 不阻塞其它字段：名称/描述照常可编辑，保存按钮仍在
    expect(html).toContain('value="Reviewer"');
    expect(html).toContain('保存');
  });

  it('available:false 无 reason → 用通用降级文案；编辑已绑定角色时保留当前值（可改回继承）', () => {
    const html = render(
      React.createElement(RoleForm, {
        t: tr(),
        models: CATALOG,
        initial: role({ agentPreset: 'cordis' }),
        presetCatalog: { available: false, presets: [] },
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(html).toContain('下拉只保留「继承 Lead 的组合」与当前绑定项');
    expect(html).toContain('value="cordis"'); // 绑定值不因服务降级被吞掉
    expect(presetSelectHtml(html).match(/<option /g)?.length).toBe(2);
  });

  it('M-7：下拉用 <label> 包裹（点标签即聚焦下拉，可访问名即标签文字），不靠 aria-label 兜底', () => {
    const html = render(
      React.createElement(RoleForm, {
        t: tr(),
        models: CATALOG,
        initial: role(),
        presetCatalog: availableCatalog(),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(html).toMatch(/<label class="ta-field"><span class="ta-field-label">Agent 组合<\/span><select /);
    expect(html).not.toContain('aria-label="Agent 组合"');
  });

  it('M-3：broken 空串 = 没有不可部署信息（可选、无「（不可用）」后缀）', () => {
    const options = agentPresetOptions({ available: true, presets: [{ id: 'empty-broken', broken: '' }] }, '', tr());
    expect(options[1]).toMatchObject({ value: 'empty-broken', label: 'empty-broken', disabled: false });
    expect(options[1]?.title).toBeUndefined();
    expect(agentPresetBadge('empty-broken', { available: true, presets: [{ id: 'empty-broken', broken: '' }] })).toEqual({
      name: 'empty-broken',
      title: 'empty-broken',
      broken: false,
    });
  });

  it('M-3：服务端返回重复 id 时选项按 id 去重（不产出重复 <option>）', () => {
    const duplicated: AgentPresetCatalog = {
      available: true,
      presets: [{ id: 'cordis', name: 'Cordis 组合' }, { id: 'cordis', name: '重复行' }, { id: 'other' }],
    };
    expect(agentPresetOptions(duplicated, '', tr()).map((option) => option.value)).toEqual(['', 'cordis', 'other']);
    const html = render(
      React.createElement(RoleForm, {
        t: tr(),
        models: CATALOG,
        initial: role(),
        presetCatalog: duplicated,
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(presetSelectHtml(html).match(/value="cordis"/g)?.length).toBe(1);
    expect(presetSelectHtml(html).match(/<option /g)?.length).toBe(3); // 继承 + cordis + other
  });

  it('英文界面：标签与继承项走 en 字典', () => {
    const html = render(
      React.createElement(RoleForm, {
        t: tr('en'),
        models: CATALOG,
        initial: role(),
        presetCatalog: availableCatalog(),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(html).toContain('Agent preset');
    expect(html).toContain('Inherit Lead&#x27;s preset'); // React 静态渲染转义撇号
    expect(html).not.toContain('继承 Lead 的组合');
  });
});

describe('角色表单提交端到端：payload 带 agentPreset（字段接线）', () => {
  type SubmitEvent = { preventDefault: () => void };
  type FormElement = React.ReactElement<{ onSubmit: (event: SubmitEvent) => Promise<void> }>;

  /** 照 roles-view-lifecycle.test.ts 的探针手法：真实渲染期调用 RoleForm 走组件自己的提交闭包 */
  async function submitPayload(initial: Role | null | undefined, presetCatalog: AgentPresetCatalog | null): Promise<RoleDraft> {
    let submitted: RoleDraft | null = null;
    let form: FormElement | null = null;
    function Probe(): React.ReactElement {
      form = RoleForm({
        t: tr(),
        models: CATALOG,
        initial,
        presetCatalog,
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

  it('编辑已绑定 preset 的角色 → 提交 payload.agentPreset 原样带上', async () => {
    const draft = await submitPayload(role({ agentPreset: 'cordis' }), availableCatalog());
    expect(draft.agentPreset).toBe('cordis');
    // M24（D80）：角色提交 payload 不再带 lifecycle
    expect(draft).toMatchObject({ name: 'Reviewer', provider: 'deepseek', model: 'glm-5', sort: 10 });
    expect(draft).not.toHaveProperty('lifecycle');
  });

  it('未绑定（继承 Lead）→ 提交 payload.agentPreset = 空串', async () => {
    const draft = await submitPayload(role(), availableCatalog());
    expect(draft.agentPreset).toBe('');
  });
});

describe('成员卡 Agent 组合一行（M9）', () => {
  function member(overrides: Partial<MemberBarEntry> = {}): MemberBarEntry {
    return { roleId: 'role-a', name: 'Dev', description: '', color: 'blue', memberStatus: 'idle', model: '', ...overrides };
  }

  it('名册行带 preset → 卡片显示「Agent 组合」标签 + preset id（title 给全文）', () => {
    const html = render(
      React.createElement(MemberCardDialog, {
        t: tr(),
        target: { kind: 'member', entry: member({ agentPreset: 'cordis' }) },
        messages: [],
        onClose: () => undefined,
      }),
    );
    expect(html).toContain(TEXTS.zh['members.card.preset']);
    expect(html).toContain('class="ta-membercard-preset" title="cordis">cordis</span>');
  });

  it('继承 Lead（字段缺省/空串）→ 不显示该行（空语义不占位）', () => {
    for (const entry of [member(), member({ agentPreset: '' })]) {
      const html = render(
        React.createElement(MemberCardDialog, {
          t: tr(),
          target: { kind: 'member', entry },
          messages: [],
          onClose: () => undefined,
        }),
      );
      expect(html).not.toContain(TEXTS.zh['members.card.preset']);
      expect(html).not.toContain('ta-membercard-preset');
    }
  });
});

// ———————————————— ⑤ 样式护栏：新类名 / 新 data-kind 都有 CSS ————————————————

describe('M9 样式护栏（styles.tsx）', () => {
  it('preset 徽标（含 broken 标红）与成员卡 preset 行的类名都有 CSS 规则', () => {
    const styles = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'),
      'utf8',
    );
    for (const selector of [
      '.ta-badge[data-kind="preset"]{',
      '.ta-badge[data-kind="preset"][data-broken="true"]{',
      '.ta-membercard-preset{',
    ]) {
      expect(styles, selector).toContain(selector);
    }
  });
});

describe('M-2 取数 effect 稳定性（源码护栏）', () => {
  it('loadPresets 用 useRef 固定一次、effect 依赖为空（调用方传内联函数也不会重复装载）', () => {
    const source = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'ui', 'roles-view.tsx'),
      'utf8',
    );
    expect(source).toContain('React.useRef(props.loadPresets ?? fetchAgentPresets)');
    expect(source).toContain('loadPresetsRef.current()');
    expect(source).toMatch(/\n  \}, \[\]\);/); // effect 只挂载一次（不再依赖可能每次新建的 loadPresets）
  });
});

// ———————————————— ④ i18n：新增 key 的 zh/en 双侧对齐 ————————————————

describe('M9 客户端新增文案（zh/en 双字典）', () => {
  const KEYS = [
    'form.agentPreset',
    'form.agentPreset.hint',
    'roles.preset.inherit',
    'roles.preset.inheritHint',
    'roles.preset.broken',
    'roles.preset.unknown',
    'roles.preset.unknownHint',
    'roles.preset.unavailable',
    'roles.preset.unavailableReason',
    'roles.preset.badge',
    'members.card.preset',
  ] as const;

  it('静态 key 两侧都有且非空', () => {
    for (const key of KEYS) {
      expect(TEXTS.zh[key]?.trim(), `zh:${key}`).not.toBe('');
      expect(TEXTS.en[key]?.trim(), `en:${key}`).not.toBe('');
    }
  });

  it('占位符 key 的插值：徽标名字 / 未找到 id / 降级诊断', () => {
    expect(interpolate(TEXTS.zh['roles.preset.badge']!, { name: 'Cordis 组合' })).toBe('组合：Cordis 组合');
    expect(interpolate(TEXTS.zh['roles.preset.unknown']!, { id: 'gone' })).toBe('gone（未找到）');
    expect(interpolate(TEXTS.en['roles.preset.unknown']!, { id: 'gone' })).toBe('gone (not found)');
    expect(interpolate(TEXTS.zh['roles.preset.unavailableReason']!, { reason: 'r' })).toContain('r');
  });
});
