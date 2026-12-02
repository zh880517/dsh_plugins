// 角色内置卡通头像（M11，设计 §21 / D40、D41、D42）：头像不是图片文件，而是随 client bundle
// 内联发布的**单色线稿 SVG**——一个角色 = 头像造型 × 颜色 token（`color` 经 data-color 染成主题色族）。
//
// 造型约定（用户要求：**卡通人头/半身像**，不使用动物造型）：
// - viewBox="0 0 24 24"；线稿：`fill="none" stroke="currentColor" strokeWidth=1.7`
//   `strokeLinecap/Linejoin="round"`；眼睛是 `fill="currentColor"` 的小圆点（线稿里唯一的实心块）；
// - 统一基础结构：头部椭圆 + 肩/半身弧 + 两眼 + 小嘴；8 个造型只用**发型/配饰**区分
//   （短直 / 长直 / 丸子头 / 卷发 / 鸭舌帽 / 眼镜 / 络腮胡 / 耳机）；区分特征刻意夸张（选择器里
//   只有约 30px、成员栏 20px、气泡 18px），个别配饰（帽檐/镜框/耳罩/头带/胡子）另加粗到 2.0–2.4；
// - 只有造型独有的发型/配饰 path 参与差异，基础结构在 RoleAvatar 里统一渲染（形状表只存 features）。
//
// 自动头像：存储值空串 = 按**角色名**稳定散列取一个内置头像（同一名字永远同一头像、老角色升级
// 后自动获得头像）；Host 侧只存不选、不回填，散列只在客户端（§21.2 / D41）。
import * as React from 'react';

import { isRoleAvatar, isRoleColor, ROLE_AVATARS, type RoleAvatar as RoleAvatarId } from '../constants.js';
import type { Translate } from './i18n.js';

/** 一条造型线稿：缺省继承 svg 的 1.7；个别配饰显式加粗（小尺寸才看得清） */
type AvatarStroke = string | { d: string; width: number };

/** 单个头像的矢量数据：基础结构之外的「发型/配饰」线稿 path */
interface AvatarArt {
  /** 造型独有的发型/配饰（stroke 线稿；描边、圆头，坐标见文件头约定） */
  features: readonly AvatarStroke[];
  /** 络腮胡要遮住嘴：不渲染基础嘴部弧线 */
  hideMouth?: boolean;
}

/**
 * 基础结构（所有头像共用，避免 8 份重复）：
 * - 头部椭圆（cx 12 / cy 11.2 / rx 5.1 / ry 5.4，约等于 r5；尽量占满圆形色块，24px 下五官才不糊）
 * - 肩部/半身弧（与头底相接，形成半身像）
 * - 小嘴微笑弧（beard 造型隐藏，由胡子遮住）
 */
const HEAD =
  'M 12 5.8 C 9.2 5.8 6.9 8.2 6.9 11.2 C 6.9 14.3 9.2 16.6 12 16.6 C 14.8 16.6 17.1 14.3 17.1 11.2 C 17.1 8.2 14.8 5.8 12 5.8 Z';
const SHOULDERS = 'M 5 21 C 5 18.1 8.1 16.3 12 16.3 C 15.9 16.3 19 18.1 19 21';
const MOUTH = 'M 10.7 13.8 C 11.35 14.4 12.65 14.4 13.3 13.8';
/**
 * 短直发：发际线贴头 + 额前**粗锯齿刘海**（2px 折线，24px 下也能看出「刘海」）+ 两鬓发丝。
 * short / glasses / beard 共用这层短发型（三者再靠配饰区分）。
 */
const SHORT_HAIRLINE = 'M 7.2 10.2 C 7.1 7.2 9.2 5 12 5 C 14.8 5 16.9 7.2 16.8 10.2';
const SHORT_FRINGE: AvatarStroke = {
  d: 'M 7.8 8.2 L 9.3 9.3 L 10.6 8.4 L 11.9 9.3 L 13.2 8.4 L 14.5 9.3 L 16.1 8.2',
  width: 2,
};
const SHORT_SIDEBURNS = ['M 7.2 10.2 C 6.9 11.2 7 12.2 7.4 13', 'M 16.8 10.2 C 17.1 11.2 17 12.2 16.6 13'];

/**
 * 八个头像的造型表（键与 constants.ROLE_AVATARS 一一对应；写成 Record 让新增 id 时编译器提醒）。
 * 全部是卡通人头：发型/配饰之外的头部、肩、眼、嘴由 RoleAvatar 统一画，配饰 path 只画差异部分。
 * 区分特征刻意放大/加粗：选择器选项 30px、成员栏 20px、气泡 18px，小尺寸下必须一眼区分。
 */
