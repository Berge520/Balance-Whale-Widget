// dsh 插件市场 · 列表视图（第十三批拆分，2026-11-20）。
//
// 范围：分类 chip 的排布与显示名、逐行的更新判定与展示文案、关键词 / 分类 / 状态 / 排序 / 两个
// 只看开关 → 过滤排序 → 页码分页 → 页码按钮窗口，以及条件一变就回到第一页。
//
// 为什么整块搬：这一段是「同一份目录快照的十几种派生视图」，全是纯计算、**不发任何请求**；
// 它夹在目录取数与镜像测速之间，改一条排序规则要在几百行里来回核对，而取数 / 竞速那段
// 与视图无关。搬走后市场域只剩「取数 + 竞速」，本域只管「拿目录画列表」。
//
// ⚠️ 不反向 require ../useDsh 或 ./useDshMarket：目录 / 已装 / 更新三份快照与几把判定一律注入。
// ⚠️ 同一个列表被「官方最新版」子域 watch 着（翻页 / 换筛选会清掉过期结论），那边用的是
//    注入的读值函数包出来的 computed，与本域返回的 dshMarketPageList 是同一个 ref。
import { computed, ref, watch } from 'vue'
import type {
  DshMarketCatalogResult,
  DshMarketInstalledEntry,
  DshMarketPlugin,
  DshMarketStatusResult,
  DshMarketUpdateEntry,
} from '../../types/services'

