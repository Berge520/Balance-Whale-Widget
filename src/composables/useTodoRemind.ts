/*
 * 「待办」每条自己的到点提醒：四种频次、周几、时刻换算与收起态摘要。
 *
 * 为什么单独成文件：FocusView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只把用户选的形态 / 时刻写回宿主（todoSetDue），到点判定与分发在宿主侧；
 * 回填统一交给父级的 applyResult（失败原因只在宿主维护一份）。
 *
 * 外部触点全部注入：域内不反向引用 FocusView。
 */
import { ref } from 'vue'
import type { TodoItem, TodoMutateResult, WhaleServices } from '../types/services'

export function useTodoRemind(opts: {
  getServices: () => Partial<WhaleServices>
  mutate: (r?: TodoMutateResult) => void
}) {
  // 只提醒、不自动开始计时：到点判定与分发都在宿主（preload 的 reminders.js + services 的 tick），
  // 这里只负责把用户选的形态 / 时刻写回，回填仍走 applyResult（失败原因由宿主给）
  const REMIND_KINDS = [
    { v: 'once', label: '一次性' },
    { v: 'daily', label: '每天' },
    { v: 'weekdays', label: '工作日' },
    { v: 'weekly', label: '每周' },
  ] as const
  const WEEK_DAYS = [
    { v: 1, label: '一' }, { v: 2, label: '二' }, { v: 3, label: '三' }, { v: 4, label: '四' },
    { v: 5, label: '五' }, { v: 6, label: '六' }, { v: 0, label: '日' },
  ]
  function setRemind(it: TodoItem, patch: Record<string, any>) {
    opts.mutate(opts.getServices().todoSetDue?.(it.id, {
      remindOn: it.remindOn, remindKind: it.remindKind, remindAt: it.remindAt, remindDow: it.remindDow, ...patch,
    }))
  }
  function onRemindToggle(it: TodoItem, e: Event) {
    const on = (e.target as HTMLInputElement).checked
    const kind = it.remindKind || 'once'
    // 重复形态的 0 只可能是「未选时刻」，而 0 分钟正好是 00:00：直接开等于半夜响。
    // 所以开启时补 09:00（540）；一次性没有默认时刻，保持 0（= 还没选时间，不参与判定）
    const at = on && kind !== 'once' ? it.remindAt || 540 : it.remindAt
    setRemind(it, { remindOn: on, remindAt: at })
  }
  function onRemindKind(it: TodoItem, e: Event) {
    const kind = (e.target as HTMLSelectElement).value
    const at = Number(it.remindAt) || 0
    // once 存绝对 ms、其余存当天分钟数，两套量纲不能原样搬过去：
    // 分钟数被 once 当成 epoch ms → 1970 年，宿主扫描到「已到点」会立刻补一条提醒；
    // ms 被重复形态 clamp → 23:59。所以换形态时重算：能读回「几点」就带过去，
    // 读不回来就回落（重复 09:00 / 一次性置空 = 还没选时刻）
    let nextAt = at
    if (kind === 'once') {
      nextAt = 0
    } else if (at > 1439) {
      const d = new Date(at)
      nextAt = d.getHours() * 60 + d.getMinutes()
    } else if (!at) {
      nextAt = 540
    }
    setRemind(it, { remindKind: kind, remindAt: nextAt })
  }
  function onRemindDow(it: TodoItem, e: Event) {
    setRemind(it, { remindDow: Number((e.target as HTMLSelectElement).value) || 0 })
  }
  // once 用 datetime-local（转 ms）；其余用 time（转当天分钟数）
  function remindShown(it: TodoItem): string {
    const at = Number(it.remindAt) || 0
    if (it.remindKind === 'once') {
      if (!at) return ''
      const d = new Date(at)
      const p = (n: number) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
    }
    const p = (n: number) => String(n).padStart(2, '0')
    return `${p(Math.floor(at / 60))}:${p(at % 60)}`
  }
  function onRemindTime(it: TodoItem, e: Event) {
    const el = e.target as HTMLInputElement
    const v = el.value
    if (!v) {
      // 重复形态的 remindAt 是当天分钟数，0 在引擎里是合法 00:00（会半夜提醒）：
      // 清空输入表达不了「不设时刻」，这里回退原值 —— 要停提醒只能关掉勾选。
      // once 的 0 表示「还没选时间」，保持原语义
      if (it.remindKind !== 'once') { el.value = remindShown(it); return }
      setRemind(it, { remindAt: 0 })
      return
    }
    if (it.remindKind === 'once') {
      const ms = new Date(v).getTime()
      setRemind(it, { remindAt: Number.isFinite(ms) ? ms : 0 })
    } else {
      const [h, m] = v.split(':').map((x) => Number(x) || 0)
      setRemind(it, { remindAt: Math.max(0, Math.min(1439, h * 60 + m)) })
    }
  }
  // 高级设置里的「提醒」再收一层：计时方式与改名是一次性的，提醒要在四种频次 + 周几 + 时刻
  // 里挑，展开就是一大片。收起态用摘要（每天 09:00 这种）兜住，展开后才出现全部控件
  const remindOpen = ref<Record<string, boolean>>({})
  function toggleRemind(it: TodoItem) {
    remindOpen.value[it.id] = !remindOpen.value[it.id]
  }
  // 折叠态摘要：只写非默认项（不计时 / 未提醒都不占字），收起来也不丢信息
  function remindBrief(it: TodoItem): string {
    if (!it.remindOn) return ''
    const at = Number(it.remindAt) || 0
    const kind = it.remindKind || 'once'
    const p = (n: number) => String(n).padStart(2, '0')
    if (kind === 'once') {
      if (!at) return '提醒 未选时间'
      const d = new Date(at)
      return `提醒 ${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
    }
    const kindLabel = kind === 'daily' ? '每天' : kind === 'weekdays' ? '工作日' : '每周'
    return `提醒 ${kindLabel} ${p(Math.floor(at / 60))}:${p(at % 60)}`
  }

  return {
    REMIND_KINDS, WEEK_DAYS, remindOpen,
    onRemindToggle, onRemindKind, onRemindDow, onRemindTime, remindShown, remindBrief, toggleRemind,
  }
}