const AVATAR_ART: Record<RoleAvatarId, AvatarArt> = {
  // 短发：贴头短发 + 粗锯齿刘海 + 两鬓（轮廓比 long 紧、两侧不垂）
  short: {
    features: [SHORT_HAIRLINE, SHORT_FRINGE, ...SHORT_SIDEBURNS],
  },
  // 长发：更高的发际线 + 两侧宽而长的垂发（外缘到肩下、内层贴脸），小尺寸看轮廓就与 short 分开
  long: {
    features: [
      'M 6.6 10.8 C 6.5 6.4 8.9 3.9 12 3.9 C 15.1 3.9 17.5 6.4 17.4 10.8',
      { d: 'M 6.6 10.2 C 4.9 13.6 4.5 17.8 5.1 21.6', width: 2 },
      { d: 'M 17.4 10.2 C 19.1 13.6 19.5 17.8 18.9 21.6', width: 2 },
      'M 7.5 11.6 C 7 14.2 7.1 16.8 7.8 19.2',
      'M 16.5 11.6 C 17 14.2 16.9 16.8 16.2 19.2',
    ],
  },
  // 丸子头：更大的发髻、刻意偏在一侧 + 发髻底座弧（不对称轮廓比居中更醒目）
  bun: {
    features: [
      {
        d:
          'M 14.2 0.8 C 12.6 0.8 11.4 2 11.4 3.6 C 11.4 5.2 12.6 6.4 14.2 6.4 ' +
          'C 15.8 6.4 17 5.2 17 3.6 C 17 2 15.8 0.8 14.2 0.8 Z',
        width: 2,
      },
      'M 9.2 6 C 10.8 5 12.8 4.8 14.2 5.3',
      'M 7.3 10 C 7.4 7 9.5 5.1 12 5.1 C 14.5 5.1 16.6 7 16.7 10',
    ],
  },
  // 卷发：顶部 3 个大的连续卷曲圆弧（明显高出/宽出头部轮廓，小尺寸看「蓬」的轮廓）
  curly: {
    features: [
      {
        d:
          'M 5.4 10 C 4 7.8 5.6 5.1 7.8 5.6 C 7.3 3 9.8 1.6 11.7 3.2 ' +
          'C 12 1.4 13.2 1.4 13.5 3.2 C 15.4 1.6 17.9 3 17.4 5.6 ' +
          'C 19.6 5.1 21.2 7.8 19.8 10',
        width: 1.9,
      },
    ],
  },
  // 鸭舌帽：更高的帽顶 + 更长更粗的帽檐（檐比头宽一截，24px 下一眼是「帽子」）
  cap: {
    features: [
      'M 6.6 9.6 C 6.6 5.2 8.8 2.8 12 2.8 C 15.2 2.8 17.4 5.2 17.4 9.6',
      { d: 'M 4.6 9.9 C 8 8.5 16 8.5 19.4 9.9', width: 2.8 },
    ],
  },
  // 眼镜：短直发 + 两片大而粗的圆框 + 明显鼻梁线 + 太阳穴镜腿
  glasses: {
    features: [
      SHORT_HAIRLINE,
      {
        d:
          'M 11.9 10.8 C 11.9 9.42 10.78 8.3 9.4 8.3 C 8.02 8.3 6.9 9.42 6.9 10.8 ' +
          'C 6.9 12.18 8.02 13.3 9.4 13.3 C 10.78 13.3 11.9 12.18 11.9 10.8 Z',
        width: 2.4,
      },
      {
        d:
          'M 17.1 10.8 C 17.1 9.42 15.98 8.3 14.6 8.3 C 13.22 8.3 12.1 9.42 12.1 10.8 ' +
          'C 12.1 12.18 13.22 13.3 14.6 13.3 C 15.98 13.3 17.1 12.18 17.1 10.8 Z',
        width: 2.4,
      },
      { d: 'M 11.9 10.8 L 12.1 10.8', width: 2.4 },
      { d: 'M 6.9 10.8 L 5.8 10.2', width: 2.4 },
      { d: 'M 17.1 10.8 L 18.2 10.2', width: 2.4 },
    ],
  },
  // 络腮胡：短直发 + 盖住下半脸两侧的宽络腮胡（加粗外缘 + 两条颊内线）+ 加粗小胡子；不画嘴
  beard: {
    hideMouth: true,
    features: [
      SHORT_HAIRLINE,
      { d: 'M 6 11.3 C 6 15.8 8.5 18.3 12 18.3 C 15.5 18.3 18 15.8 18 11.3', width: 2.2 },
      'M 7.3 12.2 C 8.1 14.7 9.8 16.1 12 16.3',
      'M 16.7 12.2 C 15.9 14.7 14.2 16.1 12 16.3',
      { d: 'M 9.4 13 C 10.4 12.2 11.5 12.4 12 13.2 C 12.5 12.4 13.6 12.2 14.6 13', width: 2.4 },
    ],
  },
  // 耳机：更粗的头带 + 更大的两侧耳罩（明显超出头部轮廓）+ 更长的麦克风支臂
  headset: {
    features: [
      { d: 'M 5.8 10.4 C 5.8 5.4 8.7 3.2 12 3.2 C 15.3 3.2 18.2 5.4 18.2 10.4', width: 2.6 },
      {
        d: 'M 7.6 8.8 C 5 8.8 3.8 10.3 3.8 12 L 3.8 13.4 C 3.8 15.1 5 16.4 7.6 16.4',
        width: 2.6,
      },
      {
        d: 'M 16.4 8.8 C 19 8.8 20.2 10.3 20.2 12 L 20.2 13.4 C 20.2 15.1 19 16.4 16.4 16.4',
        width: 2.6,
      },
      { d: 'M 19.4 16.2 C 18.2 18.2 16 19 13.6 18.6', width: 2.2 },
    ],
  },
};

