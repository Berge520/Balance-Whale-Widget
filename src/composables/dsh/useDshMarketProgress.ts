// dsh 插件市场 · 「安装/卸载进行中」的进度回显子域。从 ../useDshMarket.ts 拆出（2026-11-20 第六批）。
//
// 范围：耗时计时（1Hz 表）→ 读宿主 dshProgress() 快照 → 尾部日志 + 当前命令行 → 自动滚到底 → 阶段旁白猜测。
//
// 为什么值得单独成文件：这一段的全部状态都是**一次写入过程专用**的（计时器、已耗秒数、日志尾巴、
// DOM 引用），市场域的其它逻辑（目录 / 筛选 / 安装单据 / 官方最新版）只在两个时刻碰它 ——
// 「开始写」（TickStart）与「写完收尾」（TickStop），对外只差几个只读值。
//
// ⚠️ 不反向 require 市场域：`dsh` 快照与 `services` 由调用方注入。`dsh` 是同一个可变对象，
//    这里往里写 lastCmd / log 会直接喂到「运行详情」卡（那张卡读的就是这份快照）。
// ⚠️ 计时器归本文件：`stop()` 与 `start()` 必须成对使用，父域在 onUnmounted 里调 stop。
import { nextTick, ref, watch } from 'vue'
import { type ServicesDshView } from '../../types/services-domain'
import { tailOf, elapsedText, phaseOf, changed, type PhaseRule } from './dsh-progress-core'
import { isPageVisible } from '../../utils/page-visibility'

