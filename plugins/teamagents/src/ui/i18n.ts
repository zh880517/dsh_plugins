// 插件运行时文案：命名空间 `teamagents`，中文 + 英文（zh-CN / zh-Hans 别名同字典，
// 照 aiworkflow/kinemesh 形态）。语言切换后槽位内立即生效。
//
// - Host / 服务端返回的三段式错误文本（中文）原样展示，不做二次翻译（stock-push 同款约定，
//   避免英文界面下出现「服务端中文 + 插件英文」混排）；
// - 缺键时退回中文而不是把 key 甩给用户；
// - `{name}` 形式的占位符由本模块 interpolate 兜底（宿主 t 已插值时是 no-op）。
//
// 镜像文件 locale/zh.json / locale/en.json 只带 meta 段（插件卡片展示文案，aiworkflow/kinemesh 形态）。

/** 插件在 Client locale 服务里的命名空间。 */
export const NS = 'teamagents';

/** 翻译函数：支持 `{name}` 占位符。 */
export interface Translate {
  (key: string, params?: Record<string, string | number>): string;
}

const ZH: Record<string, string> = {
  // —— 导航与页面壳 ——
  'panel.label': 'TeamAgents',
  'page.title': 'TeamAgents · 角色与分组',
  'page.subtitle':
    '角色是预定义的 Agent 人格；任务组是预编好的阵容（普通组手选角色，流程组用流程图编排每一步）。新建会话时选一个任务组即组建群聊。这里只做配置，不影响已开启的房间。',
  'page.refresh': '刷新',
  'page.newSession': '新建配置会话',
  'page.newSessionHint': '在创造模式新建会话，并预填「取说明书 + 当前配置快照」的提示词',
  'page.newSessionCopied': '已复制配置提示词：请在创造模式的会话里粘贴',
  'page.newSessionCopyFailed': '当前 DSH 不支持直接新建会话，复制也失败：请手动新建创造模式会话',
  'page.refreshing': '刷新中…',
  'page.loading': '读取中…',
  'page.retry': '重试',
  'page.statLine': '角色 {roles} · 分组 {teams}',
  'page.unavailable.title': 'TeamAgents 数据库暂不可用',
  'page.unavailable.hint': '稍后重试；若持续失败，检查数据目录权限或升级 TeamAgents 插件后重启 DSH。',
  'page.unavailable.reason': '诊断：{reason}',
  'nav.roles': '角色',
  'nav.groups': '分组',

  // —— 错误兜底（服务端三段式之外的失败形状）——
  'error.network': '连不上 TeamAgents 路由，请确认 DSH 正在运行。',
  'error.unrecognized': '返回体无法识别（HTTP {status}），请稍后重试。',
  'error.unknown': '操作失败，原因未知。',

  // —— 角色视图 ——
  'roles.new': '新建角色',
  'roles.edit': '编辑角色',
  // M15（§25.3 / D69、D70）：复制 = 打开**新建**表单并按源角色预填（保存才创建，取消零副作用）
  'roles.copy': '复制',
  'roles.copy.title': '复制角色',
  'roles.copy.source': '根据角色「{name}」复制；保存后才创建新角色，取消无副作用。',
  'roles.delete': '删除',
  'roles.empty.title': '还没有角色',
  'roles.empty.hint': '空库起步，没有预置数据。创建第一个角色：填写身份描述与职责提示词，保存后就能在任务组里编排它。',
  'roles.badge.enabled': '启用',
  'roles.badge.disabled': '已停用',
  // M11（§21 / D40、D42）：内置卡通人头像——角色 = 头像造型 × 颜色 token（空串 = 自动散列）
  'roles.avatar': '头像',
  'roles.avatar.hint': '用角色颜色染色的卡通人头像；不指定时按角色名自动分配（同名恒定）。',
  'roles.avatar.preview': '染色预览',
  'roles.avatar.previewEmpty': '未命名',
  'roles.avatar.auto': '自动',
  'roles.avatar.autoHint': '按名字自动：{name}',
  'roles.avatar.short': '短发',
  'roles.avatar.long': '长发',
  'roles.avatar.bun': '丸子头',
  'roles.avatar.curly': '卷发',
  'roles.avatar.cap': '鸭舌帽',
  'roles.avatar.glasses': '眼镜',
  'roles.avatar.beard': '胡子',
  'roles.avatar.headset': '耳机',
  // M9（§20.3 / D35）：「Agent 组合」= preset 引用（承载角色专属技能与工具集）；空 = 继承 Lead
  'roles.preset.inherit': '继承 Lead 的组合',
  'roles.preset.inheritHint': '不指定 Agent 组合：成员沿用 Lead 的 persona、工具与技能组合。',
  'roles.preset.broken': '（不可用）',
  'roles.preset.unknown': '{id}（未找到）',
  'roles.preset.unknownHint': '该 Agent 组合不在当前列表中（可能已被移除）；保存会保留原绑定，可改选其它组合或改为继承 Lead。',
  'roles.preset.unavailable': 'Agent preset 服务不可用：下拉只保留「继承 Lead 的组合」与当前绑定项，其余字段照常可编辑。',
  'roles.preset.unavailableReason': 'Agent preset 服务不可用：下拉只保留「继承 Lead 的组合」与当前绑定项，其余字段照常可编辑。诊断：{reason}',
  'roles.preset.badge': '组合：{name}',
  'roles.model.followLead': '模型：跟随 Lead',
  'roles.model.line': '模型：{line}',
  'roles.sort': '排序 {sort}',
  'roles.delete.title': '删除角色「{name}」？',
  'roles.delete.body': '删除仅影响此后开启的会话；已开启的房间继续使用启用时的快照。该角色会同时被移出仍引用它的任务组。',
  'roles.delete.cancel': '取消',
  'roles.delete.confirm': '删除',
  'roles.deleted': '已删除「{name}」',
  'roles.deleted.removed': '已删除「{name}」，并被移出 {count} 个任务组',
  // —— 分组视图：普通任务组 / 流程任务组两区块（M28-4）——
  // 两区块没有类型切换控件，各自「新建」；卡片操作 plain → 编辑/复制/删除、flow → 编辑流程图/复制/删除。
  'groups.plain.title': '普通任务组',
  'groups.plain.hint': '表单配置角色与团队约定，由 Lead 自行编排',
  'groups.plain.new': '＋ 新建普通任务组',
  'groups.plain.empty': '还没有普通任务组。新建一个，配置角色与团队约定即可开房。',
  'groups.plain.edit': '编辑',
  'groups.plain.form.new': '新建普通任务组',
  'groups.plain.form.edit': '编辑普通任务组',
  'groups.flow.title': '流程任务组',
  'groups.flow.hint': '用流程图编排每一步的角色与分支，运行时按图强制推进',
  'groups.flow.new': '＋ 新建流程任务组',
  'groups.flow.empty': '还没有流程任务组。新建一个，用流程图编排每一步的角色与分支。',
  'groups.flow.meta': '{nodes} 节点 · {edges} 分支',
  'groups.flow.members': '成员由节点推导：{names}',
  // 坏图的 flow 组（storedKind=flow + graphError）：徽标位显示异常，不能静默当普通组
  'groups.flow.broken': '流程图损坏',
  'groups.usedBy': '被 {count} 个房间使用（快照运行）',
  'groups.copy': '复制',
  'groups.copy.title': '复制分组',
  'groups.copy.source': '根据任务组「{name}」复制；保存后才创建新任务组，取消无副作用。',
  // flow 组复制走 Host duplicate（立即创建、图深拷贝）——成功提示 + 坏图禁用原因
  'groups.copied': '已复制「{name}」',
  'groups.copy.brokenHint': '流程图损坏，复制不出可用的流程组；先在编辑器里修好流程图再复制。',
  'groups.delete': '删除',
  'groups.delete.title': '删除任务组「{name}」？',
  'groups.delete.body': '删除仅影响此后开启的会话；已开启的房间继续使用启用时的快照。',
  // flow 组被房间使用时的删除文案追加句（快照语义：删分组不影响已开启房间）
  'groups.delete.usedBy': '（有 {count} 个房间正在使用它的快照）',
  'groups.delete.cancel': '取消',
  'groups.delete.confirm': '删除',
  'groups.deleted': '已删除「{name}」',
  'groups.loading': '读取分组…',
  // 分组卡片与 hero 选择浮层共用的名册计数 / 徽标文案（v1.14 起仍由这两处消费，故保留 teams.* 前缀）
  'teams.members': '{count} 名成员',
  'teams.members.disabled': '{count} 名已停用（开启时跳过）',
  'teams.noMembers': '未选成员',
  // M16（§26.4）：分组卡片上的「含团队约定」徽标（空约定不占位）
  'teams.prompt.present': '含团队约定',
  'teams.prompt.presentHint': '开房时固化进房间：Lead 与每位成员都会看到；之后改分组不影响已开启房间。',

  // —— 流程编辑器（M28-4 只交付外壳；画布/节点/边/校验在 M28-5）——
  'flow.editGraph': '编辑流程图',
  'flow.members.derived': '成员由节点角色自动生成，无需单独配置',
  'flow.editor.back': '← 返回',
  'flow.editor.name': '分组名称',
  'flow.editor.namePlaceholder': '未命名流程任务组',
  'flow.editor.ready': '就绪',
  'flow.editor.save': '保存',
  'flow.editor.loading': '读取流程图…',
  'flow.editor.graphBrokenHint': '用一份合法的流程图重新保存即可修复（模式创建后不可更改，不能改成普通任务组）。',
  // —— 流程编辑器：工具条 / 画布 / 节点库 / 属性面板 / 校验（M28-5，§8 / §10）——
  'flow.editor.tag': '流程图',
  'flow.editor.undo': '撤销',
  'flow.editor.redo': '重做',
  'flow.editor.validate': '校验',
  'flow.editor.autoLayout': '自动布局',
  'flow.editor.saved': '已保存',
  'flow.editor.validating': '校验中…',
  'flow.editor.saving': '保存中…',
  'flow.editor.saveBlocked': '校验未通过 · 保存已阻止',
  'flow.editor.savedToast': '流程已保存（{nodes} 节点 · {edges} 分支，成员：{members}）',
  'flow.editor.saveFailed': '保存失败',
  'flow.editor.saveFailedHint': '画布内容没有改动；按提示修好后再试一次。',
  'flow.editor.nameMissing': '请填写分组名称',
  'flow.editor.meta': '{nodes} 节点 · {edges} 分支',
  'flow.editor.nodeDisabled': '流程过大，不能再加节点（节点 ≤40、边 ≤80）',
  'flow.editor.empty': '画布还是空的：从左侧节点库添加「开始」与后续节点，拖右侧圆点连线。',
  'flow.editor.zoomIn': '放大',
  'flow.editor.zoomOut': '缩小',
  'flow.editor.zoom': '缩放',
  'flow.editor.zoomReset': '重置缩放（100%）',
  'flow.editor.library': '节点库',
  'flow.library.start': '开始',
  'flow.library.agent': 'Agent 节点',
  'flow.library.decision': '判断节点',
  'flow.library.end': '结束',
  'flow.library.startExists': '已有开始节点',
  'flow.library.existing': '已存在',
  'flow.library.rules': '图规则：开始只有出口且恰 1 条，结束只有入口；其它节点入、出口都要有（多出口只在判断节点上：Agent 节点恰 1 条默认出口）；每个节点恰有 1 条默认出口（虚线）',
  'flow.library.hint': '点击在画布中心添加；也可拖入画布，或双击空白处选择类型。',
  'flow.library.tag.agent': '角色',
  'flow.library.tag.decision': 'Lead 选',
  'flow.library.connHint': '连线完成后自动命名 pass / fail / branch-N；节点的第一条出边自动成为默认出口。',
  'flow.library.multiHint': '入边可多条（多个节点汇入同一步）；一条分支只连一个目标。',
  'flow.node.title': '标题',
  'flow.node.panelTitle': '节点',
  'flow.node.type': '类型',
  'flow.node.prompt': '提示词',
  'flow.node.roles': '角色',
  'flow.node.outlets': '出口',
  'flow.node.inlets': '入口',
  'flow.node.danger': '危险区',
  'flow.node.promptPlaceholder': '这一步要做什么、产出什么、判据是什么（进入节点时注入）',
  'flow.node.promptHint': '必填：进入节点时注入本节点角色与 Lead（status 回执）',
  'flow.node.promptRequired': '提示词必填：不写保存会被拦',
  'flow.node.promptCount': '{count} / {max} 字符',
  'flow.node.titleRequired': '标题不能为空',
  'flow.node.keepSession': '保留会话',
  'flow.node.keepSessionHint': '开＝离开本节点后复用该角色会话；关＝离开即重置（默认关）',
  'flow.node.parallelHint': '并行派发；全部结算后本节点才完成',
  'flow.node.noRoles': '该节点还没有角色；至少添加 1 个',
  'flow.node.noRolesHint': '点「＋ 添加角色」从角色库选一个启用的角色。',
  'flow.node.decisionHint': '判断节点不派发角色，进入后由 Lead 选择走哪条分支',
  'flow.node.addRole': '＋ 添加角色',
  'flow.node.addRoleEmpty': '没有可添加的启用角色',
  'flow.node.addOutlet': '＋ 添加出口',
  'flow.port.outletTitle': '{key} → {target}',
  'flow.menu.label': '节点与画布操作',
  'flow.menu.delete': '删除',
  'flow.menu.copy': '复制',
  'flow.menu.paste': '粘贴',
  'flow.menu.add': '添加节点',
  'flow.menu.copied': '已复制 {count} 个节点',
  'flow.menu.pasted': '已粘贴 {count} 个节点',
  'flow.menu.pasteEmpty': '剪贴板是空的：先「复制」一个节点',
  'flow.node.addOutletHint': '与画布拖拽等价；连好后在「边属性」里改分支键与显示文案。',
  'flow.node.addOutletEmpty': '没有可连的目标',
  'flow.node.noOutlets': '该节点还没有出口；至少加一条并设为默认出口',
  'flow.node.noInlets': '该节点还没有入口；从上游连一条边进来',
  'flow.node.removeRole': '移除',
  'flow.node.changeType': '改类型',
  'flow.node.typeChangeConfirm': '改类型会清空角色与不兼容的连线（{count} 条）',
  'flow.node.delete': '删除节点',
  'flow.node.deleteConfirm': '删除节点「{title}」？与它相连的 {count} 条连线一并删除',
  'flow.node.selectedMulti': '已选 {count} 个节点',
  'flow.node.deleteMulti': '删除所选节点',
  'flow.node.multiHint': '多选只支持整组拖动与删除；角色请在单个节点的属性里改。',
  'flow.node.startReadonly': '开始节点只读：恰好 1 条出口（要分叉请加判断节点）',
  'flow.node.singleOutletHint': 'Agent 节点只走 1 条默认出口；要按条件分叉，请在它后面加一个判断节点。',
  'flow.node.endReadonly': '结束节点只读：只能有入口',
  'flow.node.type.agent': 'Agent 节点',
  'flow.node.type.decision': '判断节点',
  'flow.node.type.start': '开始',
  'flow.node.type.end': '结束',
  'flow.group.title': '组信息',
  'flow.inspector.label': '流程属性面板',
  'flow.group.name': '名称',
  'flow.group.description': '身份描述',
  'flow.group.members': '成员（由节点角色自动生成）',
  'flow.group.membersEmpty': '还没有成员：给 Agent 节点添加角色后自动生成。',
  'flow.group.hint': '成员由节点角色自动生成，无需单独配置',
  'flow.edge.connection': '连接',
  'flow.edge.panelTitle': '边',
  'flow.edge.branchKey': '分支键',
  'flow.edge.branchKeyHint': "分支键是 Lead 调 decide 时传的值：teamagents_flow_run({action:'decide', branch:'{key}'})",
  'flow.edge.label': '显示文案',
  'flow.edge.labelHint': '只影响画布与状态条展示，不参与匹配',
  'flow.edge.labelPlaceholder': '如：未通过',
  'flow.edge.description': '分支说明',
  'flow.edge.descriptionPlaceholder': '什么情况走这条（如：测试通过且无 Critical）',
  'flow.edge.descriptionRequired': '写一句分支说明，Lead 才能判断',
  'flow.edge.descriptionTooLong': '分支说明超长（{count} / {max} 字符）',
  'flow.edge.descriptionHint': '必填（多出口节点的非默认边）：Lead 读这段说明 + 成员产出后选择。',
  'flow.edge.default': '默认出口',
  'flow.edge.defaultBadge': '默认',
  'flow.edge.defaultFixed': '默认出口的分支键固定为 default，不能改',
  'flow.edge.defaultOwned': '本节点已有默认出口：{label} → {target}（虚线）',
  'flow.edge.defaultNone': '本节点当前没有默认出口，保存前必须选一条。',
  'flow.edge.defaultToast': '已把「{label}」设为默认出口',
  'flow.edge.branchKeyConflict': '分支键「{key}」在本节点内已存在，改成 fail / rework 等唯一键',
  'flow.edge.branchKeyEmpty': '分支键不能为空',
  'flow.edge.branchKeyFormat': '分支键只能用字母、数字、下划线或短横线（1–24 字符）',
  'flow.edge.uniqueHint': '同源唯一：同一节点内的分支键不可重复',
  'flow.edge.missingEdge': '连线不存在（可能已被删除），请刷新后重试',
  'flow.edge.reconnect': '重新连接',
  'flow.edge.delete': '删除边',
  'flow.connect.armed': '正在连线 · Esc 取消',
  'flow.connect.reconnecting': '正在重新连接 · Esc 取消',
  'flow.connect.dropOk': '可连接 · 松开完成',
  'flow.connect.dropBad': '不可连接：{reason}',
  'flow.connect.selfLoop': '节点不能连到自己',
  'flow.connect.endSource': '结束节点不能有出口',
  'flow.connect.startTarget': '开始节点不能有入口',
  'flow.connect.startOutlet': '开始节点只能有 1 条出口；要分叉请加判断节点',
  'flow.connect.agentOutlet': 'Agent 节点只能有 1 条出口；要分叉请加判断节点',
  'flow.connect.tooLarge': '流程过大（节点 ≤40、边 ≤80）',
  'flow.connect.missingNode': '节点不存在（可能已被删除），请刷新后重试',
  'flow.connect.help': '连线方式：① 从节点右边缘的出口端口按下，拖到目标节点松开（每条分支一枚端口；只有判断节点末尾有虚线端口 = 新增出口）；② 选中判断节点 → 右侧「出口」→＋ 添加出口（键盘可达）',
  'flow.connect.legend': '拖右侧圆点连线 · 空格拖拽平移 · 滚轮缩放',
  'flow.canvas.label': '流程画布，{nodes} 个节点，{edges} 条连线',
  'flow.canvas.nodeLabel': '{title}，{type}，{count} 个角色',
  'flow.node.agentMeta': '{count} 个角色 · {names}',
  'flow.node.decisionMeta': 'Lead 选择分支',
  'flow.node.noRoleMeta': '未添加角色',
  'flow.canvas.edgeInvalid.duplicate': '重复',
  'flow.canvas.edgeInvalid.defaultMissing': '未设默认',
  'flow.canvas.legend.branch': '分支',
  'flow.canvas.legend.default': '默认出口',
  'flow.canvas.legend.invalid': '校验问题',
  'flow.canvas.invalid': '有校验问题',
  'flow.validate.ok': '校验通过（{nodes} 节点 · {edges} 分支）',
  'flow.validate.title': '流程还有 {count} 处不合法',
  'flow.validate.more': '还有 {count} 条',
  'flow.validate.hint': '画布上已把问题节点/边标红；点条目可定位',

  // —— M28-6 房间顶部节点执行状态条（§9 / §10）——
  'flow.status.label': '流程状态',
  'flow.status.flowTag': '流程',
  'flow.status.step': '第 {index}/{total} 步 · {title}',
  'flow.status.idle': '未开始',
  'flow.status.notStarted': '尚未开始',
  'flow.status.waitingDispatch': '等待派发',
  'flow.status.running': '执行中 {time}',
  'flow.status.waitingBranch': '等待分支',
  'flow.status.done': '已完成',
  'flow.status.retrying': '重试中 ({count}/∞)',
  'flow.status.paused': '已暂停',
  'flow.status.ended': '已结束 · 经过 {count} 个节点',
  'flow.status.endedStopped': '已结束（手动停止）',
  'flow.status.endedShort': '已结束',
  'flow.status.endedFolded': '流程已结束（点击展开）',
  'flow.status.unavailable': '流程不可用：{reason}；本房间按普通任务组继续',
  'flow.status.endFlow': '结束流程',
  'flow.status.endConfirm.title': '结束流程？',
  'flow.status.endConfirm.body': '在跑的流程角色会被中断并重置，已完成的节点不受影响。',
  'flow.status.endConfirm.confirm': '结束',
  'flow.status.endConfirm.cancel': '取消',
  'flow.status.branchHint': '由 Lead 用 teamagents_flow_run decide 选择',
  'flow.status.trackTitle': '第 {index} 步 · {title} · {status}',
  'flow.status.trackLoop': '回边重试',
  'flow.status.trackPending': '未到',
  'flow.status.expand': '展开',
  'flow.status.expandDetails': '展开详情',
  'flow.status.noGate': '无闸门',
  'flow.role.keepSession': '保留',
  'flow.role.resetSession': '重置',
  // 状态条角色 chip 的成员状态词：紧凑语域（§9.2 waiting_dispatch 的「未启动」、§15-06 稿的
  // 「运行中 / 未启动」）。成员栏徽标仍用 members.status.*（更长，含「已重置（还未激活）」），
  // 两处语域不同是有意的：chip 在 230px 外的顶栏里，放不下完整徽标文案。
  'flow.role.status.notStarted': '未启动',
  'flow.role.status.reset': '已重置',
  'flow.role.status.running': '运行中',
  'flow.role.status.idle': '空闲',
  'flow.role.status.ended': '已结束',
  'flow.role.status.error': '出错',

  // —— hero 分组选择（M2-3：conversation.hero.options）——
  'hero.option.label': '角色群组',
  'hero.probing': '读取房间状态…',
  'hero.probeRetry': '重试读取房间状态',
  'hero.chip.enabled': '已启用：{name}',
  'hero.chip.manual': '已启用：手选 {count} 名角色',
  'hero.chip.reselect': '改选',
  'hero.chip.disable': '关闭群聊',
  'hero.picker.title': '选择角色群组',
  'hero.picker.subtitle': '选一个任务组，把这个会话升级成角色群聊；也可以手动挑选角色。',
  'hero.picker.empty.title': '还没有任务组',
  'hero.picker.empty.hint': '任务组在 TeamAgents 配置页创建：把常用角色编成阵容，新建会话时一键开启群聊。',
  'hero.picker.manual': '手动选角色',
  'hero.picker.noRolesTitle': '还没有可选角色',
  'hero.picker.noRoles': '还没有可选角色：先在 TeamAgents 配置页的「角色」视图里创建。',
  'hero.picker.noEnabledRoles': '角色都处于停用状态：先在 TeamAgents 配置页的「角色」视图里启用至少一个，再手选。',
  'hero.picker.back': '返回分组列表',
  'hero.picker.submit': '开启群聊',
  // M5-2 P2：关闭群聊会删房间与群聊记录——动作前确认
  // M7-2：动作名不再叫「取消」（此前与对话框取消键同字，红色确认键读起来像放弃对话框），
  // 统一「关闭群聊」；确认按钮用独立键，不复用动作键。
  'hero.cancel.title': '关闭本会话的群聊？',
  'hero.cancel.body': '关闭后会删除该会话的房间与群聊记录。仅首条用户消息发出前可关闭；之后名册锁定。',
  'hero.cancel.confirm': '关闭群聊',

  // —— 群聊页签（M2-3：conversation.view 条件注册）——
  'chat.tab.label': '群聊',
  'chat.loading': '读取群消息…',
  'chat.empty.title': '群里还没有对话',
  'chat.empty.hint': '在下方输入框发第一条消息；用户与 Lead 的消息都会出现在这里。',
  // M5 P1-4：不在底部时新消息不抢滚动，浮出的回到底部入口
  'chat.newMessages': '有新消息 ↓',
  // M18：长消息默认折叠，气泡内切换
  'chat.expand': '展开全文',
  'chat.collapse': '收起',
  // M5 P1-3：meta.mentions 的归一 token（Host 内部值 lead/all）→ 展示文案
  'chat.meta.lead': 'Lead',
  'chat.meta.all': '所有人',
  // M5 P1-11：文件路径 token 点击复制
  'chat.path.copy': '复制路径',
  'chat.path.copyAria': '复制路径：{path}',
  'chat.path.copied': '已复制路径',
  'chat.path.copyFailed': '复制失败，请手动选中路径',
  // M8（§19.3 / D34）：消息产物 chip——文案是路径末段文件名，完整路径在 title/aria-label
  'chat.artifacts.label': '产物文件',
  'chat.artifact.copyAria': '复制产物路径：{path}',

  // —— 成员栏（M3-2：群聊页签右侧，可折叠）——
  'members.title': '成员',
  'members.count.title': '共 {count} 名成员（不含 Lead）',
  'members.collapse': '收起成员栏',
  'members.expand': '展开成员栏',
  // M5-2 P2：折叠后仍能看出有人在跑（有 running 时才显示；窄条只画圆点+数字，全文在 title/aria-label）
  'members.running.count': '{count} 名成员工作中',
  'members.status.not_started': '未激活',
  'members.status.reset': '已重置（还未激活）',
  'members.status.idle': '空闲中',
  'members.status.running': '工作中',
  'members.status.ended': '已结束',
  'members.status.error': '出错',
  'members.model.follow': '跟随 Lead',
  'members.row.insertHint': '点击插入 @{name} 到输入框',
  'members.stop': '停止',
  'members.stopping': '停止中…',
  'members.stop.title': '停止 {name}',
  'members.stopFailed': '停止失败：返回体无法识别，请重试。',
  // M28-6 / §4：成员栏头部的房间级「重置团队」（REST 自 v1.13 起就在；v1.14 = 成员全量重置）
  'members.resetTeam': '重置团队',
  'members.resetTeam.busy': '重置中…',
  'members.resetTeam.title': '重置团队？',
  'members.resetTeam.body': '在跑的成员会被中断，全部成员清成「已重置（还未激活）」；名册、群聊历史与产物目录不动。',
  'members.resetTeam.confirm': '重置',
  'members.resetTeam.cancel': '取消',
  'members.resetTeam.done': '团队已重置：{cleared} 名成员已重置（{interrupted} 个在跑已中断）',
  'members.resetTeam.failed': '重置失败：返回体无法识别，请重试。',
  'members.card.title': '{name} 的成员卡片',
  'members.card.close': '关闭',
  'members.card.model': '模型',
  // M9：成员卡上的 Agent 组合一行（名册行只带 preset id；空 = 继承 Lead，不显示）
  'members.card.preset': 'Agent 组合',
  'members.card.noDescription': '（没有身份描述）',
  'members.lead.description': '本会话的主 Agent（Lead）：负责拆解与派发，也是群聊里的调度方。',

  // —— @按钮（M4-2：conversation.composer.dock）与消息 @高亮 ——
  'mention.dock.label': '@ 提及成员',
  'mention.dock.text': '提及',
  'mention.picker.title': '提及成员',
  'mention.picker.subtitle': '勾选成员（可多选），确认后把 @名 序列插入输入框光标处。',
  'mention.picker.all': '全体成员（不含 Lead）',
  // M5 P1-1：预览行把 `所有人` 展开（插入文本仍是 `@所有人`，路由语义不变）
  'mention.picker.allExpanded': '所有人（{count} 名成员，不含 Lead）',
  'mention.picker.empty': '名册读取中…',
  'mention.picker.submit': '插入',
  'mention.picker.preview': '将插入：{text}',
  'mention.insert.failed': '插入失败：输入框当前不可编辑（发送中或已冻结），请稍后重试。',


  // —— 表单公共 ——
  'form.name': '名称',
  'form.name.hint': '群里 @ 提及用的名字：不能含空格、全角空格、Tab、换行等空白字符。',
  'form.description': '身份描述',
  'form.description.hint': '一句话身份描述（名册与子代理名片展示），建议简短。',
  // M5-2 P1-10：色板选项的可读名字（radio 的 aria-label/title，不再把 token 甩给用户）
  'role.color.blue': '蓝色',
  'role.color.violet': '紫色',
  'role.color.green': '绿色',
  'role.color.amber': '琥珀色',
  'role.color.red': '红色',
  'role.color.deepseek': 'DeepSeek 蓝',
  // M5-2 P1-10：色板区块 hint——说明颜色用在哪（不再只有悬停 title）
  'form.color.hint': '用于头像染色、任务组卡片色点与消息气泡边的颜色。',
  'form.prompt': '职责提示词',
  'form.prompt.hint': '角色章程：这个角色负责什么、按什么方式干活。',
  // M9（§20.3）：角色「Agent 组合」——preset 决定该角色子会话的 persona / 工具 / 技能作用域
  'form.agentPreset': 'Agent 组合',
  'form.agentPreset.hint': '角色的技能与工具集由 Agent preset 承载（该 preset 同时决定人格与工具权限）；绑定的 preset 不存在时派发会被拒绝。',
  'form.provider': '模型提供方',
  'form.model': '模型',
  'form.effort': '推理强度',
  'form.color': '颜色',
  'form.sort': '排序',
  'form.sort.hint': '整数，数字越小越靠前（缺省 0）。',
  'form.enabled': '启用',
  'form.followLead': '跟随 Lead',
  'form.freePlaceholder': '留空 = 跟随 Lead',
  'form.freeNote': '模型目录为空：直接填写即可（留空 = 跟随 Lead）。',
  'form.save': '保存',
  'form.cancel': '取消',
  'form.saving': '保存中…',
  // M5-2 P1-7：切换编辑对象时丢弃未保存内容的确认
  'form.discard.title': '放弃未保存的修改？',
  'form.discard.body': '当前表单里有尚未保存的内容；切换编辑对象或视图会丢弃这些修改。',
  'form.discard.confirm': '放弃修改',
  'form.discard.cancel': '继续编辑',
  'form.nameError.required.summary': '角色名不能为空',
  'form.nameError.required.hint': '名字至少填一个字，例如「Reviewer」。',
  'form.nameError.whitespace.summary': '角色名含空白字符（空格/全角空格/Tab/换行等）',
  'form.nameError.whitespace.hint': '角色名用于群里 @ 提及，@ 解析按空白切段，含空白的名字无法被精确 @；请改用不含任何空白的名字（中英文、数字、连字符都可以）。',
  'form.sortError.summary': '排序值必须是整数',
  'form.sortError.hint': '填整数，越小越靠前，例如 10；留空按 0。',
  // M5 P2：下拉禁用时告诉用户下一步（此前只有「灰掉」没有说明）
  'form.pickProviderFirst': '先选提供方，再选模型。',
  'form.pickModelFirst': '先选模型，再选推理强度。',

  // —— 预分组表单 ——
  'team.members.label': '成员角色（顺序即名册顺序）',
  'team.members.hint': '上移/下移调整顺序；提交顺序就是成员顺序。可以留空，开房后再添加。',
  'team.members.empty': '尚未选择成员',
  'team.members.noneAvailable': '全部角色都已加入',
  'team.members.noneEnabled': '没有启用的角色可以加入：停用的角色不出现在候选里。',
  'team.members.noRoles': '还没有可选角色：先在「角色」视图里创建。',
  'team.members.selectPlaceholder': '选择要加入的角色',
  'team.members.add': '添加',
  'team.members.up': '上移',
  'team.members.down': '下移',
  'team.members.remove': '移除',
  // M5-2 #6：客户端不再限长（服务端只受 2MiB body 限制）——给「建议简短」提示
  'team.name.hint': '建议简短：配置页与选择浮层里长名字会被截断。',
  'team.description.hint': '建议简短：显示在任务组卡片上。',
  // M16（§26.4 / D71）：分组级团队约定——空 = 不注入；开房时快照进房间，之后改分组不影响已开房间
  'team.prompt': '团队约定（可选）',
  'team.prompt.count': '{count} / {max} 字符',
  'team.prompt.hint':
    '整条流程的公共约定（流程、交接、产物落点、术语与门禁口径）；开房时固化进房间，Lead 与每位成员都会看到。留空 = 不注入；之后改分组不影响已开启房间。',
  'team.promptError.tooLong.summary': '团队约定超长（{count} / {max} 字符）',
  'team.promptError.tooLong.hint': '删减到 {max} 字符以内；更长的材料放产物文件或角色职责提示词里。',
  'team.nameError.required.summary': '分组名不能为空',
  'team.nameError.required.hint': '名字至少填一个字（可以含空格、可以重名）。',
  // M28-4（§7.3）：名称 ≤60 / 身份描述 ≤200（trim 后计；文案带实测字符数，与计数器同口径）
  'team.nameError.too-long.summary': '分组名超长（{count} / {max} 字符）',
  'team.nameError.too-long.hint': '删减到 {max} 字符以内；更长的说明写在身份描述或团队约定里。',
  'team.descriptionError.tooLong.summary': '身份描述超长（{count} / {max} 字符）',
  'team.descriptionError.tooLong.hint': '删减到 {max} 字符以内；更长的材料放团队约定或产物文件里。',
};

