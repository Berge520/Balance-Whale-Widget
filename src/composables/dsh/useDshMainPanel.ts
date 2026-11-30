// dsh 主控卡 · 面板状态（从 ../useDsh.ts 拆出，2026-11-20 第十四批）。
//
// 范围：主控卡自己的四样「界面态」——
//   · 状态一句话 dshStateText（运行中 / 启动中 / 外部 / 端口占用 / 等 UAC）
//   · Node 目录一行 dshNodeText
//   · 五个折叠区的开合（运行详情 / 故障排查 / 高级选项 / 使用说明 / 版本说明）+ 折叠时的确认态清理
//   · 「进开发者 Tab 自动刷版本」开关（持久化）与忙态 dshBusy
//
// 为什么整块搬：这几样原先夹在快照域、版本域、日志域、动作域之间，
// 改一句状态文案要跨过 5 个子域的构造点核对「谁在什么时候读它」；
// 而它们本身只依赖快照 dsh 与几枚版本相关状态，没有任何网络与 IPC。
//
// ⚠️ 不反向 require ../useDsh：快照 dsh / 配置 / 几枚状态一律注入。
// ⚠️ dshConfirm 用 getter/setter 注入：它在本子域的**上层**（useDsh）声明，
//    且与「动作域」共用同一枚 ref —— 这里只读写不持有，避免出现两份确认态。
// ⚠️ 几枚「靠后声明」的状态走 setDshPanelDeps 后置注入（dshVersionsQueried / dshQueryFailed /
//    dshQueryVersions），理由同 useDshVersion：传值会踩 TDZ，传 getter 保持实时可读。
import { computed, ref, watch } from 'vue'

// 「每次进入开发者 Tab 自动刷新可用版本」的持久化键
const KEY_DSH_AUTO_REFRESH = 'whale:dshAutoRefreshVersions'