export function useDshMarketProgress(opts: {
  services: { dsh: ServicesDshView }
  // 与市场域共享的同一个可变快照对象（lastCmd / log 会就地更新，见文件头）
  dsh: { lastCmd: string; log: string }
  // 当前待确认 / 执行中的单据：阶段旁白按 needsBuild 选开场白
  plan: () => { action: string; needsBuild?: boolean } | null
}) {
  const { services, dsh, plan } = opts

  // 只留尾部若干行：npm 输出可能上千行，全塞进 DOM 既慢又没人看（真要全量有「日志」卡）
  const DSH_MARKET_TAIL_LINES = 12
  const DSH_MARKET_TICK_MS = 1000

  const dshMarketTicking = ref(false)
  const dshMarketElapsed = ref(0)
  const dshMarketLogTail = ref('')
  // 当前正在跑的命令行（宿主快照的 lastCmd）：进度区把它显示出来，
  // 用户能一眼看到「确实在跑 pnpm add …」而不是界面卡住
  const dshMarketLastCmd = ref('')
  // 日志区的 DOM 引用：输出是追加式的，用户关心的是**尾部**，所以每次更新后滚到底。
  // 进度区在 DshMarketCard 里（<pre> 是 v-if，收起 / 重挂都会换节点），所以由组件
  // 用 watch 把节点回传进来，而不是本域自己去拿
  const dshMarketLogEl = ref<HTMLElement | null>(null)
  function setDshMarketLogEl(el: HTMLElement | null) { dshMarketLogEl.value = el }

  let dshMarketTickTimer = 0
  // ⚠️ 计时基准放在组件外层的普通变量而非 ref：它只用来算差值，
  //    进响应式会让每次赋值都触发无谓的重渲染
  let dshMarketStartedAt = 0

  // 取 dshStatus() 快照里 log 的尾部若干行（宿主已经把它拼成整串了）。
  // ⚠️ 只取尾部：npm 装一个带构建的包能打上千行，全量塞 DOM 又慢又没人看；
  //    要看全量有「日志」卡，这里只需让人确认「它在动」。
  function dshMarketTailOf(text: string): string {
    return tailOf(text, DSH_MARKET_TAIL_LINES)
  }

  // 拉一次进度（耗时由本地时钟算，日志由宿主快照取）
  function dshMarketTick() {
    // 已耗时用本地时钟算，不依赖宿主快照：隐藏期间跳过读取也不影响总时长
    if (dshMarketStartedAt) {
      const t = Math.floor((Date.now() - dshMarketStartedAt) / 1000)
      if (changed(dshMarketElapsed.value, t)) dshMarketElapsed.value = t
    }
    // ⚠️ 页面隐藏时跳过本轮：与 usePolling 同款闸门（用户看不到的刷新没意义）。
    //    只跳过「读宿主 + 重算」，计时照常推进，切回来立刻显示真实已耗。
    if (!isPageVisible()) return
    try {
      // ⚠️ 用 dshProgress() 而不是 dshStatus()：后者每次都探一次端口（起 netstat 子进程），
      //    1Hz 刷新几分钟等于白起几百次；进度回显并不需要端口信息
      const s = services.dsh.progress?.()
      if (s) {
        // 变更检测：内容没变就不赋值，避免每秒触发 watch 与重渲染
        const tail = dshMarketTailOf(s.log)
        if (changed(dshMarketLogTail.value, tail)) dshMarketLogTail.value = tail
        // lastCmd 在 npm 跑起来后才有值；没值时保留上一次，避免闪空
        if (s.lastCmd) {
          const cmd = String(s.lastCmd)
          if (changed(dshMarketLastCmd.value, cmd)) dshMarketLastCmd.value = cmd
          // ⚠️ 同步喂给「运行详情」卡（2026-09-25 修，用户实测报的）：
          //    那张卡的「最近命令 / dsh 日志」读的是 dshStatus() 快照，而 dshStatus 只在
          //    打开 Tab、点「刷新状态」、以及 4s 轮询时才会被调用 —— 装插件的这几分钟里，
          //    用户盯着「运行详情」看到的是**装之前**的旧快照（「最近命令：还没执行过」、
          //    「这里没有日志」），而 npm 明明已经在跑了。用户的原话就是「不知道执行了什么
          //    命令，日志，进度」。dshProgress() 回的是同一份 state（lastCmd / log），
          //    这里把它并进 dsh 快照即可，不必再起一条 IPC。
          if (changed(dsh.lastCmd, cmd)) dsh.lastCmd = cmd
        }
        if (typeof s.log === 'string' && s.log && changed(dsh.log, s.log)) dsh.log = s.log
      }
    } catch (err) { /* 预期分支：宿主快照读不到就只走计时，不影响写入本身 */ }
  }

  function dshMarketTickStart() {
    // ⚠️ 起表前先清一次旧表：重复点确认（或上一次的 interval 没清干净）会让两个表叠着跑。
    //    这里只清计时器、**不能**顺手把 ticking 置回 false —— 那会让紧接着的进度区
    //    `v-if="dshMarketTicking"` 整块渲染不出来（2026-09-25 实测：按钮已显示「正在安装…」，
    //    进度区却始终不出现），所以清表逻辑放在 TickStop 之外单独做。
    if (dshMarketTickTimer) { window.clearInterval(dshMarketTickTimer); dshMarketTickTimer = 0 }
    dshMarketStartedAt = Date.now()
    dshMarketElapsed.value = 0
    dshMarketLogTail.value = ''
    dshMarketTicking.value = true
    dshMarketTick()
    dshMarketTickTimer = window.setInterval(dshMarketTick, DSH_MARKET_TICK_MS)
  }
  function dshMarketTickStop() {
    if (dshMarketTickTimer) { window.clearInterval(dshMarketTickTimer); dshMarketTickTimer = 0 }
    dshMarketTicking.value = false
  }

  // 有新输出就滚到底：npm 的输出是追加式的，用户要看的是最新那几行；
  // 不自动滚的话进度区会一直停在最早那段，看起来像「卡住了」
  watch(dshMarketLogTail, () => {
    nextTick(() => {
      const el = dshMarketLogEl.value
      if (el) el.scrollTop = el.scrollHeight
    })
  })

  // 耗时文案：不到 1 分钟给秒，之后给「x 分 y 秒」—— 装带构建的包常等几分钟，
  // 只报秒数（如 187 秒）不直观
  function dshMarketElapsedText(): string {
    return elapsedText(dshMarketElapsed.value)
  }

  // 阶段的粗粒度提示：拿 lastCmd 结尾的 pnpm 子命令 + 有无输出，猜当前在哪一步。
  // ⚠️ 这是**猜测**，措辞必须留余地（「正在…」而不是「已完成…」）：
  //    宿主没有细粒度进度事件，只凭输出推断，说满会说错。
  // ⚠️ 空输出段（早先一律说「正在建快照并启动 pnpm」）在 2026-09-25 被用户实测打回：
  //    宿主日志流现在会播阶段旁白（dsh.note），有旁白就该照读，别再猜「在建快照」——
  //    否则 pnpm 明明已经在跑，界面还在说建快照，用户更糊涂。
  function dshMarketPhaseText(): string {
    const tail = dshMarketLogTail.value
    if (!tail) {
      // 连旁白都还没到（IPC 刚发出、宿主还没进 marketInstall）：只能说最保守的话
      return plan()?.needsBuild
        ? '即将开始（该来源要 clone 后构建，首次较慢）…'
        : '即将开始…'
    }
    // 宿主播的阶段旁白优先照读（最准），其后按输出关键词粗判。规则顺序即优先级，
    // 命中第一条即返回，都不中落兜底 —— 判定逻辑见 dsh-progress-core.phaseOf。
    // ⚠️ taskkill 那条必须在「pnpm 正在执行」兜底之前：尾部还是上一次「结束 dsh」的输出时，
    //    日志里根本没有 pnpm，兜底说它在跑是骗人（2026-09-25 用户实测打回）。
    const rules: PhaseRule[] = [
      [/快照已建|开始起 pnpm/i, '快照已建，pnpm 正在跑…'],
      [/建 profile 快照|建快照/i, '正在建 profile 快照（还没起 pnpm）…'],
      [/taskkill|已结束外部启动的 dsh|kill -TERM/i, '正在准备安装（日志尾部还是上一次「结束 dsh」的输出，即将进入建快照 / 起 pnpm）…'],
      [/clone|Cloning|git/i, '正在拉取源码…'],
      [/prepare|build|Building|gyp|tsc|compile/i, '正在构建（prepare 脚本）…'],
      [/progress|reify|resolving|Fetch|download/i, '正在下载依赖…'],
    ]
    return phaseOf(tail, rules, 'pnpm 正在执行…')
  }

  return {
    DSH_MARKET_TAIL_LINES,
    dshMarketTicking, dshMarketElapsed, dshMarketLogTail, dshMarketLastCmd, dshMarketLogEl, setDshMarketLogEl,
    dshMarketTickStart, dshMarketTickStop,
    dshMarketTailOf, dshMarketElapsedText, dshMarketPhaseText,
  }
}
