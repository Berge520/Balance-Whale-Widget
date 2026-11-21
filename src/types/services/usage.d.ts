// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// 账本用量、今日模型占比、手动校准与 CSV 导入导出。
// 今日单个模型的用量（令牌模式）：amount 按内置单价算出的金额（元），tokens 为该模型总 token
export interface ModelUsageRow {
  model: string
  amount: number
  tokens: number
}

export interface TodayModelsResult {
  ok: boolean
  models?: ModelUsageRow[]
  amount?: number
  tokens?: number
  error?: string
}

export interface UsageHistoryResult {
  currency: string
  days: Array<{ date: string; usage: number }>
  // 今日被防误判拦下、未计入用量的余额变动合计（赠送额度到期/被收回、异常跳变）
  todayAdjust?: number
  // 最近一次未计入变动的原因与时间（ISO）
  lastAdjustWhy?: string
  lastAdjustAt?: string
  // 额度「不重置」口径的累计已用（归档累计 + 今天）
  cumUsed?: number
}

// 账本明细里的单条记录。kind='adjust' 是「被判定为非消费、未计入用量」的余额变动，
// kind='calibrate' 是手动校准今日已用；两类字段不同，故都标可选（按 kind 取用）。
export interface LedgerDetailEntry {
  at: string
  kind: 'adjust' | 'calibrate'
  // adjust：变动金额（正数）与原因；calibrate：校准前/后金额
  amount?: number
  why?: string
  from?: number
  to?: number
}

export interface LedgerDetailDay {
  date: string
  usage: number
  entries: LedgerDetailEntry[]
}

export interface UsageDetailResult {
  currency: string
  days: LedgerDetailDay[]
  // 区间内用量合计
  total: number
}

export interface CalibrateResult {
  ok: boolean
  // 校准前/后的今日已用
  from?: number
  to?: number
  // 当前未计入用量的变动合计
  todayAdjust?: number
  error?: string
}

export interface UsageCsvResult {
  ok: boolean
  // 用户取消保存对话框
  canceled?: boolean
  // 保存成功后的绝对路径
  path?: string
  error?: string
}

export interface UsageCsvImportResult {
  ok: boolean
  // 用户取消文件选择对话框
  canceled?: boolean
  // 导入文件路径
  path?: string
  error?: string
  // 成功合并的行数
  imported?: number
  // 忽略的非法行数（表头不计）
  invalid?: number
  // 合并后账本保留的天数
  kept?: number
  // 合并后账本覆盖的日期范围
  from?: string
  to?: string
}
