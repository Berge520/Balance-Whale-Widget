/*
 * settings 域模块：GitHub 加速（hosts 方案）的宿主实现。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 * 依赖只向上（log / util / store），**不得 require settings** —— 否则成环。
 * hosts（88KB）同理不在这里 require：它只在「打开加速页」时才会被用到，惰性代理
 * 仍由装配层（settings.js）持有，本模块从函数首参取用，惰性语义不受影响。
 */
const { log, logErr } = require('../log')
const { errMsg } = require('../util')
const { readConfig } = require('../store')

// GitHub 加速操作的统一包装：开 op 日志 → 跑任务 → 按「结论函数」定终态与摘要。
// 五个操作（开启/关闭/刷新/校验/检测）原本各写一遍 then/catch 样板，既要重复 opEnd，
// 又要手写「什么算成功/取消」—— 抽成一处，新增操作只需给 run + verdict 两个函数。
// verdict(res) 返回 [state, summary]，state 取 ok / fail / cancel；抛错一律记 fail。
// hosts 作首参传入（域内所有操作都经它开 op / 落终态）
function runGhAccelOp(hosts, title, run, verdict) {
  const op = hosts.opStart(title)
  return Promise.resolve()
    .then(() => run(op))
    .then((res) => {
      const v = verdict(res) || ['ok', '']
      if (v[0] === 'fail') logErr('[whale][ghaccel] ' + title + '失败', v[1] || '')
      else log('[whale][ghaccel] ' + title + (v[0] === 'cancel' ? '已取消' : '成功'), v[1] || '')
      hosts.opEnd(op, v[0], v[1])
      return res
    })
    .catch((err) => {
      logErr('[whale][ghaccel] ' + title + '异常', err && err.message)
      hosts.opEnd(op, 'fail', errMsg(err))
      throw err
    })
}

