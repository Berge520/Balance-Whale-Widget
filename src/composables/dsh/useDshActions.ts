// dsh 主控卡的「动作发起 + 结果回执」（从 ../useDsh.ts 拆出，2026-11-20 第十批）。
//
// 范围：启停 / 更新（dshDo）、清日志（dshClearLog）、维护类三段（dshMaintain / dshClearLock）、
// 就近反馈位（dshValueFlash / dshValueTip）、打开 Web UI（dshOpenPage，兼「打开过」撤掉招揽脉动）、
// 复制地址 / 日志、定位目录、选 Node 目录 / 改回自动、改端口，以及「打开过 Web UI」的招揽态 dshWebHint。
//
// 为什么整块搬：这批函数几乎都是同一个形状 —— 调一个宿主通道 → 把结果写进 dshFlash / dshValueTip →
// 异步的那几个再挂 dshAsync 等一会儿补快照。它们原先和版本查询、轮询、折叠开关混在一张 800 多行的
// 文件里，看一处回执要看三处状态（dshFlash / dshResult / dshValueFlash）。
//
// ⚠️ 不反向 require ../useDsh：服务、配置、快照、终态横幅、日志展开一律注入（见 opts）。
// ⚠️ dshWebHint 在这里创建并交回同一引用 —— 主文件有一个 watch 决定它何时亮 / 灭，
//    dshOpenPage 只负责「点过就灭」，两处共用一个 ref，不复制成两份。
import { ref } from 'vue'
import { type Flash } from '../useFlash'
import { type ServicesDshView } from '../../types/services-domain'
import { type WhaleServices } from '../../types/services'

// 异步动作的挂账对象由快照域创建、交回主文件转手注入（本域只往里写「本次动作」几个字段）
interface DshActionsAsync {
  active: boolean
  token: number
  wasBusy: boolean
  idleTicks: number
  action: string
  before: string
  deadline: number
}

