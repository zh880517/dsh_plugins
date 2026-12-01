// Client 半入口占位（M1-1）：本任务只交付 Host 数据层与 REST，这里唯一目的是
// 让 build 产出可装载的 client.js。配置页（sidebar.panellist + main）、群聊页签、
// @按钮等槽位注册由 M2 之后的 Client 任务实现（设计 §11）。
export const inject = ['slots', 'locale'];

export function apply(_ctx: any): void {
  // 故意不注册任何槽位。
}