/** 头像像素尺寸边界（凭 16px 以下五官糊成一团、48px 以上头像比行高还大，两端都收口） */
export const AVATAR_SIZE_MIN = 16;
export const AVATAR_SIZE_MAX = 48;
/** 缺省尺寸（成员栏/列表/卡片附近的常规档位；表单预览等大图由调用方显式给） */
export const AVATAR_SIZE_DEFAULT = 24;

/** 名字为空时自动头像的固定落点（新建角色还没起名时不要每次散列到随机头像） */
const EMPTY_NAME_AVATAR: RoleAvatarId = 'short';

function clampAvatarSize(size: number): number {
  if (!Number.isFinite(size)) return AVATAR_SIZE_DEFAULT;
  return Math.min(AVATAR_SIZE_MAX, Math.max(AVATAR_SIZE_MIN, Math.round(size)));
}

/**
 * 存储值 + 角色名 → 实际要画的头像 id（纯逻辑，测试直测）：
 * - 合法 allowlist id：原样使用（角色显式选过）；
 * - 其余（空串 =「自动」、旧服务端未知值——含 v1.5.0 定稿前残留的旧 id、畸形数据）：按角色名稳定
 *   散列取一个内置头像——同一 name 永远同一结果（FNV-1a，UTF-16 code unit 逐个混入），因此老角色
 *   升级后自动有头像、不需要 Host 回填；name 为空串时固定用 short（新建角色未命名阶段不闪变）。
 */
