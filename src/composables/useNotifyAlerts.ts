/*
 * 「提醒与通知」的提醒开关联动 / 提醒音音量 / 提醒文案：三态音量、整份文案保存与恢复默认。
 *
 * 为什么单独成文件：NotifyView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只读写 cfg.alerts / cfg.alertVols 并上抛 patch，真正的落盘与回填由父级负责。
 *
 * 外部触点全部注入：域内不反向引用 NotifyView。
 */
import { computed, onUnmounted, ref } from 'vue'
import { useFlashShow } from './useFlash'
import { useFold } from './useFold'
import type { AlertRole } from '../types/services'

export function useNotifyAlerts(opts: {
  getCfg: () => any
  getAlertRoles: () => AlertRole[]
  getRoleLabel: (r: AlertRole) => string
  onPatch: (p: Record<string, any>) => void
  onSaveAlerts: (alerts: Record<string, string> | null) => void
}) {
  // —— 四类提醒开关的联动 ——
  // 打开「今日预算提醒」时补一个可用金额，避免开关开着但金额为 0（等于不提醒）
  function onBudgetToggle(on: boolean) {
    const cfg = opts.getCfg()
    const amount = cfg.budgetAmount > 0 ? cfg.budgetAmount : 10
    opts.onPatch({ budgetOn: on, budgetAmount: on ? amount : cfg.budgetAmount })
  }
  // 同理：打开「余额大幅波动通知」时补一个可用阈值，避免开关开着但阈值为 0
  function onDropToggle(on: boolean) {
    const cfg = opts.getCfg()
    const amount = cfg.dropAlertAmount > 0 ? cfg.dropAlertAmount : 5
    opts.onPatch({ dropAlertOn: on, dropAlertAmount: on ? amount : cfg.dropAlertAmount })
  }

  // —— 提醒音独立音量（三态：跟随全局 / 独立生效，语义对齐悬浮窗 alertVolumeOf） ——
  // 展示值：未显式设置（volSet=false）时显示全局音量当「跟随值」，滑块以此为起点
  function alertVolShown(r: AlertRole): number {
    const cfg = opts.getCfg()
    if (cfg.alertVols[r].volSet) return cfg.alertVols[r].vol
    return typeof cfg.vol === 'number' && isFinite(cfg.vol) ? cfg.vol : 0.9
  }
  function alertVolSummary(r: AlertRole): string {
    const av = opts.getCfg().alertVols[r]
    return av.volSet ? Math.round(av.vol * 100) + '%' : '跟随 ' + Math.round(alertVolShown(r) * 100) + '%'
  }
  // 拖动 = 显式设置（volSet=true，此后不再跟随全局）；「恢复」= 回到跟随（音量复位默认 100%）
  function setAlertVol(r: AlertRole, v: number, set: boolean) {
    const n = Number(v)
    const vol = Math.round(Math.min(1, Math.max(0, isFinite(n) ? n : 0)) * 100) / 100
    const av = opts.getCfg().alertVols
    // 整份传：宿主 patchConfig 按 alertVols 键整体归一化。浅拷贝防 reactive 代理过 contextBridge
    opts.onPatch({
      alertVols: {
        low: { ...av.low, vol: r === 'low' ? vol : av.low.vol, volSet: r === 'low' ? set : av.low.volSet },
        budget: { ...av.budget, vol: r === 'budget' ? vol : av.budget.vol, volSet: r === 'budget' ? set : av.budget.volSet },
        peak: { ...av.peak, vol: r === 'peak' ? vol : av.peak.vol, volSet: r === 'peak' ? set : av.peak.volSet },
        pass: { ...av.pass, vol: r === 'pass' ? vol : av.pass.vol, volSet: r === 'pass' ? set : av.pass.volSet },
      },
    })
  }
  function resetAlertVol(r: AlertRole) {
    setAlertVol(r, 1, false)
  }
  function onAlertVolInput(r: AlertRole, e: Event) {
    setAlertVol(r, Number((e.target as HTMLInputElement).value), true)
  }
  // 提醒文案编辑：整份传出（宿主按 alerts 键整体归一化），只改目标键，其余保持原值
  function onAlertEdit(key: string, e: Event) {
    const alerts: Record<string, string> = {}
    const cfg = opts.getCfg()
    for (const f of ALERT_FIELDS) alerts[f.key] = String(cfg.alerts[f.key] || '')
    alerts[key] = (e.target as HTMLTextAreaElement).value
    opts.onPatch({ alerts })
  }

  // —— 提醒文案（低余额 / 今日预算 / 峰谷切换 / 鼠标穿透四类自动提醒的气泡与系统通知文案） ——
  // 模板按行映射到气泡三行：第 1 行标题 / 第 2 行大字 / 第 3 行说明；系统通知取全文（换行合并成一行）
  const ALERT_FIELDS: Array<{ key: string; label: string; hint: string }> = [
    { key: 'low', label: '低余额预警', hint: '余额低于预警阈值时提醒；{balance} = 当前余额，{threshold} = 预警阈值' },
    { key: 'budget', label: '今日预算', hint: '今日用量超出预算时提醒；{used} = 今日已用，{budget} = 预算额，{over} = 超出金额' },
    { key: 'peakOn', label: '进入峰时', hint: '进入高峰时段时提醒；{schedule} = 峰时时段表（如 峰时9-12/14-18点）' },
    { key: 'peakOff', label: '进入谷时', hint: '进入低谷时段时提醒；{schedule} = 峰时时段表（如 峰时9-12/14-18点）' },
    { key: 'passOn', label: '穿透开启', hint: '开启鼠标穿透时提醒（无占位符）' },
    { key: 'passOff', label: '穿透关闭', hint: '关闭鼠标穿透时提醒（无占位符）' },
  ]
  // 整份提醒文案的回执：3s 自动消失（本卡最长文案也短，无需 4s）
  const { flash: alertFlash, show: alertFlashShow, clear: alertFlashClear, stop: alertFlashStop } = useFlashShow(3000)
  const alertResetConfirm = ref(false)
  // 保存：整份交给宿主清洗（去空白 / 丢空行 / 限长），再回读一次拿到清洗后的结果
  // （回填 + 落盘由父级 applyConfig 负责，本卡只把要保存的整份内容上抛）
  function saveAlerts() {
    alertResetConfirm.value = false
    const alerts: Record<string, string> = {}
    const cfg = opts.getCfg()
    for (const f of ALERT_FIELDS) alerts[f.key] = String(cfg.alerts[f.key] || '')
    alertFlashShow('已保存')
    opts.onSaveAlerts(alerts)
  }
  // 恢复默认：整组传 null，由宿主填回内置文案。同样会覆盖全部自定义文案，先要一次二次确认
  function resetAlerts() {
    if (!alertResetConfirm.value) {
      alertResetConfirm.value = true
      alertFlashClear()
      return
    }
    alertResetConfirm.value = false
    alertFlashShow('已恢复默认文案')
    opts.onSaveAlerts(null)
  }

  // 提醒音音量折叠：4 条滑块默认全「跟随全局」，多数人一次都不会拖，却常驻铺满卡片尾部。
  // 默认收起成一行摘要（「全部跟随全局（x%）」/「低余额 60% · 其余跟随全局」），点标题才铺开滑块 ——
  // 摘要在任何状态下都在播报当前音量口径，不会「藏了就等于没有」。纯展示态、不给父级
  const volFold = useFold('vol', false)
  // 摘要文案：全跟随 → 一行「全部跟随全局（x%）」；有独立项 → 「低余额 60% · 其余跟随全局（x%）」
  const volSummary = computed(() => {
    const follow = '跟随全局（' + Math.round(alertVolShown(opts.getAlertRoles()[0]) * 100) + '%）'
    const parts: string[] = []
    for (const r of opts.getAlertRoles()) {
      const av = opts.getCfg().alertVols[r]
      if (av.volSet) parts.push(opts.getRoleLabel(r) + ' ' + Math.round(av.vol * 100) + '%')
    }
    if (!parts.length) return '全部' + follow
    return parts.join(' · ') + ' · 其余' + follow
  })

  // 与上次回填的内容比对，用于「未保存」提示。基线由父级 applyConfig 后经 syncAlertsBaseline 写入
  const alertsBaseline = ref<string | null>(null)
  const alertsDirty = computed(() => alertsBaseline.value !== null && JSON.stringify(opts.getCfg().alerts) !== alertsBaseline.value)
  function syncAlertsBaseline() {
    alertsBaseline.value = JSON.stringify(opts.getCfg().alerts)
  }

  // 离开即清掉提醒文案回执的定时器（子块自己的定时器由它 stop），避免组件销毁后回调写到已卸载的 reactive 上
  onUnmounted(alertFlashStop)

  return {
    onBudgetToggle, onDropToggle,
    alertVolShown, alertVolSummary, setAlertVol, resetAlertVol, onAlertVolInput,
    onAlertEdit, ALERT_FIELDS, alertFlash, alertResetConfirm, saveAlerts, resetAlerts,
    volFold, volSummary, alertsBaseline, alertsDirty, syncAlertsBaseline,
  }
}
