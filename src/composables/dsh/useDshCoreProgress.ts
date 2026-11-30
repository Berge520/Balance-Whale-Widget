// dsh 主控卡「启动 / 重启 / 更新」的实时进度回显（复用公共纯逻辑 dsh-progress-core）。
//
// 为什么需要：主控动作是「同步返半成品快照 + 之后靠 4s 轮询收尾」，日志靠 dshStatus() 每 4s
// 拉一次全量快照。数据本身实时（pushLog 实时进 state.log），只是前端 4s 才来取一次 ——
// 对照插件市场已有的 1Hz 进度回显，DSH 自身这一段是空白。本域补上：
//   ① 1Hz 读 dshProgress()（零副作用、不探端口 —— 绝不能用 dshStatus，1Hz 起 netstat 会白起几百次）
//   ② 日志尾 + 当前命令 + 已耗秒 + 阶段猜测，写进共享 dsh 快照的 core* 字段，卡片直接读
//   ③ 与市场的 dshMarketTick 共用同一套纯变换（tailOf / elapsedText / phaseOf）
//   ④ dsh.coreTicking 也挂在快照上，卡片直接读它显隐进度区（App.vue 白名单只缩不涨，不加 prop）
//
// ⚠️ 不反向 require ../useDsh：services / dsh 快照由调用方注入。dsh 是同一个可变对象，
//    这里往里写 core* 会直接驱动卡片渲染。滚底由卡片内部对 coreLogEl 的 watch 完成（DOM 归卡片）。
// ⚠️ 计时器归本域：start() / stop() 必须成对；stop 在 dshSettle 与 onUnmounted 都要调。
import { type ServicesDshView } from '../../types/services-domain'
import { tailOf, elapsedText, phaseOfLatest, changed, type PhaseRule } from './dsh-progress-core'
import { isPageVisible } from '../../utils/page-visibility'

// 主控卡进度区只显示日志尾若干行（与市场一致）。完整日志仍在「运行详情」的 dsh 日志卡。
const DSH_CORE_TAIL_LINES = 12
const DSH_CORE_TICK_MS = 1000

// dsh 更新/启动的阶段规则。
// ⚠️ 用 phaseOfLatest（从日志尾往前逐行扫，命中最近一行即返回），**不是**市场那套规则优先级：
//    主控阶段是离散先后的（结束旧 dsh → 下载安装 → 等待授权 → 就绪），而日志累积，
//    尾部会同时含上一阶段标记 —— 按规则优先级判会把「npm 已在下载」误报成「正在结束旧的 dsh」。
//    反向扫描天然取最新事件，也顺带解决「上次启动残留的已就绪」排在尾部前段的老问题。
// ⚠️ 一律「正在…」措辞：宿主没有细粒度进度事件，说满会说错。
const DSH_CORE_PHASE_RULES: PhaseRule[] = [
  [/更新：先结束|结束外部启动的 dsh|taskkill|kill -TERM/, '正在结束旧的 dsh（端口释放后才能重装）…'],
  [/开始更新|开始安装/, '正在下载安装 dsh…'],
  [/UAC|提权|管理员权限/, '正在等待管理员授权（UAC）…'],
  [/clone|Cloning|git/i, '正在拉取源码…'],
  [/prepare|build|Building|gyp|tsc|compile/i, '正在构建…'],
  [/progress|reify|resolving|Fetch|download/i, '正在下载依赖…'],
  [/已捕获带 token/, '已拿到页面地址，正在确认就绪…'],
  [/已就绪/, 'dsh 已就绪，正在打开页面…'],
]