export function resolveAvatar(avatar: string, name: string): RoleAvatarId {
  if (isRoleAvatar(avatar)) return avatar;
  const nameText = typeof name === 'string' ? name : '';
  if (nameText === '') return EMPTY_NAME_AVATAR;
  // FNV-1a（32 位）：字符码逐位异或再乘质数，进程无关、跨轮询/重渲染恒定。
  let hash = 0x811c9dc5;
  for (let index = 0; index < nameText.length; index += 1) {
    hash ^= nameText.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  const slot = (hash >>> 0) % ROLE_AVATARS.length;
  return ROLE_AVATARS[slot]!;
}

/**
 * 角色头像（只展示，不交互）：外层 span 承载尺寸与染色（`data-color` → styles.tsx 的色族变量 +
 * color-mix 底色圆），内部单色**线稿** SVG 用 `stroke: currentColor` 取到那支颜色。
 * @param props.avatar 存储值（'' = 自动，按 name 散列；非法值同样退回自动）
 * @param props.name 角色名（自动散列 + 缺省 title 用）
 * @param props.color 颜色 token（ROLE_COLORS 之一；未知/空串退中性色）
 * @param props.size 像素尺寸（缺省 24，收口在 16–48）
 * @param props.className 追加类名（气泡作者行等局部布局用）
 * @param props.title 悬停可访问名；旁边已有名字时传 '' 省略（避免重复念一遍）
 */
export function RoleAvatar(props: {
  avatar: string;
  name: string;
  color: string;
  size?: number;
  className?: string;
  title?: string;
}): React.ReactElement {
  const size = clampAvatarSize(props.size ?? AVATAR_SIZE_DEFAULT);
  const id = resolveAvatar(props.avatar, props.name);
  const art = AVATAR_ART[id];
  const color = isRoleColor(props.color) ? props.color : '';
  const className = props.className === undefined || props.className === '' ? 'ta-avatar' : `ta-avatar ${props.className}`;
  const title = props.title ?? props.name;
  return (
    <span
      className={className}
      data-avatar={id}
      data-color={color}
      style={{ width: size, height: size }}
      title={title === '' ? undefined : title}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d={HEAD} />
        <path d={SHOULDERS} />
        {/* 眼睛是线稿里唯一实心块：小圆点（不描边，避免 24px 下糊成黑块） */}
        <circle cx="9.9" cy="10.8" r="0.62" fill="currentColor" stroke="none" />
        <circle cx="14.1" cy="10.8" r="0.62" fill="currentColor" stroke="none" />
        {art.hideMouth !== true && <path d={MOUTH} />}
        {art.features.map((feature, index) => {
          const stroke = typeof feature === 'string' ? { d: feature } : feature;
          return (
            <path key={index} d={stroke.d} strokeWidth={'width' in stroke ? stroke.width : undefined} />
          );
        })}
      </svg>
    </span>
  );
}

/**
 * 角色表单里的头像选择器（M11，只做受控展示；无 hook → 静态渲染/元素树直调都能测）：
 * - 网格首位是第 9 个选项「自动」（存储值 `''` = 按角色名散列），其后才是 8 个内置头像；
 *   语义与颜色色板同口径：`role="radiogroup"` + 原生 radio（方向键切换、`:has(input:focus-visible)` 焦点环）；
 * - 选中态：`data-selected` 由受控值直接判定（自动态只选中「自动」那一项，不再把散列结果冒充显式选择）；
 * - 40px 染色预览 + 名字；自动态再加一行「按名字自动：<头像名>」，让用户知道当前画的是哪个。
 * @param props.avatar 受控值（`''` = 自动；由调用方 state 持有，提交走 roleDraftOf）
 * @param props.onChange 选中某一项 → 新的存储值（自动项传 `''`）
 */
export function RoleAvatarPicker(props: {
  t: Translate;
  avatar: string;
  name: string;
  color: string;
  disabled?: boolean;
  onChange: (avatar: string) => void;
}): React.ReactElement {
  const { t, avatar, name, color } = props;
  const disabled = props.disabled === true;
  const autoId = resolveAvatar('', name);
  const autoName = t(`roles.avatar.${autoId}`);
  const autoNote = t('roles.avatar.autoHint', { name: autoName });
  return (
    <div className="ta-field ta-field-wide">
      <span className="ta-field-label">{t('roles.avatar')}</span>
      <div className="ta-avatar-grid" role="radiogroup" aria-label={t('roles.avatar')}>
        {/* 第 9 个选项：「自动」——选过一次显式头像后仍能回到按名字散列（存储值回空串） */}
        <label className="ta-avatar-option ta-avatar-option-auto" data-selected={avatar === '' ? 'true' : 'false'} title={autoNote}>
          <input
            type="radio"
            name="ta-role-avatar"
            value=""
            checked={avatar === ''}
            onChange={() => props.onChange('')}
            disabled={disabled}
            aria-label={t('roles.avatar.auto')}
          />
          <RoleAvatar avatar="" name={name} color={color} size={30} title="" />
          <span className="ta-avatar-option-label">{t('roles.avatar.auto')}</span>
        </label>
        {ROLE_AVATARS.map((id) => {
          const label = t(`roles.avatar.${id}`);
          const selected = avatar === id;
          return (
            <label key={id} className="ta-avatar-option" data-selected={selected ? 'true' : 'false'} title={label}>
              <input
                type="radio"
                name="ta-role-avatar"
                value={id}
                checked={selected}
                onChange={() => props.onChange(id)}
                disabled={disabled}
                aria-label={label}
              />
              <RoleAvatar avatar={id} name={name} color={color} size={30} title="" />
            </label>
          );
        })}
      </div>
      <div className="ta-avatar-preview">
        <RoleAvatar avatar={avatar} name={name} color={color} size={40} title={t('roles.avatar.preview')} />
        <span className="ta-avatar-preview-name">
          {name.trim() === '' ? t('roles.avatar.previewEmpty') : name}
        </span>
      </div>
      {avatar === '' && <p className="ta-avatar-auto-note">{autoNote}</p>}
      <span className="ta-field-hint">{t('roles.avatar.hint')}</span>
    </div>
  );
}
