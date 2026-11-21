// dsh 配置转储（P2 第二刀第三域）。从 ../useDsh.ts 原样搬出，实现逐字未改。
// 只读：一次 CLI 读取把「哪些层改了哪条」与「生效树 vs 默认树差了什么」摊成列表，不发网络请求。
// 依赖只有 services（dsh.dumpConfig + copyText）与 useFlash，均由调用方注入；返回名原样转出。
import { computed, ref } from 'vue'
import type { DshDumpResult, WhaleServices } from '../../types/services'
import { type Flash } from '../useFlash'
import { type ServicesDshView } from '../../types/services-domain'

export function useDshDump(opts: {
  services: { dsh: ServicesDshView; copyText?: WhaleServices['copyText'] }
  useFlash: () => Flash
}) {
  const { services, useFlash } = opts
  // —— dsh 配置转储 ——
  // 一次 CLI 读取（node bin.js --profile <n> --dump-config / --dump-default-config），把「哪些层改了哪条」
  // 与「生效树 vs 默认树差了什么」摊成可读列表。纯只读、不发网络请求。
  const dshDump = ref<DshDumpResult | null>(null)
  const dshDumpBusy = ref(false)
  const dshDumpFlash: Flash = useFlash()
  // 折叠态（分层 / 差异 / 说明）已随模板搬进 views/DshDumpCard.vue，本模块不再持有
  // 默认 profile 与诊断一致（'web'）：配置项化留给后续版本，避免这版就要用户先填对 profile 才看得到东西
  const DSH_DUMP_PROFILE = 'web'
  function dshDumpRefresh(force = false) {
    if (dshDumpBusy.value) return
    dshDumpBusy.value = true
    dshDumpFlash.msg = ''
    dshDumpFlash.err = false
    // 与诊断同理：起子进程会占住消息循环，先让 Vue 渲染出「读取中…」再发请求
    window.setTimeout(() => dshDumpRefreshRun(force), 30)
  }
  function dshDumpRefreshRun(force: boolean) {
    let p: Promise<DshDumpResult> | undefined
    try {
      p = services.dsh.dumpConfig?.({ force, profile: DSH_DUMP_PROFILE })
    } catch (err: any) {
      dshDumpFlash.err = true
      dshDumpFlash.msg = '读取失败：' + String(err?.message || err)
      dshDumpBusy.value = false
      return
    }
    if (!p) {
      dshDumpFlash.err = true
      dshDumpFlash.msg = '宿主 API 不可用'
      dshDumpBusy.value = false
      return
    }
    p.then((r) => {
      dshDump.value = r
      if (!r.ok) {
        dshDumpFlash.err = true
        dshDumpFlash.msg = r.error || '读取失败'
        return
      }
      const d = r.diff
      const diffText = d
        ? `差异 ${d.changed.length + d.added.length + d.removed.length} 处`
        : (r.diffError ? '默认树读取失败，仅展示分层' : '差异 0 处')
      dshDumpFlash.msg = (r.cached ? '60 秒内已有结果，直接复用；' : '') +
        `${r.layers?.length || 0} 层 · ${r.entries?.length || 0} 条目 · ${diffText}`
      dshDumpFlash.err = false
    }).catch((err: any) => {
      dshDumpFlash.err = true
      dshDumpFlash.msg = '读取失败：' + String(err?.message || err)
    }).finally(() => {
      dshDumpBusy.value = false
    })
  }
  // 折叠头摘要（与诊断卡同口径）：未展开过就只说「点击展开」，不预读
  const dshDumpSummary = computed(() => {
    const r = dshDump.value
    if (!r) return '点击展开读取'
    if (!r.ok) return '读取失败'
    const d = r.diff
    const n = d ? d.changed.length + d.added.length + d.removed.length : 0
    return `${r.layers?.length || 0} 层 · 差异 ${d ? n : '—'} 处`
  })
  // 层卡片配色：base 灰（什么都没改）、bundle 蓝（包自带的 patch）、user 橙（用户自己写的 patch，最该被看见）
  function dshDumpLayerCls(l: { kind: string }) {
    return l.kind === 'user' ? 'layer-user' : l.kind === 'bundle' ? 'layer-bundle' : 'layer-base'
  }
  function dshDumpLayerKindText(l: { kind: string }) {
    return l.kind === 'user' ? '用户层' : l.kind === 'bundle' ? '包内层' : '基线'
  }
  function dshDumpDiffText(kind: 'changed' | 'added' | 'removed') {
    return kind === 'changed' ? '被改' : kind === 'added' ? '生效树新增' : '生效树移除'
  }
  // 条目名可能为空（dump 里只有 id 没 name），退化成 id 显示，不要留空白
  function dshDumpEntryLabel(e: { id: string; name: string }) {
    return e.name && e.name !== e.id ? `${e.name}（${e.id}）` : e.id
  }
  // 「被改」条目要看两边的差：把 before → after 摊开，只列真的变了的项
  function dshDumpChangedNote(e: { before: { disabled: boolean; hasConfig: boolean; configKeys: string[] }; after: { disabled: boolean; hasConfig: boolean; configKeys: string[] } }) {
    const parts: string[] = []
    if (e.before.disabled !== e.after.disabled) {
      parts.push('禁用 ' + (e.before.disabled ? '是' : '否') + ' → ' + (e.after.disabled ? '是' : '否'))
    }
    const bk = e.before.configKeys.join(',')
    const ak = e.after.configKeys.join(',')
    if (bk !== ak) parts.push('config 字段 ' + (bk || '无') + ' → ' + (ak || '无'))
    // 哈希也把包名算进去了，所以两边都没变时只可能是 name 变了
    if (!parts.length) parts.push('包名或展示名不同')
    return parts.join(' · ')
  }
  // 「复制转储信息」：给的是完整的分层 + 差异清单（界面里层卡片按需折叠，复制不受影响）
  function dshDumpCopy() {
    const r = dshDump.value
    if (!r || !r.ok) {
      dshDumpFlash.err = true
      dshDumpFlash.msg = '还没有转储结果，先点「重新读取」。'
      return
    }
    const lines: string[] = []
    lines.push('dsh 配置转储 · ' + new Date(r.at).toLocaleString('zh-CN', { hour12: false }))
    lines.push('profile ' + (r.profile || DSH_DUMP_PROFILE) + ' · ' + (r.entries?.length || 0) + ' 条目 · ' + (r.sections || 0) + ' 分节')
    lines.push('')
    lines.push('== 分层 ==')
    // 与界面同口径：给了条目数就要给出来（以前把数字漏掉，直接接在条目名后面成了「…tool-agent-team 条目」）。
    // repeat 标记与界面统一成「 · 」而不是括号 —— 同一份数据两种写法会让人以为是两回事
    for (const l of r.layers || []) {
      // 层名优先给 source：界面为了排版宽度用的是短名（profiles/web），
      // 而复制是给人回帖用的，完整路径（…\profiles\web\cordis.patch.yml）才看得出文件在哪；
      // 两者不同时把短名附在后面，否则读者对不上界面看到的那一行
      const label = l.source && l.name && l.source !== l.name ? `${l.source}（${l.name}）` : (l.source || l.name)
      lines.push(`[${dshDumpLayerKindText(l)}] ${label} → ${l.itemCount ?? l.items?.length ?? 0} 条目 / ${l.sectionCount} 分节${l.repeat ? ' · 分节有重复列举' : ''}`)
      // 条目 id 逐行列出：界面里被截到 40 个（超出显示「…还有 N 个」），复制是给人回帖用的，给全量
      if (l.items?.length) lines.push('  ' + l.items.join(', '))
    }
    if (r.unparsed) lines.push(`（另有 ${r.unparsed} 行未识别，可能来自 dsh 输出格式变化）`)
    if (r.diff) {
      lines.push('')
      lines.push(`== 生效树 vs 默认树（改动 ${r.diff.changedTotal} · 新增 ${r.diff.addedTotal} · 移除 ${r.diff.removedTotal}）==`)
      // 分隔符与界面统一成 →（以前界面是 →、复制是 —，同一份数据两种写法容易让人以为不是同一回事）
      for (const e of r.diff.changed) {
        lines.push(`[${dshDumpDiffText('changed')}] ${dshDumpEntryLabel(e)} → ${dshDumpChangedNote(e)}`)
      }
      for (const e of r.diff.added) lines.push(`[${dshDumpDiffText('added')}] ${dshDumpEntryLabel(e)}`)
      for (const e of r.diff.removed) lines.push(`[${dshDumpDiffText('removed')}] ${dshDumpEntryLabel(e)}`)
    } else if (r.diffError) {
      lines.push('')
      lines.push('默认树读取失败，未能比对：' + r.diffError)
    }
    const ok = services.copyText?.(lines.join('\n'))
    dshDumpFlash.err = !ok
    dshDumpFlash.msg = ok ? '已复制完整转储信息' : '复制失败，请手动选中复制。'
  }

  return {
    DSH_DUMP_PROFILE,
    dshDump,
    dshDumpBusy,
    dshDumpChangedNote,
    dshDumpCopy,
    dshDumpDiffText,
    dshDumpEntryLabel,
    dshDumpFlash,
    dshDumpLayerCls,
    dshDumpLayerKindText,
    dshDumpRefresh,
    dshDumpSummary,
  }
}
