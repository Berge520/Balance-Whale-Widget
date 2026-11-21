// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// 待办清单与专注轮次统计（whale:todo / whale:focus）。
// —— 待办清单（whale:todo） ——
// 编辑面只有设置页；挂件页只做勾选完成 / 设为专注（走 ipc 的 whale:todo）。
export interface TodoItem {
  id: string
  text: string
  done: boolean
  // 创建时间戳（epoch ms）
  at: number
  // 完成时间戳；未完成恒为 0
  doneAt: number
  // 预估番茄轮数（0 = 未设置，1–99 有效）
  est: number
  // 实际完成轮数（挂件专注结束时自动 +1）
  rounds: number
  // 这条待办自己的计时方式：'down' 倒计时 / 'up' 正计时 / '' 不计时（挂件点「开始」按它启动）
  tm: 'down' | 'up' | ''
  // 倒计时分钟数（1–600；tm 不是 'down' 时无意义）
  mins: number
  remindOn: boolean
  remindKind: 'once' | 'daily' | 'weekdays' | 'weekly'
  remindAt: number
  remindDow: number
  // 两套提醒幂等位：remindedFor = 挂件气泡已展示到的到点时刻；
  // notifiedFor = 系统通知/邮件已处理到的到点时刻（老数据缺省时按 remindedFor 回填）
  remindedFor: number
  notifiedFor: number
}
export interface TodoState {
  items: TodoItem[]
  // 当前专注目标 id；空串 = 没设
  focusId: string
}
export interface TodoLimits {
  // 单条文本上限（字符）
  textMax: number
  // 总条数上限
  max: number
}
export interface TodoMutateResult {
  ok: boolean
  // 操作后的整份清单（失败时也回传，界面据此回填）
  todo: TodoState
  error?: string
}

// —— 专注轮次统计（whale:focus） ——
export interface FocusDayStat {
  date: string
  // 完成轮次
  r: number
  // 专注分钟
  m: number
}
export interface FocusStatsResult {
  // 最近 days 天（含今天，按日期升序），没有记录的天补 0
  series: FocusDayStat[]
  today: { r: number; m: number }
  // series 窗口内的合计（与图上柱对得上）
  total: { r: number; m: number }
  // 连续有记录的天数；今天还没记录时从昨天开始数
  streak: number
  // 实际统计窗口天数（1..366）
  days: number
  // 今天每条待办的专注轮次：{ [todoId]: 轮数 }
  todayByTodo: Record<string, number>
}

// 一次完成的专注会话（「专注记录」列表用）
export interface FocusSession {
  // 明细主键（宿主生成，同 id 去重 —— 页面重复上报同一轮不会记两条）
  id: string
  // 会话归属的本地日期（YYYY-MM-DD），跨零点时与 t 的 UTC 日期可能不同
  d: string
  // 开始时刻（毫秒）
  s: number
  // 结束时刻（毫秒）：走完是预定终点，中途放弃是按下按钮那一刻
  t: number
  // 这一段投入的分钟数
  m: number
  // 计时方式：down 倒计时 / up 正计时 / at 定时
  k: 'down' | 'up' | 'at'
  // 休息轮（两轮之间的缓冲）：1 = 是
  b?: number
  // 中途放弃：1 = 是
  a?: number
  // 算不算「一轮」：宿主按唯一口径派生（倒计时走完、非休息、非放弃），页面只读不自己数
  round?: number
  // 完成时挂在哪个待办上（任务删除后仍保留当时快照）
  todoId?: string
  todoText?: string
}