module.exports = {
  // 实际状态：读 hosts 文件现算（块存在 = 生效），不依赖配置里的开关意图
  ghAccelStatus(hosts) {
    return hosts.ghAccelStatus()
  },
  // 可选的社区源表清单（含默认顺序）：设置页要按这份清单渲染「自定义源表优先级」，
  // 不能在前端再抄一份 URL —— 源清单是 hosts 模块的领域知识，抄一份必然随版本漂移
  ghAccelSources(hosts) {
    return hosts.ghAccelSources()
  },
  // 最近一次 IP 获取的来源追踪（内存态）：每个域名最终 IP 从哪来（DoH/社区源表/当前表/兜底）
  ghAccelTrace(hosts) {
    return hosts.ghAccelTrace()
  },
  // 操作日志（内存态，最多 50 条）：一次操作 = 一条，含步骤与结果，供设置页「GitHub 加速日志」回看
  ghAccelOpLogs(hosts) {
    return hosts.ghAccelOpLogs()
  },
  // 清空操作日志（返回清掉的条数）。不写成一次 op：清日志本身记进日志会立刻又冒出一条，自相矛盾
  ghAccelClearOpLogs(hosts) {
    return { cleared: hosts.clearGhAccelOpLogs() }
  },
  // 块外已存在的目标域名条目（其它工具也写 hosts 时会覆盖本插件）
  ghAccelScanConflicts(hosts) {
    return hosts.scanConflicts()
  },
  // 开启/关闭：写标记块要 UAC 提权，返回 Promise；refresh=true 时开启前先静默刷新 GitHub520 并探测只写可达 IP
  ghAccelEnable(hosts, ips, refresh) {
    // 来源开关与优先级顺序随开启一起下发：用户在「获取方式」里改过设置后就该本次生效，不必重新勾选。
    // 读的是当前配置（cfg.ghAccelSrc），而非前端传参 —— 前端只负责改配置，hosts 写块时以配置为准，
    // 避免前端漏传导致「开关关了但没生效」
    const src = (readConfig().ghAccelSrc) || {}
    return runGhAccelOp(hosts,
      // 标题不再写「先刷新 IP 表」：刷新现在与探测**并行**跑，源只作补测，不再是前置串行步骤
      refresh ? '开启 GitHub 加速（并行刷新 IP 表）' : '开启 GitHub 加速 / 重新写入 hosts',
      (op) => hosts.enable(ips, { refresh: refresh, src: src }, op),
      (res) => {
        if (!res.ok) return res.canceled ? ['cancel', 'UAC 弹窗被取消，hosts 未改动'] : ['fail', res.error]
        // r.ips 是回写入配置的「用户表内」IP 条数，与真正写进 hosts 的行数不同
        // （hosts 里有同域名多行的备用 IP 与兜底候选），文案按域名数说更贴近用户认知
        const n = res.ips ? new Set(res.ips.map((it) => it.domain)).size : 0
        const rows = res.ips ? res.ips.length : 0
        return ['ok', n + ' 个域名已写入 hosts（共 ' + rows + ' 条，含备用 IP 回退），浏览器 / git / 下载立即生效']
      }
    )
  },
  ghAccelDisable(hosts) {
    return runGhAccelOp(hosts, '关闭 GitHub 加速（移除 hosts 标记块）', (op) => hosts.disable(op), (res) => {
      if (!res.ok) return res.canceled ? ['cancel', 'UAC 弹窗被取消，标记块仍在'] : ['fail', res.error]
      return ['ok', res.already ? 'hosts 里本就没有本插件的块，无需改动' : '标记块已移除，hosts 还原为开启前的内容']
    })
  },
  // 一键刷新 IP 表（走与开启同一套候选链：DoH 实时解析 + 社区源）；current 传当前表。
  // 候选链给的 IP 探测不通时，**当前表的旧值也要复验一遍**：旧值同样可能是失效死地址，
  // 复验通过才沿用，不通过就**不写这个域名**（宁可让系统回落到 DNS 真实解析，也不写一条死映射）。
  // src.sources 与 src.order 都必须从配置读后传入：不传则 hosts 内部退回内置默认顺序，
  // 用户在「来源优先级 / 社区源表优先级」里排的序就白设了 —— 而「开启加速」走 hosts.enable
  // 是传了的，两条路径行为不一致会让用户以为「优先级时灵时不灵」
  // （旧版的坑更隐蔽：这里从不传 order，refreshIps 也从不解析 DoH，用户把 DoH 排第一
  // 却看到日志只报「拉取社区源 … 成功」，设置完全没生效）
  ghAccelRefreshIps(hosts, current) {
    const src = (readConfig().ghAccelSrc) || {}
    // 标题里的来源链**按用户实际设置动态生成**：原来写死「DoH 实时解析 + 社区源」，
    // 用户关掉 DoH 或调换顺序后标题仍照旧，等于在日志里误导「这一步做了什么」
    return runGhAccelOp(hosts, '刷新 IP 表（按来源优先级取 ' + hosts.srcChainLabel(src.order, src) + '）',
      (op) => hosts.refreshIps(current, op, src.sources, src.order, src.customSources), (res) => {
      if (!res.ok) return ['fail', res.error]
      return ['ok', 'IP 表已更新为 ' + res.updated.length + ' 条'
        + (res.unreachable ? '，其中 ' + res.unreachable + ' 个候选 IP 探测不通' : '')
        + (res.dropped ? '、' + res.dropped + ' 个旧值复验也不通已放弃写入' : '')
        + '；需点「重新写入 hosts」才会对系统生效']
    })
  },
  // 校验当前 IP 表：逐条探测，返回 { results, bad, stale }。只给结论不删表，删除由设置页确认后走 saveConfig
  ghAccelVerifyIps(hosts, ips) {
    return runGhAccelOp(hosts, '校验 IP 表可用性', (op) => hosts.verifyIps(ips, op), (res) => {
      const good = res.results.length - res.bad.length - res.stale.length
      return ['ok', '共 ' + res.results.length + ' 条：可用 ' + good + ' 条，不可用 ' + res.bad.length
        + ' 条' + (res.stale.length ? '，待复查 ' + res.stale.length + ' 条（探测失败但仍是当前 DNS 解析结果）' : '')]
    })
  },
  // 连通性自检（HEAD https://github.com），开启前后各测一次做对比
  ghAccelProbe(hosts) {
    return runGhAccelOp(hosts, '检测 GitHub 连接', (op) => hosts.probeConnectivity(op), (res) =>
      res.ok
        ? ['ok', 'github.com 可达，HTTP ' + res.status + '，耗时 ' + res.ms + 'ms']
        : ['fail', '无法访问 github.com：' + (res.error || '未知错误')])
  },
}
