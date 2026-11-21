// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// GitHub 加速（hosts 方案）与节假日表。
// —— GitHub 加速（hosts 方案） ——
// 实际状态：读 hosts 文件现算；on = 标记块完整（尾标记在头标记之后），active = 块内解析出的生效域名
export interface GhAccelStatus {
  ok: boolean
  on: boolean
  // 头标记在、尾标记不在：块被截断/改坏，内容不生效且会留下残留（提示「重新写入 hosts」）
  broken?: boolean
  // 块被其它工具挤出文件最前（对方在本插件之后又写 hosts），first-match 被抢、加速失效
  degraded?: boolean
  active: string[]
  hostsPath: string
  error?: string
}
// 块之外已存在的目标域名条目（first-match 解析会覆盖本插件的块）
export interface GhAccelConflict {
  domain: string
  ip: string
  line: string
  // 按条目特征猜的「是哪类工具写的」（回环 IP = 本地反代类）；判不准时为空串
  writer?: string
}
// 最近一次 IP 获取的来源追踪（内存态，重开插件清空）：回答「每个域名的 IP 通过什么方式、从哪里获取」
export interface GhAccelTrace {
  at: number
  // 本次 DoH 实时解析中实际返回过 A 记录的 DoH 入口（域名或直连 IP 形式）
  dohResolvers: string[]
  // DoH 实时解析出的逐域名 IP（并集，未过探测）；只含配置了实时解析的域名（主站 + 高频入口）
  dohByDomain: Record<string, string[]>
  // 上面每个 IP 具体由哪家 DoH 解析出（阿里 DNS / Cloudflare / Google），支撑「来源」列点名到厂商
  dohOrigin: Record<string, string>
  // 刷新用到的社区源 URL（GitHub520 主源或镜像），空 = 本次没刷新
  refreshUrl: string
  // 每个域名最终选中的 IP + 来源（带具体出处，如「DoH 实时解析 · 阿里 DNS」「社区源表 · raw.hellogithub.com」）
  byDomain: Record<string, { ip: string; source: string }>
}
// 一次 GitHub 加速操作（开启 / 关闭 / 刷新 / 校验 / 检测）的步骤记录，供「GitHub 加速日志」回看
export interface GhAccelOpStep {
  // 这一步在干什么，如「拉取社区源 raw.hellogithub.com」
  text: string
  // done 正常完成 / fail 失败 / skip 跳过（条件不满足，非错误） / running 进行中
  state: 'done' | 'fail' | 'skip' | 'running'
  // 结果与关键数据，如「命中 13 个域名（源共 21 条目标条目）」
  detail: string
}
export interface GhAccelOpLog {
  id: number
  at: number
  // 操作名，如「刷新 IP 表（拉取社区源）」
  title: string
  // running 进行中；ok 成功；fail 失败；cancel 用户取消（UAC 点否）
  state: 'running' | 'ok' | 'fail' | 'cancel'
  // 一句话总结结果，running 时为空
  summary: string
  // 总耗时 ms，未结束时为 0
  ms: number
  steps: GhAccelOpStep[]
}
// 开启/关闭结果；canceled = UAC 被取消；already = 关闭时 hosts 里本来就没块（没弹 UAC）
export interface GhAccelOpResult {
  ok: boolean
  canceled?: boolean
  already?: boolean
  error?: string
  // 实际写入 hosts 的 IP 表（开启时可能已刷新 + 过滤不可达，与传入的表不同）
  ips?: Array<{ domain: string; ip: string }>
}
// 一键刷新结果：updated = 新 IP 表，total = 源里目标域名条目数，skipped = 源里没有、保留旧值的域名数
export interface GhAccelRefreshResult {
  ok: boolean
  updated?: Array<{ domain: string; ip: string }>
  total?: number
  skipped?: number
  // 候选链给的 IP 探测不通的条数；unreachable 中旧值复验也不通、最终未写入的条数看 dropped
  unreachable?: number
  dropped?: number
  error?: string
}
// 连通性自检结果：ms = 往返耗时，status = HTTP 状态
export interface GhAccelProbeResult {
  ok: boolean
  ms: number
  status?: number
  error?: string
}
// 节假日表状态：updated=是否已联网更新过；years=当前覆盖的年份（内置 ∪ 覆盖层）；
// builtinYears=内置表年份；sources=各年份命中的源序号（0 起）
export interface HolidayStatus {
  updated: boolean
  fetchedAt: number
  total: number
  years: string[]
  builtinYears: string[]
  sources: Record<string, number>
}
// 节假日表更新结果：ok=false 时看 error（网络/数据源异常或写存储失败）；
// added=本次相比原覆盖层新增的天数；failed=拉取失败的年份
export interface HolidayUpdateResult {
  ok: boolean
  added?: number
  total?: number
  years?: string[]
  sources?: Record<string, number>
  failed?: number[]
  error?: string
}
// IP 表校验结果：results = 每条逐项探测结论；bad = 不可达（建议删除）；
// stale = 不可达但命中当前实时 A 记录（多为探测抖动，界面不推荐删除）
export interface GhAccelVerifyItem {
  domain: string
  ip: string
  ok: boolean
}
export interface GhAccelVerifyResult {
  ok: boolean
  results: GhAccelVerifyItem[]
  bad: GhAccelVerifyItem[]
  stale: GhAccelVerifyItem[]
  checkedAt: number
}
