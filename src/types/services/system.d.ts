// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// 系统交互类结果：更新检查、挂件操作、任务栏状态与诊断日志。
export interface UpdateCheckResult {
  ok: boolean
  fresh?: boolean
  at?: number
  current?: string
  latest?: string
  hasUpdate?: boolean
  // 本次实际命中的地址：官方直连或 ghfast 代理（排障时能看出走的是哪条）
  source?: string
  error?: string
}

export interface WidgetResult {
  ok: boolean
  error?: string | null
}

export interface DebugLogResult {
  // 日志文件绝对路径（非 dev 为空串）
  path: string
  // 日志末尾内容（非 dev 为空串）
  text: string
}

export interface TaskbarState {
  state: 'visible' | 'hidden' | 'none'
  // 'left' | 'top' | 'right' | 'bottom'，未识别到时为空串
  edge: string
  // 任务栏厚度（DIP，px）；未识别到时为 0
  thickness: number
}
