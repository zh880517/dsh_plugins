// M24 / D80（设计 §31.1–31.2）：角色库**不再有生命周期**——常驻 / 单任务是预分组里的会话策略。
//
// 本文件由 M8 的「角色生命周期守门」改写而来（文件名沿用 roles-view-lifecycle.test.ts，便于对照旧用例；
// 内容是**反向守门**：角色面上不该再有生命周期的任何痕迹）。覆盖四块：
// ① 纯逻辑——RoleDraft / RoleFormValues / roleFormValues / roleDraftOf 都没有 lifecycle 字段，
//    旧服务端多给一个 lifecycle 也不进表单、不进脏检查、不进提交 payload；
// ② 渲染——角色卡片没有「一次性」徽标、角色表单没有生命周期 radio 组（连文案都不出现）；
// ③ 提交端到端——onSubmit 收到的 payload 不带 lifecycle（初值/state/values/草稿四段都没有）；
// ④ i18n 与样式护栏——roles.lifecycle* / roles.task.badge 已从 zh/en 双字典删除，
//    角色面仍在用的类名仍有 CSS 规则。
// 手法同 panel-render.test.ts：renderToStaticMarkup + 真字典 t，不引入 jsdom。
// 注意：vitest 只收 *.test.ts（不收 .tsx），JSX 一律用 React.createElement。
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Role } from '../../plugins/teamagents/src/db.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import {
  isRoleFormDirty,
  roleDraftOf,
  roleFormValues,
  type ConfigApi,
  type ModelCatalogEntry,
  type RoleDraft,
  type RoleFormValues,
} from '../../plugins/teamagents/src/ui/logic.js';
import { RoleForm, RolesView } from '../../plugins/teamagents/src/ui/roles-view.js';

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}

/** M24：角色行**不带** lifecycle（角色类型已删该字段；这里只构造现存字段） */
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
    agentPreset: '',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

/** 旧服务端 / 旧库 JSON 里仍可能带 lifecycle：按「多传字段」构造，验证读路径彻底不消费它 */
function legacyRole(overrides: Partial<Role> & { lifecycle?: string } = {}): Role {
  return { ...role(), lifecycle: 'task', ...overrides } as unknown as Role;
}

const CATALOG: ModelCatalogEntry[] = [
  { provider: 'deepseek', model: 'glm-5', reasoningEfforts: ['low', 'high'] },
];

const noopApi: ConfigApi = {
  createRole: async () => ({ ok: true }),
  updateRole: async () => ({ ok: true }),
  deleteRole: async () => ({ ok: true, removedFromTeams: 0 }),
  createTeam: async () => ({ ok: true }),
  updateTeam: async () => ({ ok: true }),
  deleteTeam: async () => ({ ok: true }),
};

/** 表单值字段集合（角色面无 lifecycle：字段清单在这里显式锁死） */
const ROLE_FORM_KEYS = [
  'agentPreset',
  'avatar',
  'color',
  'description',
  'enabled',
  'model',
  'name',
  'prompt',
  'provider',
  'reasoningEffort',
  'sortText',
].sort();

/** 提交草稿字段集合（= RoleDraft 的全部字段） */
const ROLE_DRAFT_KEYS = [
  'agentPreset',
  'avatar',
  'color',
  'description',
  'enabled',
  'model',
  'name',
  'prompt',
  'provider',
  'reasoningEffort',
  'sort',
].sort();