export function useDshMarketList(deps: {
  dshMarket: { value: DshMarketCatalogResult | null }
  dshMarketStatus: { value: DshMarketStatusResult | null }
  dshMarketUpdates: { value: Map<string, DshMarketUpdateEntry> }
  dshMarketCompat: { value: Map<string, { status: string }> }
  hitOf: (p: DshMarketPlugin) => DshMarketInstalledEntry | null
}) {
  const { dshMarket, dshMarketStatus, dshMarketUpdates, dshMarketCompat, hitOf } = deps

  // 分类 chip 行是否展开全部。默认收起：24 类平铺会占三行，把「范围 / 排序」挤到首屏之外，
  // 而这 24 类里绝大多数人只看前几个；点 ⌄ 才铺开其余
  const dshMarketCatExpand = ref(false)
  // 浏览条件（纯前端，不必进宿主配置：它们是「本次找什么」，不是「这个插件怎么跑」）
  const dshMarketKeyword = ref('')
  const dshMarketCategory = ref('')
  const dshMarketState = ref<'all' | 'installed' | 'notInstalled'>('all')
  type DshMarketSort = 'stars' | 'downloads' | 'added' | 'name'
  const dshMarketSort = ref<DshMarketSort>('downloads')
  // 排序方向。⚠️ 各轴的**默认方向跟着轴走**（数值 / 日期默认降序、名称默认升序，同宿主
  // dsh-market.js 的 SORTS_DESC），所以切换轴时要按新轴的默认方向复位 —— 否则从「名称升序」
  // 切到「下载量」会变成「下载量升序」，列表中垫底的全是没人用的插件
  const DSH_MARKET_SORT_DESC: Record<DshMarketSort, boolean> = { stars: true, downloads: true, added: true, name: false }
  const dshMarketSortDesc = ref(DSH_MARKET_SORT_DESC.downloads)
  function dshMarketPickSort(s: DshMarketSort) {
    // 再点一次当前轴 = 反向；换轴 = 用新轴的默认方向
    if (dshMarketSort.value === s) dshMarketSortDesc.value = !dshMarketSortDesc.value
    else {
      dshMarketSort.value = s
      dshMarketSortDesc.value = DSH_MARKET_SORT_DESC[s]
    }
  }
  // 悬停说明「点下去会发生什么」：方向无法只用箭头表达时不至于让人猜
  function dshMarketSortTip(label: string): string {
    return `${label} · 点击${dshMarketSortDesc.value ? '升序' : '降序'}（再点一次反向）`
  }
  // 当前排序轴的中文名。列表底部的计数行要用（筛选区收起后只剩列表，得能看出按什么排的）。
  // 抽成 computed 而不是内联三元：模板里写三层三元读起来没法核对，这里改轴时只改一处
  const dshMarketSortLabel = computed(() => (
    dshMarketSort.value === 'stars' ? '星标'
      : dshMarketSort.value === 'added' ? '最新收录'
        : dshMarketSort.value === 'name' ? '名称'
          : '下载量'
  ))
  // 「只看可更新」——复用 dshMarketState 会让三选一变成四选一，语义也混（可更新必然已装），
  // 所以单开一个开关，与状态筛选是**与**关系
  const dshMarketOnlyUpdate = ref(false)
  // 「只看 DSH 兼容」：与「只看可更新」同性质（独立开关 + 与关系）。
  // ⚠️ 只有**已查到 compatible**的条目才算数 —— 没查过 / unknown 都不该被这个开关选中，
  //    否则「只看兼容」会列出我们其实什么都没验证过的条目（那是在替未知背书）
  const dshMarketOnlyCompat = ref(false)

  // 目录上的可选分类：保留目录给的顺序（它自己排的序比我们重排更合理），
  // 并把「当前选中但已不在目录里」的情况一并考虑 —— 见 dshMarketCategories 的用法
  const dshMarketCategories = computed(() => {
    const cats = dshMarket.value?.categories || {}
    return Object.keys(cats).map((k) => ({ key: k, zh: cats[k]?.zh || '', en: cats[k]?.en || '' }))
  })

  // 每个分类下的条数。⚠️ 用来在分类 chip 上标数字，让用户点之前就知道哪类是空的
  // （有些分类目录里只挂了一两条，点进去看到空列表会以为坏了）。
  // 只统计**目录全量**，不随当前筛选变化 —— 数字若随筛选跳动，用户会误以为目录在变
  const dshMarketCategoryCount = computed(() => {
    const map: Record<string, number> = {}
    for (const p of dshMarket.value?.plugins || []) {
      const c = String(p.category || '')
      if (!c) continue
      map[c] = (map[c] || 0) + 1
    }
    return map
  })

  // 分类 chip 的排布：精选出的几个常用类落位到前面，其余折在 ⌄ 后面。
  //
  // ⚠️ 三条约束，决定了这里是「排序 + 择优 + 折叠」而不是直接 slice：
  //   1. **选中的分类必须留在可见段**，哪怕它条数少。否则用户点开某个冷门分类后，
  //      折叠一收起，那颗高亮的 chip 连同「怎么取消」一起消失 —— 筛选还生效着，界面上却找不到出口。
  //   2. 择优依据是**条数**而不是位置。目录 categories 的键序是「目录自己排的」，
  //      跟常用度无关（可能按拼音/字母），直接 slice 会把没人用的类留在前排、把大类的挤走。
  //   3. 条数只是「有多大」的代理，不等于「多常用」—— 目录里 4000 多条压在某几类上时，
  //      光按条数排前 8 名仍是又长又杂。所以再加上**首屏名额**与**占比**两道闸，见下。
  //
  // 首屏只留 DSH_MARKET_CAT_TOP 个 —— 这个数别调大：chip 行在 .iso-axis 里是 flex-wrap，
  // 每多两个就多占一行，下面的「范围 / 排序」区域会被顶出可视区。
  // ⚠️ 名额是**每行凑齐**而不是齐头截断：按每行能放几个分组（见 dshMarketCatsPerRow），
  // 一行放得下就一行放完，放不下才断到下一行 —— 齐头截断会在首屏末尾留一小截孤零零的 chip。
  //
  // 返回 { top, rest, restCount }：top 常显，rest 只在展开时渲染。
  // 计数为 0 的分类无条件归入 rest（它们点了会得到空列表，模板里另有 :disabled 兜一层）
  const DSH_MARKET_CAT_TOP = 5
  // 占比闸：条数不到目录的 1% 就够不上「常用」（4000 条目录下约 40 条）。
  // 目录小的时候（比如不到 200 条）1% 会退化成个位数，所以下限固定 3 条，
  // 免得目录一变薄就一个分类都精选不出来
  const DSH_MARKET_CAT_MIN_RATIO = 0.01
  const DSH_MARKET_CAT_MIN_COUNT = 3
  // 首屏一行大概放得下的分类 chip 数（按「两字中文名（数字）」估宽度，见模板注释）。
  // 折叠开关要占一个位置，所以算行容量时先扣掉它
  const DSH_MARKET_CATS_PER_ROW = 6
  const dshMarketCategorySplit = computed(() => {
    const count = dshMarketCategoryCount.value
    const n = (k: string) => count[k] || 0
    const total = dshMarket.value?.plugins?.length || 0
    const floor = Math.max(DSH_MARKET_CAT_MIN_COUNT, Math.ceil(total * DSH_MARKET_CAT_MIN_RATIO))
    // 三档：选中的（必留）→ 有计数的（择优竞争前 N 个）→ 空的（必折）
    const selected = dshMarketCategories.value.filter((c) => c.key === dshMarketCategory.value)
    const usable = dshMarketCategories.value.filter((c) => c.key !== dshMarketCategory.value && n(c.key) > 0)
    const empty = dshMarketCategories.value.filter((c) => c.key !== dshMarketCategory.value && n(c.key) === 0)
    // 同条数时按目录原序（sort 是稳定的，V8 / 各引擎均已保证）
    usable.sort((a, b) => n(b.key) - n(a.key))
    // 择优：先过占比闸（条数太少的直接出局），再取前几名
    const pickable = usable.filter((c) => n(c.key) >= floor)
    // ⚠️ 一个都够不上门槛时不能把首屏清空成只剩「全部」—— 那等于把分类筛选整个藏起来。
    //    退回「按条数取前 N 名」，宁可甄别不准也不能没得选
    if (!pickable.length) pickable.push(...usable)
    const room = Math.max(0, DSH_MARKET_CAT_TOP - selected.length) // 选中项占掉的名额要扣掉
    const chosen = pickable.slice(0, room)
    // 行容量：选中项已占掉若干位置；若折叠开关会出现，再扣掉它的一个位置。
    // 剩下放得下的名额用来从「够得上门槛但没进前 N 名」的里按条数补 —— 补进来的仍是常用类，
    // 只是名次靠后；补不满一行就不补（宁少不挤）
    const restTotal = usable.length - chosen.length + empty.length
    const slots = DSH_MARKET_CATS_PER_ROW - selected.length - (restTotal > 0 ? 1 : 0)
    const extra = Math.min(slots - chosen.length, pickable.length - chosen.length)
    if (extra > 0) chosen.push(...pickable.slice(chosen.length, chosen.length + extra))
    const top = selected.concat(chosen).sort((a, b) => n(b.key) - n(a.key))
    return { top, rest: usable.slice(chosen.length).concat(empty), restCount: restTotal }
  })

  // 分类 key → 中文名。⚠️ 别在模板里写 dshMarketCategories.find(...)：
  // 每条都要对数组做一次线性查找，一页 80 条 × 每次重渲染就是 80 次（同 dshMarketHitMap
  // 那段注释讲的道理）。这里一次建成 Record，模板 O(1) 取
  const dshMarketCategoryZh = computed(() => {
    const out: Record<string, string> = {}
    for (const c of dshMarketCategories.value) out[c.key] = c.zh || c.en || c.key
    return out
  })
  // 取分类显示名。空分类回落到「未分类」（目录没给 category 的条目）
  function dshMarketCategoryText(key: string): string {
    const k = String(key || '')
    if (!k) return '未分类'
    return dshMarketCategoryZh.value[k] || k
  }

  // 按 spec 取更新判定结果（模板里一行会读好几次，走 Map 而不是每次 find 一遍 2000 条）
  function dshMarketUpdateOf(p: DshMarketPlugin): DshMarketUpdateEntry | null {
    return dshMarketUpdates.value.get(String(p.spec || '')) || null
  }
  // 该条目是否**确定**有新版。⚠️ 必须是 === 'update'：'unknown' 是「目录没给版本、比不了」，
  // 不能当成「有更新」—— 那会把 2033 条 github/tarball 条目全标成可更新
  function dshMarketHasUpdate(p: DshMarketPlugin): boolean {
    return dshMarketUpdateOf(p)?.state === 'update'
  }

  // 它有新版，但只是 profile 里的普通依赖（不是 bundle），市场更新不了它。
  // 只用来出一个说明性标签 —— 不给按钮、不参与「只看可更新」筛选（否则那筛选里全是点不动的东西）
  function dshMarketPlainDep(p: DshMarketPlugin): boolean {
    return dshMarketUpdateOf(p)?.notAPlugin === true
  }
  // 说明文案：把「为什么不能更新」和「你还能做什么」一句讲清，避免用户以为市场坏了
  function dshMarketPlainDepTip(p: DshMarketPlugin): string {
    const u = dshMarketUpdateOf(p)
    const ver = u && u.latest ? '（目录提供 v' + u.latest + (u.installed ? '，你装的是 v' + u.installed : '') + '）' : ''
    return '它在 profile 里只是一个普通依赖，不是 dsh 插件，市场的更新通道装不了它（硬装会被 dsh 回滚）；'
      + '要用新版就手动 pnpm add，或者先把它挂成 bundle' + ver
  }

  // 「已装 → 目录」的展示文案。
  // ⚠️ v 前缀只加在**能确定是版本号**的一侧：实装版本是裸 `0.5.11`，加 v 没问题；
  //    退回显示声明范围时是 `^0.5.11`，加 v 会变成 `v^0.5.11` 这种不成立的写法，
  //    所以那一档前面带「声明」二字、不加 v。
  // ⚠️ 两侧同版本时**整行不显示**（返回空串）：装的就是目录那一版时画成「v1.66.2 → v1.66.2」，
  //    用户会以为有个自己没看出来的更新在等着，实际什么也没变。
  //    注意这里判的是「两个数字相等」而不是 state —— state 为 'update' 是宿主按 semver 比的结论，
  //    而展示用的是字符串版本文本，两者在构建号/前缀不同的写法下可能对不上，所以按展示值自己判一次。
  // ⚠️ notAPlugin 的条目整行不显示（宿主已把它 state 打回 'current'，这里是第二道保证）：
  //    那一行箭头在卡上唯一的作用就是「点更新」，而市场根本更新不了它 —— 留着只会引导用户去点。
  function dshMarketVersionText(p: DshMarketPlugin): string {
    const u = dshMarketUpdateOf(p)
    if (!u || u.notAPlugin) return ''
    const latest = String(u.latest || '')
    if (!latest) return ''
    if (u.installed) {
      if (String(u.installed) === latest) return ''
      return 'v' + u.installed + ' → v' + latest
    }
    return '声明 ' + (u.range || '?') + ' → v' + latest
  }

  // 版本条与「可更新」徽章的悬停说明：把判定依据讲清楚（尤其退回范围判定那一档，
  // 用户看到的是范围而不是具体版本，不说清会被当成 bug）
  function dshMarketUpdateTip(p: DshMarketPlugin): string {
    const u = dshMarketUpdateOf(p)
    if (!u) return ''
    if (u.basis === 'realized') {
      return '已安装 v' + u.installed + '（读自 node_modules），目录提供 v' + u.latest
    }
    if (u.basis === 'range') {
      return '读不到实装版本，按 package.json 的声明范围判断：' + u.range + '，目录提供 v' + u.latest
    }
    return '目录提供 v' + u.latest
  }

  // 过滤 + 排序搬到前端做（宿主 dsh-market.filterPlugins 是同一套逻辑的纯函数实现，
  // 但浏览是「每敲一个字就重筛」，走 IPC 要跨进程序列化 4000 多条，代价远高于本地筛）。
  const dshMarketList = computed(() => {
    const all = dshMarket.value?.plugins || []
    const kw = dshMarketKeyword.value.trim().toLowerCase()
    const cat = dshMarketCategory.value
    const st = dshMarketState.value
    // 空格分词 → 与关系（每段都要命中）；`-词` → 排除。⚠️ 只有排除词也成立，
    // 此时没有正向条件，等于「全目录减去命中的」。与宿主 matchKeyword 同口径
    const parts = kw ? kw.split(/\s+/) : []
    const out: DshMarketPlugin[] = []
    for (const p of all) {
      if (cat && p.category !== cat) continue
      if (parts.length) {
        const hay = (p.name + ' ' + p.owner + ' ' + p.descZh + ' ' + p.descEn).toLowerCase()
        let hit = true
        for (const part of parts) {
          if (!part) continue
          if (part.charAt(0) === '-') {
            // 光一个 `-` 不算排除词（可能只是打个连字符），跳过，否则会把整份目录清空
            const ex = part.slice(1)
            if (ex && hay.indexOf(ex) >= 0) { hit = false; break }
            continue
          }
          if (hay.indexOf(part) < 0) { hit = false; break }
        }
        if (!hit) continue
      }
      if (st !== 'all') {
        // ⚠️ 读不到已装状态时**不冒充未安装**：宁可全都列出来，也不把已装的标成「未安装」
        // 骗用户去点安装（同宿主 filterPlugins 的取舍）
        if (!dshMarketStatus.value) continue
        const hit = hitOf(p)
        if (st === 'installed' && !hit) continue
        if (st === 'notInstalled' && hit) continue
      }
      // 「只看可更新」与状态筛选是**与**关系（可更新必然已装，但它是一个独立开关）
      if (dshMarketOnlyUpdate.value && !dshMarketHasUpdate(p)) continue
      // 「只看 DSH 兼容」同上，但**只认已查到的 compatible**：没查过（根本没有键）与
      // unknown 都不算「兼容」。这不是吝啬，是口径 —— 我们没验证过的条目不能冒充已验证
      if (dshMarketOnlyCompat.value && dshMarketCompat.value.get(p.spec)?.status !== 'compatible') continue
      out.push(p)
    }
    // ⚠️ 方向在比较函数外层取反，不写进每个轴：写进去就得为四轴 × 两方向维护八条箭头函数
    const dir = dshMarketSortDesc.value ? -1 : 1
    const cmp = dshMarketSort.value === 'stars' ? (a: DshMarketPlugin, b: DshMarketPlugin) => (a.stars - b.stars) * dir
      : dshMarketSort.value === 'added' ? (a: DshMarketPlugin, b: DshMarketPlugin) => a.added.localeCompare(b.added) * dir
        : dshMarketSort.value === 'name' ? (a: DshMarketPlugin, b: DshMarketPlugin) => a.name.localeCompare(b.name) * dir
          : (a: DshMarketPlugin, b: DshMarketPlugin) => (a.downloads - b.downloads) * dir
    // ⚠️ 只在这四个轴之间比才可比，不补「以名称兜底」的第二关键字：目录里同名条目确实存在，
    //    但加一条全项目唯一的隐式排序规则，会让「名称」轴在两个名字相同时的表现变得无法解释
    out.sort(cmp)
    return out
  })

  // 列表分页：目录实测 4183 条，一次全渲染会卡住设置页（同 patch 候选卡的截断思路）。
  //
  // ⚠️ 从「再加载更多」改成**页码分页**（1/2/3…）的取舍：加载更多是累积式的，
  //    翻到后面列表里躺着几百条，滚动条长得离谱、回到顶部也找不到北，而且
  //    「我现在在第几屏」无从知晓。页码分页一次只渲染一页，位置明确、可以来回跳。
  //    代价是同一页来回翻会重渲染 —— 但每页只有 80 条，且兼容性结论有缓存，代价可控。
  const DSH_MARKET_PAGE = 80
  const dshMarketPageNo = ref(1)
  const dshMarketPageCount = computed(() => Math.max(1, Math.ceil(dshMarketList.value.length / DSH_MARKET_PAGE)))
  const dshMarketPageList = computed(() => {
    // ⚠️ 页码要先夹紧再切：筛选后总页数会变小，此时残留的旧页码（如从第 40 页筛到只剩 3 页）
    //    会让 slice 切出空数组 —— 列表空白但计数说「有 200 条」，看起来就是坏了
    const total = dshMarketPageCount.value
    const no = Math.min(Math.max(1, dshMarketPageNo.value), total)
    const start = (no - 1) * DSH_MARKET_PAGE
    return dshMarketList.value.slice(start, start + DSH_MARKET_PAGE)
  })
  // 页码按钮：页数多时不能全列（4183 条 = 53 页），窗口化显示当前页附近 + 首末页
  const dshMarketPageItems = computed<(number | '...')[]>(() => {
    const total = dshMarketPageCount.value
    const cur = Math.min(Math.max(1, dshMarketPageNo.value), total)
    const out: (number | '...')[] = []
    const push = (n: number | '...') => { if (out[out.length - 1] !== n) out.push(n) }
    // 首页、末页、当前页 ±2 必留，其余用省略号折叠
    for (let n = 1; n <= total; n++) {
      if (n === 1 || n === total || Math.abs(n - cur) <= 2) push(n)
      else push('...')
    }
    return out
  })
  // 条件一变就该从头看结果，停在第 40 页会让人以为筛选没生效
  watch([dshMarketKeyword, dshMarketCategory, dshMarketState, dshMarketSort, dshMarketSortDesc, dshMarketOnlyUpdate, dshMarketOnlyCompat], () => {
    dshMarketPageNo.value = 1
  })
  // ⚠️ 翻页 / 换筛选会换掉整批条目，「官方最新版」那批结论就过期了 ——
  //    清理逻辑随子域搬进 useDshMarketLatest（它自己 watch 同一个列表：子域拿到读值函数后
  //    自己包一层 computed，watch 只记住那个 computed，值真正变化时才比对）。

  // 卡内动作：子组件改不了 props 上的 ref，所以「点一下改几项」都收敛到这里。
  // 分类按钮是开关语义：点已选中的那个即取消筛选；关键词输入框同理
  function dshMarketToggleCatExpand() { dshMarketCatExpand.value = !dshMarketCatExpand.value }
  function dshMarketPickCategory(key: string) { dshMarketCategory.value = dshMarketCategory.value === key ? '' : key }
  function dshMarketSetKeyword(v: string) { dshMarketKeyword.value = v }
  function dshMarketSetState(s: 'all' | 'installed' | 'notInstalled') { dshMarketState.value = s }
  function dshMarketToggleOnlyUpdate() { dshMarketOnlyUpdate.value = !dshMarketOnlyUpdate.value }
  function dshMarketToggleOnlyCompat() { dshMarketOnlyCompat.value = !dshMarketOnlyCompat.value }
  // 翻页：夹到 1..页数。组件只报「想去第几页」，越界判定留在域里
  function dshMarketPageTo(n: number) { dshMarketPageNo.value = Math.min(dshMarketPageCount.value, Math.max(1, n)) }

  return {
    dshMarketCatExpand, dshMarketKeyword, dshMarketCategory, dshMarketState, dshMarketSort,
    dshMarketSortDesc, dshMarketPickSort, dshMarketSortTip, dshMarketSortLabel,
    dshMarketOnlyUpdate, dshMarketOnlyCompat,
    dshMarketCategories, dshMarketCategoryCount, dshMarketCategorySplit, dshMarketCategoryText,
    dshMarketToggleCatExpand, dshMarketPickCategory, dshMarketSetKeyword, dshMarketSetState,
    dshMarketToggleOnlyUpdate, dshMarketToggleOnlyCompat, dshMarketPageTo,
    dshMarketUpdateOf, dshMarketHasUpdate, dshMarketPlainDep, dshMarketPlainDepTip,
    dshMarketVersionText, dshMarketUpdateTip,
    DSH_MARKET_PAGE, dshMarketList, dshMarketPageNo, dshMarketPageCount,
    dshMarketPageList, dshMarketPageItems,
  }
}
