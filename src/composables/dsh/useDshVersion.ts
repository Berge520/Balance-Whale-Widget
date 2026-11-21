// dsh 版本口径（从 ../useDsh.ts 拆出，2026-11-20 第九批）。
//
// 范围：版本号比较（dshVerSemver / dshVerNewer）、「更新会装到哪一版」（dshTargetVersion）、
// 实装版本与三句版本文案（dshCurVer / dshCurText / dshHasUpdateTip / dshLatestLabel / dshVerMismatch）、
// 版本下拉（dshVersionOptions）与「首次拿到列表时默认指回实装版本」。
//
// 为什么整块搬：这十几行派生值几乎全是**同口径的互相引用**（谁比谁新、显示哪个号），
// 却散在主文件里隔着几百行，历史上「有新版本 0.1.7-alpha.2」这类自相矛盾就是分散维护导致的
// （见 dshHasUpdateTip 注释）。收在一处才能一眼核对「全卡只有一处报有没有新版」。
//
// ⚠️ 不反向 require ../useDsh：快照 dsh / 配置 cfg / patchCfg / NEWEST_VERSION 一律注入。
// ⚠️ 与宿主 newerByTime 是**逐字镜像的副本**（设置页不能 require 宿主模块），改一处务必同步
//    public/preload/lib/dsh.js 那边，check-shared 会校验 NEWEST_VERSION。
import { computed } from 'vue'

