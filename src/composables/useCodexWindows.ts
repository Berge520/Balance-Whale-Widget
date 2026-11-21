/*
 * Codex 订阅窗口（5h / 周）的展示函数与倒计时心跳。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 卡片本体在 views/CodexView.vue；这里只留跨卡共享的部分 —— 模型列表行的 codex 行、
 * dsh 用量卡、CodexView 都在用同一份窗口文案，心跳让「N 小时后重置」每分钟级更新。
 *
 * 外部触点：模型快照里是否有 codex 窗口走 getter 注入（读父级 models 的实时值），
 * 本域不反向引用 App.vue。
 */
import { computed, ref, watch } from 'vue'
import type { CodexWindow, CodexWindows } from '../types/services'

export function useCodexWindows(opts: {
  hasCodexModels: () => boolean
}) {
  // CodexView 有无窗口数据经 emit('windows') 上抛，父级转交这里
  const codexHasWindows = ref(false)
  function onCodexWindows(has: boolean) {
    codexHasWindows.value = !!has
  }

  // ChatGPT 订阅的 Codex 会在 token_count 事件里带 rate_limits 快照（API-key 计费没有这份数据），
  // 窗口是账号级状态，与本地 token 统计各自独立，所以单独一行展示。
  // 窗口名：优先按日志里的窗口分钟数推断（各 Codex 版本给的值不一样），没给就按位置叫 5h / 周
  function codexWinLabel(w: CodexWindow, idx: number) {
    const mins = Number(w.windowMinutes) || 0
    if (mins >= 1440) return Math.round(mins / 1440) + '天'
    if (mins >= 60) return Math.round(mins / 60) + 'h'
    if (mins > 0) return mins + '分钟'
    return idx === 0 ? '5h' : '周'
  }

  const codexNow = ref(Date.now())

  function codexWinReset(w: CodexWindow) {
    if (!w.resetAt) return ''
    const left = Number(w.resetAt) - codexNow.value
    if (!isFinite(left)) return ''
    if (left <= 0) return '即将重置'
    const h = Math.floor(left / 3600000)
    const d = Math.floor(h / 24)
    if (d > 0) return d + '天' + (h % 24) + '小时后重置'
    return h + '小时' + Math.floor((left % 3600000) / 60000) + '分后重置'
  }

  function codexWinPct(v: number | null | undefined) {
    if (v === null || v === undefined) return '--'
    return (Number(v) || 0).toFixed(1).replace(/\.0$/, '') + '%'
  }

  // 窗口文案：Codex 卡片与模型列表行共用（同一份数据两处显示，措辞要一致）
  function codexWinText(w: CodexWindows | null) {
    if (!w) return ''
    const parts: string[] = []
    const list: [number, CodexWindow | null][] = [[0, w.primary], [1, w.secondary]]
    for (const [idx, one] of list) {
      if (!one) continue
      const reset = codexWinReset(one)
      parts.push(codexWinLabel(one, idx) + ' 已用 ' + codexWinPct(one.usedPct) + (reset ? ' · ' + reset : ''))
    }
    if (w.planType) parts.push(w.planType)
    return parts.join(' | ')
  }

  // 倒计时心跳：卡片与模型列表行都用到，任一处有窗口数据就跑（30s 一跳，够分钟级显示用）。
  // **必须由父级在 models 声明之后构造**：watch 创建时会立刻求值 source，提前访问会撞 TDZ。
  const codexTickNeed = computed(() => codexHasWindows.value || opts.hasCodexModels())
  let codexTickTimer = 0
  watch(codexTickNeed, () => {
    if (codexTickNeed.value && !codexTickTimer) codexTickTimer = window.setInterval(() => { codexNow.value = Date.now() }, 30000)
    else if (!codexTickNeed.value && codexTickTimer) { window.clearInterval(codexTickTimer); codexTickTimer = 0 }
  }, { immediate: true })

  // 卸载时停表（原先父级直接 clearInterval(codexTickTimer)，计时器随域搬走后由这里收口）
  function stopCodexTick() {
    if (codexTickTimer) { window.clearInterval(codexTickTimer); codexTickTimer = 0 }
  }

  return {
    codexHasWindows, onCodexWindows, codexNow, codexTickNeed,
    codexWinLabel, codexWinReset, codexWinPct, codexWinText, stopCodexTick,
  }
}
