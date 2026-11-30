// dsh 状态快照与轮询（从 ../useDsh.ts 拆出，2026-11-20 第八批）。
//
// 范围：`dsh` 快照的 reactive 定义与逐字段归一化（dshApply）/ 浅探测 + deep 补读（dshStatus）/
// 异步动作的终态收尾状态机（dshSettle）/ 「未就绪已等待」秒表（dshTickSync）/ 4s 轮询与
// Tab 闸门（dshSyncPolling）/ 延迟刷新统一登记（laterStatus）。
//
// 为什么整块搬：「谁在跑、跑成什么样」这条链是单向的 —— 快照只由宿主回传写、其余域只读它。
// 它却和动作发起（dshDo 挂 dshAsync）、市场域（dshApply 直写快照）、延迟刷新（选目录 / 改端口）
// 三方纠缠，先前全挤在主文件里，改一个字段要跨 600 行核对。搬出来后主文件只剩「发起动作」。
//
// ⚠️ 不反向 require ../useDsh：所有跨域读值（flash / 横幅 / 日志 / 版本标记 / 动作发起人）一律注入。
// ⚠️ 快照对象 `dsh` 仍由本域创建并对外交出同一个引用（市场进度子域往里写 log 喂「运行详情」卡）。
import { onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { type Flash } from '../useFlash'
import { type ServicesDshView } from '../../types/services-domain'
import { useDshLog } from './useDshLog'

export function useDshStatus(opts: {
  services: { dsh: ServicesDshView }
  DEFAULT_DSH_PORT: number
  activeTab: any
  usePolling: (fn: () => void, ms: number, immediate?: boolean) => { start: () => void; stop: () => void }
  dshFlash: Flash
  // 终态横幅：成功 / 失败都停住不自动消失（语义与 dshFlash 的瞬时回执不同）
  dshResult: { value: { msg: string; err: boolean } | null }
}) {
  const { services, DEFAULT_DSH_PORT, activeTab, usePolling, dshFlash, dshResult } = opts

  // 版本说明域的几枚状态在主文件里声明在本域**之后**（它们又依赖 dshInstalledVer 等），
  // 直接当实参传入会踩 TDZ（TS 报 use before declaration）。所以做成后置注入：
  // 方法体只在轮询 / 快照回流时调它们，那时主文件早已执行完，不存在先用到的问题
  // 形参用宽类型 `{ value: string }`：主文件里是 ref('') 推断出的 Ref<string>，
  // 用字面量联合当形参会反过来要求主文件收紧类型（TS2322）
  let dshVersionsCode: { value: string } = { value: '' }
  let dshVersionsQueried: { value: boolean } = { value: false }
  let dshAutoRefresh: { value: boolean } = { value: false }
  let dshQueryFailed: { value: boolean } = { value: false }
  let dshQueryVersions: () => void = () => {}
  let dshCoreTickStop: () => void = () => {}
  // 起表回调：切回 dev Tab 时若动作仍在跑，要能恢复进度表（见 dshSyncPolling）
  let dshCoreTickStart: (action: string, resume?: boolean) => void = () => {}
  function setDshStatusDeps(deps: {
    dshVersionsCode: { value: string }
    dshVersionsQueried: { value: boolean }
    dshAutoRefresh: { value: boolean }
    dshQueryFailed: { value: boolean }
    dshQueryVersions: () => void
    dshCoreTickStop?: () => void
    dshCoreTickStart?: (action: string, resume?: boolean) => void
  }) {
    dshVersionsCode = deps.dshVersionsCode
    dshVersionsQueried = deps.dshVersionsQueried
    dshAutoRefresh = deps.dshAutoRefresh
    dshQueryFailed = deps.dshQueryFailed
    dshQueryVersions = deps.dshQueryVersions
    if (deps.dshCoreTickStop) dshCoreTickStop = deps.dshCoreTickStop
    if (deps.dshCoreTickStart) dshCoreTickStart = deps.dshCoreTickStart
  }

  const dsh = reactive({
    running: false, stopping: false, busy: '', pid: 0, startedAt: 0, ready: false, readyAt: 0,
    keepAlive: false, elevated: false, runElevated: false, admin: false, elevating: false,
    url: '', port: DEFAULT_DSH_PORT, runPort: 0, needsPortRestart: false,
    nodeDir: '', nodeVersion: '', nodeAuto: true, found: true,
    error: '', lastCmd: '', log: '',
    registry: '', version: '', resolved: '', hasUpdate: false, runVersion: '', needsRestart: false, reinstall: false, prefix: '', source: '', globalVersion: '', globalDir: '', globalWritable: true,
    versions: { at: 0, latest: '', list: [] as string[], times: {} as Record<string, number> },
    // 版本说明（所选版本那一版、或「实装 → 所选」区间的 release notes 聚合，见 dsh-notes.js）。
    // 宿主回 null = 还没取 / 没有可看的区间，界面据此整块不渲染
    notes: null as any,
    notesBusy: false,
    external: false, externalPid: 0, externalName: '', externalRunPort: 0, portOther: '', webUrl: '', installed: '',
    // 主控动作的实时进度（由 useDshCoreProgress 1Hz 写入，卡片直接读）
    coreElapsed: '', coreLogTail: '', coreLastCmd: '', corePhase: '', coreTicking: false, coreAction: '',
  })

  // 日志面板（开合 / 滚底）自带一份；这里只借它的「展开并滚底」
  const { dshLogShow } = useDshLog({ dsh })

  // 异步动作（启动 / 重启 / 更新）的终态收尾令牌与状态机。
  // ⚠️ 为什么需要它：这三个动作都是「同步返回一个半成品快照 + 之后靠轮询拿结果」，
  //    早先点完只写一条「正在更新 dsh…」占位消息就没了下文 —— 成功只进折叠着的日志、
  //    失败只写进卡底的 dsh.error，用户看到占位消息一直挂着，**无从判断成功还是失败**。
  //    这里在轮询里盯 busy 落回空，再把占位消息替换成真正的结果（成功 / 失败都有话说）。
  // settled 为 true 才算收尾完成：busy 在更新途中会**短暂清零**
  // （update() 先置 'update'，installDsh() 开头把它重置，重试提权时又置回），
  // 所以必须连续两轮看到空才认定结束，否则会在「正在结束旧进程」的间隙就误报结果。
  // 对外交出的是同一个对象：发起动作的主文件要往里挂 active / deadline / before
  const dshAsync = { active: false, token: 0, wasBusy: false, idleTicks: 0, action: '' as 'start' | 'restart' | 'update' | '', wasRunning: false, before: '', deadline: 0 }

  const dshNow = ref(Date.now()) // 未就绪时的「已等待 x 秒」
  let dshTickTimer = 0
  function dshTickSync(running: boolean, ready: boolean) {
    const need = running && !ready
    if (need && !dshTickTimer) dshTickTimer = window.setInterval(() => { dshNow.value = Date.now() }, 1000)
    else if (!need && dshTickTimer) { window.clearInterval(dshTickTimer); dshTickTimer = 0 }
    if (need) dshNow.value = Date.now()
  }

  function dshApply(s: any) {
    if (!s || typeof s !== 'object') return
    dsh.running = !!s.running
    dsh.stopping = !!s.stopping
    dsh.busy = s.busy || ''
    dsh.pid = s.pid || 0
    dsh.startedAt = s.startedAt || 0
    dsh.ready = !!s.ready
    dsh.readyAt = s.readyAt || 0
    dsh.keepAlive = s.keepAlive === true
    // 以管理员身份启动（仅 Windows）：elevated=配置值回显，runElevated=本次真提权了没，
    // elevating=正在等 UAC 结果，admin=宿主已是管理员（设置页据此说明「不会再弹 UAC」）
    dsh.elevated = s.elevated === true
    dsh.runElevated = s.runElevated === true
    dsh.elevating = s.elevating === true
    dsh.admin = s.admin === true
    dsh.url = s.url || ''
    dsh.port = s.port || DEFAULT_DSH_PORT
    dsh.nodeDir = s.nodeDir || ''
    dsh.nodeVersion = s.nodeVersion || ''
    dsh.nodeAuto = s.nodeAuto !== false
    dsh.found = s.found !== false
    dsh.error = s.error || ''
    dsh.lastCmd = s.lastCmd || ''
    dsh.log = s.log || ''
    dsh.registry = s.registry || ''
    dsh.version = s.version || ''
    dsh.resolved = s.resolved || ''
    dsh.hasUpdate = s.hasUpdate === true
    dsh.runVersion = s.runVersion || ''
    dsh.needsRestart = s.needsRestart === true
    // 进程实际监听的端口由宿主单独告知：它可能与 dsh.port（配置值）不同 ——
    // 用户改了端口但没重启时就是这个状态，dshStateText 靠这两个字段避免误报「启动中」
    dsh.runPort = s.runPort || 0
    dsh.needsPortRestart = s.needsPortRestart === true
    dsh.reinstall = s.reinstall === true
    dsh.prefix = s.prefix || ''
    dsh.source = s.source === 'global' || s.source === 'plugin' ? s.source : ''
    dsh.globalVersion = s.globalVersion || ''
    dsh.globalDir = s.globalDir || ''
    dsh.globalWritable = s.globalWritable !== false
    // 兜底对象也带上 times：老宿主快照没有它时，dshVerNewer 靠它为空退回 semver（不能留 undefined）
    dsh.versions = s.versions && typeof s.versions === 'object' ? s.versions : { at: 0, latest: '', list: [], times: {} }
    // 版本说明：宿主给 null / 非对象时一律归 null（模板按 null 判定整块不渲染，不必再防一层）
    dsh.notes = s.notes && typeof s.notes === 'object' ? s.notes : null
    dsh.notesBusy = s.notesBusy === true
    // 版本查询结论随快照带回：白名单过滤，避免宿主 / 未来字段把 dshVersionsCode 写成别的值
    const vc = s.versionsCode
    dshVersionsCode.value = vc === 'hit' || vc === 'empty' ? vc : ''
    // 「查过」标记随快照带回（宿主侧与版本列表存同一份磁盘缓存）。
    // 页面不再自己写 dbStorage：那是派生缓存，写进同步库正是本次审核要求整改的点
    if (s.versionsQueried === true) dshVersionsQueried.value = true
    dsh.external = !!s.external
    dsh.externalPid = s.externalPid || 0
    dsh.externalName = s.externalName || ''
    // 外部 dsh 实际监听的端口（0 = 无留档）。改过端口后 externalPid 报的是旧端口上的进程，
    // 靠它才能说清「现监听哪个端口」——见 dshStateText 的外部分支
    dsh.externalRunPort = s.externalRunPort || 0
    dsh.portOther = s.portOther || ''
    dsh.webUrl = s.webUrl || ''
    dsh.installed = s.installed || ''
    dshTickSync(dsh.running, dsh.ready)
  }

  // 延迟刷新 dsh 状态的 setTimeout 统一登记，便于组件卸载时一次性清掉。
  // ⚠️ 为什么要登记：这些定时器都持有组件作用域闭包，回调里会写 dshApply / dshSettle 的响应式状态。
  //    设置窗在 uTools 里随时可能被关掉或切走，只要延时还没到点，回调照样会执行 ——
  //    等于在已卸载的组件上写状态，且这些写操作不会再被任何一次渲染消费。
  // 为什么不复用 dshAsync.token：token 只在「启动/重启/更新」动作期间递增，
  // 选目录、改端口这些非动作路径的延迟刷新根本没有 token 可比，所以另设一套只管生命周期的登记表。
  const pendingStatusTimers = new Set<number>()
  function laterStatus(fn: () => void, ms: number) {
    const id = window.setTimeout(() => {
      pendingStatusTimers.delete(id)
      fn()
    }, ms)
    pendingStatusTimers.add(id)
  }

  function dshStatus(deep = false) {
    try {
      dshApply(services.dsh.status?.())
      // 宿主是异步探测端口的（netstat + tasklist + wmic 失败回退 CIM + 本机 HTTP 指纹），
      // 首帧 status() 读到的是**上一次缓存**（首次为空）→ 卡片显示「未运行」。
      // 单次 600ms 补读不够：管理员启动的进程 wmic 拿不到命令行必走 CIM，叠加父链上溯，
      // 探测常超 600ms —— 用户得二次进 Tab 才看到「外部 dsh」（2026-11-30 实测）。
      // 改为链式补读：每次读后若已探到「外部 dsh / 运行中 / 端口被占」就停，否则按间隔续读。
      // 全部走 laterStatus 登记：首次进「开发者」Tab 触发，用户中途关掉设置窗时
      // onUnmounted 会清掉未到点的定时器，不在已卸载组件上写状态。
      if (deep) {
        const follow = (delays: number[]) => {
          if (dsh.external || dsh.running || dsh.portOther) return // 探到结果就停
          const next = delays[0]
          if (next === undefined) return
          laterStatus(() => {
            try { dshApply(services.dsh.status?.()) } catch (err) {}
            follow(delays.slice(1))
          }, next)
        }
        follow([500, 1200, 2000]) // 累计 0.5s / 1.7s / 3.7s，衔接 4s 常规轮询
      }
    } catch (err) {}
    dshSettle()
  }

  // 异步动作的终态判定：busy 从「有」落回「空」并稳定两轮，才算这次动作真的结束。
  // 注意 dshStatus 会在轮询与 dshApply 之后被各处调用，所以判定必须写成幂等 ——
  // 认定结束后立刻清 active，后续调用直接返回，不会重复播报。
  //
  // ⚠️ 判「启动成功」用 dsh.ready，**不能**用 dsh.running（借鉴 dsh-market #663 的实测结论：
  //    「端口有人在监听」不等于「起来了」—— 该项目的 activation-audit 失败时 web 端口其实
  //    **已经被 bind**，树挂载了、服务器监听了，**然后**才拒绝整个 composition 并退出）。
  //    本项目的 dsh.running 只表示「我们 spawn 的子进程还活着」，进程起来但组装失败、
  //    正准备退出时它同样是 true —— 拿它报「已启动」会报出一个下一秒就崩的假成功。
  //    dsh.ready 才是「3080 真正开始监听」（watchReady 观测到的结果），是唯一的成功判据。
  function dshSettle() {
    if (!dshAsync.active) return
    const busy = dsh.busy
    if (busy) {
      // 还在跑（查询版本是另一条独立链路，不参与本动作的结束判定）
      if (busy !== 'versions') { dshAsync.wasBusy = true; dshAsync.idleTicks = 0 }
      return
    }
    // 从未见过 busy：动作可能在两次轮询之间就跑完了（例如「已是最新」直接返回、
    // 或第一次快照就是终态）。此时只累计轮次，避免 0 毫秒就宣布结束。
    dshAsync.idleTicks++
    // 见到过 busy 的，空闲一轮即可收尾；没见过的要两轮（防「安装还没开始」的假空闲）
    if (dshAsync.idleTicks < (dshAsync.wasBusy ? 1 : 2)) return
    // ⚠️ 进程类动作（启动 / 重启）在 busy 落空后往往还要等十几秒才真的监听上端口，
    //    此时 dsh.ready 仍是 false。若就此收尾会把它误报成「启动未成功」，
    //    所以要先给一段**宽限等待**：只要还显示着「启动中」就继续等，直到 ready 或超时。
    if (!dsh.error && dshAsync.action !== 'update' && !dsh.ready && Date.now() < dshAsync.deadline) {
      dshAsync.idleTicks = 0 // 重来一轮，等下一次轮询
      return
    }
    dshAsync.active = false
    const act = dshAsync.action
    dshAsync.action = ''
    // 异步动作收尾：停掉 1Hz 进度表（停在终态上，日志尾/命令保留最后一帧）
    dshCoreTickStop()
    // 终态一律撤掉「正在更新…」这类进度占位：结果已由 dshResult 横幅独立承担，
    // 留着会让卡底细字与横幅说同一件事（一上一下两处重复）
    dshFlash.msg = ''
    if (dsh.error) {
      dshFlash.err = true
      dshLogShow()
      // 横幅要自己说清「哪一步失败了」，不能只留卡底那行 dsh.error —— 它可能被日志推高后滚出视野
      dshResult.value = { msg: (act === 'update' ? '更新' : act === 'restart' ? '重启' : '启动') + '失败：' + dsh.error, err: true }
      return
    }
    if (act === 'update') {
      // 更新成功 = 装到了新版本（回读磁盘的结论，见 preload 的 verifyInstalledPkg）。
      // ⚠️ 这里**不**要求 dsh.ready：更新完的 dsh 未必被拉起来（也可能用户设了不自动启动），
      //    用 ready 当判据会把「装成功了但没启动」误报成失败。
      const now = dsh.installed || dsh.globalVersion || dsh.runVersion || dsh.resolved || ''
      dshResult.value = {
        msg: (dshAsync.before && now && now !== dshAsync.before)
          ? '更新完成：' + dshAsync.before + ' → ' + now
          : (dsh.ready ? '更新完成，dsh 已用新版启动' : '更新完成（新版本已装好，下次启动生效）'),
        err: false,
      }
    } else if (act === 'restart') {
      dshResult.value = { msg: dsh.ready ? '已重启 dsh：' + dsh.port : '重启后 dsh 未就绪（详见日志）', err: !dsh.ready }
    } else {
      // 启动：首次会自动下载安装，ready（3080 真正监听）才是判据
      dshResult.value = { msg: dsh.ready ? 'dsh 已启动' : '启动未成功：进程没能在限时内监听 ' + dsh.port + '，详见日志', err: !dsh.ready }
    }
    if (dshResult.value && dshResult.value.err) dshLogShow()
  }

  // 打开/回到本页时自动探测并持续刷新 dsh 状态（每 4s 浅探测）
  const dshPolling = usePolling(() => dshStatus(false), 4000)
  // dsh 状态只在「开发者」Tab 激活时轮询：dsh 是低频开发功能，用户停在其它 Tab 时没必要空转
  // （首次进入补一次 deep 探测，识别外部终端里跑的 dsh；启停操作另有 deep 补读，见 dshDo/dshQueryVersions）
  let dshDeepOnce = false
  function dshSyncPolling() {
    if (activeTab.value !== 'dev') {
      dshPolling.stop()
      // ⚠️ 切走 Tab 必须同时停 1Hz 进度表（不是只让 tick 内部跳过）。
      //    收表靠 dshSettle，而 dshSettle 只由 dshStatus 驱动、dshStatus 只由上面这条轮询驱动 ——
      //    轮询一停，收表就永远等不到，进度表会一直空转到关设置页（更新途中切走 Tab 即可复现）。
      //    这里只停表、**不清 dshAsync.active**：动作还在跑，切回来要能接着显示。
      dshCoreTickStop()
      return
    }
    // 切回来且动作仍在进行 → 恢复进度表（resume=true：保留已耗时与日志尾，不重置）
    if (dshAsync.active) dshCoreTickStart(dshAsync.action || '', true)
    if (!dshDeepOnce) { dshDeepOnce = true; dshStatus(true) }
    // 勾了「自动刷新版本」就每次进 Tab 重查一次：与手动点「重新查询」同一入口（dshQueryVersions），
    // busy 由宿主快照带回、按钮自身禁用，查询期间重复进 Tab 会被 dshDo 的 busy 拦截，不会叠发 npm view
    if (dshAutoRefresh.value && dsh.busy !== 'versions' && !dshQueryFailed.value) dshQueryVersions()
    dshPolling.start()
  }
  watch(activeTab, dshSyncPolling)
  // 挂载时若已经在「开发者」Tab（上次记住的 whale:lastTab 就是 dev），watch 不会触发，
  // 探测链一次都不跑 —— 卡片会一直停在初始「未获取」，直到用户手动刷新 / 切走再切回。
  // onMounted 补调一次：此刻 setDshStatusDeps 早已在 useDsh 同步构造段注入完（468 行），
  // 不会踩 dshAutoRefresh / dshQueryVersions 的 TDZ —— 这也是 watch 不能加 immediate 的原因。
  onMounted(dshSyncPolling)

  // 卸载时务必停表：定时器持有组件闭包，不停会一直空跑；顺带清掉未到点的延迟刷新（见 laterStatus），
  // 设置窗关掉后这些回调不该再跑
  onUnmounted(() => {
    dshPolling.stop()
    dshCoreTickStop()
    dshTickSync(false, true)
    for (const id of pendingStatusTimers) window.clearTimeout(id)
    pendingStatusTimers.clear()
  })

  return {
    dsh, dshAsync, dshNow, dshTickSync, dshApply, dshStatus, dshSettle,
    laterStatus, dshPolling, dshSyncPolling, setDshStatusDeps,
  }
}
