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
  'page.title': 'TeamAgents · 角色与预分组',
  'page.subtitle': '角色是预定义的 Agent 人格，预分组是预先编好的阵容；新建会话时选一个预分组即组建群聊。这里只做配置，不影响已开启的房间。',
  'page.refresh': '刷新',
  'page.refreshing': '刷新中…',
  'page.loading': '读取中…',
  'page.retry': '重试',
  'page.statLine': '角色 {roles} · 预分组 {teams}',
  'page.unavailable.title': 'TeamAgents 数据库暂不可用',
  'page.unavailable.hint': '稍后重试；若持续失败，检查数据目录权限或升级 TeamAgents 插件后重启 DSH。',
  'page.unavailable.reason': '诊断：{reason}',
  'nav.roles': '角色',
  'nav.teams': '预分组',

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
  'roles.empty.hint': '空库起步，没有预置数据。创建第一个角色：填写身份描述与职责提示词，保存后就能在预分组里编排它。',
  'roles.badge.enabled': '启用',
  'roles.badge.disabled': '已停用',
  // M8（§19.1 / D29）：角色生命周期——常驻成员跨任务复用子会话；一次性任务成员每次投递新开
  'roles.lifecycle': '生命周期',
  'roles.lifecycle.hint': '常驻成员跨任务复用同一子会话；一次性任务成员每次投递都新开子会话，任务完成即退场。修改只影响此后开启的群聊（已开启房间按开启时的快照）。',
  'roles.lifecycle.resident': '常驻成员',
  'roles.lifecycle.task': '一次性任务成员',
  // M13（D60）：短标签——分组成员行的「会话策略」下拉与候选默认值标注用（长标签留给角色库表单）
  'roles.lifecycle.short.resident': '常驻',
  'roles.lifecycle.short.task': '单任务',
  'roles.task.badge': '一次性',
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
  'roles.delete.body': '删除仅影响此后开启的会话；已开启的房间继续使用启用时的快照。该角色会同时被移出仍引用它的预分组。',
  'roles.delete.cancel': '取消',
  'roles.delete.confirm': '删除',
  'roles.deleted': '已删除「{name}」',
  'roles.deleted.removed': '已删除「{name}」，并被移出 {count} 个预分组',
  // —— 预分组视图 ——
  'teams.new': '新建预分组',
  'teams.edit': '编辑预分组',
  // M15（§25.3 / D69、D70）：复制 = 打开**新建**表单并按源分组预填（保存才创建，取消零副作用）
  'teams.copy': '复制',
  'teams.copy.title': '复制分组',
  'teams.copy.source': '根据预分组「{name}」复制；保存后才创建新分组，取消无副作用。',
  'teams.delete': '删除',
  'teams.empty.title': '还没有预分组',
  'teams.empty.hint': '预分组是预先编好的角色阵容：新建会话时选一个，该会话就成为 TeamAgents 群聊房间。',
  'teams.members': '{count} 名成员',
  'teams.members.disabled': '{count} 名已停用（开启时跳过）',
  // M8：阵容里有几个一次性任务成员（hero 分组卡用计数，逐人标签见成员行/手选列表）
  'teams.members.task': '{count} 名一次性成员',
  // M13（D60）：阵容里有几个成员用分组级覆盖值盖掉了角色库默认策略
  'teams.members.lifecycleOverridden': '{count} 名成员覆盖会话策略',
  // M16（§26.4）：分组卡片上的「含团队约定」徽标（空约定不占位）
  'teams.prompt.present': '含团队约定',
  'teams.prompt.presentHint': '开房时固化进房间：Lead 与每位成员都会看到；之后改分组不影响已开启房间。',
  'teams.noMembers': '未选成员',
  'teams.delete.title': '删除预分组「{name}」？',
  'teams.delete.body': '删除仅影响此后开启的会话；已开启的房间继续使用启用时的快照。',
  'teams.delete.cancel': '取消',
  'teams.delete.confirm': '删除',
  'teams.deleted': '已删除「{name}」',

  // —— hero 分组选择（M2-3：conversation.hero.options）——
  'hero.option.label': '角色群组',
  'hero.probing': '读取房间状态…',
  'hero.probeRetry': '重试读取房间状态',
  'hero.chip.enabled': '已启用：{name}',
  'hero.chip.manual': '已启用：手选 {count} 名角色',
  'hero.chip.reselect': '改选',
  'hero.chip.disable': '关闭群聊',
  'hero.picker.title': '选择角色群组',
  'hero.picker.subtitle': '选一个预分组，把这个会话升级成角色群聊；也可以手动挑选角色。',
  'hero.picker.empty.title': '还没有预分组',
  'hero.picker.empty.hint': '预分组在 TeamAgents 配置页创建：把常用角色编成阵容，新建会话时一键开启群聊。',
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
  // M8（§19.1）：一次性任务成员完成即退场——与常驻成员的「已结束」区分（ended 词表共用）
  'members.status.retired': '已退场',
  'members.task.badge': '一次性',
  'members.task.badgeHint': '一次性任务成员：本次任务完成即退场，上下文不跨任务保留',
  'members.model.follow': '跟随 Lead',
  'members.row.insertHint': '点击插入 @{name} 到输入框',
  // M8：一次性任务成员的读屏文案带上生命周期（与名字旁的「一次性」小标同口径）
  'members.row.insertHintTask': '点击插入 @{name} 到输入框（一次性任务成员）',
  'members.stop': '停止',
  'members.stopping': '停止中…',
  'members.stop.title': '停止 {name}',
  'members.stopFailed': '停止失败：返回体无法识别，请重试。',
  // M12 / D58：常驻成员「重建」（中断如在跑 + 行置 ended，下次派发新会话；与停止按钮同交互口径）
  'members.rebuild': '重建',
  'members.rebuild.title': '重建 {name}：中断（如在跑），下次派发使用全新子会话',
  'members.rebuildFailed': '重建失败：返回体无法识别，请重试。',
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

  // —— M12 开发流水线（§22.9：群聊页签进度条 / 控制按钮 / 播报徽标）——
  'pipeline.bar.label': '开发流水线',
  'pipeline.bar.task': '任务 {seq}/{total}',
  'pipeline.bar.round': '第 {round}/{max} 轮',
  'pipeline.bar.paused': '已暂停',
  // M12-N1：瞬时刷新失败保留旧快照时的淡化提示（title）
  'pipeline.bar.stale': '上次刷新失败，显示的是稍早的数据',
  // D57：sticky 阶段点（◇/◆）的 title——常驻角色全程同一会话
  'pipeline.stage.stickyTitle': '粘滞：常驻角色，全程同一会话',
  // M14 / §24.7 / D66：结算降级提示（有结论摘要但档案没落盘，结论全文只在群聊）
  'pipeline.bar.degraded': '任务 {seq} 的结论只在群聊可见（档案未能落盘），需要全文请读群消息',
  'pipeline.control.pause': '暂停',
  'pipeline.control.resume': '继续',
  'pipeline.control.skip': '跳过',
  'pipeline.control.retry': '重试',
  'pipeline.control.rebuild': '重建',
  'pipeline.resetTeam': '重置团队',
  'pipeline.confirm.skip.title': '跳过任务「{title}」？',
  'pipeline.confirm.skip.body': '该任务会被取消（在跑阶段先中止），队列继续下一条。',
  'pipeline.confirm.skip.confirm': '跳过',
  // D59：只清一次性成员簿记，常驻成员与历史不动
  'pipeline.confirm.reset.title': '重置团队？',
  'pipeline.confirm.reset.body': '只清理一次性（task）成员的调度簿记：子会话记录清空、状态回到「已重置（还未激活）」、派发计数归零；在跑的会被中断。常驻成员、名册、群聊历史与产物目录都不动。',
  'pipeline.confirm.reset.confirm': '重置',
  'pipeline.confirm.cancel': '取消',
  'pipeline.notice.paused': '流水线已暂停',
  'pipeline.notice.resumed': '流水线已继续',
  'pipeline.notice.skipped': '已跳过任务 {seq}',
  'pipeline.notice.retried': '已重试任务 {seq}',
  'pipeline.notice.rebuilt': '已重建任务 {seq} 的当前阶段会话',
  'pipeline.notice.advanced': '已推进任务 {seq}',
  'pipeline.notice.teardown': '流水线已拆除',
  'pipeline.notice.reset': '团队已重置：清理 {cleared} 个一次性成员，中断 {interrupted} 个',
  'pipeline.controlFailed': '流水线操作失败：返回体无法识别，请重试。',
  // 播报徽标：system 消息 meta.pipeline → 气泡旁小 chip
  'chat.pipeline.badge': '任务 {seq} · {stage}',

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
  'form.color.hint': '用于头像染色、预分组卡片色点与消息气泡边的颜色。',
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
  'team.members.hint': '上移/下移调整顺序；提交顺序就是成员顺序。',
  'team.members.empty': '尚未选择成员',
  'team.members.noneAvailable': '全部角色都已加入',
  'team.members.noneEnabled': '没有启用的角色可以加入：停用的角色不出现在候选里。',
  'team.members.noRoles': '还没有可选角色：先在「角色」视图里创建。',
  'team.members.selectPlaceholder': '选择要加入的角色',
  'team.members.add': '添加',
  'team.members.up': '上移',
  'team.members.down': '下移',
  'team.members.remove': '移除',
  // M13（D60）：成员行「会话策略」三态——'' 跟随角色库默认 / 单任务（每轮新 Agent）/ 常驻
  'team.members.lifecycle': '会话策略',
  'team.members.lifecycle.hint': '默认跟随角色库的生命周期；也可以只在本分组覆盖某个成员的策略（只影响这个预分组，不改角色本身）。',
  'team.members.lifecycle.follow': '跟随角色',
  'team.members.lifecycle.task': '单任务',
  'team.members.lifecycle.resident': '常驻',
  'team.members.lifecycle.followHint': '跟随角色（当前：{current}）',
  'team.members.lifecycle.taskHint': '每轮任务完成后重建新 Agent',
  'team.members.lifecycle.residentHint': '全程复用同一会话',
  'team.members.lifecycle.overridden': '已覆盖',
  'team.members.lifecycle.overriddenHint': '已覆盖角色库默认（{lifecycle}）',
  'team.members.lifecycle.roleDefault': '角色默认：{lifecycle}',
  'team.members.lifecycle.roleDefaultHint': '角色库里的生命周期（本分组未覆盖）',
  'team.members.lifecycle.aria': '{name} 的会话策略，当前{current}',
  'team.members.lifecycle.candidate': '{name}（{roleDefault}）',
  // M5-2 #6：客户端不再限长（服务端只受 2MiB body 限制）——给「建议简短」提示
  'team.name.hint': '建议简短：配置页与选择浮层里长名字会被截断。',
  'team.description.hint': '建议简短：显示在预分组卡片上。',
  // M16（§26.4 / D71）：分组级团队约定——空 = 不注入；开房时快照进房间，之后改分组不影响已开房间
  'team.prompt': '团队约定（可选）',
  'team.prompt.count': '{count} / {max} 字符',
  'team.prompt.hint':
    '整条流程的公共约定（流程、交接、产物落点、术语与门禁口径）；开房时固化进房间，Lead 与每位成员都会看到。留空 = 不注入；之后改分组不影响已开启房间。',
  'team.promptError.tooLong.summary': '团队约定超长（{count} / {max} 字符）',
  'team.promptError.tooLong.hint': '删减到 {max} 字符以内；更长的材料放产物文件或角色职责提示词里。',
  'team.nameError.required.summary': '分组名不能为空',
  'team.nameError.required.hint': '名字至少填一个字（可以含空格、可以重名）。',
};