export function useDshVersion(opts: {
  dsh: any
  cfg: any
  NEWEST_VERSION: string
}) {
  const { dsh, cfg, NEWEST_VERSION } = opts

  // 版本号比较（semver 兜底）：数字段逐位比，数字段 > 字母段，与宿主 isNewer 同一套口径
  function dshVerSemver(a: string, b: string) {
    const pa = String(a || '').split(/[.\-+]/), pb = String(b || '').split(/[.\-+]/)
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const x = pa[i], y = pb[i]
      if (x === undefined) return false
      if (y === undefined) return true
      const ix = parseInt(x, 10), iy = parseInt(y, 10)
      const sx = isNaN(ix), sy = isNaN(iy)
      if (sx && sy) { if (x !== y) return x > y; continue }
      if (sx !== sy) return sx
      if (ix !== iy) return ix > iy
    }
    return false
  }

  // 「a 是否比 b 更新」——必须与宿主的 newerByTime **逐字镜像**：优先按 **npm 发布时间**（times），
  // 时间拿不到才退回 semver。这里是副本（设置页不能 require 宿主模块），改一处务必同步另一处。
  //
  // 为什么不能只按 semver：dsh 官方不按 semver 递增发布，会给旧分支补发版本号更低的补丁
  // （实测 0.1.5-rc.3 发布于 0.1.6-alpha.2 **之后**）。若这里按 semver 挑「最新（含测试版）」，
  // 会挑出号更大但发布更早的那版，与宿主 maxVersion 算出的目标版本对不上 —— 而 dshNotesResolved
  // 又拿本函数算「所选是否比实装新」去拼新鲜度键，一旦判反，键与宿主对不上 → 版本说明永远卡在
  // 「正在获取说明…」（判据问题，重取多少次都没用）。宿主那边退回 semver 的兜底也照搬，保持对称。
  function dshVerNewer(a: string, b: string) {
    const x = String(a || '').trim(), y = String(b || '').trim()
    if (!x) return false
    if (!y) return true
    const t = (dsh.versions && dsh.versions.times) || null
    const tx = t && t[x], ty = t && t[y]
    if (tx && ty) return tx > ty
    if (tx && !ty) return true
    if (!tx && ty) return false
    return dshVerSemver(x, y)
  }

  // 当前配置下「更新」会装到哪个版本：'' = latest 标签，'newest' = 版本列表里最高（含测试版），
  // 其余为固定版本号。与宿主 installVersion 的口径保持一致。
  const dshTargetVersion = computed(() => {
    if (cfg.dshVersion === NEWEST_VERSION) {
      const list = (dsh.versions && dsh.versions.list) || []
      // 列表是 npm 的发布顺序而非版本序，所以要逐项比较取「最新」的那版，不能取末位。
      // dshVerNewer 走宿主同一套口径（优先按 times 发布时间），这里自动跟着对
      let best = ''
      for (const v of list) if (!best || dshVerNewer(v, best)) best = v
      return best
    }
    return cfg.dshVersion || ((dsh.versions && dsh.versions.latest) || '')
  })

  // 实装版本（取到哪一份在用）：宿主 resolved 优先全局，再退插件目录那份
  const dshCurVer = computed(() => dsh.resolved || dsh.installed || '')

  // 「实装 / 目标」两枚版本查询状态由快照域与版本说明域各自持有，本域只读它们拼文案，
  // 用 getter 注入避开「谁先声明」的时序问题（第十批后置注入同一套路）
  let dshHasVersionsOf: () => boolean = () => false
  let dshStateTextOf: () => string = () => ''
  let dshQueryFailedOf: () => boolean = () => false
  function setDshVersionDeps(deps: {
    dshHasVersionsOf: () => boolean
    dshStateTextOf: () => string
    dshQueryFailedOf: () => boolean
  }) {
    dshHasVersionsOf = deps.dshHasVersionsOf
    dshStateTextOf = deps.dshStateTextOf
    dshQueryFailedOf = deps.dshQueryFailedOf
  }

  // 更新状态句：「已是最新 / 有新版本 x.y.z」。
  // 全卡**只有这一处**报「有没有新版」：状态行标签与「实际使用」行都取它 ——
  // 先前三处各说一遍（状态行标签、按钮「有新版」、实际使用行），版本号口径还不一样，读出来全是矛盾。
  // 判据是宿主给的 dsh.hasUpdate，它比的是**实装版本 vs npm latest**；这里显示的版本号也必须取
  // **同一个值**（dsh.versions.latest），不能取 dshTargetVersion —— 后者会优先返回用户在下拉里手选的
  // 版本，实装 0.1.7-alpha.2 且恰好也选了它时，就会写出「有新版本 0.1.7-alpha.2」，
  // 和同一屏的「npm latest 0.1.7-rc.2」打脸（用户报的就是这个）。
  // 下拉选哪个版本只决定「更新时装成哪一版」，不该改写「npm 上有没有新版」这个事实。
  const dshHasUpdateTip = computed(() => {
    if (!dshHasVersionsOf()) return ''
    const latest = (dsh.versions && dsh.versions.latest) || ''
    return dsh.hasUpdate ? '有新版本' + (latest ? ' ' + latest : '') : '已是最新'
  })

  // 「实际使用」那一栏的版本说法。口径与 dshHasUpdateTip 完全一致（实装 vs npm latest），
  // dshHasUpdateTip 已经带上了具体版本号，这里直接复用，不再自己去算目标版本 ——
  // 之前这里取的是 dshTargetVersion（用户手选的版本），实装 0.1.7-alpha.2 且也选了它时
  // 会写成「0.1.7-alpha.2（有新版本：0.1.7-alpha.2）」，版本号原地重复两遍。
  const dshCurText = computed(() => {
    const cur = dshCurVer.value
    // 没查到版本，回落「查询中 / 查询失败 / 未运行…」
    if (!dshHasVersionsOf()) return dshStateTextOf()
    if (!cur) return '未安装'
    return cur + '（' + dshHasUpdateTip.value + '）'
  })

  // 未安装时不能断言「有新版本」：没有可比对的基准，只说「npm 上有哪些版本」
  const dshLatestLabel = computed(() => (dshCurVer.value ? dshHasUpdateTip.value : '可安装'))

  // 「实际使用」与「更新会装到的版本」是否一致。
  // 注意这是**另一个维度**、与上半句的「谁更新」互不覆盖：
  //  · dshHasUpdateTip 说的是「npm latest 比在用的新」（客观事实，只看 latest）；
  //  · 这句说的是「你选的版本和实际在用的不一致，点更新会把你替换掉」（看的是下拉所选值）。
  // 两者可以同时成立（选了更老的一版，而 npm latest 又比在用的新）—— 那时上半句报「有新版本」，
  // 这句补一句「点了会被替换成 X」，否则用户按提示点了更新，装回来的却是自己没预期的老版本。
  const dshVerMismatch = computed(() => {
    const tgt = dshTargetVersion.value
    if (!tgt) return ''
    const cur = dshCurVer.value
    if (!cur || tgt === cur) return ''
    return '当前 ' + cur + ' 与所选版本（' + tgt + '）不同，点「更新」会替换为 ' + tgt
  })

  // 版本下拉：「自动」＝安装/更新时取 latest；也可以固定成某个具体版本
  const dshVersionOptions = computed(() => {
    const list: string[] = (dsh.versions && dsh.versions.list) || []
    const latest = (dsh.versions && dsh.versions.latest) || ''
    // 先把「同一个版本号上的各种标记」汇总，再统一生成选项：
    // 早前是边判边 push，去重会让先出现的标记吃掉后面的（如已在用又恰好是 latest，
    // 就只剩一个标记），也导致全局安装时「已安装」完全不显示——那时判的是插件目录那份（installed）。
    const marks: Record<string, string[]> = {}
    const addMark = (v: string, m: string) => {
      if (!v) return
      if (!marks[v]) marks[v] = []
      if (!marks[v].includes(m)) marks[v].push(m)
    }
    // 下拉里**只标「已安装」**，不标「已选」：
    //  · 「已选」是 select 自身的勾选态，浏览器原生就显示（选中项就是它），再拼一遍纯属重复；
    //    原先顶端还跟着一条「0.0.1-rc.1（已选）」+ 旁边按钮挂「有新版」，
    //    用户读到的是「已选 0.0.1-rc.1 + 有新版」—— 与「npm latest 0.1.7-rc.2」互相打脸。
    //  · 「已安装」则必须标：下拉默认只显示所选值，不展开就看不到实装的是哪一版，
    //    而「已安装」正是判断要不要更新的基准，比勾选态重要得多。
    // 顶部两条固定项（自动 / 最新）的哨兵值同理：选中态交给 select，不再往 label 里拼「（已选）」。
    // 「已安装」要标在**实际在用**的那份上（resolved 优先全局，见宿主 snapshot）
    if (dsh.resolved) addMark(dsh.resolved, dsh.source === 'global' ? '全局已安装' : '插件目录已安装')
    if (latest) addMark(latest, 'latest 标签')

    const out: Array<{ v: string; label: string }> = [
      { v: '', label: '自动（安装/更新时取 latest）' },
      { v: NEWEST_VERSION, label: '最新（含测试版，取列表中最高版本）' },
    ]
    const seen: Record<string, boolean> = { '': true }
    seen[NEWEST_VERSION] = true
    const push = (v: string) => {
      if (!v || seen[v]) return
      seen[v] = true
      const ms = marks[v]
      out.push({ v: v, label: ms && ms.length ? v + '（' + ms.join('，') + '）' : v })
    }
    // 版本列表按宿主给的顺序倒序（新版本在前），有标记的那几个（在用 / 已选）优先提到前面
    for (let i = list.length - 1; i >= 0; i--) push(list[i])
    for (const v of Object.keys(marks)) push(v)
    return out
  })

  // 「npm latest」那一行的取值：查询结果是异步回来的（宿主查到 latest 后由轮询带回），
  // 所以要区分三态 —— 查到 / 正在查 / 没查过。写成 `latest || '未查询'` 会让查询途中就报「未查询」，
  // 与旁边按钮上的「查询中…」自相矛盾。
  const dshLatestText = computed(() => {
    if (dshHasVersionsOf()) return (dsh.versions && dsh.versions.latest) || ''
    return dshQueryFailedOf() ? '查询失败' : '未查询'
  })

  // 「实装版本」= dshCurVer（resolved 优先全局，再退插件目录那份）—— 「这份说明算哪一段」那段
  // 算法要拿它上界，单独给个有名有姓的别名，免得那一处再抄一遍口径
  const dshInstalledVer = computed(() => dshCurVer.value)

  return {
    dshVerSemver, dshVerNewer, dshTargetVersion, dshCurVer, dshHasUpdateTip, dshCurText,
    dshLatestLabel, dshVerMismatch, dshVersionOptions, dshLatestText, dshInstalledVer,
    setDshVersionDeps,
  }
}
