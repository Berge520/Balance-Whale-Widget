/*
 * 「用量与账本」的余额变动回显与手动校准：今日未计入金额、累计已用、校准输入与回执。
 *
 * 为什么单独成文件：UsageView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只读宿主校准接口（calibrateTodayUsage），不改账本本体；校准成功后通知父级重取趋势。
 *
 * 外部触点全部注入：域内不反向引用 UsageView。
 */
import { computed, ref } from 'vue'
import { useFlash, type Flash } from './useFlash'
import type { WhaleServices } from '../types/services'

export function useUsageCalibrate(opts: {
  getServices: () => Partial<WhaleServices>
  fmtMoney: (v: number) => string
  hhmm: (ts: number) => string
  onRefresh: () => void
}) {
  // 今日被防误判拦下的余额变动（赠送额到期/异常跳变，未计入今日已用）
  const todayAdjust = ref(0)
  // 额度「不重置」口径的累计已用（宿主归档累计 + 今天；滚动累计不受历史裁剪影响，不能自己求和）
  const cumUsed = ref(0)
  const lastAdjustWhy = ref('')
  const lastAdjustAt = ref('')
  // 手动校准今日已用
  const calibrateInput = ref<number | null>(null)
  const calibrateFlash: Flash = useFlash()
  const adjustTimeText = computed(() => {
    const t = Date.parse(lastAdjustAt.value)
    if (!isFinite(t)) return ''
    return opts.hhmm(t)
  })
  // v-model.number 清空输入框时值为 ''（未输入时为 null），两种都视为未填
  const calibrateInputEmpty = computed(() =>
    calibrateInput.value === null || (calibrateInput.value as unknown) === '')
  // 手动校准今日已用：记账漏采/误判后可直接改成真实金额，余额基准不动，之后继续实时累加
  function calibrateToday() {
    calibrateFlash.msg = ''
    calibrateFlash.err = false
    // v-model.number 清空输入框会得到 ''，Number('')===0，必须先拦掉，否则会误把用量清零
    if (calibrateInputEmpty.value) {
      calibrateFlash.err = true
      calibrateFlash.msg = '请先输入实际金额'
      return
    }
    const v = Number(calibrateInput.value)
    if (!isFinite(v) || v < 0) {
      calibrateFlash.err = true
      calibrateFlash.msg = '请输入不小于 0 的金额'
      return
    }
    try {
      const r = opts.getServices().calibrateTodayUsage?.(v)
      if (!r || !r.ok) {
        calibrateFlash.err = true
        calibrateFlash.msg = '校准失败：' + (r?.error || '宿主 API 不可用')
        return
      }
      calibrateFlash.msg = `已将今日已用校准为 ${opts.fmtMoney(r.to ?? v)}（原 ${opts.fmtMoney(r.from ?? 0)}），之后余额继续实时记账`
      calibrateInput.value = null
      opts.onRefresh() // 校准后趋势要重取
    } catch (err: any) {
      calibrateFlash.err = true
      calibrateFlash.msg = '校准失败：' + String(err?.message || err)
    }
  }

  return {
    todayAdjust, cumUsed, lastAdjustWhy, lastAdjustAt,
    calibrateInput, calibrateFlash, adjustTimeText, calibrateInputEmpty, calibrateToday,
  }
}
