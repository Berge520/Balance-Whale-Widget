// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// 按压气泡模型：配置里的 bubble 字段、点击序列与可复用模块库。
// 按压气泡模型（上游「自定义泡泡」）：v 固定 1（结构版本）。items 是点击序列（首次 + 再次…），
// 每步是单选 WhaleBubbleBubble 或并列 WhaleBubbleChoice；lib 是可复用的模块库。
// tapAdvance / dwell / dragLines 是本模型自带的交互项，与顶层同名键各管各。
export interface WhaleBubble {
  v: 1
  on: boolean
  items: WhaleBubbleStep[]
  lib: WhaleBubbleLibItem[]
  // 点角色是否推进泡泡队列（上游默认关）
  tapAdvance: boolean
  // 泡泡停留秒数（3–60）
  dwell: number
  // 本模型自带的拖拽台词（空 = 回退顶层 dragLines）
  dragLines: string[]
  // 固定文案池：time/timeEarly/timeMorning/timeEve 是报时四池（{t} = 当前时间），
  // gifFail 是动图加载失败时的顶替文案；不走抽签，挂件按当前时段取词
  system: Record<string, string[]>
}

// 一个步骤：单选泡（有 modules）或并列候选（kind='choice'，有 options）
export type WhaleBubbleStep = WhaleBubbleBubble | WhaleBubbleChoice

// 单个泡：kind 恒为 'custom'（上游出口形态），modules 是模块扁平数组（用 row 键表达行分组）
export interface WhaleBubbleBubble {
  kind?: 'custom'
  modules: WhaleBubbleMod[]
}

// 并列泡：按权重 w（1–99，缺省 1）抽一个候选项
export interface WhaleBubbleChoice {
  kind: 'choice'
  options: WhaleBubbleOption[]
}

export interface WhaleBubbleOption {
  w?: number
  item: WhaleBubbleBubble
}

// 模块库条目：另存一个模块复用（name 最长 20 字）
export interface WhaleBubbleLibItem {
  id: string
  name: string
  module: WhaleBubbleMod
}

// 气泡模块：type 决定内容形态，其余为公共样式字段。行分组用 row 键（1–6）表达：
// 相邻模块 row 键相同且非空 = 同一行；单模块行 / 图片行无 row 键
export interface WhaleBubbleMod {
  type: WhaleBubbleModType
  // 公共样式
  size: number
  color?: string
  rgb?: string
  bg?: string
  bgRgb?: string
  bold?: boolean
  italic?: boolean
  ul?: boolean
  fontFamily?: string
  row?: number
  // 内容模板（含占位符，如 {balance_ds} / {expense_ds} / {status} / {countdown}）
  tpl?: string
  // text：静态文本
  text?: string
  // random：随机语句池（字符串或加权对象 { t, wt }）
  lines?: Array<string | { t: string; wt?: number }>
  // link：超链接
  url?: string
  // image：自定义气泡图下标
  imgId?: string
  // randimg：随机图片下标池
  imgs?: string[]
  // image / randimg：图片缩放（0.1–1）
  imgScale?: number
  // peak：峰/谷两态颜色、跑马灯、显示样式（mini 简式 / text 文字 / count 倒计时）
  peakColor?: string
  offColor?: string
  peakRgb?: string
  offRgb?: string
  peakBg?: string
  offBg?: string
  // peak：峰/谷底色的跑马灯（渐变底），与顶部 bgRgb 同一套配色名
  peakBgRgb?: string
  offBgRgb?: string
  peakStyle?: 'mini' | 'text' | 'count'
  // session：对话名保留字数
  len?: number
  // quota / plan：按 API 模型实例化（本插件暂无数据源，渲染显示占位「—」）
  modelId?: string
  planWin?: 'all' | '5h' | 'week' | 'month'
}

// 模块类型白名单
export type WhaleBubbleModType =
  | 'text' | 'time' | 'balance' | 'bonus' | 'recharge' | 'today' | 'peak'
  | 'session' | 'random' | 'link' | 'image' | 'randimg' | 'quota' | 'plan'
