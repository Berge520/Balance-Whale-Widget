/*
 * 「GitHub 加速」的状态卡：消息槽 / 防重入 / 表龄心跳 / hosts 实际状态 / 冲突 / 探测 / 待办文案 / 折叠态。
 *
 * 为什么单独成文件：AccelView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只持展示状态与心跳，不发任何加速动作；写 hosts / 刷新候选仍由视图编排。
 *
 * 外部触点全部注入：域内不反向引用 AccelView。
 */
import { computed, onUnmounted, ref, watch } from 'vue'
import { useFlash, type Flash } from './useFlash'
import { useFold } from './useFold'
import type { GhAccelTrace } from '../types/services'

export function useGhAccelStatus(opts: {
  getCfg: () => any
  getActiveTab: () => string
}) {
  const ghAccelFlash: Flash = useFlash()
  const ghAccelBusy = ref(false) // 防重入：UAC 弹窗或联网刷新期间按钮不可点
  // 表龄文案与「超 7 天未刷新」提醒：GitHub 的 CDN IP 会变动，旧 IP 可能已失效
  function ghAccelAgeText() {
    const t = opts.getCfg().ghAccelRefreshedAt
    if (!t) return '从未刷新'
    // 用 nowTick 而不是 Date.now()：配合下面的 60s 心跳，表龄文案会自己往前走（否则停在进页面那一刻）
    const min = Math.floor((nowTick.value - t) / 60000)
    if (min < 1) return '刚刚'
    if (min < 60) return min + ' 分钟前'
    const h = Math.floor(min / 60)
    if (h < 24) return h + ' 小时前'
    return Math.floor(h / 24) + ' 天前'
  }
  // 「现在」的分钟级心跳：表龄文案与「超 7 天未刷新」都基于 Date.now()，若只用 computed，
  // 页面开着不动就永远停在进入时的那个值 —— 挂着过夜、跨过 7 天阈值都不会自己变红，
  // 得切走再切回来才刷新。这里用一个 60s 心跳驱动重算，让提醒真的「到点就出现」。
  // 只在「帮助」Tab 选中时走跳，其它 Tab 不空转（本组件常驻，但没人看时不必算）
  const nowTick = ref(Date.now())
  let nowTimer: number | null = null
  watch(
    () => opts.getActiveTab(),
    (k) => {
      if (k === 'help') {
        nowTick.value = Date.now()
        // 页面隐藏时不刷新：隐藏期间的相对时间没人看，恢复可见后下一拍即跟上（误差 < 1 个间隔）
        if (nowTimer === null) nowTimer = window.setInterval(() => { if (document.visibilityState !== 'hidden') nowTick.value = Date.now() }, 60000)
      } else if (nowTimer !== null) {
        window.clearInterval(nowTimer)
        nowTimer = null
      }
    },
    { immediate: true }
  )
  onUnmounted(() => { if (nowTimer !== null) { window.clearInterval(nowTimer); nowTimer = null } })
  const ghAccelStale = computed(() => {
    const t = opts.getCfg().ghAccelRefreshedAt
    // 依赖 nowTick 才能随时钟重算（见上）
    return !!t && nowTick.value - t > 7 * 24 * 3600 * 1000
  })
  // hosts 实际状态（读文件现算，不依赖配置意图）；null = 还没查过
  const ghAccelActual = ref<{ on: boolean; broken?: boolean; degraded?: boolean; active: string[]; hostsPath: string } | null>(null)
  // 读 hosts 实际状态失败的原因（空串 = 没失败 / 还没读）。
  // 之前 catch 是空的：宿主 API 抛错或不存在时 ghAccelActual 永远是 null，
  // 「实际状态」就永久停在「读取中…」—— 用户以为在加载，实际早就失败了，且没有任何提示
  const ghAccelLoadErr = ref('')
  // 块之外已存在的目标域名条目（其它工具也写 hosts；本插件的块写在最前，会压过它们）
  const ghAccelConflicts = ref<Array<{ domain: string; ip: string; line: string; writer?: string }>>([])
  // 冲突条目里认出「是哪类工具写的」的那些结论（去重后用、号连起来）；全认不出时为空串，
  // 模板据此退回中性说法。宿主只对高置信特征给结论（回环 IP = 本地反代类），见 hosts.js guessWriter
  const ghAccelConflictWriters = computed(() => {
    const s = new Set<string>()
    for (const c of ghAccelConflicts.value) if (c.writer) s.add(c.writer)
    return Array.from(s).join('、')
  })
  const ghAccelProbe = ref<{ ok: boolean; ms: number; status?: number; error?: string } | null>(null)
  const ghAccelProbing = ref(false)
  // 全局「手势已发出、还在等结果」标记：键是动作名（probe / refresh / reapply / verify / dropBad），
  // 值是按钮上就地显示的文案。之前只有一个 ghAccelBusy 布尔，所有按钮一起变灰但不说明
  // **是哪一个**在跑、跑到哪一步 —— 用户点「刷新 IP 表」看到三个按钮全灰，第一反应是「卡了」。
  // 每个动作只标自己，并按需把宿主 op 日志里的实时步骤拼进来，让等待可见。
  // 开关（checkbox）与「打开/关闭」仍走 ghAccelBusy，因为那是状态变更不是一次性动作
  const ghAccelPending = ref<Record<string, string>>({})
  function ghPendingStart(key: string, text: string) {
    ghAccelPending.value = { ...ghAccelPending.value, [key]: text }
  }
  function ghPendingText(key: string) {
    return ghAccelPending.value[key] || ''
  }
  function ghPendingEnd(key: string) {
    const next = { ...ghAccelPending.value }
    delete next[key]
    ghAccelPending.value = next
  }
  const ghAccelIpsFold = ref(false)
  // 「获取方式」高级区折叠态：默认收起，不干扰普通用户
  const ghAccelSrcFold = ref(false)
  // 整张卡片默认折叠：本卡在「帮助」Tab 里块头最大（开关 + 状态 + 四个折叠区 + 日志），
  // 而它对多数用户是「配一次就不再动」的功能。默认收起来只留一行标题，
  // 帮助 Tab 的其它卡（使用帮助 / 关于与更新）不再被它挤到屏幕外。
  // 与本文件其它 xFold 同约定：true = 内容展开，false = 收起（初值即默认折叠）
  const ghAccelCardFold = useFold('ghAccel', false)
  // 「是否已经加载过」：整卡折叠时不发任何请求（读 hosts、扫冲突、拉源表清单），
  // 首次展开才加载一次。用独立布尔而不是复用 ghAccelCardFold —— 折叠/展开会来回切，
  // 已经拿到的数据没必要丢掉重取（读 hosts 是异步 IO + 扫全文件冲突，不便宜）。
  const ghAccelLoaded = ref(false)
  // 卡片顶部那段原理说明的折叠态：同样默认收起 —— 普通用户只想点开关，
  // 原理（hosts 改写 / UAC / 探测校验）属于想了解再看的补充信息
  const ghAccelIntroFold = ref(false)
  // 最近一次 IP 获取的来源追踪：每个域名最终 IP 从哪来（DoH / 社区源表 / 当前表 / 兜底）
  const ghAccelTrace = ref<GhAccelTrace | null>(null)
  // 「来源」列按层级上色：拿到的 IP 越新鲜越可信（DoH 实时解析 / 社区源表 = 绿），
  // 退回内部兜底/源表未覆盖 = 黄，方便一眼扫出哪些域名需要处理。
  // 中间层（当前 IP 表）是用户手填的，中性不上色。
  // 宿主实际给的是带出处的长串（如「DoH 实时解析 · Cloudflare」「社区源表 · raw.hellogithub.com」），
  // 必须按前缀匹配 —— 早期写成全等比较，导致所有来源都落进默认灰、上色完全失效
  function ghTraceSrcCls(source: string) {
    const s = String(source || '')
    if (s.startsWith('DoH 实时解析') || s.startsWith('社区源表')) return 'gh-src-good'
    if (s.startsWith('内部兜底') || s.startsWith('源表未覆盖')) return 'gh-src-warn'
    return ''
  }

  return {
    ghAccelFlash, ghAccelBusy, ghAccelAgeText, ghAccelStale,
    ghAccelActual, ghAccelLoadErr, ghAccelConflicts, ghAccelConflictWriters,
    ghAccelProbe, ghAccelProbing,
    ghPendingStart, ghPendingText, ghPendingEnd,
    ghAccelIpsFold, ghAccelSrcFold, ghAccelCardFold, ghAccelLoaded, ghAccelIntroFold,
    ghAccelTrace, ghTraceSrcCls,
  }
}