export function useDshActions(opts: {
  services: Pick<WhaleServices, 'copyText'> & { dsh: ServicesDshView }
  cfg: any
  patchCfg: (p: Record<string, any>) => void
  DEFAULT_DSH_PORT: number
  dshFlash: Flash
  dshResult: { value: { msg: string; err: boolean } | null }
  // 快照：只读（dsh.running / dsh.error / dsh.resolved …），本域不往里写
  dsh: any
  // 写锁清理是二段确认的唯一入口，改 / 清都归这里（dshToggleTrouble 等折叠处也要清）
  dshConfirm: { value: string }
  dshApply: (s: any) => void
  dshAsync: DshActionsAsync
  dshStatus: () => void
  laterStatus: (fn: () => void, ms: number) => void
  dshLogShow: () => void
  // 主控进度表的起表回调（由 useDshCoreProgress 持有，异步动作发起时起表）
  dshCoreTickStart: (action: string) => void
  // 起表失败时的兜底停表（catch 分支用；幂等，表不在也安全）
  dshCoreTickStop: () => void
}) {
  const {
    services, cfg, patchCfg, DEFAULT_DSH_PORT, dshFlash, dshResult,
    dsh, dshConfirm, dshApply, dshAsync, dshStatus, laterStatus, dshLogShow, dshCoreTickStart, dshCoreTickStop,
  } = opts

  // 「打开 Web UI」的招揽态：dsh 起来后这个按钮才是真正可用的下一步，但它和「重启 / 结束」
  // 同排同色，用户扫一眼看不出该点哪个。这里借用 GitHub 加速卡片「执行中按钮」那套呼吸动效
  // （见 AccelView 的 .btn-busy）把它做成会脉动的高亮，视线自然被拉过去。
  // ⚠️ 与 .btn-busy 的区别：那边表示「正在执行、请等待」，这边表示「可以点了」，
  //    语义相反但视觉手法一致（描边 + 亮度脉动），所以不复用类名，另起一个以免将来改错语义。
  // 只脉动**没被点过**的那一次：点过就说明用户已经知道入口在哪，一直闪是干扰。
  // 置 true 在本域之外（主文件的上升沿 watch），本域只负责「点过就灭」。
  const dshWebHint = ref(false)

  // 启动/结束是同步返回；重启要等旧进程退出、更新要下载，之后再补一次状态
  function dshDo(action: 'start' | 'stop' | 'restart' | 'update') {
    try {
      const api = services.dsh
      const fn = action === 'start' ? api.start : action === 'stop' ? api.stop : action === 'restart' ? api.restart : api.update
      dshApply(fn?.())
      dshFlash.err = false
      // 发起新动作就把上一条终态横幅撤掉：否则「更新完成」会一直挂在按钮下面，
      // 与这次的「正在更新…」并存，用户没法判断哪个才是当下状态
      dshResult.value = null
      // 启动/重启/更新都要等一会儿（首次安装要下载），自动展开日志方便看进度
      if (action !== 'stop') dshLogShow()
      dshFlash.msg = action === 'start' ? '已启动 dsh（首次会自动下载安装，稍等片刻再看状态）'
        : action === 'stop' ? '已结束 dsh'
          : action === 'restart' ? '正在重启 dsh…'
            : '正在更新 dsh（结束旧进程 → 重新安装 → 用新版启动）…'
      // 异步动作挂上终态收尾（stop 是同步语义、结果由下一次快照直接给出，不参与）
      if (action !== 'stop') {
        // 1Hz 实时进度表：读 dshProgress() 刷日志尾/命令/阶段（收表在 dshSettle）
        dshCoreTickStart(action)
        dshAsync.active = true
        dshAsync.token++
        dshAsync.wasBusy = false
        dshAsync.idleTicks = 0
        dshAsync.action = action
        // 记录更替前的版本，更新完成时才能报出「v1.6.0 → v1.7.0」而不是一句干巴巴的「完成」
        dshAsync.before = action === 'update' ? (dsh.resolved || dsh.runVersion || dsh.installed || dsh.globalVersion || '') : ''
        // 启动/重启的宽限等待上限：busy 落空后还要等 dsh 真监听上端口。
        // 90s 的取法：首次安装要下载（busy 期间已覆盖），这里只等「已装好、进程正在起」的那段，
        // watchReady 自己给的是 3 分钟，取 90s 是为了让「起不来」能早点有结论，不至于让用户干等。
        dshAsync.deadline = Date.now() + (action === 'update' ? 0 : 90000)
        const token = dshAsync.token
        // 结束外部 dsh 要等 700ms 复查端口；更新要重新下载（首次安装约几十秒），所以多刷新几次。
        // ⚠️ 这些点位只负责「早点刷新界面」：更新可能要跑几分钟（github / tarball 来源要现场
        //    clone + 构建），固定点位到点时它往往还没结束。真正的收尾交给 4s 常规轮询，
        //    所以这里不再试图用点位覆盖到结束（早先最远只到 90s，超时就等于又把结果弄丢了）。
        const delays = action === 'restart' ? [2500, 6000] : action === 'update' ? [5000, 20000, 45000] : [800]
        // ⚠️ 必须走 laterStatus（登记表），不能裸 setTimeout：这些回调持有组件作用域闭包，
        //    用户点完更新随手关掉设置页时，未到点的定时器照样会执行 —— 等于在已卸载的组件上
        //    写 dshApply / dshSettle 的响应式状态（白跑一次 IPC，且不会被任何渲染消费）。
        //    token 只挡「被新动作取代」，挡不住卸载；laterStatus 在 onUnmounted 统一 clear。
        for (const ms of delays) laterStatus(() => { if (token === dshAsync.token) dshStatus() }, ms)
      }
    } catch (err: any) {
      dshAsync.active = false
      // ⚠️ 起表在 try 内、dshApply 之后：走到这里说明起表可能已经执行过（dshApply 之后才抛），
      //    必须停表，否则 1Hz 定时器会一直空跑、进度区挂着不消失。stop 是幂等的（表不在也安全）。
      dshCoreTickStop()
      dshFlash.err = true
      dshFlash.msg = '操作失败：' + String(err?.message || err)
      dshResult.value = { msg: '操作失败：' + String(err?.message || err), err: true }
    }
  }
  // 清空日志：与维护类操作同一套二段确认（日志是排查现场，点错就没法复原）
  function dshClearLog() {
    if (dshConfirm.value !== 'clear-log') { dshConfirm.value = 'clear-log'; dshFlash.msg = ''; return }
    dshConfirm.value = ''
    try {
      dshApply(services.dsh.clearLog?.())
      dshValueTip('log', '已清空日志')
    } catch (err: any) {
      dshValueTip('log', '清空失败', true)
      dshFlash.err = true
      dshFlash.msg = '清空失败：' + String(err?.message || err)
    }
  }
  // 维护类操作：点第一次变确认，点第二次执行（避免误删）
  function dshMaintain(kind: 'remove-plugin' | 'clean-npx' | 'clear-lock') {
    if (dshConfirm.value !== kind) { dshConfirm.value = kind; dshFlash.msg = ''; return }
    dshConfirm.value = ''
    try {
      if (kind === 'clear-lock') { dshClearLock(); return }
      const s = kind === 'remove-plugin' ? services.dsh.removePlugin?.() : services.dsh.cleanNpxCache?.()
      dshApply(s)
      dshFlash.err = !!dsh.error
      dshFlash.msg = kind === 'remove-plugin' ? '已删除插件目录里的 dsh' : '已清理 npx 旧缓存（详见日志）'
      dshLogShow()
    } catch (err: any) {
      dshFlash.err = true
      dshFlash.msg = '操作失败：' + String(err?.message || err)
    }
  }
  // 清理 dsh 的 profile 写锁（孤儿锁）。
  //
  // 为什么需要这个按钮：dsh 每次改 profile 都要先拿一把写锁 <profile>/package.json.lock，
  // 那把锁把持有者 pid 写进文件却从不读、也没有过期检查；进程被强杀或取消更新时，
  // finally 里的释放不执行，锁就永久残留 —— 之后该 profile 的装/卸/更新/市场全部死锁。
  // 上游把这些锁的回收明确定义为「人工操作」（0.1.7-alpha.2 与 rc.1 逐字相同），
  // 所以只能由这边提供一个人工入口。
  //
  // ⚠️ 判据完全交给宿主侧（dshLockStale 的三重校验），界面**不做**任何「看起来像就删」的判断：
  //    只有 pid 确证死亡才清；锁被真进程持有、或内容读不懂时一律拒删并如实回报原因。
  //    这里刻意不做「有 dsh 在跑就跳过」的前置 —— 实测中 dsh web 长期在跑，而锁里的 pid
  //    早已是别的死进程（本机 2026-09-24 实例：锁里 pid=22536 已死，dsh web 却一直活着），
  //    加这种前置会把唯一该清的情况挡在门外。
  function dshClearLock() {
    try {
      const st = services.dsh.lockStale?.()
      if (!st || !st.ok) {
        dshFlash.err = true
        dshFlash.msg = '检测失败：' + String(st?.error || '无法读取 profile 写锁')
        return
      }
      if (!st.stale) {
        // 按成因给不同文案：「被别的进程持有」和「内容读不懂」对用户是两回事
        const why: Record<string, string> = {
          absent: '没有残留的写锁，无需清理',
          alive: '写锁正被进程 ' + st.pid + ' 持有，未做清理',
          'bad-content': '写锁内容无法识别，为安全起见未做清理',
          unknown: '无法确认写锁持有者是否存活，为安全起见未做清理',
          // 宿主侧兜底了默认 profile，正常走不到这里；留着是为了真出问题时给一句能看懂的话，
          // 而不是把「profile 名不合法：undefined」这种内部措辞直接怼给用户
          'bad-profile': '无法确定要检查哪个 profile，未做清理',
        }
        dshFlash.err = st.reason === 'alive' || st.reason === 'bad-content' || st.reason === 'unknown'
        dshFlash.msg = why[st.reason || ''] || '写锁不属于可清理状态（' + (st.reason || '未知') + '）'
        dshLogShow()
        return
      }
      // 确认是孤儿锁后再走一次清理；宿主侧会重新校验一遍（检测到确认之间可能已过去数秒）
      const done = services.dsh.lockClear?.()
      if (done?.ok && done.cleared) {
        dshFlash.err = false
        dshFlash.msg = '已清理残留的 dsh 写锁（profile ' + (st.profile || 'web') + '，死进程 pid=' + st.pid + '），可以重试之前失败的操作了'
      } else if (done?.already) {
        dshFlash.err = false
        dshFlash.msg = '写锁已不存在，无需清理'
      } else {
        dshFlash.err = true
        dshFlash.msg = '清理失败：' + String(done?.error || '未知原因')
      }
      dshLogShow()
    } catch (err: any) {
      dshFlash.err = true
      dshFlash.msg = '操作失败：' + String(err?.message || err)
    }
  }
  // 复制 / 定位这类「指着某个值做的动作」，反馈就近显示在那个值上：
  // 卡底的 dshFlash 在运行详情展开、日志拉高之后已经滚出视野，用户还得多滚一趟才看得见结果。
  // 只记结果与序号，不再把消息 push 进 dshFlash —— 否则同一条消息会在卡底再显示一遍。
  const dshValueFlash = ref({ key: '', text: '', err: false })
  let dshValueTick = 0
  function dshValueTip(key: string, tip: string, err = false) {
    const token = ++dshValueTick
    dshValueFlash.value = { key, text: tip, err }
    window.setTimeout(() => { if (token === dshValueTick) dshValueFlash.value = { key: '', text: '', err: false } }, 2000)
  }
  function dshOpenPage() {
    dshWebHint.value = false
    // 回执要说清「弹在哪儿」，否则用户会以为设置没生效。调用地址与文案只隔一行，合并写省行
    const where = cfg.dshOpenIn === 'external' ? '系统浏览器' : '内置浏览器'
    const url = (() => { try { return services.dsh.openWeb?.() } catch { return '' } })()
    if (!url) {
      dshFlash.err = true
      dshFlash.msg = '打开失败：无法调用浏览器'
      return
    }
    dshFlash.err = !dsh.webUrl
    dshFlash.msg = dsh.webUrl
      ? '已用' + where + '打开：' + url
      : '已打开 ' + url + '（还没拿到带 token 的地址：若提示需要认证，等 dsh 完全启动后再点一次）'
  }
  function dshCopyUrl() {
    // 兜底与「页面地址」那一行的展示文案保持一致：未启动时展示端会拼出默认地址，
    // 复制端若只认 dsh.webUrl/dsh.url 就会回「暂无地址」，用户看着屏幕上的地址却说没有。
    // 端口可配后兜底地址跟着 dsh.port 走，没拿到快照时才退回默认端口
    const url = dsh.webUrl || dsh.url || 'http://127.0.0.1:' + (dsh.port || DEFAULT_DSH_PORT)
    const ok = services.copyText?.(url)
    dshValueTip('url', ok ? '已复制' : '复制失败，请手动选中地址复制', !ok)
  }
  // 定位安装目录：node 全局装的那份不必复制路径、更不能点开 —— 是拿去找人核对才用得上。
  // uTools 审核 1.16.0：走专用的无参入口（宿主自己推导 dsh 目录），不再把页面持有的绝对路径传下去
  function dshLocatePrefix() {
    try {
      const r = services.dsh.openHome?.()
      if (!r || !r.ok) {
        dshValueTip('prefix', '打开目录失败', true)
        dshFlash.err = true
        dshFlash.msg = '打开插件目录失败：系统未返回结果'
        return
      }
      dshValueTip('prefix', '已打开目录', false)
    } catch (err: any) {
      dshValueTip('prefix', '打开目录失败', true)
      dshFlash.err = true
      dshFlash.msg = '打开插件目录失败：' + String(err?.message || err)
    }
  }
  // 选择 Node.js 安装目录（校验目录里有 node 可执行文件）
  function dshPickDir() {
    try {
      const r = services.dsh.pickNodeDir?.()
      if (!r || r.canceled) return
      if (!r.ok) {
        dshFlash.err = true
        dshFlash.msg = r.error || '目录无效'
        return
      }
      // 宿主只回票号（真实路径不出宿主）：把票交回去，由宿主 saveConfig 还原成真实目录
      patchCfg({ dshNodeDir: r.ticket })
      dshFlash.msg = 'Node.js 目录已设为 ' + (r.dirName || '（已选择）')
      dshFlash.err = false
      laterStatus(dshStatus, 400)
    } catch (err: any) {
      dshFlash.err = true
      dshFlash.msg = '选择失败：' + String(err?.message || err)
    }
  }
  function dshAutoDir() {
    patchCfg({ dshNodeDir: '' })
    dshFlash.msg = '已改为自动探测（PATH → 常见安装位置）'
    dshFlash.err = false
    laterStatus(dshStatus, 400)
  }
  // 端口输入框的提交（@change 而非 @input：敲 "4080" 途中会先经过 "4"、"40"，逐个提交没有意义，
  // 而且每敲一位都写一次存储）。非法值（空 / 0 / >65535 / 非整数）一律退回默认端口，
  // **并且要把输入框里的错误值改回 cfg.dshPort**：宿主虽会归一化，但设置页自己的输入框若不回填，
  // 屏幕上就留着那个没生效的数字，看着像「已经改成 65536 了」。改了端口必须重启 dsh 才生效（见下方提示）。
  function dshSetPort(e: Event) {
    const raw = Math.round(Number((e.target as HTMLInputElement).value))
    const port = raw >= 1 && raw <= 65535 ? raw : DEFAULT_DSH_PORT
    cfg.dshPort = port
    if (e.target) (e.target as HTMLInputElement).value = String(port)
    if (port === DEFAULT_DSH_PORT && raw !== DEFAULT_DSH_PORT) {
      dshFlash.msg = '端口必须是 1–65535 的整数，已退回默认 ' + DEFAULT_DSH_PORT
      dshFlash.err = true
    } else if (dsh.running && !dsh.needsPortRestart && port !== dsh.runPort) {
      // 正在运行时改端口：进程还停在旧端口上，只有「重启」才切得过去。
      // ⚠️ 这里必须按「运行中」给措辞：宿主不会因为改配置就换端口，下一秒回来的快照里
      //    needsPortRestart 会是 true、状态行写着「现监听 <旧端口>」。若这里仍说「重启后生效」，
      //    用户会以为端口已经切过去一半了 —— 2026-09-26 的误报「启动中…（<新端口> 未就绪）」
      //    就是这种「配置与运行状态没分清」的同一个坑。
      dshFlash.msg = '端口已设为 ' + port + '，当前进程仍在 ' + dsh.runPort + ' 上运行，点「重启」后生效'
      dshFlash.err = false
    } else if (dsh.external) {
      // 外部 dsh 在跑（可能是别的终端启的、也可能停在旧端口上）：改配置同样不会让进程换端口。
      // 与上面 running 分支同一个道理 —— 必须说清「现在跑在哪个端口」，否则用户以为已经切过去了。
      const on = dsh.externalRunPort || port
      dshFlash.msg = '端口已设为 ' + port + '，外部 dsh（pid ' + dsh.externalPid + '）仍在 ' + on + ' 上运行，点「重启」后生效'
      dshFlash.err = false
    } else {
      dshFlash.msg = port === DEFAULT_DSH_PORT ? '已改为默认端口 ' + port : '端口已设为 ' + port + '，重启 dsh 后生效'
      dshFlash.err = false
    }
    patchCfg({ dshPort: port })
  }
  function dshCopyLog() {
    const text = dsh.log || ''
    if (!text) {
      dshFlash.err = true
      dshFlash.msg = '暂无日志：启动/更新 dsh 后这里会显示它的输出。'
      return
    }
    const ok = services.copyText?.(text)
    dshValueTip('log', ok ? '已复制 ' + text.split('\n').length + ' 行' : '复制失败，请手动选中日志复制', !ok)
  }

  return {
    dshWebHint, dshDo, dshClearLog, dshMaintain, dshClearLock,
    dshValueFlash, dshValueTip, dshOpenPage, dshCopyUrl, dshLocatePrefix,
    dshPickDir, dshAutoDir, dshSetPort, dshCopyLog,
  }
}
