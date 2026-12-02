// M8 / T5：角色生命周期（常驻成员 / 一次性任务成员）的 Client 面守门（设计 §19.1、D29）。
// 覆盖三块：
// ① 纯逻辑——roleFormValues 缺省 resident、isRoleFormDirty 把 lifecycle 算进改动、选项派生、
//    roleDraftOf 的提交 payload 逐字段不漏（含 trim 口径与 lifecycle）；
// ② 渲染——角色卡「一次性」徽标只在 task 角色出现；角色表单生命周期 radio 组（缺省选中常驻、
//    编辑 task 角色选中一次性、radio 有可读文案与 hint）；
// ③ i18n——新增 key 的 zh/en 对齐（两字典都加，缺一个就是 bug）。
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
  ROLE_LIFECYCLES,
  isRoleFormDirty,
  lifecycleLabel,
  lifecycleOptions,
  roleDraftOf,
  roleFormValues,
  type ConfigApi,
  type ModelCatalogEntry,
  type RoleDraft,
} from '../../plugins/teamagents/src/ui/logic.js';
import { RoleForm, RolesView } from '../../plugins/teamagents/src/ui/roles-view.js';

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
    lifecycle: 'resident',
    agentPreset: '',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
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

function render(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

function renderRoles(roles: readonly Role[], t: Translate = tr()): string {
  return render(React.createElement(RolesView, { t, roles, models: CATALOG, api: noopApi }));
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

// ———————————————— ① 纯逻辑：表单值 / 脏检查 / 选项 / 草稿 ————————————————

describe('角色生命周期的表单值（M8）', () => {
  it('roleFormValues：缺省 resident（新建）；编辑 task 角色带出 task', () => {
    expect(roleFormValues(null).lifecycle).toBe('resident');
    expect(roleFormValues(undefined).lifecycle).toBe('resident');
    expect(roleFormValues(role({ lifecycle: 'task' })).lifecycle).toBe('task');
    expect(roleFormValues(role({ lifecycle: 'resident' })).lifecycle).toBe('resident');
  });

  it('isRoleFormDirty：只改 lifecycle 也算未保存修改（切换编辑对象前会先确认）', () => {
    const initial = role({ lifecycle: 'resident' });
    const base = roleFormValues(initial);
    expect(isRoleFormDirty(initial, base)).toBe(false);
    expect(isRoleFormDirty(initial, { ...base, lifecycle: 'task' })).toBe(true);
    // 反向：task 角色改回 resident 同样算改动
    const taskRole = role({ lifecycle: 'task' });
    const taskBase = roleFormValues(taskRole);
    expect(isRoleFormDirty(taskRole, taskBase)).toBe(false);
    expect(isRoleFormDirty(taskRole, { ...taskBase, lifecycle: 'resident' })).toBe(true);
  });
});

describe('生命周期选项派生（lifecycleOptions / lifecycleLabel）', () => {
  it('两个选项、顺序固定（常驻在前 = 缺省在前），文案走 roles.lifecycle.<value>', () => {
    expect(ROLE_LIFECYCLES).toEqual(['resident', 'task']);
    expect(lifecycleOptions(tr())).toEqual([
      { value: 'resident', label: '常驻成员' },
      { value: 'task', label: '一次性任务成员' },
    ]);
    expect(lifecycleOptions(tr('en')).map((option) => option.label)).toEqual(['Resident member', 'One-shot task member']);
  });

  it('lifecycleLabel 与选项同源（表单/卡片/成员栏复用同一套 key）', () => {
    expect(lifecycleLabel('resident', tr())).toBe('常驻成员');
    expect(lifecycleLabel('task', tr())).toBe('一次性任务成员');
    expect(lifecycleLabel('task', tr('en'))).toBe('One-shot task member');
  });
});

describe('roleDraftOf：提交草稿（含 lifecycle，字段不漏）', () => {
  it('默认表单值 → 全字段草稿：生命周期缺省 resident、模型三项 trim、sort 用解析后的数字', () => {
    const draft = roleDraftOf({ ...roleFormValues(null), name: 'OneShot', provider: ' deepseek ', model: ' glm-5 ', reasoningEffort: ' high ' }, 7);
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
      lifecycle: 'resident',
      agentPreset: '',
    });
    // 字段集合显式锁死：表单加字段忘了带进提交 payload 时这里先红
    expect(Object.keys(draft).sort()).toEqual(
      ['agentPreset', 'avatar', 'color', 'description', 'enabled', 'lifecycle', 'model', 'name', 'prompt', 'provider', 'reasoningEffort', 'sort'].sort(),
    );
  });

  it('一次性任务成员：草稿带 task（POST/PUT 全量提交时生命周期一并保存）', () => {
    const values = { ...roleFormValues(role({ lifecycle: 'task' })), lifecycle: 'task' as const };
    expect(roleDraftOf(values, 0).lifecycle).toBe('task');
    expect(roleDraftOf({ ...values, lifecycle: 'resident' }, 0).lifecycle).toBe('resident');
  });
});

// ———————————————— ② 渲染：卡片徽标 ————————————————

describe('角色卡「一次性」徽标（M8）', () => {
  it('task 角色卡有「一次性」徽标（data-kind=task），resident 卡片没有', () => {
    const html = renderRoles([role({ id: 'role-r', name: 'Reviewer' }), role({ id: 'role-t', name: 'OneShot', lifecycle: 'task' })]);
    expect(html.match(/data-kind="task"/g)?.length).toBe(1);
    const taskCard = cardSegment(html, 'OneShot');
    expect(taskCard).toContain('data-kind="task"');
    expect(taskCard).toContain('一次性');
    const residentCard = cardSegment(html, 'Reviewer');
    expect(residentCard).not.toContain('data-kind="task"');
    // resident 的启用徽标照旧（生命周期不占用 enabled 徽标槽位）
    expect(residentCard).toContain('data-kind="enabled"');
  });

  it('英文界面：徽标文案走 en 字典（One-shot）', () => {
    const html = renderRoles([role({ name: 'OneShot', lifecycle: 'task' })], tr('en'));
    expect(html).toContain('One-shot');
    expect(html).not.toContain('一次性');
  });
});