const EN: Record<string, string> = {
  // —— navigation & page shell ——
  'panel.label': 'TeamAgents',
  'page.title': 'TeamAgents · Roles & groups',
  'page.subtitle':
    'Roles are predefined agent personas; groups are prebuilt line-ups (plain groups hand-pick roles, flow groups orchestrate each step with a flow chart). Pick a group when starting a conversation to turn it into a group chat. This page is configuration only and never touches open rooms.',
  'page.refresh': 'Refresh',
  'page.newSession': 'New setup chat',
  'page.newSessionHint': 'Open a new Creator-mode chat with a prepared prompt and the current configuration snapshot',
  'page.newSessionCopied': 'Setup prompt copied: paste it into a Creator-mode chat',
  'page.newSessionCopyFailed': 'This DSH cannot open a chat directly and copying failed: start a Creator-mode chat yourself',
  'page.refreshing': 'Refreshing…',
  'page.loading': 'Loading…',
  'page.retry': 'Retry',
  'page.statLine': 'Roles: {roles} · Groups: {teams}',
  'page.unavailable.title': 'TeamAgents database is unavailable',
  'page.unavailable.hint':
    'Try again later; if it keeps failing, check the data directory permissions or upgrade the TeamAgents plugin and restart DSH.',
  'page.unavailable.reason': 'Diagnostics: {reason}',
  'nav.roles': 'Roles',
  'nav.groups': 'Groups',

  // —— error fallbacks (shapes outside the server error triple) ——
  'error.network': 'Cannot reach the TeamAgents route. Make sure DSH is running.',
  'error.unrecognized': 'Unrecognized response body (HTTP {status}). Try again later.',
  'error.unknown': 'The operation failed for an unknown reason.',

  // —— roles view ——
  'roles.new': 'New role',
  'roles.edit': 'Edit role',
  // M15 (§25.3 / D69, D70): duplicate opens a prefilled NEW-role form (create only on save)
  'roles.copy': 'Duplicate',
  'roles.copy.title': 'Duplicate role',
  'roles.copy.source': 'Copied from role “{name}”. The new role is created only after you save; cancelling changes nothing.',
  'roles.delete': 'Delete',
  'roles.empty.title': 'No roles yet',
  'roles.empty.hint':
    'The library starts empty on purpose. Create the first role: fill in the identity description and duty prompt, then compose it into teams.',
  'roles.badge.enabled': 'Enabled',
  'roles.badge.disabled': 'Disabled',
  // M11 (§21 / D40, D42): built-in cartoon human-head avatars — a role = avatar style × colour token
  // (empty = auto-assigned from the role name)
  'roles.avatar': 'Avatar',
  'roles.avatar.hint': 'A cartoon human-head avatar tinted with the role colour; when unset it is auto-assigned from the role name (stable per name).',
  'roles.avatar.preview': 'Tinted preview',
  'roles.avatar.previewEmpty': 'Unnamed',
  'roles.avatar.auto': 'Auto',
  'roles.avatar.autoHint': 'Auto from name: {name}',
  'roles.avatar.short': 'Short hair',
  'roles.avatar.long': 'Long hair',
  'roles.avatar.bun': 'Bun',
  'roles.avatar.curly': 'Curly',
  'roles.avatar.cap': 'Cap',
  'roles.avatar.glasses': 'Glasses',
  'roles.avatar.beard': 'Beard',
  'roles.avatar.headset': 'Headset',
  // M9 (§20.3 / D35): "Agent preset" is a preset reference (the role's own skills and tool set);
  // empty = inherit the Lead's combination
  'roles.preset.inherit': "Inherit Lead's preset",
  'roles.preset.inheritHint': "No preset: members use the Lead's persona, tools and skills.",
  'roles.preset.broken': ' (unavailable)',
  'roles.preset.unknown': '{id} (not found)',
  'roles.preset.unknownHint':
    'This agent preset is not in the current list (it may have been removed); saving keeps the binding — pick another one or switch to inheriting the Lead.',
  'roles.preset.unavailable':
    'The agent preset service is unavailable: the dropdown only keeps “Inherit Lead’s preset” and the current binding; all other fields stay editable.',
  'roles.preset.unavailableReason':
    'The agent preset service is unavailable: the dropdown only keeps “Inherit Lead’s preset” and the current binding; all other fields stay editable. Diagnostics: {reason}',
  'roles.preset.badge': 'Preset: {name}',
  'roles.model.followLead': 'Model: follow Lead',
  'roles.model.line': 'Model: {line}',
  'roles.sort': 'Order {sort}',
  'roles.delete.title': 'Delete role “{name}”?',
  'roles.delete.body':
    'Deletion only affects conversations started afterwards; open rooms keep the snapshot taken when they were enabled. The role is also removed from teams that still reference it.',
  'roles.delete.cancel': 'Cancel',
  'roles.delete.confirm': 'Delete',
  'roles.deleted': 'Deleted “{name}”',
  'roles.deleted.removed': 'Deleted “{name}”; team references removed: {count}',

  // —— groups view: plain / flow sections (M28-4) ——
  // No type switch between sections: each has its own "new" button. Card actions:
  // plain → edit / duplicate / delete; flow → edit flow chart / duplicate / delete.
  'groups.plain.title': 'Plain groups',
  'groups.plain.hint': 'Roles and the team convention are configured in a form; the Lead decides how to use them',
  'groups.plain.new': '+ New plain group',
  'groups.plain.empty': 'No plain groups yet. Create one, configure roles and the team convention, then start a room.',
  'groups.plain.edit': 'Edit',
  'groups.plain.form.new': 'New plain group',
  'groups.plain.form.edit': 'Edit plain group',
  'groups.flow.title': 'Flow groups',
  'groups.flow.hint': 'Choreograph each step and its branches in a flow chart; runs advance strictly by the graph',
  'groups.flow.new': '+ New flow group',
  'groups.flow.empty': 'No flow groups yet. Create one and choreograph each step’s roles and branches in a flow chart.',
  'groups.flow.meta': '{nodes} nodes · {edges} branches',
  'groups.flow.members': 'Members derived from nodes: {names}',
  // A flow group whose stored graph cannot be parsed (storedKind=flow + graphError) must be visible
  'groups.flow.broken': 'Flow chart is broken',
  'groups.usedBy': 'Used by {count} rooms (snapshot run)',
  'groups.copy': 'Duplicate',
  'groups.copy.title': 'Duplicate group',
  'groups.copy.source': 'Copied from group “{name}”. The new group is created only after you save; cancelling changes nothing.',
  // Flow-group duplication goes through Host duplicate (creates immediately, deep-copies the graph)
  'groups.copied': 'Duplicated “{name}”',
  'groups.copy.brokenHint':
    'The flow chart is broken, so duplicating it would produce an unusable group; repair the chart in the editor first.',
  'groups.delete': 'Delete',
  'groups.delete.title': 'Delete group “{name}”?',
  'groups.delete.body': 'Deletion only affects conversations started afterwards; open rooms keep their snapshot.',
  'groups.delete.usedBy': ' ({count} rooms are using its snapshot)',
  'groups.delete.cancel': 'Cancel',
  'groups.delete.confirm': 'Delete',
  'groups.deleted': 'Deleted “{name}”',
  'groups.loading': 'Loading groups…',
  // Roster count / badge copy shared by group cards and the hero picker (kept under teams.*)
  'teams.members': 'Members: {count}',
  'teams.members.disabled': '{count} disabled (skipped on enable)',
  'teams.noMembers': 'No members',
  // M16 (§26.4): "has team convention" badge on group cards (empty convention = no badge)
  'teams.prompt.present': 'Has team convention',
  'teams.prompt.presentHint':
    'Frozen into the room at enable time: shown to the Lead and every member. Later group edits do not affect open rooms.',

  // —— flow editor (M28-4 ships the shell only; canvas/nodes/edges/validation land in M28-5) ——
  'flow.editGraph': 'Edit flow chart',
  'flow.members.derived': 'Members are derived from node roles automatically; there is nothing to configure separately',
  'flow.editor.back': '← Back',
  'flow.editor.name': 'Group name',
  'flow.editor.namePlaceholder': 'Untitled flow group',
  'flow.editor.ready': 'Ready',
  'flow.editor.save': 'Save',
  'flow.editor.loading': 'Loading flow chart…',
  'flow.editor.graphBrokenHint':
    'Saving a valid flow chart again repairs it (the mode cannot change after creation, so it cannot become a plain group).',
  // —— flow editor: toolbar / canvas / library / inspector / validation (M28-5, §8 / §10) ——
  'flow.editor.tag': 'Flow chart',
  'flow.editor.undo': 'Undo',
  'flow.editor.redo': 'Redo',
  'flow.editor.validate': 'Validate',
  'flow.editor.autoLayout': 'Auto layout',
  'flow.editor.saved': 'Saved',
  'flow.editor.validating': 'Validating…',
  'flow.editor.saving': 'Saving…',
  'flow.editor.saveBlocked': 'Validation failed · save blocked',
  'flow.editor.savedToast': 'Flow chart saved ({nodes} nodes · {edges} branches, members: {members})',
  'flow.editor.saveFailed': 'Save failed',
  'flow.editor.saveFailedHint': 'The canvas is untouched; fix the issue below and try again.',
  'flow.editor.nameMissing': 'Enter a group name',
  'flow.editor.meta': '{nodes} nodes · {edges} branches',
  'flow.editor.nodeDisabled': 'Flow is too large to add nodes (nodes ≤40, edges ≤80)',
  'flow.editor.empty': 'The canvas is empty: add a Start node and the following steps from the library, then drag the right-side dot to connect.',
  'flow.editor.zoomIn': 'Zoom in',
  'flow.editor.zoomOut': 'Zoom out',
  'flow.editor.zoom': 'Zoom',
  'flow.editor.zoomReset': 'Reset zoom (100%)',
  'flow.editor.library': 'Node library',
  'flow.library.start': 'Start',
  'flow.library.agent': 'Agent node',
  'flow.library.decision': 'Decision node',
  'flow.library.end': 'End',
  'flow.library.startExists': 'A start node already exists',
  'flow.library.existing': 'Exists',
  'flow.library.rules':
    'Graph rules: Start has exactly one outlet and no inlets, End has only inlets; every other node needs both; only Decision nodes may have multiple outlets (Agent nodes have exactly one default outlet); each node has exactly one default outlet (dashed).',
  'flow.library.hint': 'Click to add at the canvas center; you can also drag it in, or double-click empty space to pick a type.',
  'flow.library.tag.agent': 'Roles',
  'flow.library.tag.decision': 'Lead picks',
  'flow.library.connHint': 'New edges are named pass / fail / branch-N automatically; the first outlet of a node becomes the default outlet.',
  'flow.library.multiHint': 'Inlets can be many (several nodes can converge); each branch points at exactly one target.',
  'flow.node.title': 'Title',
  'flow.node.panelTitle': 'Node',
  'flow.node.type': 'Type',
  'flow.node.prompt': 'Prompt',
  'flow.node.roles': 'Roles',
  'flow.node.outlets': 'Outlets',
  'flow.node.inlets': 'Inlets',
  'flow.node.danger': 'Danger zone',
  'flow.node.promptPlaceholder': 'What this step must do, what it produces, and the acceptance criteria (injected when the node is entered)',
  'flow.node.promptHint': 'Required: injected into this step’s roles and the Lead (status receipt) when the node is entered.',
  'flow.node.promptRequired': 'Prompt is required: saving is blocked without it',
  'flow.node.promptCount': '{count} / {max} characters',
  'flow.node.titleRequired': 'Title cannot be empty',
  'flow.node.keepSession': 'Keep session',
  'flow.node.keepSessionHint': 'On = reuse this role’s session after leaving the node; off = reset on leave (default off).',
  'flow.node.parallelHint': 'Dispatched in parallel; the node completes only after every role settles.',
  'flow.node.noRoles': 'This node has no roles yet; add at least one',
  'flow.node.noRolesHint': 'Click “＋ Add role” and pick an enabled role from the library.',
  'flow.node.decisionHint': 'Decision nodes dispatch no roles; after entering, the Lead picks which branch to take.',
  'flow.node.addRole': '＋ Add role',
  'flow.node.addRoleEmpty': 'No enabled roles to add',
  'flow.node.addOutlet': '＋ Add outlet',
  'flow.port.outletTitle': '{key} → {target}',
  'flow.menu.label': 'Node and canvas actions',
  'flow.menu.delete': 'Delete',
  'flow.menu.copy': 'Copy',
  'flow.menu.paste': 'Paste',
  'flow.menu.add': 'Add node',
  'flow.menu.copied': 'Copied nodes: {count}',
  'flow.menu.pasted': 'Pasted nodes: {count}',
  'flow.menu.pasteEmpty': 'Clipboard is empty — copy a node first',
  'flow.node.addOutletHint': 'Equivalent to dragging on the canvas; edit the branch key and label in the edge panel afterwards.',
  'flow.node.addOutletEmpty': 'No connectable targets',
  'flow.node.noOutlets': 'This node has no outlets yet; add at least one and make it the default outlet',
  'flow.node.noInlets': 'This node has no inlets yet; connect one from an upstream node',
  'flow.node.removeRole': 'Remove',
  'flow.node.changeType': 'Change type',
  'flow.node.typeChangeConfirm': 'Changing the type clears roles and incompatible connections ({count})',
  'flow.node.delete': 'Delete node',
  'flow.node.deleteConfirm': 'Delete node “{title}”? Its {count} connections are deleted too.',
  'flow.node.selectedMulti': '{count} nodes selected',
  'flow.node.deleteMulti': 'Delete selected nodes',
  'flow.node.multiHint': 'Multi-selection only supports group dragging and deletion; edit roles on a single node.',
  'flow.node.startReadonly': 'Start node is read-only: exactly one outlet (add a Decision node to branch)',
  'flow.node.singleOutletHint': 'Agent nodes have exactly one default outlet; add a Decision node after it to branch on conditions.',
  'flow.node.endReadonly': 'End node is read-only: inlets only',
  'flow.node.type.agent': 'Agent node',
  'flow.node.type.decision': 'Decision node',
  'flow.node.type.start': 'Start',
  'flow.node.type.end': 'End',
  'flow.group.title': 'Group info',
  'flow.inspector.label': 'Flow properties',
  'flow.group.name': 'Name',
  'flow.group.description': 'Identity description',
  'flow.group.members': 'Members (derived from node roles)',
  'flow.group.membersEmpty': 'No members yet: add roles to Agent nodes and they appear here automatically.',
  'flow.group.hint': 'Members are derived from node roles automatically; there is nothing to configure separately.',
  'flow.edge.connection': 'Connection',
  'flow.edge.panelTitle': 'Edge',
  'flow.edge.branchKey': 'Branch key',
  'flow.edge.branchKeyHint': "The branch key is the value the Lead passes to decide: teamagents_flow_run({action:'decide', branch:'{key}'})",
  'flow.edge.label': 'Display label',
  'flow.edge.labelHint': 'Only affects the canvas and status bar; it is not matched.',
  'flow.edge.labelPlaceholder': 'e.g. Failed',
  'flow.edge.description': 'Branch description',
  'flow.edge.descriptionPlaceholder': 'When does this branch run? (e.g. tests pass with no Critical findings)',
  'flow.edge.descriptionRequired': 'Write one sentence so the Lead can decide',
  'flow.edge.descriptionTooLong': 'Branch description is too long ({count} / {max} characters)',
  'flow.edge.descriptionHint': 'Required for non-default edges of multi-outlet nodes: the Lead reads this plus the member output.',
  'flow.edge.default': 'Default outlet',
  'flow.edge.defaultBadge': 'Default',
  'flow.edge.defaultFixed': 'The default outlet’s branch key is fixed to default',
  'flow.edge.defaultOwned': 'This node already has a default outlet: {label} → {target} (dashed)',
  'flow.edge.defaultNone': 'This node has no default outlet yet; pick one before saving.',
  'flow.edge.defaultToast': 'Set “{label}” as the default outlet',
  'flow.edge.branchKeyConflict': 'Branch key “{key}” already exists on this node; use a unique key such as fail / rework',
  'flow.edge.branchKeyEmpty': 'Branch key cannot be empty',
  'flow.edge.branchKeyFormat': 'Branch keys may only use letters, digits, underscores or dashes (1–24 characters)',
  'flow.edge.uniqueHint': 'Unique per node: branch keys on the same node cannot repeat.',
  'flow.edge.missingEdge': 'The edge no longer exists (it may have been deleted); refresh and try again',
  'flow.edge.reconnect': 'Reconnect',
  'flow.edge.delete': 'Delete edge',
  'flow.connect.armed': 'Connecting · Esc to cancel',
  'flow.connect.reconnecting': 'Reconnecting · Esc to cancel',
  'flow.connect.dropOk': 'Connectable · release to finish',
  'flow.connect.dropBad': 'Not connectable: {reason}',
  'flow.connect.selfLoop': 'A node cannot connect to itself',
  'flow.connect.endSource': 'End nodes cannot have outlets',
  'flow.connect.startTarget': 'Start nodes cannot have inlets',
  'flow.connect.startOutlet': 'The start node has exactly one outlet; add a Decision node to branch',
  'flow.connect.agentOutlet': 'Agent nodes have exactly one outlet; add a Decision node to branch',
  'flow.connect.tooLarge': 'Flow is too large (nodes ≤40, edges ≤80)',
  'flow.connect.missingNode': 'The node no longer exists (it may have been deleted); refresh and try again',
  'flow.connect.help':
    'Two ways to connect: ① drag from an outlet port on the node’s right edge onto a target node (one port per outlet; only Decision nodes have a trailing dashed port that adds an outlet); ② select a Decision node → “Outlets” on the right → ＋ Add outlet (keyboard accessible)',
  'flow.connect.legend': 'Drag an outlet port to connect · hold Space to pan · scroll to zoom',
  'flow.canvas.label': 'Flow canvas, {nodes} nodes, {edges} connections',
  'flow.canvas.nodeLabel': '{title}, {type}, {count} roles',
  'flow.node.agentMeta': '{count} roles · {names}',
  'flow.node.decisionMeta': 'Lead picks the branch',
  'flow.node.noRoleMeta': 'No roles yet',
  'flow.canvas.edgeInvalid.duplicate': 'duplicate',
  'flow.canvas.edgeInvalid.defaultMissing': 'no default',
  'flow.canvas.legend.branch': 'Branch',
  'flow.canvas.legend.default': 'Default outlet',
  'flow.canvas.legend.invalid': 'Validation issue',
  'flow.canvas.invalid': 'Has validation issues',
  'flow.validate.ok': 'Validation passed ({nodes} nodes · {edges} branches)',
  'flow.validate.title': 'The flow has {count} invalid parts',
  'flow.validate.more': '{count} more',
  'flow.validate.hint': 'Invalid nodes/edges are marked red on the canvas; click an item to locate it.',

  // —— M28-6 room top node status bar (§9 / §10) ——
  'flow.status.label': 'Flow status',
  'flow.status.flowTag': 'Flow',
  'flow.status.step': 'Step {index}/{total} · {title}',
  'flow.status.idle': 'Not started',
  'flow.status.notStarted': 'Not started yet',
  'flow.status.waitingDispatch': 'Waiting to dispatch',
  'flow.status.running': 'Running {time}',
  'flow.status.waitingBranch': 'Waiting for a branch',
  'flow.status.done': 'Done',
  'flow.status.retrying': 'Retrying ({count}/∞)',
  'flow.status.paused': 'Paused',
  'flow.status.ended': 'Ended · {count} nodes visited',
  'flow.status.endedStopped': 'Ended (stopped manually)',
  'flow.status.endedShort': 'Ended',
  'flow.status.endedFolded': 'The flow has ended (click to expand)',
  'flow.status.unavailable': 'Flow unavailable: {reason}; this room continues as a plain task group',
  'flow.status.endFlow': 'End flow',
  'flow.status.endConfirm.title': 'End the flow?',
  'flow.status.endConfirm.body': 'Running flow roles are interrupted and reset; completed nodes are unaffected.',
  'flow.status.endConfirm.confirm': 'End',
  'flow.status.endConfirm.cancel': 'Cancel',
  'flow.status.branchHint': 'Chosen by the Lead via teamagents_flow_run decide',
  'flow.status.trackTitle': 'Step {index} · {title} · {status}',
  'flow.status.trackLoop': 'Looped back',
  'flow.status.trackPending': 'Not reached',
  'flow.status.expand': 'Expand',
  'flow.status.expandDetails': 'Show details',
  'flow.status.noGate': 'No gate',
  'flow.role.keepSession': 'Keep',
  'flow.role.resetSession': 'Reset',
  // Compact member-status words for the status-bar role chips (see the zh block for why)
  'flow.role.status.notStarted': 'Not started',
  'flow.role.status.reset': 'Reset',
  'flow.role.status.running': 'Running',
  'flow.role.status.idle': 'Idle',
  'flow.role.status.ended': 'Ended',
  'flow.role.status.error': 'Error',

  // —— hero group picker (M2-3: conversation.hero.options) ——
  'hero.option.label': 'Role group',
  'hero.probing': 'Checking room…',
  'hero.probeRetry': 'Retry reading room state',
  'hero.chip.enabled': 'Enabled: {name}',
  'hero.chip.manual': 'Enabled: hand-picked roles ({count})',
  'hero.chip.reselect': 'Change',
  'hero.chip.disable': 'Turn off',
  'hero.picker.title': 'Choose a role group',
  'hero.picker.subtitle': 'Pick a prebuilt team to turn this conversation into a role group chat, or hand-pick roles.',
  'hero.picker.empty.title': 'No teams yet',
  'hero.picker.empty.hint':
    'Create teams on the TeamAgents config page: compose your usual roles into a line-up and start a group chat with one click.',
  'hero.picker.manual': 'Pick roles manually',
  'hero.picker.noRolesTitle': 'No roles available yet',
  'hero.picker.noRoles': 'No roles available yet: create one in the “Roles” view of the TeamAgents config page first.',
  'hero.picker.noEnabledRoles':
    'All roles are disabled: enable at least one in the “Roles” view of the TeamAgents config page, then hand-pick.',
  'hero.picker.back': 'Back to teams',
  'hero.picker.submit': 'Start group chat',
  // M5-2 P2: turning the role group off deletes the room and its group chat history
  // M7-2: the action is "turn off" rather than "cancel" (it used to share the dialog's
  // cancel label); the confirm button now has its own key.
  'hero.cancel.title': 'Turn off the group chat for this conversation?',
  'hero.cancel.body':
    'Turning it off deletes this conversation’s room and its group chat history. You can only turn it off before the first user message is sent; after that the roster is locked.',
  'hero.cancel.confirm': 'Turn off',

  // —— team chat tab (M2-3: conditionally registered conversation.view) ——
  'chat.tab.label': 'Team Chat',
  'chat.loading': 'Loading team messages…',
  'chat.empty.title': 'No messages in this group yet',
  'chat.empty.hint': 'Send the first message in the input below; user and Lead messages both appear here.',
  // M5 P1-4: jump-to-newest button when the reader has scrolled up
  'chat.newMessages': 'New messages ↓',
  // M18: long messages collapse to a preview, toggled inside the bubble
  'chat.expand': 'Show full message',
  'chat.collapse': 'Collapse',
  // M5 P1-3: normalized meta.mentions tokens (Host-internal lead/all) → display labels
  'chat.meta.lead': 'Lead',
  'chat.meta.all': 'All members',
  // M5 P1-11: click a file-path token to copy it
  'chat.path.copy': 'Copy path',
  'chat.path.copyAria': 'Copy path: {path}',
  'chat.path.copied': 'Path copied',
  'chat.path.copyFailed': 'Copy failed; select the path manually.',
  // M8 (§19.3 / D34): artifact chips under a message — label is the file name, full path in title/aria-label
  'chat.artifacts.label': 'Artifact files',
  'chat.artifact.copyAria': 'Copy artifact path: {path}',

  // —— member bar (M3-2: collapsible right rail of the team chat tab) ——
  'members.title': 'Members',
  'members.count.title': 'Members: {count} (Lead excluded)',
  'members.collapse': 'Collapse member list',
  'members.expand': 'Expand member list',
  // M5-2 P2: stay aware of running members while collapsed (dot + count; full text in title/aria-label)
  'members.running.count': '{count} working',
  'members.status.not_started': 'Not activated',
  'members.status.reset': 'Reset (not activated)',
  'members.status.idle': 'Idle',
  'members.status.running': 'Working',
  'members.status.ended': 'Ended',
  'members.status.error': 'Error',
  // M24 (§31.3): one-shot members keep their session for one task round — their Retired label stays
  // distinct from the resident Ended label（措辞避开「from + 引号」形状：层次测试会把它当 import 说明符）
  'members.model.follow': 'Follows Lead',
  'members.row.insertHint': 'Click to insert @{name} into the composer',
  // M24: the screen-reader label names the session policy for one-shot members (matches the visible badge)
  'members.stop': 'Stop',
  'members.stopping': 'Stopping…',
  'members.stop.title': 'Stop {name}',
  'members.stopFailed': 'Stop failed: unrecognized response. Try again.',
  // M28-6 / §4: room-level "reset team" in the member bar head (REST existed since v1.13)
  'members.resetTeam': 'Reset team',
  'members.resetTeam.busy': 'Resetting…',
  'members.resetTeam.title': 'Reset the team?',
  'members.resetTeam.body':
    'Running members are interrupted and every member is cleared to "Reset (not activated)"; the roster, group history and artifact directories stay.',
  'members.resetTeam.confirm': 'Reset',
  'members.resetTeam.cancel': 'Cancel',
  'members.resetTeam.done': 'Team reset: {cleared} members cleared ({interrupted} running ones interrupted)',
  'members.resetTeam.failed': 'Reset failed: unrecognized response. Try again.',
  'members.card.title': 'Member card: {name}',
  'members.card.close': 'Close',
  'members.card.model': 'Model',
  // M9: the agent-preset row on the member card (the roster only carries the preset id)
  'members.card.preset': 'Agent preset',
  'members.card.noDescription': '(No identity description)',
  'members.lead.description': 'The Lead agent of this conversation: it breaks work down and dispatches it, and acts as the group-chat dispatcher.',

  // —— @ button (M4-2: conversation.composer.dock) and in-message @ highlighting ——
  'mention.dock.label': 'Mention a member',
  'mention.dock.text': 'Mention',
  'mention.picker.title': 'Mention members',
  'mention.picker.subtitle': 'Pick one or more members; the @name sequence is inserted at the composer caret.',
  'mention.picker.all': 'All members (excl. Lead)',
  // M5 P1-1: the preview expands 「所有人」 (inserted text stays `@所有人`)
  'mention.picker.allExpanded': 'All members ({count} total, Lead excluded)',
  'mention.picker.empty': 'Loading the member list…',
  'mention.picker.submit': 'Insert',
  'mention.picker.preview': 'Will insert: {text}',
  'mention.insert.failed': 'Insert failed: the composer is not editable right now (sending or frozen). Try again in a moment.',


  // —— shared form copy ——
  'form.name': 'Name',
  'form.name.hint': 'The name used to @-mention in group chat: no spaces, full-width spaces, tabs or line breaks.',
  'form.description': 'Identity description',
  'form.description.hint': 'One-line identity (shown in rosters and subagent cards); keep it short.',
  // M5-2 P1-10: readable names for colour swatches (radio aria-label/title; no raw tokens)
  'role.color.blue': 'Blue',
  'role.color.violet': 'Violet',
  'role.color.green': 'Green',
  'role.color.amber': 'Amber',
  'role.color.red': 'Red',
  'role.color.deepseek': 'DeepSeek blue',
  // M5-2 P1-10: swatch field hint — where the colour is used
  'form.color.hint': 'Used for avatar tinting, team-card dots and message bubble borders.',
  'form.prompt': 'Duty prompt',
  'form.prompt.hint': 'The role charter: what this role is responsible for and how it works.',
  // M9 (§20.3): the role's "Agent preset" — the preset decides persona / tools / skill scope
  'form.agentPreset': 'Agent preset',
  'form.agentPreset.hint':
    'The role’s skills and tool set live in an agent preset (it also sets persona and tool permissions); dispatching with a missing preset is rejected.',
  'form.provider': 'Model provider',
  'form.model': 'Model',
  'form.effort': 'Reasoning effort',
  'form.color': 'Color',
  'form.sort': 'Order',
  'form.sort.hint': 'Integer; smaller sorts first (default 0).',
  'form.enabled': 'Enabled',
  'form.followLead': 'Follow Lead',
  'form.freePlaceholder': 'Empty = follow Lead',
  'form.freeNote': 'The model catalog is empty: type values directly (empty = follow Lead).',
  'form.save': 'Save',
  'form.cancel': 'Cancel',
  'form.saving': 'Saving…',
  // M5-2 P1-7: confirm discarding unsaved edits when switching the edit target
  'form.discard.title': 'Discard unsaved changes?',
  'form.discard.body': 'The form has unsaved changes; switching to another item or view will discard them.',
  'form.discard.confirm': 'Discard',
  'form.discard.cancel': 'Keep editing',
  'form.nameError.required.summary': 'Role name cannot be empty',
  'form.nameError.required.hint': 'Enter at least one character, for example “Reviewer”.',
  'form.nameError.whitespace.summary': 'Role name contains whitespace (space / full-width space / tab / line break)',
  'form.nameError.whitespace.hint':
    'Role names are @-mentioned in group chat and @ parsing splits on whitespace, so a name with whitespace cannot be mentioned precisely; use a name without any whitespace (letters, digits and hyphens are all fine).',
  'form.sortError.summary': 'Order value must be an integer',
  'form.sortError.hint': 'Enter an integer; smaller sorts first, for example 10 (empty = 0).',
  // M5 P2: explain disabled dropdowns (previously they were just greyed out)
  'form.pickProviderFirst': 'Pick a provider first, then a model.',
  'form.pickModelFirst': 'Pick a model first, then a reasoning effort.',

  // —— team form ——
  'team.members.label': 'Member roles (order = roster order)',
  'team.members.hint': 'Move up/down to reorder; the submitted order is the member order. It may stay empty; add roles after starting a room.',
  'team.members.empty': 'No members selected yet',
  'team.members.noneAvailable': 'All roles have joined',
  'team.members.noneEnabled': 'No enabled roles to add: disabled roles are hidden from the list.',
  'team.members.noRoles': 'No roles available yet: create one in the “Roles” view first.',
  'team.members.selectPlaceholder': 'Pick a role to join',
  'team.members.add': 'Add',
  'team.members.up': 'Move up',
  'team.members.down': 'Move down',
  'team.members.remove': 'Remove',
  // M24 (§31.1 / D80): per-member "session policy" — resident (default) / one-shot (lives for one task round)
  // M5-2 #6: no client-side length caps for name/description (server only enforces the 2 MiB body
  // limit); the M16 team convention is the exception — it has a hard 4000-character cap + counter.
  'team.name.hint': 'Keep it short: long names are truncated in the config page and picker.',
  'team.description.hint': 'Keep it short: shown on the team card.',
  // M16 (§26.4 / D71): team-level convention — empty = not injected; frozen into a room at enable time
  'team.prompt': 'Team convention (optional)',
  'team.prompt.count': '{count} / {max} characters',
  'team.prompt.hint':
    'Shared conventions for the whole flow (process, handoff, artifact locations, terms and gates); frozen into the room at enable time and shown to the Lead and every member. Empty = not injected; later team edits do not affect rooms already open.',
  'team.promptError.tooLong.summary': 'Team convention is too long ({count} / {max} characters)',
  'team.promptError.tooLong.hint':
    'Trim it to {max} characters or fewer; put longer material in artifact files or role duty prompts.',
  'team.nameError.required.summary': 'Group name cannot be empty',
  'team.nameError.required.hint': 'Enter at least one character (spaces and duplicates are allowed).',
  // M28-4 (§7.3): name ≤60 / identity description ≤200 (counted after trim; the message shows the measured length)
  'team.nameError.too-long.summary': 'Group name is too long ({count} / {max} characters)',
  'team.nameError.too-long.hint':
    'Trim it to {max} characters or fewer; put longer explanations in the identity description or the team convention.',
  'team.descriptionError.tooLong.summary': 'Identity description is too long ({count} / {max} characters)',
  'team.descriptionError.tooLong.hint':
    'Trim it to {max} characters or fewer; put longer material in the team convention or in artifact files.',
};

