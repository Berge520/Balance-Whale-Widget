// dsh 只读诊断（「开发者」Tab 的「dsh 诊断」卡）—— 从 useDsh.ts 原样搬出（P2 第二刀第二域）。
//
// 抽出的理由：五项检查全在宿主侧读本地文件，前端这半边只做「发起 + 渲染口径 + 复制」，
// 与主控卡 / 市场 / 隔离零交叉（Grep 已核：域内名字只出现在本段与末尾返回表）。
//
// 约定（与 useDsh 一致）：依赖由调用方注入，本模块不反向引用 useDsh / App.vue；
// 返回名保持原样，useDsh.ts 的扁平返回表据此原样转出。
import { computed, ref } from 'vue'
import type { DshDiagnoseFinding, DshDiagnoseItem, DshDiagnoseResult, WhaleServices } from '../../types/services'
import { type Flash } from '../useFlash'
import { type ServicesDshView } from '../../types/services-domain'

export function useDshDiagnose(opts: {
  services: { dsh: ServicesDshView; copyText?: WhaleServices['copyText'] }
  useFlash: () => Flash
}) {
  const { services, useFlash } = opts

// —— dsh 只读诊断 ——
// 五项检查全在宿主侧读本地文件（含遍历 node_modules），点开才跑；纯只读，不改任何配置。
const diagnose = ref<DshDiagnoseResult | null>(null)
const diagnoseBusy = ref(false)
const diagnoseFlash: Flash = useFlash()
function diagnoseRefresh(force = false) {
  if (diagnoseBusy.value) return
  diagnoseBusy.value = true
  diagnoseFlash.msg = ''
  diagnoseFlash.err = false
  // 宿主侧要读本地文件（C1 遍历 node_modules、C5 探测端口），直接调会占住消息循环；
  // 先让 Vue 把「诊断中…」渲染出来，再在下一轮事件循环里发请求
  window.setTimeout(() => diagnoseRefreshRun(force), 30)
}
function diagnoseRefreshRun(force: boolean) {
  let p: Promise<DshDiagnoseResult> | undefined
  try {
    p = services.dsh.diagnose?.({ force })
  } catch (err: any) {
    diagnoseFlash.err = true
    diagnoseFlash.msg = '诊断失败：' + String(err?.message || err)
    diagnoseBusy.value = false
    return
  }
  if (!p) {
    diagnoseFlash.err = true
    diagnoseFlash.msg = '宿主 API 不可用'
    diagnoseBusy.value = false
    return
  }
  // 宿主返回 Promise，必须 then 取结果：之前直接把 Promise 当结果用，
  // 导致结果永远渲染不出来、且结论字段全是 undefined
  p.then((r) => {
    diagnose.value = r
    if (r.error) {
      diagnoseFlash.err = true
      diagnoseFlash.msg = r.error
      return
    }
    // 命中的是 TTL 内的旧结果时说清楚，免得用户以为刚跑完却没更新
    diagnoseFlash.msg = (r.cached ? '60 秒内已有结果，直接复用；' : '') +
      (r.bad ? `${r.pass} 项通过 · ${r.bad} 项异常` : '全部通过')
    diagnoseFlash.err = false
  }).catch((err: any) => {
    diagnoseFlash.err = true
    diagnoseFlash.msg = '诊断失败：' + String(err?.message || err)
  }).finally(() => {
    diagnoseBusy.value = false
  })
}
// 折叠头摘要（§3.6）：有结论无事才说「全部通过」，C5 判不出来时仍算异常项
const diagnoseSummary = computed(() => {
  const r = diagnose.value
  if (!r) return '点击展开诊断'
  // env 可能为 null（读环境失败/超时兜底），此时不冒充「未安装」
  if (r.env && !r.env.installed) return 'dsh 未安装'
  return r.bad ? `${r.pass} 项通过 · ${r.bad} 项异常` : '全部通过'
})
// 状态标记用文本而非 emoji / SVG：与项目现有视觉一致，三平台字体都渲染（§3.6）
function diagnoseMark(item: DshDiagnoseItem) {
  if (item.threw) return '[✗]'
  if (item.findings.some((f) => f.level === 'error')) return '[✗]'
  if (item.findings.some((f) => f.level === 'warn')) return '[!]'
  return '[✓]'
}
function diagnoseMarkCls(item: DshDiagnoseItem) {
  const m = diagnoseMark(item)
  return m === '[✗]' ? 'diag-bad' : m === '[!]' ? 'diag-warn' : 'diag-ok'
}
// 明细截断（D12）：C1 遍历 node_modules 可能产出几十行，不截断会把卡片撑爆。
// 截断只作用于渲染，缓存里存的是完整结果 —— 「复制诊断信息」拿到的仍是全量
const DIAGNOSE_SHOWN = 5
function diagnoseShown(item: DshDiagnoseItem) {
  return (item.findings || []).slice(0, DIAGNOSE_SHOWN)
}
function diagnoseRestCount(item: DshDiagnoseItem) {
  return Math.max(0, (item.findings || []).length - DIAGNOSE_SHOWN)
}
function diagnoseLevelCls(f: DshDiagnoseFinding) {
  return f.level === 'error' ? 'diag-bad' : f.level === 'warn' ? 'diag-warn' : 'diag-ok'
}
// 底部环境快照的展示口径：读不到就显示「未知」，不要留空白让人以为漏渲染
function diagnoseEnvText() {
  const e = diagnose.value && diagnose.value.env
  if (!e) return '环境信息读取失败'
  return [
    'Node ' + (e.nodeVersion || '未知'),
    'dsh ' + (e.dshVersion || '未知') + (e.dshSource ? '（' + e.dshSource + '）' : ''),
    'profile ' + (e.profile || 'web'),
    '$DSH_HOME ' + (e.home || '未知'),
  ].join(' · ')
}
// 「复制诊断信息」兜底：复制的是未截断的完整结果，用户贴给他人排查时不会缺内容。
// 环境快照一并带上，省得来回问版本
function diagnoseCopy() {
  const r = diagnose.value
  if (!r) {
    diagnoseFlash.err = true
    diagnoseFlash.msg = '还没有诊断结果，先点「重新诊断」。'
    return
  }
  const lines: string[] = []
  lines.push('dsh 只读诊断 · ' + new Date(r.at).toLocaleString('zh-CN', { hour12: false }))
  lines.push(diagnoseEnvText())
  lines.push('结论：' + (r.ok ? '通过' : '有异常') + `（${r.pass} 项通过 · ${r.bad} 项异常）`)
  for (const item of r.results || []) {
    lines.push('')
    lines.push(diagnoseMark(item) + ' ' + item.title + (item.summary ? ' — ' + item.summary : ''))
    for (const f of item.findings || []) {
      lines.push('  [' + f.level + '] ' + f.text + (f.hint ? '（' + f.hint + '）' : ''))
    }
  }
  const text = lines.join('\n')
  const ok = services.copyText?.(text)
  diagnoseFlash.err = !ok
  diagnoseFlash.msg = ok ? '已复制完整诊断信息（含未截断明细）' : '复制失败，请手动选中复制。'
}

  return {
    diagnose,
    diagnoseBusy,
    diagnoseCopy,
    diagnoseEnvText,
    diagnoseFlash,
    diagnoseLevelCls,
    diagnoseMark,
    diagnoseMarkCls,
    diagnoseRefresh,
    diagnoseRestCount,
    diagnoseShown,
    diagnoseSummary,
  }
}