// ———————————————— ② 渲染：表单生命周期 radio ————————————————

describe('角色表单生命周期选择（M8）', () => {
  it('radio 组：两个选项 + 可读 label + hint；新建缺省选中常驻成员', () => {
    const html = render(React.createElement(RoleForm, { t: tr(), models: CATALOG, onSubmit: async () => true, onCancel: () => undefined }));
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-label="生命周期"');
    expect(html).toContain('>常驻成员<');
    expect(html).toContain('>一次性任务成员<');
    expect(html).toContain('checked="" value="resident"');
    expect(html).not.toContain('checked="" value="task"');
    // hint 说明语义（生成给用户读的那一行，不是内部词表）
    expect(html).toContain('常驻成员跨任务复用同一子会话');
    expect(html).not.toContain('resident（');
  });

  it('编辑 task 角色：选中一次性任务成员（初值同源，不被重置成 resident）', () => {
    const html = render(
      React.createElement(RoleForm, { t: tr(), models: CATALOG, initial: role({ lifecycle: 'task' }), onSubmit: async () => true, onCancel: () => undefined }),
    );
    expect(html).toContain('checked="" value="task"');
    expect(html).not.toContain('checked="" value="resident"');
  });

  it('英文界面：radio 文案走 en 字典', () => {
    const html = render(
      React.createElement(RoleForm, { t: tr('en'), models: CATALOG, initial: role({ lifecycle: 'task' }), onSubmit: async () => true, onCancel: () => undefined }),
    );
    expect(html).toContain('Lifecycle');
    expect(html).toContain('One-shot task member');
    expect(html).not.toContain('一次性任务成员');
  });
});

// ———————————————— ③ i18n：新增 key 的 zh/en 对齐 ————————————————

describe('M8 客户端新增文案（zh/en 双字典）', () => {
  it('静态 key 两侧都有且非空', () => {
    const keys = [
      'roles.lifecycle',
      'roles.lifecycle.hint',
      'roles.task.badge',
      'members.status.retired',
      'members.task.badge',
      'members.task.badgeHint',
      'chat.artifacts.label',
      'chat.artifact.copyAria',
    ];
    for (const key of keys) {
      expect(TEXTS.zh[key]?.trim(), `zh:${key}`).not.toBe('');
      expect(TEXTS.en[key]?.trim(), `en:${key}`).not.toBe('');
    }
    expect(TEXTS.zh['members.status.retired']).toBe('已退场');
    // 与常驻成员的「已结束」是两个 key（ended 词表共用、文案按生命周期分叉）
    expect(TEXTS.zh['members.status.retired']).not.toBe(TEXTS.zh['members.status.ended']);
  });

  it('动态拼出的 roles.lifecycle.<value> 两侧都有（表单/列表复用同一套 key）', () => {
    for (const lifecycle of ROLE_LIFECYCLES) {
      expect(TEXTS.zh[`roles.lifecycle.${lifecycle}`], lifecycle).toBeTruthy();
      expect(TEXTS.en[`roles.lifecycle.${lifecycle}`], lifecycle).toBeTruthy();
    }
  });
});

describe('RoleForm 提交端到端：onSubmit 收到的 payload 带 lifecycle（M8 字段接线）', () => {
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

  it('编辑一次性任务成员 → 提交 payload.lifecycle = task（初值/state/values/草稿四段接线都在）', async () => {
    const draft = await submitPayload(role({ lifecycle: 'task' }));
    expect(draft.lifecycle).toBe('task');
    // 其余字段同步在（不是只带 lifecycle 的半截 payload）
    expect(draft).toMatchObject({ name: 'Reviewer', provider: 'deepseek', model: 'glm-5', sort: 10, enabled: true });
  });

  it('编辑常驻成员 → 提交 payload.lifecycle = resident（缺省值随提交落到服务端）', async () => {
    // 新建态名称为空会被同步校验拦住（不发请求），故这里用「编辑常驻成员」走同一条提交路径：
    // resident 是缺省值，与新建表单的 useState 初值同源（roleFormValues(null).lifecycle = 'resident'）。
    const draft = await submitPayload(role({ lifecycle: 'resident' }));
    expect(draft.lifecycle).toBe('resident');
    expect(draft.name).toBe('Reviewer');
  });
});

// ———————————————— ④ 样式护栏：新类名都有对应 CSS（改名忘改样式会静默丢样式） ————————————————

describe('M8 样式护栏（styles.tsx）', () => {
  it('生命周期 radio / 卡片徽标 / 成员栏小标 / 产物 chip 的类名都有 CSS 规则', () => {
    const styles = fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'), 'utf8');
    for (const selector of [
      '.ta-radios{',
      '.ta-radio{',
      '.ta-badge[data-kind="task"]{',
      '.ta-memberbar-task-badge{',
      '.ta-artifacts{',
      '.ta-artifact-chip{',
    ]) {
      expect(styles, selector).toContain(selector);
    }
    // 用户气泡是主色底：chip 有一份「底色描边 + 底色文字」的覆写，否则品牌色叠品牌色不可读
    expect(styles).toContain('.ta-bubble-user .ta-artifact-chip{');
  });
});
