/*
 * 「GitHub 加速」的 IP 表草稿与校验：本地草稿、显式保存、逐条探测结论与行操作。
 *
 * 为什么单独成文件：AccelView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只管表内容与校验结论；真正写 hosts 的重写 / 刷新候选仍在视图里编排。
 *
 * 外部触点全部注入：域内不反向引用 AccelView。
 */
import { ref, watch } from 'vue'
import type { GhAccelVerifyResult, WhaleServices } from '../types/services'
import type { Flash } from './useFlash'

export function useGhAccelIpTable(opts: {
  getCfg: () => any
  getServices: () => Partial<WhaleServices>
  flash: Flash
  onPatch: (p: Record<string, any>) => void
  pendingStart: (key: string, text: string) => void
  pendingEnd: (key: string) => void
  pullOps: () => void
  getActiveTab: () => string
}) {
  // IP 表的**本地草稿**：编辑框改的是这份副本，点「保存 IP 表」才通过 emit('patch') 落盘
  // （宿主会清洗非法条目，保存后的表可能和输入框里不完全一样）。
  // 之所以不直接改 props.cfg.ghAccelIps：prop 是父级数据，子组件改写属于规范外的副作用，
  // 且脏数据会在保存前就顺着响应式链路流出去。改为「草稿 + 显式保存」，语义更清楚。
  // 同步关系：config 回推（父级 saveConfig 广播 / 打开设置加载）时重新灌入草稿 ——
  // 会覆盖未保存的编辑，这与原先直接改 prop 后被回推覆盖的行为一致。
  const ips = ref<Array<{ domain: string; ip: string }>>([])
  watch(
    () => opts.getCfg().ghAccelIps,
    (v) => {
      ips.value = Array.isArray(v)
        ? v.map((it: any) => ({ domain: String(it?.domain ?? ''), ip: String(it?.ip ?? '') }))
        : []
    },
    { immediate: true, deep: true }
  )
  // IP 表编辑框内容没保存过（用于「回到帮助 Tab 时提醒未保存」）
  const ghAccelTableDirty = ref(false)
  // IP 表校验：verifying 探测中；verify 上一次结论（null = 还没测过）
  const ghAccelVerifying = ref(false)
  const ghAccelVerify = ref<GhAccelVerifyResult | null>(null)
  // 域名+IP → 校验结论，供编辑行就地标色。同一 (域名,IP) 在表里可能重复，用组合键而非索引
  function ghIpState(domain: string, ip: string): 'ok' | 'bad' | 'stale' | '' {
    const v = ghAccelVerify.value
    if (!v || !domain || !ip) return ''
    const hit = v.results.find((r) => r.domain === domain && r.ip === ip)
    if (!hit) return ''
    // 不可达但正是 DNS 此刻的答案：多为探测抖动，标黄提醒而不是红（红会诱导用户误删好 IP）
    if (hit.ok) return 'ok'
    return v.bad.some((r) => r.domain === domain && r.ip === ip) ? 'bad' : 'stale'
  }
  // 校验标记的短文案：空态不占位（返回空串），行里只用一个小圆点式文字
  function ghIpStateText(s: string) {
    if (s === 'ok') return '可用'
    if (s === 'bad') return '不可用'
    if (s === 'stale') return '待复查'
    return ''
  }
  function saveGhAccelIps() {
    // 保存的是本地草稿；非法条目由宿主清洗（会被丢），回推后草稿跟着刷新
    opts.onPatch({ ghAccelIps: ips.value })
    ghAccelTableDirty.value = false
    ghAccelVerify.value = null // 表变了，上次校验结论作废，否则行标色会张冠李戴
    opts.flash.err = false
    opts.flash.msg = 'IP 表已保存' + (opts.getCfg().ghAccelOn ? '；如需让新表生效请点「重新写入 hosts」' : '；开启加速后生效')
  }
  // 校验 IP 表：逐条探测，把不可达的挑出来。只出结论不改表，删不删由用户点「清除不可用」决定
  async function doVerifyGhAccelIps() {
    if (ghAccelVerifying.value || !opts.getServices().ghAccelVerifyIps) return
    if (!ips.value.length) {
      opts.flash.err = true
      opts.flash.msg = 'IP 表是空的，先点「刷新 IP 表」或手动添加'
      return
    }
    ghAccelVerifying.value = true
    opts.flash.msg = ''
    opts.pendingStart('verify', '校验中…')
    opts.pullOps()
    try {
      const r = await opts.getServices().ghAccelVerifyIps!(ips.value)
      ghAccelVerify.value = r
      opts.flash.err = false
      const good = r.results.length - r.bad.length - r.stale.length
      opts.flash.msg = '校验完成：' + good + ' 条可用'
        + (r.bad.length ? '，' + r.bad.length + ' 条不可用（可点「清除不可用」）' : '')
        + (r.stale.length ? '，' + r.stale.length + ' 条探测失败但仍是当前 DNS 解析结果（建议保留）' : '')
    } catch (err: any) {
      opts.flash.err = true
      opts.flash.msg = '校验失败：' + String(err?.message || err)
    } finally {
      ghAccelVerifying.value = false
      opts.pendingEnd('verify')
      opts.pullOps()
    }
  }
  // 清除校验判定为不可用的条目（只删 bad，stale 保留）。删完要落盘，开了加速还需重写 hosts 生效
  function dropBadGhAccelIps() {
    const v = ghAccelVerify.value
    if (!v || !v.bad.length) return
    const drop = new Set(v.bad.map((r) => r.domain + '\u0000' + r.ip))
    const before = ips.value.length
    ips.value = ips.value.filter((it) => !drop.has(String(it.domain) + '\u0000' + String(it.ip)))
    const removed = before - ips.value.length
    opts.onPatch({ ghAccelIps: ips.value })
    ghAccelVerify.value = null
    ghAccelTableDirty.value = false
    opts.flash.err = false
    opts.flash.msg = '已清除 ' + removed + ' 条不可用 IP'
      + (opts.getCfg().ghAccelOn ? '；请点「重新写入 hosts」让新表生效' : '')
  }
  function addGhAccelRow() {
    ips.value.push({ domain: '', ip: '' })
    ghAccelTableDirty.value = true
    ghAccelVerify.value = null
  }
  function removeGhAccelRow(i: number) {
    ips.value.splice(i, 1)
    ghAccelTableDirty.value = true
    ghAccelVerify.value = null
  }
  // 离开帮助 Tab 就丢掉校验结论：探测结果有时效，下次进来重新测，避免用旧结论标色误导
  watch(() => opts.getActiveTab(), (k) => { if (k !== 'help') ghAccelVerify.value = null })

  return {
    ips, ghAccelTableDirty, ghAccelVerifying, ghAccelVerify,
    ghIpState, ghIpStateText, saveGhAccelIps, doVerifyGhAccelIps, dropBadGhAccelIps,
    addGhAccelRow, removeGhAccelRow,
  }
}
