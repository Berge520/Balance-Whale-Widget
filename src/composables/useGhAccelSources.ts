/*
 * 「GitHub 加速」的来源清单与优先级：三个来源开关、社区源表顺序、自定义源增删与启用。
 *
 * 为什么单独成文件：AccelView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只读写 cfg.ghAccelSrc（意图）与宿主给的源表清单，不碰 hosts 写入 / UAC / 探测；
 * 落盘统一经父级 emit('patch')。
 *
 * 外部触点全部注入：域内不反向引用 AccelView。
 */
import { computed, ref } from 'vue'
import type { WhaleServices } from '../types/services'

export function useGhAccelSources(opts: {
  getCfg: () => any
  getServices: () => Partial<WhaleServices>
  onPatch: (p: Record<string, any>) => void
}) {
  // 来源全关：候选链必然为空，宿主侧也会拒绝（见 hosts.js enable），这里提前拦住是为了
  // 不让用户点完开关、等一轮探测才看到失败
  const ghAccelSrcAllOff = computed(() => {
    const s = opts.getCfg().ghAccelSrc || {}
    return s.doh === false && s.community === false && s.manual === false
  })
  // 「获取方式」用一个列表同时表达两件事：勾选 = 是否参与候选链，行序 = 优先级（排前先当首选）。
  // 内部顺序编码 = 来源开关 key + 该来源下的源表 URL（'community:https://…'）：
  // 主机侧 ghAccelSrc.sources 是扁平字符串数组，用 ':' 前缀区分两段顺序，解析见 hosts.normSrcOrder / normSources。
  // 前端**不维护顺序副本**：一律由 props.cfg.ghAccelSrc.order + .sources 推导，空数组 = 宿主默认顺序。
  // 这样「用户没动过」与「排成默认顺序」在数据上同一状态，不会因加载竞态写入多余配置
  const ghAccelSrcKeys = ['doh', 'community', 'manual'] as const
  type GhAccelSrcKey = (typeof ghAccelSrcKeys)[number]
  const ghAccelSrcLabel: Record<GhAccelSrcKey, string> = {
    doh: 'DoH 实时解析（阿里 DNS + Cloudflare + Google）',
    community: '社区源表（GitHub520 等）',
    manual: '当前 IP 表（手填）',
  }
  const ghAccelSrcDesc: Record<GhAccelSrcKey, string> = {
    doh: '每次实时解析当天 A 记录，最不易过时；关闭后会明显少一轮网络请求。',
    community: '人工维护的静态快照，作 DoH 未覆盖时的回退；关闭后刷新 IP 表也不拉取。',
    manual: '下方「编辑 IP 表」里你填写的 IP；关闭后手填值不参与候选链。',
  }
  // 宿主给的社区源表清单（含默认顺序）：源 URL 是 hosts 模块的领域知识，前端不抄一份
  const ghAccelSourceList = ref<Array<{ url: string; host: string; custom?: boolean }>>([])
  // 自定义源输入框内容 + 提交后的提示（宿主校验结果回填，见 addGhAccelSource）
  const ghAccelNewSrc = ref('')
  const ghAccelSrcMsg = ref('')
  // 自定义源增删的进行中文案：落盘要一个 IPC 往返、之后还要回拉一次来源清单，
  // 期间把「添加」/「删除」按钮置灰并改文案，否则用户会以为没点上而连点（重复添加同一个源）
  const ghAccelSrcPending = ref('')
  // 自定义源数量上限：由宿主给（hosts.CUSTOM_SRC_MAX），前端不写死，避免两处上限走岔
  const ghAccelSrcMax = ref(10)
  function ghAccelSourceHost(url: string) {
    const hit = ghAccelSourceList.value.find((s) => s.url === url)
    return hit ? hit.host : url
  }
  // 源表 URL → 内部编码（与宿主 sources 字段同一套写法）
  function srcCode(url: string) {
    return 'community:' + url
  }
  // 「真正参与候选链」的源编码集合：只认 cfg.ghAccelSrc.sources 里写了的项。
  // **不能用 splitOrder().urls 判参与** —— 那是「渲染顺序」，末尾已把全部已知源补齐，
  // 拿它判会让集合恒含全部源：新加的自定义源一进列表就显示成已勾选，
  // 「默认不参与、勾选后才生效」的语义在 UI 上完全失效（勾选框永远勾着，用户看不出没启用）。
  // 宿主 normSources 对自定义源同样不自动补齐，两边口径一致
  function chainSrcSet() {
    const arr: string[] = (opts.getCfg().ghAccelSrc || {}).sources || []
    const out = new Set<string>()
    for (const s of arr) {
      if (typeof s !== 'string' || !s) continue
      out.add(s.startsWith('community:') ? s : srcCode(s)) // 兼容旧配置里的裸 URL
    }
    return out
  }
  // 直接由已存的 order / sources 两个字段推导出「来源 key 顺序」与「源表 URL 顺序」两段，
  // 未出现的项按默认顺序补到末尾，与宿主 normSrcOrder / normSources 同口径。
  // 来源顺序读 order（旧配置里这个键不存在 → 走默认顺序补全，与升级前一致），
  // 源表顺序读 sources 里的 'community:<url>' 子项
  function splitOrder() {
    const cfg = opts.getCfg().ghAccelSrc || {}
    const savedOrder: string[] = cfg.order || []
    const keys = savedOrder.filter((s) => (ghAccelSrcKeys as readonly string[]).includes(s))
    for (const k of ghAccelSrcKeys) if (!keys.includes(k)) keys.push(k)
    const saved: string[] = cfg.sources || []
    const known = ghAccelSourceList.value.map((s) => s.url)
    const urls = saved
      .filter((s) => s.startsWith('community:'))
      .map((s) => s.slice('community:'.length))
      .filter((u) => known.includes(u))
    for (const u of known) if (!urls.includes(u)) urls.push(u)
    return { keys: keys as GhAccelSrcKey[], urls: urls.length ? urls : known }
  }
  // 当前生效的候选链优先级（一行文字）：来源追踪表上方那行说明用它，
  // 不能写死「DoH > 社区源表 > 当前 IP 表 > 内部兜底」—— 那是不支持自定义优先级时的旧文案，
  // 用户调过顺序后会和实际行为不符。只列开启的来源；内部兜底恒为最后一位、不参与排序，单独缀在末尾
  const ghAccelEffectiveOrder = computed<string>(() => {
    const { keys } = splitOrder()
    const on = (k: GhAccelSrcKey) => (opts.getCfg().ghAccelSrc || {})[k] !== false
    // 名称取 label 的短形式：完整 label 带「（阿里 DNS + Cloudflare + Google）」这类括注，串成一行太长
    const short: Record<GhAccelSrcKey, string> = {
      doh: 'DoH 实时解析', community: '社区源表', manual: '当前 IP 表',
    }
    const parts = keys.filter(on).map((k) => short[k])
    return (parts.length ? parts.join(' > ') : '（来源全关，无法开启）') + ' > 内部兜底'
  })
  // 渲染用的一维列表：DoH → 三个勾选行（社区源表下辖自己的源表列表）→ 手填。
  // 社区源表的子行穿插在其后，视觉上就是「来源 + 该来源内部的源表优先级」一段
  type GhAccelSrcRow =
    | { kind: 'src'; key: GhAccelSrcKey; depth: 0; code: GhAccelSrcKey; label: string; desc: string; on: boolean; up: boolean; down: boolean; custom: boolean; enabled: boolean }
    | { kind: 'source'; key: GhAccelSrcKey; depth: 1; code: string; label: string; desc: string; on: boolean; up: boolean; down: boolean; custom: boolean; enabled: boolean }
  const ghAccelSrcRows = computed<GhAccelSrcRow[]>(() => {
    const { keys, urls } = splitOrder()
    const on = (k: GhAccelSrcKey) => (opts.getCfg().ghAccelSrc || {})[k] !== false
    const rows: GhAccelSrcRow[] = []
    keys.forEach((k, i) => {
      rows.push({
        kind: 'src',
        key: k,
        depth: 0,
        code: k,
        label: ghAccelSrcLabel[k],
        desc: ghAccelSrcDesc[k],
        on: on(k),
        up: i > 0,
        down: i < keys.length - 1,
        custom: false,
        enabled: true,
      })
      // 社区源表的内部顺序只在它开启时才有意义，收起时不给用户多看的行
      if (k !== 'community' || !on('community')) return
      const inChain = chainSrcSet()
      urls.forEach((u, j) => {
        const meta = ghAccelSourceList.value.find((s) => s.url === u)
        const isCustom = !!(meta && meta.custom)
        rows.push({
          kind: 'source',
          key: k,
          depth: 1,
          code: srcCode(u),
          label: ghAccelSourceHost(u),
          // 自定义源标出来源，避免用户把一个自建源误认成内置快照；未被勾选时提示它不参与
          desc: isCustom
            ? (inChain.has(srcCode(u)) ? '自定义源' : '自定义源 · 未启用（勾选后才参与拉取）')
            : '人工维护的静态快照',
          // 内置源恒参与；自定义源只在写进 sources 时才参与 —— 这正是「默认不参与」的实现
          on: isCustom ? inChain.has(srcCode(u)) : true,
          // 未参与的自定义源位置没有意义（sources 里不存它的位置，启用后会落到末尾），
          // 禁用上下移，免得用户拖动后看到「没反应」以为坏了
          up: j > 0 && (!isCustom || inChain.has(srcCode(u))),
          down: j < urls.length - 1 && (!isCustom || inChain.has(srcCode(u))),
          custom: isCustom,
          enabled: isCustom ? inChain.has(srcCode(u)) : true,
        })
      })
    })
    return rows
  })
  async function loadGhAccelSources() {
    if (!opts.getServices().ghAccelSources) {
      ghAccelSrcMsg.value = '当前宿主版本不支持读取源表清单'
      return
    }
    try {
      const r = await opts.getServices().ghAccelSources!()
      ghAccelSourceList.value = (r && r.all) || []
      if (r && r.max) ghAccelSrcMax.value = r.max
    } catch (err) {
      // 调用方（首次展开 / 添加 / 删除）都不接异常：抛出去会变成 unhandled rejection，
      // 界面表现为「添加」按钮恢复可点却没有任何提示，用户只会重复点
      ghAccelSrcMsg.value = '读取源表清单失败：' + (err instanceof Error ? err.message : String(err || '未知错误'))
    }
  }
  // 上移 / 下移：两类行共用一个实现 —— 都在同一段（来源 key 段 / 源表 URL 段）内换位，
  // 换完把两段按固定次序拼回 sources（key 段在前、URL 段在后，顺序信息各自保留）
  function moveGhAccelRow(i: number, dir: -1 | 1) {
    const rows = ghAccelSrcRows.value
    const cur = rows[i]
    const { keys, urls } = splitOrder()
    if (!cur) return
    if (cur.kind === 'src') {
      // 来源行：在 keys 段内换。**不能拿 rows[i + dir] 当邻居** —— rows 里来源行之间夹着
      // 社区源表的子行，「DoH 下移一行」的邻居其实是 community 自己的子行，按行号判相邻会
      // 误判成「不同段」而直接 return。这里按 keys 段内的下标取真正相邻的那个来源
      const j = keys.indexOf(cur.key)
      const k = j + dir
      if (j < 0 || k < 0 || k >= keys.length) return
      const t = keys[j]
      keys[j] = keys[k]
      keys[k] = t
    } else {
      // 源表行：只在同一来源的 URL 段内换（当前只有 community 一段）
      const j = urls.indexOf(cur.code.slice('community:'.length))
      const k = j + dir
      if (j < 0 || k < 0 || k >= urls.length) return
      const t = urls[j]
      urls[j] = urls[k]
      urls[k] = t
    }
    // 两段分别落盘：**来源顺序写 order、源表顺序写 sources**。
    // 为什么不能像原来那样把 keys 也塞进 sources：宿主读的是 cfg.ghAccelSrc.order 与
    // cfg.ghAccelSrc.sources 两个独立字段（见 hosts.normSrcOrder / normSources），
    // 塞进 sources 里的 'doh' / 'community' 只会被当未知 URL 过滤掉，真正生效的 order
    // 恒为 undefined → 一律退回默认顺序，用户怎么点上移下移都不生效。
    // 写回时**只保留本来就参与的源**（外加全部内置源）：urls 是渲染顺序、含所有已知源，
    // 直接 map 会把没勾选的自定义源一起写进 sources —— 用户只是拖了下顺序，
    // 未启用的源却默默开始参与拉取（每次刷新白多一轮网络往返）
    const inChain = chainSrcSet()
    const custom = new Set(ghAccelSourceList.value.filter((s) => s.custom).map((s) => s.url))
    opts.onPatch({
      ghAccelSrc: {
        order: keys,
        sources: urls.filter((u) => !custom.has(u) || inChain.has(srcCode(u))).map(srcCode),
      },
    })
  }
  // 新增自定义源：**合法性交给宿主判定**（http(s) 绝对 URL、去重、上限），前端只负责把
  // 结果如实告诉用户。落盘后重新拉一次清单，拿到宿主校验后的真实列表再渲染 ——
  // 前端不自己判 URL，避免两处规则走岔（输入被静默丢弃是最难查的一类问题）
  async function addGhAccelSource() {
    const url = ghAccelNewSrc.value.trim()
    if (!url) return
    const cfg = opts.getCfg().ghAccelSrc || {}
    const cur: string[] = cfg.customSources || []
    if (cur.includes(url)) {
      ghAccelSrcMsg.value = '这个源已经在列表里了'
      return
    }
    const max = ghAccelSrcMax.value
    if (cur.length >= max) {
      ghAccelSrcMsg.value = '最多添加 ' + max + ' 个自定义源；每个源都是一轮网络往返，太多会让刷新变慢'
      return
    }
    // 新源默认**不参与**候选链：加到列表末尾，但**不写进 sources**（sources 才是「参与哪些源」）。
    // 用户需自行点上移/勾选才生效，避免随手加一个源就默默拖慢每次刷新
    opts.onPatch({ ghAccelSrc: { customSources: cur.concat([url]) } })
    ghAccelNewSrc.value = ''
    ghAccelSrcMsg.value = '已添加，需在下方列表里启用（勾选）后才参与拉取'
    ghAccelSrcPending.value = '正在添加…' // 落盘 + 回拉清单要一个来回，期间按钮置灰
    try {
      await loadGhAccelSources()
    } finally {
      ghAccelSrcPending.value = ''
    }
  }
  // 删除自定义源：同时从 customSources 与 sources 里摘掉（后者是「参与候选链的源」，
  // 留着会指向一个已不存在的源，刷新时那一轮网络往返必然失败）
  async function removeGhAccelSource(url: string) {
    const cfg = opts.getCfg().ghAccelSrc || {}
    const cur: string[] = cfg.customSources || []
    const inOrder: string[] = cfg.sources || []
    opts.onPatch({
      ghAccelSrc: {
        customSources: cur.filter((u) => u !== url),
        sources: inOrder.filter((s) => s !== srcCode(url)),
      },
    })
    ghAccelSrcMsg.value = '已删除'
    ghAccelSrcPending.value = '正在删除…'
    try {
      await loadGhAccelSources()
    } finally {
      ghAccelSrcPending.value = ''
    }
  }
  // 启用 / 停用某个自定义源 = 把它的编码（'community:<url>'）加进 / 移出 sources。
  // 只动 sources、不动 customSources：源还留在列表里，用户可以随时再勾回来。
  // **基线必须是「当前真正参与」的集合**（chainSrcSet），不能拿 splitOrder().urls ——
  // 后者含全部已知源，勾一个自定义源会把其它没勾的一起写进 sources（勾一个等于全勾上）
  function toggleGhAccelSource(url: string, want: boolean) {
    const { urls } = splitOrder()
    const inChain = chainSrcSet()
    const isCustom = (u: string) => !!ghAccelSourceList.value.find((s) => s.url === u && s.custom)
    const base = urls.filter((u) => !isCustom(u) || inChain.has(srcCode(u)))
    const next = want
      ? (base.includes(url) ? base : base.concat([url]))
      : base.filter((u) => u !== url)
    opts.onPatch({ ghAccelSrc: { sources: next.map(srcCode) } })
  }

  return {
    ghAccelSrcAllOff, ghAccelSourceList, ghAccelNewSrc, ghAccelSrcMsg, ghAccelSrcPending,
    ghAccelSrcMax, ghAccelEffectiveOrder, ghAccelSrcRows,
    loadGhAccelSources, moveGhAccelRow, addGhAccelSource, removeGhAccelSource, toggleGhAccelSource,
  }
}
