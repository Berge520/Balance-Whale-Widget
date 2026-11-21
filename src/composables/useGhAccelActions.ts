/*
 * 「GitHub 加速」的写入编排：开关意图、开 / 关 hosts、重新写入、刷新 IP 表、连通性检测。
 *
 * 为什么单独成文件：AccelView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域是所有真实副作用的汇合处（UAC 提权 / 写 hosts / 联网刷新 / 探测）；
 * 状态、IP 表、来源清单、日志各自在别的域里，这里只按顺序调用它们。
 *
 * 外部触点全部注入：域内不反向引用 AccelView。
 */
import type { WhaleServices } from '../types/services'
import type { Flash } from './useFlash'

export function useGhAccelActions(opts: {
  getServices: () => Partial<WhaleServices>
  getCfg: () => any
  getIps: () => any[]
  getSrcAllOff: () => boolean
  flash: Flash
  busy: { value: boolean }
  probe: { value: { ok: boolean; ms: number; status?: number; error?: string } | null }
  probing: { value: boolean }
  actual: { value: { on: boolean } | null }
  tableDirty: { value: boolean }
  verify: { value: any }
  pendingStart: (key: string, text: string) => void
  pendingEnd: (key: string) => void
  pullOps: () => void
  refreshStatus: () => void
  onPatch: (p: Record<string, any>) => void
}) {
  // 加速开关的「意图状态」：开关本身是用户想要开/关，实际生效与否由 hosts 现算，两者可能不一致。
  // config 是父级数据，子组件不能直接改写，所以统一经过这里 emit 给父级落盘。
  // 注意一个赋值会**触发两次**配置回推（saveConfig 自身 + 宿主广播），开销可忽略，无需去抖
  function setGhAccelOn(v: boolean) {
    opts.onPatch({ ghAccelOn: !!v })
  }
  // IP 获取来源开关（doh / community / manual）。三者默认全开 = 改动前的固定候选链行为。
  // 只覆盖传入的那一项，其余保持原值（宿主 patchConfig 也是按「显式传入才覆盖」合并的）
  function setGhAccelSrc(key: 'doh' | 'community' | 'manual', v: boolean) {
    opts.onPatch({ ghAccelSrc: { [key]: !!v } })
  }
  // 勾选后先按新意图落 config，再交给 toggleGhAccel 真正去写 / 删 hosts；
  // 失败或取消 UAC 时由它把意图回弹，因此这里不必等回推
  function onGhAccelToggleChange(e: Event) {
    const want = !!(e.target as HTMLInputElement).checked
    // 来源全关时不允许开启：候选链为空 → 写不出任何域名。这里当场拦下并把勾选弹回，
    // 不落配置、不弹 UAC（宿主侧还有一道同样的拒绝，双保险）
    if (want && opts.getSrcAllOff()) {
      setGhAccelOn(false)
      opts.flash.err = true
      opts.flash.msg = '三个 IP 获取来源都被关闭，没有可用候选，无法开启。请在下方「获取方式」里至少勾选一项。'
      return
    }
    setGhAccelOn(want)
    // 用户意图必须在这里显式传给 toggleGhAccel，**不能**让它在内部回头读 props.cfg.ghAccelOn。
    // 原因：setGhAccelOn 是同步发 IPC，宿主 patchConfig 后同步 emitConfigChange 广播新配置，
    // 监听回调同步执行 —— 等回到 toggleGhAccel 时 props 已被改写。正常情况下改写成的正是
    // 刚才那个 want，看着没事；但「取消 UAC / 写入失败」的回弹路径会把 ghAccelOn 弹回旧值，
    // 那次回弹与本次勾选交错时，读到的 props 就可能是 false —— 于是用户勾选开启，
    // 执行到的却是 ghAccelDisable（移除标记块），即「勾选却走了关闭逻辑」。
    // 传参把意图固定住，函数内部不再依赖任何会变的 props
    toggleGhAccel(want)
  }
  async function toggleGhAccel(want: boolean) {
    const api = opts.getServices()
    if (opts.busy.value || !api.ghAccelEnable || !api.ghAccelDisable) return
    opts.busy.value = true
    opts.flash.msg = ''
    // 开关也要有就地进度：checkbox 本身没有文字可改，用户勾完只看到它变灰，
    // 不知道在干什么（开启要刷新候选 + 上百个 IP 探测 + 弹 UAC，最坏十几秒）。
    // 文案挂在开关旁的 .gh-toggle-state 上，与按钮的 btn-busy 是同一套机制
    opts.pendingStart('toggle', want ? '正在开启…（可能弹出 UAC 授权窗口）' : '正在关闭…')
    opts.pullOps()
    try {
      const r = want
        ? await api.ghAccelEnable!(opts.getIps(), true)
        : await api.ghAccelDisable!()
      if (r.ok) {
        // 开启前会先刷新 + 过滤不可达，把实际写入的表同步回配置，界面显示的才是真实内容
        if (r.ips) opts.onPatch({ ghAccelIps: r.ips })
        opts.flash.err = false
        opts.flash.msg = want
          ? '已开启：GitHub 相关域名已写入 hosts（建议先点「检测连接」验证）'
          : '已关闭：hosts 标记块已移除，其它内容未改动'
        opts.refreshStatus()
        // 开启后立刻自动预演一次：hosts 是静态映射，写错了用户自己很难判断
        // （浏览器可能还在用连接池里的旧连接，看不出问题）。这里主动跑一次系统级
        // 连通性检测，不通就当场提示 + 给一键关闭，避免带着坏块不知情
        if (want) {
          // 阶段切换：hosts 已写完，接下来是连通性预演。不改文案的话开关会一直停在
          // 「正在开启…」，而用户其实已经可以操作，只是还在等验证结果
          opts.pendingStart('toggle', '正在验证连通性…')
          await autoVerifyAfterWrite()
        }
      } else {
        // 弹了 UAC 但没写入（取消/失败）：hosts 没动，意图状态不该保持，弹回原样
        setGhAccelOn(!want)
        opts.flash.err = true
        // 失败原因很多（UAC 被取消 / hosts 只读 / 被杀软拦 / 提权进程没起来），但结果只有一种：
        // 写入是「整文件单次覆盖」，失败即原文件未被碰过 —— 所以这里必须把「hosts 没变、
        // 当前生效状态也没变」讲清楚。否则用户盯着「操作失败」不知道 hosts 到底改没改，
        // 遇到解析异常时根本不会往「其实还开着」这个方向想。
        // 关闭失败时尤其要点明「加速仍在生效」：此时开关已弹回开启态，与 hosts 的真实
        // 状态一致（块还在），但用户容易以为「显示失败 = 已经关了」，须显式纠正
        const why = r.canceled ? 'UAC 弹窗被取消' : (r.error || '操作失败')
        opts.flash.msg = (want ? '开启失败' : '关闭失败') + '（' + why + '），'
          + 'hosts 未改动，' + (want ? '加速未开启' : '加速仍在生效')
          + '。点开关可重试' + (r.canceled ? '，请在弹窗里点「是」' : '') + '。'
      }
    } catch (err: any) {
      setGhAccelOn(!want)
      opts.flash.err = true
      // IPC 抛异常同样意味着没走到写 hosts 那步（见上），口径与失败分支保持一致
      opts.flash.msg = (want ? '开启失败' : '关闭失败') + '（' + String(err?.message || err) + '），'
        + 'hosts 未改动，' + (want ? '加速未开启' : '加速仍在生效') + '。可重试。'
    } finally {
      opts.pendingEnd('toggle')
      opts.busy.value = false
      opts.pullOps()
    }
  }
  // 写入 hosts 后的自动预演：跑一次系统级连通性检测（走真实 hosts 解析），
  // 失败时把提示改成「已开启但打不开 + 怎么办」，并让「关闭」成为显眼的下一步。
  // ghAccelProbe 会被赋上结果，界面上的探测提示块随之显示，不另造一套 UI
  async function autoVerifyAfterWrite() {
    const api = opts.getServices()
    if (!api.ghAccelProbe) return
    opts.probing.value = true
    try {
      opts.probe.value = await api.ghAccelProbe()
      if (opts.probe.value.ok) {
        opts.flash.err = false
        opts.flash.msg = '已开启并验证通过：github.com 可达（' + opts.probe.value.ms + 'ms）'
      } else {
        opts.flash.err = true
        opts.flash.msg = '已写入 hosts，但 github.com 仍不可达：'
          + (opts.probe.value.error || '未知错误')
          + '。可点「重新写入 hosts」换个 IP 重试；若一直不行，建议先关闭加速，改用其它加速方式或等待网络恢复'
      }
    } catch (err: any) {
      opts.probe.value = { ok: false, ms: 0, error: String(err?.message || err) }
    } finally {
      opts.probing.value = false
      opts.pullOps()
    }
  }
  // 开关已开、但 IP 表刚改过时，按新表再写一次 hosts（会再弹一次 UAC）
  async function doReapplyGhAccel() {
    const api = opts.getServices()
    if (opts.busy.value || !api.ghAccelEnable) return
    opts.busy.value = true
    opts.flash.msg = ''
    // 重新写入会先刷新 + 过滤候选，再弹 UAC。这两段的等待体感完全不同，
    // 用宿主 op 日志的实时步骤更新按钮文案，让用户知道现在卡在「筛选」还是「等 UAC」
    opts.pendingStart('reapply', '准备中…')
    opts.pullOps()
    try {
      const r = await api.ghAccelEnable(opts.getIps(), false)
      if (r.ok) {
        opts.flash.err = false
        opts.flash.msg = '已按当前 IP 表重新写入 hosts'
        opts.refreshStatus()
        await autoVerifyAfterWrite() // 重写等于换了一批 IP，同样要预演一次确认真的通了
      } else {
        opts.flash.err = true
        opts.flash.msg = r.error || '写入失败'
      }
    } catch (err: any) {
      opts.flash.err = true
      opts.flash.msg = '写入失败：' + String(err?.message || err)
    } finally {
      opts.busy.value = false
      opts.pendingEnd('reapply')
      opts.pullOps()
    }
  }
  // 一键关闭加速：供「已开启但 github.com 不可达」的内联出口调用。
  // 复用主开关的关闭分支（setGhAccelOn 落盘意图 + toggleGhAccel 真正删块），
  // 但 intent 显式传 false —— 与勾选路径同理，不能回头读会被回写的 props
  async function doGhAccelDisable() {
    if (opts.busy.value) return
    setGhAccelOn(false)
    await toggleGhAccel(false)
    // 关闭成功后这次探测结论已无意义，清掉避免一直挂着「不可达」的旧提示
    if (!opts.flash.err) opts.probe.value = null
  }
  // 一键刷新 IP 表（GitHub520 社区源）：成功直接替换配置里的表；失败保留旧表
  async function doRefreshGhAccelIps() {
    const api = opts.getServices()
    if (opts.busy.value || !api.ghAccelRefreshIps) return
    opts.busy.value = true
    opts.flash.msg = ''
    opts.pendingStart('refresh', '刷新中…')
    opts.pullOps()
    try {
      const r = await api.ghAccelRefreshIps(opts.getIps())
      if (r.ok && r.updated) {
        opts.onPatch({ ghAccelIps: r.updated })
        opts.tableDirty.value = false
        opts.verify.value = null // 整表换新，旧校验结论全部作废
        opts.flash.err = false
        opts.refreshStatus() // 刷新源/来源追踪变了，「GitHub 加速日志」里的来源表跟着更新
        // 已开启（hosts 里确实有标记块）时顺手重写一次，省掉用户再点一次「重新写入 hosts」
        // 和那一次多余的 UAC；只对「真的生效中」这么做，避免给还没开启的人白弹一次提权。
        // 失败不覆盖上面的成功提示 —— 表已经更新了，重写失败只写日志，用户仍可手动重试
        if (opts.actual.value?.on) {
          opts.pendingEnd('refresh')
          await doReapplyGhAccel()
        } else {
          opts.flash.msg = '已更新 ' + r.updated.length + ' 个域名' + (r.total ? '（源共 ' + r.total + ' 条）' : '') + (opts.getCfg().ghAccelOn ? '；已开启时请点「重新写入 hosts」生效' : '')
        }
      } else {
        opts.flash.err = true
        opts.flash.msg = r.error || '刷新失败'
      }
    } catch (err: any) {
      opts.flash.err = true
      opts.flash.msg = '刷新失败：' + String(err?.message || err)
    } finally {
      opts.busy.value = false
      opts.pendingEnd('refresh')
      opts.pullOps()
    }
  }
  // 连通性自检：HEAD https://github.com。开启前后各测一次对比，判断 hosts 直连是否真的更快
  async function doGhAccelProbe() {
    const api = opts.getServices()
    if (opts.probing.value || !api.ghAccelProbe) return
    opts.probing.value = true
    opts.pendingStart('probe', '检测中…')
    opts.pullOps()
    try {
      opts.probe.value = await api.ghAccelProbe()
      opts.refreshStatus() // 探测走系统解析，连带确认 hosts 真实状态，避免「已生效」停留在旧状态误导
    } catch (err: any) {
      opts.probe.value = { ok: false, ms: 0, error: String(err?.message || err) }
    } finally {
      opts.probing.value = false
      opts.pendingEnd('probe')
      opts.pullOps()
    }
  }

  return {
    setGhAccelOn, setGhAccelSrc, onGhAccelToggleChange, toggleGhAccel,
    autoVerifyAfterWrite, doReapplyGhAccel, doGhAccelDisable, doRefreshGhAccelIps, doGhAccelProbe,
  }
}