function render(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

function renderRoles(roles: readonly Role[], t: Translate = tr()): string {
  return render(React.createElement(RolesView, { t, roles, models: CATALOG, api: noopApi }));
}

function renderRoleForm(initial: Role | null | undefined, t: Translate = tr()): string {
  return render(
    React.createElement(RoleForm, { t, models: CATALOG, initial, onSubmit: async () => true, onCancel: () => undefined }),
  );
}

/** 取某角色卡片段（<li class="ta-card" …> 按 data-enabled 起头切段，到下一个卡片前） */
function cardSegment(html: string, roleName: string): string {
  const at = html.indexOf(`>${roleName}<`);
  expect(at, roleName).toBeGreaterThan(-1);
  const start = html.lastIndexOf('class="ta-card"', at);
  expect(start, roleName).toBeGreaterThan(-1);
  const next = html.indexOf('class="ta-card"', at);
  return html.slice(start, next === -1 ? undefined : next);
}

// ———————————————— ① 纯逻辑：表单值 / 脏检查 / 提交草稿 ————————————————

describe('角色表单值不再携带 lifecycle（M24 / D80）', () => {
  it('roleFormValues：新建/编辑都不含 lifecycle 键（字段集合锁死）', () => {
    const fresh = roleFormValues(null);
    expect(Object.keys(fresh).sort()).toEqual(ROLE_FORM_KEYS);
    expect(fresh).not.toHaveProperty('lifecycle');
    expect(roleFormValues(undefined)).toEqual(fresh);

    const editing = roleFormValues(role());
    expect(Object.keys(editing).sort()).toEqual(ROLE_FORM_KEYS);
    expect(editing).not.toHaveProperty('lifecycle');
  });

  it('旧数据带 lifecycle=task → 也不被读进表单（读路径不再引用该字段）', () => {
    const legacy = legacyRole({ lifecycle: 'task' });
    const values = roleFormValues(legacy);
    expect(values).not.toHaveProperty('lifecycle');
    expect(Object.keys(values).sort()).toEqual(ROLE_FORM_KEYS);
    // 其余字段照常带出（不是整份降级成空表单）
    expect(values.name).toBe('Reviewer');
    expect(values.provider).toBe('deepseek');
    expect(values.model).toBe('glm-5');
  });

  it('isRoleFormDirty：旧数据的 lifecycle 不参与脏检查（打开表单不该立刻「有未保存修改」）', () => {
    const legacy = legacyRole({ lifecycle: 'task' });
    const base = roleFormValues(legacy);
    expect(isRoleFormDirty(legacy, base)).toBe(false);
    // 表单值里凭空多出的 lifecycle 键也不影响判定（脏检查只比对 RoleFormValues 的字段）
    const withGhost = { ...base, lifecycle: 'resident' } as unknown as RoleFormValues;
    expect(isRoleFormDirty(legacy, withGhost)).toBe(false);
    // 真实字段改动仍然生效（脏检查没被削弱）
    expect(isRoleFormDirty(legacy, { ...base, name: 'Reviewer2' })).toBe(true);
  });
});

describe('roleDraftOf：提交草稿字段不漏也不多（无 lifecycle）', () => {
  it('默认表单值 → 全字段草稿：模型三项 trim、sort 用解析后的数字、无生命周期', () => {
    const draft = roleDraftOf(
      { ...roleFormValues(null), name: 'OneShot', provider: ' deepseek ', model: ' glm-5 ', reasoningEffort: ' high ' },
      7,
    );
    expect(draft).toEqual({
      name: 'OneShot',
      description: '',
      prompt: '',
      provider: 'deepseek',
      model: 'glm-5',
      reasoningEffort: 'high',
      color: 'blue',
      avatar: '',
      sort: 7,
      enabled: true,
      agentPreset: '',
    });
    // 字段集合显式锁死：表单加字段忘了带进提交 payload（或把删掉的字段又带回来）时这里先红
    expect(Object.keys(draft).sort()).toEqual(ROLE_DRAFT_KEYS);
    expect(draft).not.toHaveProperty('lifecycle');
  });

  it('表单值里残留 lifecycle（旧本地状态/旧服务端回包）也不会被写进 payload', () => {
    const dirtyValues = { ...roleFormValues(role()), lifecycle: 'task' } as unknown as RoleFormValues;
    const draft = roleDraftOf(dirtyValues, 10);
    expect(draft).not.toHaveProperty('lifecycle');
    expect(Object.keys(draft).sort()).toEqual(ROLE_DRAFT_KEYS);
  });
});

// ———————————————— ② 渲染：角色卡无「一次性」徽标 ————————————————

describe('角色卡：没有「一次性」徽标（M24 / D80）', () => {
  it('任意角色卡都没有 data-kind="task"、也没有「一次性」文案；启用/停用徽标照旧', () => {
    const html = renderRoles([role({ id: 'role-r', name: 'Reviewer' }), role({ id: 'role-t', name: 'OneShot' })]);
    expect(html).not.toContain('data-kind="task"');
    expect(html).not.toContain('一次性');
    // 生命周期不占用 enabled 徽标槽位：两种卡片的启用态徽标都在
    expect(cardSegment(html, 'Reviewer')).toContain('data-kind="enabled"');
    expect(cardSegment(html, 'OneShot')).toContain('data-kind="enabled"');
    expect(cardSegment(html, 'OneShot')).toContain('复制');
  });

  it('旧数据残留 lifecycle=task → 渲染层不读该字段，不产生徽标', () => {
    const html = renderRoles([legacyRole({ id: 'role-t', name: 'OneShot', lifecycle: 'task' })]);
    expect(html).not.toContain('data-kind="task"');
    expect(html).not.toContain('一次性');
    expect(cardSegment(html, 'OneShot')).toContain('data-kind="enabled"');
  });

  it('英文界面同样没有生命周期徽标（en 字典也没有 One-shot 角色徽标）', () => {
    const html = renderRoles([legacyRole({ id: 'role-t', name: 'OneShot', lifecycle: 'task' })], tr('en'));
    expect(html).not.toContain('data-kind="task"');
    expect(html).not.toContain('One-shot');
    expect(html).toContain('Enabled');
  });
});

// ———————————————— ② 渲染：角色表单无生命周期 radio 组 ————————————————

describe('角色表单：没有生命周期选择（M24 / D80）', () => {
  it('新建表单：无 ta-role-lifecycle、无「生命周期」文案、无生命周期选项', () => {
    const html = renderRoleForm(null);
    expect(html).not.toContain('ta-role-lifecycle');
    expect(html).not.toContain('生命周期');
    expect(html).not.toContain('一次性任务成员');
    expect(html).not.toContain('role="radiogroup" aria-label="生命周期"');
    // 表单其它区块仍在（删控件时别把整个表单删空）：名称/颜色/头像三块都在
    expect(html).toContain('class="ta-form"');
    expect(html).toContain('name="ta-role-color"');
    expect(html).toContain('name="ta-role-avatar"');
    expect(html).toContain('>名称 *<');
  });

  it('编辑旧数据（带 lifecycle）仍不渲染生命周期控件，其余字段照常回填', () => {
    const html = renderRoleForm(legacyRole({ lifecycle: 'task' }));
    expect(html).not.toContain('生命周期');
    expect(html).not.toContain('ta-role-lifecycle');
    expect(html).toContain('value="Reviewer"');
    expect(html).toContain('value="glm-5" selected=""');
    expect(html).toContain('编辑角色');
  });

  it('英文界面：没有 Lifecycle 区块（控件与文案一起消失，不是只改文案）', () => {
    const html = renderRoleForm(legacyRole({ lifecycle: 'task' }), tr('en'));
    expect(html).not.toContain('Lifecycle');
    expect(html).not.toContain('One-shot task member');
    expect(html).toContain('Edit role');
    expect(html).toContain('Duty prompt');
  });
});

// ———————————————— ③ 提交端到端：payload 不带 lifecycle ————————————————

describe('RoleForm 提交端到端：payload 无 lifecycle（M24 字段接线）', () => {
  type SubmitEvent = { preventDefault: () => void };
  type FormElement = React.ReactElement<{ onSubmit: (event: SubmitEvent) => Promise<void> }>;

  /**
   * 触发 RoleForm 的真实提交路径。RoleForm 内含 hooks（useState/useEffect），不能脱离渲染器直调；
   * 这里用一个无 hook 的探针组件在**真实渲染期**调用 RoleForm、把元素树留下来，渲染结束后再调
   * 表单的 onSubmit——走的是组件自己的闭包（校验 → setBusy → props.onSubmit(roleDraftOf(values))），
   * 因此「表单 state → 提交 payload」这段接线回退时这里会红。不引入 jsdom / React 内部 API。
   */
  async function submitPayload(initial: Role | null | undefined, t: Translate = tr()): Promise<RoleDraft> {
    let submitted: RoleDraft | null = null;
    let form: FormElement | null = null;
    function Probe(): React.ReactElement {
      form = RoleForm({
        t,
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

  it('编辑角色 → payload 不带 lifecycle，字段集合与 RoleDraft 一致', async () => {
    const draft = await submitPayload(role());
    expect(draft).not.toHaveProperty('lifecycle');
    expect(Object.keys(draft).sort()).toEqual(ROLE_DRAFT_KEYS);
    expect(draft).toMatchObject({ name: 'Reviewer', provider: 'deepseek', model: 'glm-5', sort: 10, enabled: true });
  });

  it('编辑旧数据（带 lifecycle=task）→ payload 也不带 lifecycle（初始值不泄漏进请求体）', async () => {
    const draft = await submitPayload(legacyRole({ lifecycle: 'task' }));
    expect(draft).not.toHaveProperty('lifecycle');
    expect(Object.keys(draft).sort()).toEqual(ROLE_DRAFT_KEYS);
    expect(draft.name).toBe('Reviewer');
  });
});

// ———————————————— ④ i18n：角色生命周期文案已收口 ————————————————

describe('M24 文案收口（zh/en 双字典）', () => {
  it('roles.lifecycle* / roles.task.badge 已从两侧字典删除（不再有死文案）', () => {
    const removed = [
      'roles.lifecycle',
      'roles.lifecycle.hint',
      'roles.lifecycle.resident',
      'roles.lifecycle.task',
      'roles.lifecycle.short.resident',
      'roles.lifecycle.short.task',
      'roles.task.badge',
    ];
    for (const locale of ['zh', 'en'] as const) {
      for (const key of removed) {
        expect(TEXTS[locale][key], `${locale}:${key}`).toBeUndefined();
      }
    }
  });

  it('成员侧文案仍在（角色面删除不等于把成员面一起删掉）', () => {
    expect(TEXTS.zh['members.status.retired']).toBe('已退场');
    expect(TEXTS.zh['members.task.badge']).toBe('单任务');
    expect(TEXTS.zh['members.task.badgeHint']).toContain('本轮结束退场');
    expect(TEXTS.en['members.task.badge']).toBe('One-shot');
    // 与常驻成员的「已结束」仍是两个 key（ended 词表共用、文案按会话策略分叉）
    expect(TEXTS.zh['members.status.retired']).not.toBe(TEXTS.zh['members.status.ended']);
  });
});

// ———————————————— ⑤ 样式护栏：角色面仍在用的类名都有 CSS ————————————————

describe('M24 样式护栏（styles.tsx）', () => {
  it('角色卡片 / 颜色色板 / 头像网格的类名都有 CSS 规则', () => {
    const styles = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'),
      'utf8',
    );
    for (const selector of ['.ta-card{', '.ta-badge{', '.ta-swatches{', '.ta-swatch{', '.ta-avatar-grid{']) {
      expect(styles, selector).toContain(selector);
    }
  });
});