export function useDshMainPanel(deps: {
  dsh: any
  cfg: any
  patchCfg: (p: Record<string, any>) => void
  activeTab: any
  // 快照域里「未就绪已等待秒数」的计时器：状态文案要用它算「已等待 N 秒」
  dshNow: { value: number }
  dshConfirm: { value: string }
  dshWebHint: { value: boolean }
  // 折叠区（五格）由上层持有：useDshNotes 也读它的 notes 一格，两份会脱钩
  dshFolds: { advanced: boolean; help: boolean; trouble: boolean; versions: boolean; notes: boolean }
}) {
  const {
    dsh, cfg, patchCfg, activeTab, dshNow, dshConfirm, dshWebHint, dshFolds,
  } = deps

  // ── 后置注入的三枚（上层更靠后声明）──
  let dshVersionsQueriedOf: () => boolean = () => false
  let dshQueryFailedOf: () => boolean = () => false
  let dshQueryVersionsRun: () => void = () => {}
  // 市场卡是否正在装/卸/更新（跨域读值，走 getter 注入不反向 require）
  let dshMarketBusyOf: () => boolean = () => false
  function setDshPanelDeps(d: {
    dshVersionsQueriedOf: () => boolean
    dshQueryFailedOf: () => boolean
    dshQueryVersionsRun: () => void
    dshMarketBusyOf?: () => boolean
  }) {
    dshVersionsQueriedOf = d.dshVersionsQueriedOf
    dshQueryFailedOf = d.dshQueryFailedOf
    dshQueryVersionsRun = d.dshQueryVersionsRun
    if (d.dshMarketBusyOf) dshMarketBusyOf = d.dshMarketBusyOf
  }

  // ── 状态一句话 ──
  // 判序不能乱：busy / elevating / running / external / portOther 逐级降，每一级都有「为什么必须在这里判」
  // 的理由（见各分支注释），挪动任何一条都会让某个过渡态显示成另一件事。
  const dshStateText = computed(() => {
    if (dsh.busy === 'install') return '安装中…'
    if (dsh.busy === 'update') return '更新中…'
    if (dsh.busy === 'versions') return '查询版本中…'
    // 正在等 UAC 结果：还没起进程，但也不是「未启动」，必须显式说明（否则用户会以为点了没反应）
    if (dsh.elevating) return '等待 UAC 确认…（在弹窗里点「否」会回落普通权限启动）'
    if (dsh.running) {
      // 进程还活着、只是配置端口被改了：运行端口上的事实仍然成立，不能显示「启动中」。
      // 这里必须先判 needsPortRestart —— 它的 ready 描述的是 runPort，与新的配置端口无关。
      const portHint = dsh.needsPortRestart
        ? ' · 端口已改为 ' + dsh.port + '（现监听 ' + dsh.runPort + '），点「重启」生效'
        : ''
      // 提权启动的实例要一眼能认出来：它是 runas 拉起的新进程，与普通启动的处置（结束要 UAC）不同
      const who = dsh.runElevated ? '管理员' : ''
      if (!dsh.ready && !dsh.needsPortRestart) {
        const wait = dsh.startedAt ? Math.max(0, Math.round((dshNow.value - dsh.startedAt) / 1000)) : 0
        // 超过 90s 仍无正面证据：措辞从「首次安装要下载」改成「可能没起来」，并指向日志 —— 旧文案在等了 5 分钟时还写「首次安装需要下载」，把异常说成了正常
        const hint = wait > 3 ? '，已等待 ' + wait + ' 秒' + (wait > 90 ? '，可能没起来，请看下方日志' : '') : '，首次安装需要下载'
        return (who ? who + '启动中' : '启动中') + '…（' + dsh.port + ' 未就绪' + hint + '）'
      }
      const sec = dsh.startedAt && dsh.readyAt ? ((dsh.readyAt - dsh.startedAt) / 1000).toFixed(1) + 's' : ''
      return (who ? who + '运行中' : '运行中') + ' · pid ' + dsh.pid + (sec ? '（就绪用时 ' + sec + '）' : '') +
        (dsh.needsRestart ? ' · 已更新到 ' + (dsh.resolved || '') + '，点「重启」生效' : '') +
        portHint
    }
    if (dsh.external) {
      // 外部 dsh 停在旧端口（externalRunPort）上、配置端口又被改过时，要说明「现监听哪个」：
      // 否则用户改了端口、状态卡只说「外部 dsh · pid N」，会以为端口已经切过去了。
      const extHint = dsh.externalRunPort && dsh.externalRunPort !== dsh.port
        ? '（现监听 ' + dsh.externalRunPort + '）· 端口已改为 ' + dsh.port + '，点「重启」生效'
        : ''
      return '外部 dsh · pid ' + dsh.externalPid + extHint
    }
    if (dsh.portOther) return '端口 ' + dsh.port + ' 被 ' + dsh.portOther + ' 占用'
    return '未运行'
  })

  // Node.js 目录这一行：真实路径不出宿主（审核要求），只回目录名；配置侧只剩票号 / 固定文案，
  // 没法再跟生效目录比较判「无效」，故只念实际生效的目录名
  const dshNodeText = computed(() => dsh.nodeAuto ? (dsh.nodeDir ? '自动：' + dsh.nodeDir : '未找到 Node.js') : (dsh.nodeDir ? '自定义：' + dsh.nodeDir : '自定义目录无效（该目录里没有 node），请重新选择或改为自动探测'))

  // 忙态：这三态期间启动 / 重启 / 结束 / 打开 Web UI / 维护三段的按钮一律置灰。
  // ⚠️ 并入市场忙碌（dshMarketBusyOf）：两条链路操作同一个 profile / 同一个 dsh 安装，
  //    市场正在装插件时点主控「更新」会让两个 pnpm 抢 profile 写锁、两个 1Hz 进度表并发跑。
  //    市场忙碌时禁用主控动作，是业务上本来就该串行的事。
  const dshBusy = computed(() => dsh.busy === 'update' || dsh.busy === 'versions' || dsh.busy === 'install' || dshMarketBusyOf())

  // dsh 从「没在跑」变成「跑起来了」的那一刻，点亮「打开 Web UI」的招揽脉动。
  // 只在上升沿置位：挂件菜单里启动 dsh 也会走到这里，此时设置页可能正开着，
  // 按钮得跟着亮起来，否则用户回到设置页还是看到一个平平的次按钮。
  // 用 running/external 而非 ready：ready 还要等 3080 真正监听，那时才亮会把
  // 「进程已起、马上就能进」的窗口漏掉，用户在这几秒里仍不知道该点哪。
  watch(() => dsh.running || dsh.external, (now, was) => {
    if (now && !was) dshWebHint.value = true
    else if (!now) dshWebHint.value = false // 停了就撤掉，免得下次启动前一直闪
  })

  // ── 折叠区动作（五格本身由上层持有，见入参注释）──
  // ⚠️ 默认收起（卡片更短）。主控卡里的实际顺序：运行详情 / dsh 故障排查 / 高级选项 / 使用说明 ——
  //    运行详情与排查提到最前，它们是「出问题时才看」的，排在卡尾等于出事时滚不到。
  // ⚠️ 「展开版本说明要不要取数」留在上层 dshToggleNotes（要读 dshNotesFresh，来自说明域）；
  //    这里不收 notes 这一格的翻转，避免两处各写一遍「何时取」的判据。

  // 折叠「dsh 故障排查」时清掉二段确认态：dshConfirm 是单值且不随折叠重置，
  // 用户点出「确认删除插件目录的 dsh？」后若收起该块再展开，按钮仍停在确认态，容易误点第二次直接执行。
  function dshToggleTrouble() {
    dshFolds.trouble = !dshFolds.trouble
    if (!dshFolds.trouble) dshConfirm.value = ''
  }
  // 主控卡整体折叠由 views/DshMainCard.vue 自己 useFold('dshMain', true) 持有（同一份单例），
  // 这里不占一个返回表项 —— 模板搬走后 useDsh 内部没有任何地方读它。
  // 「高级选项 / 使用说明」两处折叠同样在组件里就地写，各自收敛成动作函数以保住
  // 「子组件不得改写父级 reactive」这条约定（语义与原先的就地写法一致）。
  function dshToggleAdvanced() {
    dshFolds.advanced = !dshFolds.advanced
  }
  function dshToggleHelp() {
    dshFolds.help = !dshFolds.help
  }
  // 二段确认的「取消」：dshConfirm 是单值且不随折叠重置，模板搬走后要经函数清空
  function dshConfirmCancel() {
    dshConfirm.value = ''
  }
  // 折叠「运行详情」时清掉二段确认态：与 dshToggleTrouble 同理，防止收起后按钮停在确认态被误点
  function dshToggleVersions() {
    dshFolds.versions = !dshFolds.versions
    if (!dshFolds.versions) dshConfirm.value = ''
    // 只在「确实没查过」时自动查：dshVersionsQueried 是持久化的，重载插件后展开不会白打一次 npm view。
    // 查过但缓存里那份列表为空（上游下架等），也认作查过 —— 要重查由用户点「重试」
    if (dshFolds.versions && !dshHasVersions.value && !dshVersionsQueriedOf() && !dshQueryFailedOf()) dshQueryVersionsRun()
  }

  // ── 「每次进入开发者 Tab 自动刷新可用版本」──
  // 勾上后切进本 Tab 就重打一次 npm view，解决版本缓存无 TTL（上游发新版列表不会自己变）、
  // 而手动「重新查询」又容易忘的问题。
  // 默认关：查询要联网（约 0.5–3s），自动联网行为必须用户显式授权 —— 与 dshMarket 卡
  // 「展开不自动抓目录」同一取舍
  const dshAutoRefresh = ref(false)
  try { dshAutoRefresh.value = utools.dbStorage.getItem(KEY_DSH_AUTO_REFRESH) === true } catch (err) {}
  function dshToggleAutoRefresh() {
    const next = !dshAutoRefresh.value
    dshAutoRefresh.value = next
    try { utools.dbStorage.setItem(KEY_DSH_AUTO_REFRESH, next) } catch (err) {}
    // 勾选瞬间补一查：用户勾它就是想「现在就有新列表」，等下次进 Tab 再生效太绕
    if (next && activeTab.value === 'dev' && dsh.busy !== 'versions' && !dshQueryFailedOf()) dshQueryVersionsRun()
  }

  // 「用户选了自动、但实装版本能装回」的兜底：用户此前选的是「自动（取 latest）」，
  // 但 dsh 预发布线（alpha/rc）走得比 latest 快，「自动」点更新反而装出**更旧**的稳定版 ——
  // 默认「装回当前这版」比「莫名降级」安全得多。
  // 只在用户从未主动选过版本时兜底（cfg.dshVersion 为空 = 没选过 / 用户显式选回「自动」；
  // 后者故意不覆盖 —— 用户点回「自动」就是想要 latest 行为，不该被改回去）。
  watch(() => (dsh.versions && dsh.versions.latest) || '', (latest) => {
    if (!latest || cfg.dshVersion) return
    const cur = dsh.resolved || dsh.installed || ''
    if (!cur) return
    const list: string[] = (dsh.versions && dsh.versions.list) || []
    // 实装版本必须在列表里才指过去：不在（列表被截断 / 下游镜像没收录）就保持「自动」，
    // 否则 select 会因 value 无对应 option 而显示空白，比「自动」更让人困惑
    if (list.indexOf(cur) < 0) return
    cfg.dshVersion = cur
    patchCfg({ dshVersion: cur })
  })

  // 版本查询的提示哨兵与三枚状态：查询动作本身在 useDshNotes（与说明取数同链路），
  // 这里只引用它。dshHasVersions 仍留在本域 —— 它服务版本域与「展开运行详情要不要自动查」两处。
  // 版本查询的结论码 dshVersionsCode / 两枚 ref 由上层持有并回填给快照域，故只取 getter。
  const dshHasVersions = computed(() => !!((dsh.versions && dsh.versions.list) || []).length)
  const DSH_QUERY_MSG = '正在查询可用版本…'

  return {
    dshStateText, dshNodeText, dshBusy, dshHasVersions, DSH_QUERY_MSG,
    dshAutoRefresh, dshToggleAutoRefresh,
    dshToggleTrouble, dshToggleAdvanced, dshToggleHelp, dshConfirmCancel, dshToggleVersions,
    KEY_DSH_AUTO_REFRESH, setDshPanelDeps,
  }
}