/** 运行时字典（测试用来断言中英 key 对齐、无空文案）。 */
export const TEXTS: Readonly<Record<'zh' | 'en', Readonly<Record<string, string>>>> = { zh: ZH, en: EN };

/** `{name}` 占位符插值（宿主 t 未插值/回退字典时兜底） */
export function interpolate(text: string, params?: Record<string, string | number>): string {
  if (params === undefined) return text;
  return text.replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g, (whole, key: string) => {
    const value = params[key];
    return value === undefined ? whole : String(value);
  });
}

/**
 * 把字典注册到客户端 locale 服务；返回释放函数（重复注册的标签直接跳过）。
 * zh-CN / zh-Hans 是 zh 的别名（同字典，aiworkflow/kinemesh 形态）。
 */
export function registerTexts(ctx: any): () => void {
  const disposers: Array<() => void> = [];
  const packs: Array<[string, Record<string, string>]> = [
    ['en', EN],
    ['zh', ZH],
    ['zh-CN', ZH],
    ['zh-Hans', ZH],
  ];
  for (const [locale, dict] of packs) {
    try {
      const dispose = ctx.locale.register(NS, locale, dict);
      if (typeof dispose === 'function') disposers.push(dispose);
    } catch {
      // 已注册或不支持的标签：忽略，其余 locale 继续
    }
  }
  return () => {
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
        // 忽略重复释放
      }
    }
  };
}

