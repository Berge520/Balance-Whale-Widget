// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// 多厂商模型（余额 / 额度 / 本地会话统计）的配置、模板与查询结果。
import type { CodexWindows } from './codex'

// —— 多厂商模型（余额 / 额度 / 本地会话统计） ——
// 单个模型的「配置」（持久化在 whale:config.models 里，密钥另存加密存储）。
// kind='balance' 表示接口给的是钱，'quota' 表示订阅额度（接口给的是窗口用量%），
// 'codex' 表示本机 Codex 会话统计（读 ~/.codex 的会话日志，单位 token，无接口无密钥）。
// 字段路径支持 a.b[0].c 形式；scale / usedScale 是取到值之后的乘数（接口单位与展示单位不一致时用）。
export interface WhaleModel {
  id: string
  // 厂商模板 key（见 constants.js 的 MODEL_TEMPLATES），只用于预填与展示，不影响查询
  tpl: string
  name: string
  kind: 'balance' | 'quota' | 'codex'
  currency: 'CNY' | 'USD'
  // 认证方式：'bearer' → Authorization: Bearer {key}；'raw' → Authorization: {key}
  auth: 'bearer' | 'raw'
  // 余额接口；含 {base} 时用 baseUrl 替换（OpenAI 兼容中转站）
  url: string
  baseUrl: string
  path: string
  scale: number
  // 「已用额度」来自另一个接口时填（余额 = path - usedPath * usedScale，如 OpenRouter）
  usedUrl: string
  usedPath: string
  usedScale: number
  usedPctPath: string
  remainPctPath: string
  remainPath: string
  totalPath: string
  resetPath: string
  // 多窗口额度（OpenCode Go 的 5h/周/月、MiniMax 的 5h/周）：字段与顶层同构，只多 key/label。
  // 只由模板预填，设置页不提供编辑；空数组 = 单窗口，按顶层字段取值
  windows: QuotaWindowSpec[]
  lowAlertOn: boolean
  lowAlertAmount: number
}

// 订阅额度的单个窗口定义（配置侧）
export interface QuotaWindowSpec {
  key: string
  label: string
  usedPctPath?: string
  remainPctPath?: string
  remainPath?: string
  totalPath?: string
  resetPath?: string
}

// 订阅额度的单个窗口查询结果
export interface QuotaWindow {
  key: string
  label: string
  // 已用百分比（0–100）
  usedPct: number
  // 该窗口的重置时刻（毫秒时间戳，0 = 接口没给）
  resetAt: number
}

// 厂商模板：字段与 WhaleModel 同构但可缺省（缺的由宿主回默认）
export interface WhaleModelTemplate extends Partial<WhaleModel> {
  name: string
  kind: 'balance' | 'quota' | 'codex'
  currency: 'CNY' | 'USD'
  // 该模板必须填 Base URL（如 OpenAI 兼容中转站）
  needsBaseUrl?: boolean
  // 内置模板（DeepSeek 本身），不可删
  builtin?: boolean
}

// 模型列表里的一行（含内置 DeepSeek）：余额/额度是查询结果，不是配置
export interface WhaleModelRow {
  id: string
  name: string
  kind: 'balance' | 'quota' | 'codex'
  currency: string
  builtin: boolean
  // 余额（原币种）；未查询到为 null
  balance: number | null
  // 由相邻两次余额差估算的今日已用
  todayUsage: number | null
  // 额度类：已用百分比
  usedPct: number | null
  // 额度重置时刻（毫秒时间戳，0 = 接口没给）
  resetAt: number
  // 额度类且接口给了多个窗口时非空（首个窗口即 usedPct / resetAt 那一条）
  windows: QuotaWindow[] | null
  // Codex 本地会话类（kind='codex'）：今日 token 与本月累计 token
  tokens: number | null
  monthTokens: number | null
  // Codex 订阅窗口（5h / 周）：日志里有 rate_limits 才非空，API-key 计费时为 null
  codexWindows: CodexWindows | null
  // 上次查询成功时刻（毫秒时间戳）
  at: number
  error: string
  lowAlertOn: boolean
  lowAlertAmount: number
}

export interface WhaleModelsResult {
  list: WhaleModelRow[]
  mainModelId: string
}

export interface WhaleModelTemplatesResult {
  templates: Record<string, WhaleModelTemplate>
  max: number
  mainModelId: string
}

// 单个模型的查询结果（设置页「测试」用，不落库）
export interface ModelBalanceResult {
  ok: boolean
  balance?: number
  usedPct?: number
  resetAt?: number
  // 多窗口额度接口（OpenCode Go / MiniMax）返回的全部窗口；首个窗口即 usedPct / resetAt
  windows?: QuotaWindow[]
  // Codex 本地会话统计（kind='codex'）：今日 token 与本月累计 token
  tokens?: number
  monthTokens?: number
  currency?: string
  error?: string
  code?: string
}

export interface ModelSaveResult {
  ok: boolean
  id?: string
  // 该模型是否已存有密钥（用于列表上的「已配置密钥」标记）
  hasKey?: boolean
  error?: string
}
