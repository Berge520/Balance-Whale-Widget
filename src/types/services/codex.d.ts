// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// Codex 本地会话统计结果（读 ~/.codex 的会话日志，单位 token）。
export interface CodexSummaryResult {
  ok: boolean
  error?: string
  home?: string
  sessions?: number
  changed?: number
  // 超大（> 32MB）被跳过的会话文件数
  skipped?: number
  // 本轮预算（文件数 / 字节数）用尽，剩余文件下一轮补扫
  deferred?: boolean
  todayTokens?: number
  monthTokens?: number
  totalTokens?: number
  outTokens?: number
  reasonTokens?: number
  cachedTokens?: number
  turns?: number
  // 近 31 天明细（索引 0 是今天），设置页按 7/14/30 档位取尾部
  days31?: { date: string; tokens: number; turns: number }[]
  byModel?: Record<string, { tokens: number; out: number; reason: number; cached: number; turns: number }>
  // 订阅窗口（5h / 周）：来自日志里的 rate_limits，只有 ChatGPT 订阅 provider 才有值
  windows?: CodexWindows | null
  rateLimitsTs?: number
}

// 单个订阅窗口：usedPct 可能为 null（日志只给了重置时间），resetAt 是换算好的绝对时间戳
export interface CodexWindow {
  usedPct: number | null
  resetAt: number | null
  windowMinutes: number | null
  label: string
}
export interface CodexWindows {
  primary: CodexWindow | null
  secondary: CodexWindow | null
  planType: string
  limitName: string
  reached: string
}