/** 包一层：缺键回退中文 + 占位符插值（locale 服务不可用时直接用中文） */
function wrapRaw(raw: ((key: string, params?: Record<string, string | number>) => string) | undefined): Translate {
  if (typeof raw !== 'function') {
    return (key, params) => interpolate(ZH[key] ?? key, params);
  }
  return (key, params) => {
    const value = raw(key, params);
    if (value === undefined || typeof value !== 'string') return interpolate(ZH[key] ?? key, params);
    if (value === key) return interpolate(ZH[key] ?? key, params);
    return interpolate(value, params);
  };
}

/** 绑定命名空间翻译（apply 时取一次；语言切换由宿主槽位重渲染生效） */
export function bindTranslate(ctx: any): Translate {
  const raw = ctx.locale?.bind?.(NS);
  return wrapRaw(typeof raw === 'function' ? (raw as (key: string, params?: Record<string, string | number>) => string) : undefined);
}

/**
 * 包一层槽位 props 下发的 t（stock-push 的 translateOf 同款取法）：
 * props.t 不是函数或缺键时回退本插件字典，保证离线也有完整文案。
 */
export function translateOf(props: Record<string, unknown>): Translate {
  const raw = props['t'];
  return wrapRaw(typeof raw === 'function' ? (raw as (key: string, params?: Record<string, string | number>) => string) : undefined);
}