export function useDshCoreProgress(opts: {
  services: { dsh: ServicesDshView }
  // 与父域共享的同一个可变快照对象：core* 与 lastCmd / log 就地写入（见文件头）。
  // ⚠️ 用精确结构而不是 `any`（与 useDshMarketProgress 同口径）：这里只碰这几个字段，
  //    写成 any 会让「字段名打错」这类错误留到运行时才发现。
  dsh: {
    coreElapsed: string
    coreLogTail: string
    coreLastCmd: string
    corePhase: string
    coreTicking: boolean
    coreAction: string
    lastCmd: string
    log: string
    // 起表时按「当前是否已装 / 有无全局版本」决定标题写「更新」还是「安装」
    resolved: string
    globalVersion: string
  }
}) {
  const { services, dsh } = opts

  let dshCoreTickTimer = 0
  let dshCoreStartedAt = 0

  function dshCoreTick() {
    // 已耗时用本地时钟算，不依赖宿主快照：即使隐藏期间跳过宿主读取，回来时也能对上总时长
    if (dshCoreStartedAt) {
      const t = elapsedText(Math.floor((Date.now() - dshCoreStartedAt) / 1000))
      if (changed(dsh.coreElapsed, t)) dsh.coreElapsed = t
    }
    // ⚠️ 页面隐藏时跳过本轮：与 usePolling 同款闸门（用户看不到的刷新没意义）。
    //    只跳过「读宿主 + 重算」，计时照常推进，切回来立刻显示真实已耗。
    if (!isPageVisible()) return
    try {
      // ⚠️ dshProgress() 而非 dshStatus()：后者每秒起一个 netstat 子进程
      const s = services.dsh.progress?.()
      if (s) {
        // 变更检测：内容没变就不赋值 —— 字符串每次 join/slice 都是新对象，
        // 照常写会穿透进 useDshLog 的 watch，把用户手动往上翻的日志反复拽回底部
        const tail = tailOf(s.log, DSH_CORE_TAIL_LINES)
        if (changed(dsh.coreLogTail, tail)) dsh.coreLogTail = tail
        if (s.lastCmd) {
          const cmd = String(s.lastCmd)
          if (changed(dsh.coreLastCmd, cmd)) dsh.coreLastCmd = cmd
          // 同一份 lastCmd / log 并进快照的通用字段，喂「运行详情」卡（与市场进度同款写法）
          if (changed(dsh.lastCmd, cmd)) dsh.lastCmd = cmd
        }
        if (typeof s.log === 'string' && s.log && changed(dsh.log, s.log)) dsh.log = s.log
        const phase = tail ? phaseOfLatest(tail, DSH_CORE_PHASE_RULES, '正在执行…') : '即将开始…'
        if (changed(dsh.corePhase, phase)) dsh.corePhase = phase
      }
    } catch (err) { /* 预期分支：宿主快照读不到就只走计时，不影响动作本身 */ }
  }

  // 起表。`resume=true` 表示「切回 dev Tab 恢复显示」而非新动作开始：
  //   ⚠️ 恢复时**不能**重置计时基准与进度字段 —— 用户切走 2 分钟再切回，
  //   若照新动作重置，会看到「已等 0 秒」、日志尾与阶段全清空，等于把进度抹了。
  //   只有真正的动作发起（dshDo）才传 resume=false。
  function dshCoreTickStart(action: string, resume = false) {
    // 起表先清旧表（重复点确认 / 上次 interval 没清干净会叠表）。这里不把 ticking 置回 false，
    // 否则紧接着的 v-if 进度区整块渲染不出来（市场域踩过同一个坑）。
    if (dshCoreTickTimer) { window.clearInterval(dshCoreTickTimer); dshCoreTickTimer = 0 }
    if (!resume) {
      dshCoreStartedAt = Date.now()
      // 标题里的动作名：与按钮文案同源（启动 / 重启 / 更新 / 安装），用户一眼对上自己点的那一下
      dsh.coreAction = action === 'update' ? (dsh.resolved || dsh.globalVersion ? '更新' : '安装')
        : action === 'restart' ? '重启' : action === 'start' ? '启动' : '执行'
      dsh.coreElapsed = '0 秒'
      dsh.coreLogTail = ''
      dsh.coreLastCmd = ''
      dsh.corePhase = '即将开始…'
    }
    dsh.coreTicking = true
    dshCoreTick()
    dshCoreTickTimer = window.setInterval(dshCoreTick, DSH_CORE_TICK_MS)
  }

  function dshCoreTickStop() {
    if (dshCoreTickTimer) { window.clearInterval(dshCoreTickTimer); dshCoreTickTimer = 0 }
    dsh.coreTicking = false
  }

  return {
    DSH_CORE_TAIL_LINES,
    dshCoreTickStart, dshCoreTickStop,
  }
}