const EN: Record<string, string> = {
  // —— navigation & page shell ——
  'panel.label': 'TeamAgents',
  'page.title': 'TeamAgents · Roles & teams',
  'page.subtitle':
    'Roles are predefined agent personas and teams are prebuilt line-ups; pick a team when starting a conversation to turn it into a group chat. This page is configuration only and never touches open rooms.',
  'page.refresh': 'Refresh',
  'page.refreshing': 'Refreshing…',
  'page.loading': 'Loading…',
  'page.retry': 'Retry',
  'page.statLine': 'Roles: {roles} · Teams: {teams}',
  'page.unavailable.title': 'TeamAgents database is unavailable',
  'page.unavailable.hint':
    'Try again later; if it keeps failing, check the data directory permissions or upgrade the TeamAgents plugin and restart DSH.',
  'page.unavailable.reason': 'Diagnostics: {reason}',
  'nav.roles': 'Roles',
  'nav.teams': 'Teams',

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
  // M8 (§19.1 / D29): role lifecycle — resident reuses its sub-session across tasks;
  // task members get a fresh sub-session per delivery and retire when done
  'roles.lifecycle': 'Lifecycle',
  'roles.lifecycle.hint':
    'Resident members reuse the same sub-session across tasks; one-shot task members get a fresh sub-session per delivery and retire when the task is done. Changes only affect group chats started afterwards (open rooms keep their snapshot).',
  'roles.lifecycle.resident': 'Resident member',
  'roles.lifecycle.task': 'One-shot task member',
  // M13 (D60): short labels for the team member "session policy" dropdown and candidate defaults
  'roles.lifecycle.short.resident': 'Resident',
  'roles.lifecycle.short.task': 'One-shot',
  'roles.task.badge': 'One-shot',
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

  // —— teams view ——
  'teams.new': 'New team',
  'teams.edit': 'Edit team',
  // M15 (§25.3 / D69, D70): duplicate opens a prefilled NEW-team form (create only on save)
  'teams.copy': 'Duplicate',
  'teams.copy.title': 'Duplicate team',
  'teams.copy.source': 'Copied from team “{name}”. The new team is created only after you save; cancelling changes nothing.',
  'teams.delete': 'Delete',
  'teams.empty.title': 'No teams yet',
  'teams.empty.hint':
    'A team is a prebuilt role line-up: pick one when starting a conversation and it becomes a TeamAgents group chat room.',
  'teams.members': 'Members: {count}',
  'teams.members.disabled': '{count} disabled (skipped on enable)',
  // M8: how many one-shot task members a line-up has (hero team card uses a count; per-role badges in lists)
  'teams.members.task': '{count} one-shot',
  // M13 (D60): how many members override the role's lifecycle at team level
  'teams.members.lifecycleOverridden': 'Overridden session policies: {count}',
  // M16 (§26.4): "has team convention" badge on team cards (empty convention = no badge)
  'teams.prompt.present': 'Has team convention',
  'teams.prompt.presentHint':
    'Frozen into the room at enable time: shown to the Lead and every member. Later team edits do not affect open rooms.',
  'teams.noMembers': 'No members',
  'teams.delete.title': 'Delete team “{name}”?',
  'teams.delete.body': 'Deletion only affects conversations started afterwards; open rooms keep their snapshot.',
  'teams.delete.cancel': 'Cancel',
  'teams.delete.confirm': 'Delete',
  'teams.deleted': 'Deleted “{name}”',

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
  // M8 (§19.1): one-shot task members retire when done — distinct from a resident member's "Ended"
  'members.status.retired': 'Retired',
  'members.task.badge': 'One-shot',
  'members.task.badgeHint': 'One-shot task member: retires when this task is done; context is not kept across tasks',
  'members.model.follow': 'Follows Lead',
  'members.row.insertHint': 'Click to insert @{name} into the composer',
  // M8: screen-reader label names the lifecycle for one-shot task members (matches the visible badge)
  'members.row.insertHintTask': 'Click to insert @{name} into the composer (one-shot task member)',
  'members.stop': 'Stop',
  'members.stopping': 'Stopping…',
  'members.stop.title': 'Stop {name}',
  'members.stopFailed': 'Stop failed: unrecognized response. Try again.',
  'members.rebuild': 'Rebuild',
  'members.rebuild.title': 'Rebuild {name}: interrupt it if running; its next dispatch starts a fresh child session',
  'members.rebuildFailed': 'Rebuild failed: unrecognized response. Try again.',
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

  // —— M12 dev pipeline (§22.9: chat-tab progress bar / controls / broadcast badge) ——
  'pipeline.bar.label': 'Dev pipeline',
  'pipeline.bar.task': 'Task {seq}/{total}',
  'pipeline.bar.round': 'Round {round}/{max}',
  'pipeline.bar.paused': 'Paused',
  'pipeline.bar.stale': 'Last refresh failed; showing slightly stale data',
  'pipeline.stage.stickyTitle': 'Sticky: resident role, one session for the whole pipeline',
  'pipeline.bar.degraded': 'Task {seq}: conclusion lives only in chat (archive missing); read the group messages for the full text',
  'pipeline.control.pause': 'Pause',
  'pipeline.control.resume': 'Resume',
  'pipeline.control.skip': 'Skip',
  'pipeline.control.retry': 'Retry',
  'pipeline.control.rebuild': 'Rebuild',
  'pipeline.resetTeam': 'Reset team',
  'pipeline.confirm.skip.title': 'Skip task "{title}"?',
  'pipeline.confirm.skip.body': 'The task will be cancelled (a running stage is stopped first) and the queue moves on to the next one.',
  'pipeline.confirm.skip.confirm': 'Skip',
  'pipeline.confirm.reset.title': 'Reset the team?',
  'pipeline.confirm.reset.body': 'Only the scheduling records of one-shot (task) members are cleared: child-session records wiped, status back to "reset (not activated)", dispatch count reset; running ones are interrupted. Resident members, the roster, chat history and artifact directories are untouched.',
  'pipeline.confirm.reset.confirm': 'Reset',
  'pipeline.confirm.cancel': 'Cancel',
  'pipeline.notice.paused': 'Pipeline paused',
  'pipeline.notice.resumed': 'Pipeline resumed',
  'pipeline.notice.skipped': 'Task {seq} skipped',
  'pipeline.notice.retried': 'Task {seq} retried',
  'pipeline.notice.rebuilt': 'Rebuilt the current-stage session of task {seq}',
  'pipeline.notice.advanced': 'Task {seq} advanced',
  'pipeline.notice.teardown': 'Pipeline torn down',
  'pipeline.notice.reset': 'Team reset: {cleared} one-shot members cleared, {interrupted} interrupted',
  'pipeline.controlFailed': 'Pipeline action failed: unrecognized response. Try again.',
  'chat.pipeline.badge': 'Task {seq} · {stage}',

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
  'team.members.hint': 'Move up/down to reorder; the submitted order is the member order.',
  'team.members.empty': 'No members selected yet',
  'team.members.noneAvailable': 'All roles have joined',
  'team.members.noneEnabled': 'No enabled roles to add: disabled roles are hidden from the list.',
  'team.members.noRoles': 'No roles available yet: create one in the “Roles” view first.',
  'team.members.selectPlaceholder': 'Pick a role to join',
  'team.members.add': 'Add',
  'team.members.up': 'Move up',
  'team.members.down': 'Move down',
  'team.members.remove': 'Remove',
  // M13 (D60): per-member "session policy" tri-state — '' follows the role, task = one-shot, resident = reuse
  'team.members.lifecycle': 'Session policy',
  'team.members.lifecycle.hint':
    'Defaults to the role’s lifecycle; you can override it for a single member in this team only (the role itself is unchanged).',
  'team.members.lifecycle.follow': 'Follow role',
  'team.members.lifecycle.task': 'One-shot',
  'team.members.lifecycle.resident': 'Resident',
  'team.members.lifecycle.followHint': 'Follows the role (currently: {current})',
  'team.members.lifecycle.taskHint': 'A fresh agent is created after each task round',
  'team.members.lifecycle.residentHint': 'One session reused for the whole pipeline',
  'team.members.lifecycle.overridden': 'Overridden',
  'team.members.lifecycle.overriddenHint': 'Overrides the role default ({lifecycle})',
  'team.members.lifecycle.roleDefault': 'Role default: {lifecycle}',
  'team.members.lifecycle.roleDefaultHint': 'The role-library lifecycle (not overridden in this team)',
  'team.members.lifecycle.aria': '{name} session policy: currently {current}',
  'team.members.lifecycle.candidate': '{name} ({roleDefault})',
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
  'team.nameError.required.summary': 'Team name cannot be empty',
  'team.nameError.required.hint': 'Enter at least one character (spaces and duplicates are allowed).',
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
