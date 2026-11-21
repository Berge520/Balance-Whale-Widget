// dsh E3 一键隔离（P2 第二刀第五域）。从 ../useDsh.ts 原样搬出，实现逐字未改（仅整体缩进两格）。
// 一次把勾选的条目写进 patch 的 disabled；两步确认（dryRun 预览 → confirm 真写）是本域的红线。
// 依赖只有 services.dsh.isolateCandidates / isolateApply 与 useFlash，另外需要一个 profile ——
// profile 由 E2 插件开关卡的 dshPatchProfile 决定（两张卡操作同一份 patch），故由调用方传入。
import { computed, reactive, ref, watch } from 'vue'
import type { DshIsolateCandidate, DshIsolateCandidatesResult, DshIsolatePlan } from '../../types/services'
import { type Flash } from '../useFlash'
import { type ServicesDshView } from '../../types/services-domain'

export function useDshIsolate(opts: {
  services: { dsh: ServicesDshView }
  useFlash: () => Flash
  // 与 E2 同一个 profile（它是常量 'web'，由调用方取值传入）
  profile: string
}) {
  const { services, useFlash, profile } = opts
  // 段内沿用原名 dshPatchProfile，搬移后不改动任何一行实现
  const dshPatchProfile = profile

  // —— E3 一键隔离 ——
  // 与 E2 的区别：E2 是「一条一条改」，E3 是「一次把勾选的都禁掉」。
  // 计划书 §5.2 的红线在这里落地：**只动用户勾选的条目**，写前必须把「会改哪几行」摆出来过目。
  // 一次写入的条数上限。**必须与宿主 dsh-isolate.js 的 MAX_BATCH 一致** ——
  // 界面拿它做勾选量的提前拦截，宿主拿它做真正的准入判断；两边不一致就会出现
  // 「界面放行、宿主拒绝」的割裂。改动时两处一起改（scripts/check-shared.mjs 会校验跨文件副本）。
  const DSH_ISOLATE_MAX_BATCH = 100
  // 独立回执，**不与 dshPatchFlash 共用**：两张卡操作同一份文件但是两件事，
  // 共用一个 flash 会让「插件开关」卡的标题显示「已隔离：改了 N 条」（那张卡从不做隔离）——
  // 界面在陈述一件不成立的事。同 secretsFlash / guideFlash 的分法（见 L78）。
  const dshIsolateFlash: Flash = useFlash()
  const dshIsolate = ref<DshIsolateCandidatesResult | null>(null)
  const dshIsolateBusy = ref(false)
  const dshIsolateFolds = reactive({ help: false, list: false })
  // 勾选名单（用 Set 因为要频繁增删；渲染时再转数组）
  const dshIsolatePicked = ref<Set<string>>(new Set())
  // dryRun 探出来的改动计划：非空即处于「待确认」态（两步确认的第一步）
  const dshIsolatePlan = ref<{ plans: DshIsolatePlan[]; changedCount: number; ids: string[] } | null>(null)

  function dshIsolateRefresh() {
    if (dshIsolateBusy.value) return
    dshIsolateBusy.value = true
    dshIsolateFlash.msg = ''
    dshIsolateFlash.err = false
    // 重新读清单意味着候选可能变了，之前的勾选与待确认计划一律作废
    dshIsolatePlan.value = null
    Promise.resolve(services.dsh.isolateCandidates?.({ profile: dshPatchProfile }))
      .then((r) => {
        if (!r) {
          dshIsolateFlash.err = true
          dshIsolateFlash.msg = '宿主 API 不可用'
          return
        }
        dshIsolate.value = r
        if (!r.ok) {
          dshIsolateFlash.err = true
          dshIsolateFlash.msg = r.error || '读取候选失败'
          return
        }
        dshIsolatePicked.value = new Set((r.items || []).map((it) => it.id))
        dshIsolateFlash.msg = r.treeError
          ? '组装树没读到（' + r.treeError + '），候选只含 patch 里已有的条目。'
          : `共 ${r.items?.length || 0} 个候选`
      })
      .catch((err) => {
        dshIsolateFlash.err = true
        dshIsolateFlash.msg = '读取候选失败：' + String(err?.message || err)
      })
      .then(() => {
        dshIsolateBusy.value = false
      })
  }

  function dshIsolateTogglePick(id: string) {
    const next = new Set(dshIsolatePicked.value)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    dshIsolatePicked.value = next
    // 勾选一变，上一轮的「待确认计划」就过期了 —— 留着会让用户按着旧计划点确认
    dshIsolatePlan.value = null
  }

  function dshIsolateAll() {
    dshIsolatePicked.value = new Set((dshIsolate.value?.items || []).map((it) => it.id))
    dshIsolatePlan.value = null
  }
  // 只勾「确定启用中」的：已经是 disabled 的条目勾了也是 noop（一键隔离的意图是「只留我要的」）。
  // 状态未知（disabled === undefined）也一并排除 —— 不知道它现在开没开，就不该替用户决定
  function dshIsolateNoneDisabled() {
    const items = dshIsolate.value?.items || []
    dshIsolatePicked.value = new Set(items.filter((it) => it.disabled === false).map((it) => it.id))
    dshIsolatePlan.value = null
  }

  // 按档位分组的候选。实测本机 204 个候选里 199 个是 dsh 自己的框架节点
  // （tool-bash / session / llm / subagent…），第三方插件只有 5 个 —— 平铺展示等于让用户
  // 在 204 条里找那 5 条。分组后官方框架默认折叠，用户先看到的就是「我改过的 + 第三方插件」。
  // 档位由宿主按 dump 的 bundle 归属算好（前端从 id 猜不出来），这里只负责分组与折叠。
  const DSH_ISOLATE_TIERS: { key: string; label: string; hint: string; foldByDefault: boolean }[] = [
    { key: 'patched', label: '已在你 patch 里', hint: '改动就是改它自己那一行，最稳', foldByDefault: false },
    { key: 'third', label: '第三方插件', hint: '写入等于新加一条 patch；带前端界面的可能禁不掉', foldByDefault: false },
    { key: 'core', label: 'dsh 官方框架', hint: '禁掉可能让 dsh 本身不正常，确认不需要再动', foldByDefault: true },
  ]
  // 第二种分组轴：按「启用中 / 已禁用」分。找同一批插件的当前状态时用得上 ——
  // 来源分档回答「这条是谁的」，状态分档回答「这条现在开没开」，两个问题不重叠，所以做成可切换而不是二选一。
  const DSH_ISOLATE_STATES: { key: string; label: string; hint: string; foldByDefault: boolean }[] = [
    { key: 'on', label: '启用中', hint: '当前没被禁用；勾选隔离会把它写进 patch', foldByDefault: false },
    { key: 'off', label: '已禁用', hint: '已经在 patch 里被禁掉了', foldByDefault: false },
    { key: 'unknown', label: '状态未知', hint: '没读到 dump 状态；可能是 dsh 组装树没读出来，重新刷新候选再看', foldByDefault: false },
  ]
  const dshIsolateGroupBy = ref<'tier' | 'state' | 'both'>('tier')
  // 状态分组：三态各自成组（undefined 归 unknown，绝不能并进 'on'）
  function dshIsolateStateOf(it: { disabled?: boolean }) {
    if (it.disabled === true) return 'off'
    if (it.disabled === false) return 'on'
    return 'unknown'
  }
  function dshIsolateTierOf(it: { tier?: string }) {
    // 判不出来算 third，与宿主 tierOfBundle 的口径一致：宁可不折叠，也不把插件藏起来
    return it.tier || 'third'
  }
  const dshIsolateGroups = computed(() => {
    const items = dshIsolate.value?.items || []
    const by = dshIsolateGroupBy.value
    if (by === 'both') {
      // 第三轴「来源+状态」：来源在外、状态在内，空组整组不渲染（9 个组合全展开会有大半是空的）。
      // 组 key 用 'tier:state' 而不是裸 key —— 折叠状态是一张扁平表，'core' 这种 key 会和前两轴撞车。
      // 嵌套组沿用折叠表同理：内层 key 前面带上来源前缀，才不会和别的来源下同名状态互相干扰。
      return DSH_ISOLATE_TIERS.map((t) => ({
        ...t,
        items: [],
        children: DSH_ISOLATE_STATES.map((s) => ({
          ...s,
          key: `${t.key}:${s.key}`,
          items: items.filter((it) => dshIsolateTierOf(it) === t.key && dshIsolateStateOf(it) === s.key),
        })).filter((s) => s.items.length > 0),
      })).filter((t) => t.children.length > 0)
    }
    const specs = by === 'state' ? DSH_ISOLATE_STATES : DSH_ISOLATE_TIERS
    return specs
      .map((t) => ({
        ...t,
        children: [],
        items: items.filter((it) => (by === 'state' ? dshIsolateStateOf(it) === t.key : dshIsolateTierOf(it) === t.key)),
      }))
      .filter((g) => g.items.length > 0)
  })
  // 组名计数与折叠默认值按轴分别给：
  // - 按来源时用 DSH_ISOLATE_TIERS / 按状态时用 DSH_ISOLATE_STATES，两者都带 foldByDefault；
  // - 「来源+状态」下的内层组名取自 DSH_ISOLATE_STATES，但 key 是 'tier:state'，故从 key 里还原档位。
  const dshIsolateGroupSpecs = computed(() => {
    const specs = DSH_ISOLATE_TIERS.concat(DSH_ISOLATE_STATES)
    if (dshIsolateGroupBy.value === 'both') {
      return DSH_ISOLATE_TIERS.flatMap((t) =>
        DSH_ISOLATE_STATES.map((s) => ({ ...s, key: `${t.key}:${s.key}`, foldByDefault: s.foldByDefault })),
      )
    }
    return specs.map((t) => ({ ...t, foldByDefault: t.foldByDefault }))
  })
  // 组头上的条数：「来源+状态」那一轴的外层组自己没有条目（items 恒空），
  // 直接读 g.items.length 会显示 0 条 —— 它的条数在各子组里，要加起来报。
  function dshIsolateGroupCount(g: { items: unknown[]; children?: { items: unknown[] }[] }) {
    return g.items.length + (g.children || []).reduce((n, c) => n + c.items.length, 0)
  }
  // 把「外层组之下要渲染的东西」统一成一层带/不带组头的行层，供模板一层 v-for 渲染完。
  // 单轴：外层组自己就有条目 → 回一个 head:false 的无头层（不画组头、也不进折叠表）；
  // 双轴：外层组只有子组 → 每个子组回一个 head:true 的层，折叠 key 沿用子组的 'tier:state' 复合键。
  // 这样模板不必再为两种轴各写一份行渲染（原先两份逐字重复，改一处漏一处）。
  function dshIsolateSubLevels(g: {
    key: string
    label: string
    hint: string
    items: DshIsolateCandidate[]
    children?: { key: string; label: string; hint: string; items: DshIsolateCandidate[] }[]
  }) {
    if (g.children && g.children.length) {
      return g.children.map((c) => ({ key: c.key, label: c.label, hint: c.hint, items: c.items, head: true }))
    }
    return [{ key: g.key, label: g.label, hint: g.hint, items: g.items, head: false }]
  }
  // 收起态摘要：**陈述本卡的状态**，不借任何 flash 的消息。
  // 早先这里读的是 dshPatchFlash.msg，于是「插件开关」卡禁用一个插件后，
  // 本卡标题会显示那条消息 —— 一张从没做过隔离的卡在报告隔离结果。
  const dshIsolateSummary = computed(() => {
    const r = dshIsolate.value
    if (!r) return '点击展开'
    if (!r.ok) return '读取失败'
    const n = r.items?.length || 0
    return `${n} 个插件 · 已勾 ${dshIsolatePicked.value.size} 个`
  })
  // 官方框架那组默认折叠，但只在本次数据首次到达时设一次 —— 用户手动展开后不能被覆盖回去
  const dshIsolateTierFolds = reactive<Record<string, boolean>>({})
  watch(dshIsolate, (r) => {
    if (!r?.items) return
    for (const t of dshIsolateGroupSpecs.value) {
      // 只在还没初始化过时套默认值；之后一律尊重用户的展开/折叠
      if (dshIsolateTierFolds[t.key] === undefined) dshIsolateTierFolds[t.key] = t.foldByDefault
    }
  })
  function dshIsolateToggleTier(key: string) {
    dshIsolateTierFolds[key] = !dshIsolateTierFolds[key]
  }
  function dshIsolateSetGroupBy(mode: 'tier' | 'state' | 'both') {
    dshIsolateGroupBy.value = mode
  }
  // 第一步：只算不写（dryRun），把「会动哪几行」摆给用户；第二步 dshIsolateConfirm 才真写
  function dshIsolatePreview() {
    if (dshIsolateBusy.value) return
    const ids = Array.from(dshIsolatePicked.value)
    if (!ids.length) {
      dshIsolateFlash.err = true
      dshIsolateFlash.msg = '先勾选要保留隔离的插件。'
      return
    }
    // 超上限就拦在这里，并把话说全（勾了多少、上限多少、下一步怎么办）。
    // ⚠️ 宿主 isolateDshPlugins 对 ids.length > MAX_BATCH 是**直接拒绝**（返回 ok:false），
    // 不是截断 —— 而刷新默认全选、实测候选常有 200 条以上，于是「刷新后什么都不改直接点预览」
    // 必然弹一句「一次最多隔离 100 条」。那句错误既没说现在勾了几条、也没说该怎么办。
    if (ids.length > DSH_ISOLATE_MAX_BATCH) {
      dshIsolateFlash.err = true
      dshIsolateFlash.msg =
        `一次最多隔离 ${DSH_ISOLATE_MAX_BATCH} 条，当前勾了 ${ids.length} 条 —— ` +
        '请先点「只选启用中的」缩小范围，或在下面取消一部分勾选。'
      return
    }
    dshIsolateBusy.value = true
    dshIsolateFlash.msg = ''
    dshIsolateFlash.err = false
    try {
      const r = services.dsh.isolateApply?.({ profile: dshPatchProfile, ids, dryRun: true })
      if (!r) {
        dshIsolateFlash.err = true
        dshIsolateFlash.msg = '宿主 API 不可用'
      } else if (!r.ok) {
        dshIsolateFlash.err = true
        dshIsolateFlash.msg = r.error || '无法生成改动计划'
      } else if (!r.changed) {
        dshIsolatePlan.value = null
        dshIsolateFlash.msg = `勾选的 ${ids.length} 条全都已经是禁用状态，无需改动。`
      } else {
        dshIsolatePlan.value = { plans: r.plans || [], changedCount: r.changedCount || 0, ids }
        dshIsolateFlash.msg = ''
      }
    } catch (err: any) {
      dshIsolateFlash.err = true
      dshIsolateFlash.msg = '生成改动计划失败：' + String(err?.message || err)
    } finally {
      dshIsolateBusy.value = false
    }
  }

  function dshIsolateConfirm() {
    const pending = dshIsolatePlan.value
    if (dshIsolateBusy.value || !pending) return
    dshIsolateBusy.value = true
    dshIsolateFlash.msg = ''
    dshIsolateFlash.err = false
    try {
      const r = services.dsh.isolateApply?.({ profile: dshPatchProfile, ids: pending.ids })
      if (!r) {
        dshIsolateFlash.err = true
        dshIsolateFlash.msg = '宿主 API 不可用'
      } else if (!r.ok) {
        dshIsolateFlash.err = true
        dshIsolateFlash.msg = r.error || '写入失败'
      } else {
        dshIsolateFlash.err = false
        dshIsolateFlash.msg = `已隔离：改了 ${r.changedCount ?? 0} 条` +
          (r.backedUp ? `（快照 ${r.snapshot}）` : '') +
          '。dsh 的 patch 热重载是单向的，加 disabled 即时生效；若界面没变化请重启 dsh。'
      }
    } catch (err: any) {
      dshIsolateFlash.err = true
      dshIsolateFlash.msg = '写入失败：' + String(err?.message || err)
    } finally {
      dshIsolateBusy.value = false
      dshIsolatePlan.value = null
      dshIsolateRefresh()
    }
  }

  // 「取消」待确认计划 / 两处折叠开合：模板搬进 views/DshIsolateCard.vue 后不能再就地写父级
  // reactive，各自收敛成一个动作函数（语义与原先的就地写法完全一致）
  function dshIsolatePlanCancel() {
    dshIsolatePlan.value = null
  }

  function dshIsolateFoldsToggleList() {
    dshIsolateFolds.list = !dshIsolateFolds.list
  }

  function dshIsolateFoldsToggleHelp() {
    dshIsolateFolds.help = !dshIsolateFolds.help
  }

  function dshIsolateActionText(action: string) {
    return action === 'update' ? '改 disabled 行'
      : action === 'insert' ? '补一行 disabled'
        : action === 'append' ? '新加条目'
          : '已是禁用（不动）'
  }

  return {
    DSH_ISOLATE_MAX_BATCH,
    dshIsolate,
    dshIsolateActionText,
    dshIsolateAll,
    dshIsolateBusy,
    dshIsolateConfirm,
    dshIsolateFlash,
    dshIsolateFolds,
    dshIsolateFoldsToggleHelp,
    dshIsolateFoldsToggleList,
    dshIsolateGroupBy,
    dshIsolateGroupCount,
    dshIsolateGroups,
    dshIsolateNoneDisabled,
    dshIsolatePicked,
    dshIsolatePlan,
    dshIsolatePlanCancel,
    dshIsolatePreview,
    dshIsolateRefresh,
    dshIsolateSetGroupBy,
    dshIsolateSubLevels,
    dshIsolateSummary,
    dshIsolateTierFolds,
    dshIsolateTogglePick,
    dshIsolateToggleTier,
  }
}
