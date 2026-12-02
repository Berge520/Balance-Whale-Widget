/*
 * 日志门控（CommonJS）。
 *
 * 约定：业务失败（网络/存储/IPC/窗口创建）用 logErr 留痕；
 *      Electron 可选 API 不存在或窗口已销毁属预期分支，用空 catch 静默跳过。
 *
 * 重要：uTools 关闭插件窗口会直接结束插件进程（勾选「退出到后台立即结束运行」时必然如此），
 * 控制台内容随进程一起丢失，导致「关闭设置窗口 → 挂件消失」这类生命周期问题无法排查。
 * 因此日志除控制台外，同步追加到文件（appendFileSync，进程被杀也不丢），事后可查。
 *
 * 落盘位置与开关（v1.19.0 起，uTools 审核 1.18.0 建议整改第 3 条）：
 *  - 位置：**插件本地数据目录** `<userData>/logs/whale-debug.log`（与 disk-cache 共用
 *    data-dir 的兜底链），不再写 %TEMP%。%TEMP% 是全机器共享、长期不清理的目录，
 *    把含家目录路径与 dsh / pnpm 命令输出的调试文件长期留在那里既不必要也不体面。
 *  - 开关：**正式安装版默认不落盘**（只留控制台）；设置页「关于与更新 · 诊断」里可以打开
 *    `debugLogOn`，打开后立即生效并写入插件数据目录，用户报问题时自行打开取日志即可。
 *    开发版（utools.isDev()）默认打开，免得调试时没日志。
 *    为什么不恒开：日志必然带绝对路径（家目录已折叠成 ~，其余路径不折叠）与命令输出，
 *    普通用户没有理由在机器上长期留存这样一份文件；「用户要日志时得手动开一次」
 *    比「所有用户机器上一直躺着一份带路径的调试文件」代价小得多。
 *
 * 日志定期清理（两重，防日志文件无限增长）：
 *  - 体积：写入时发现文件超过 MAX_BYTES 就**轮转**（改名成 .1 后主文件重建，只保留一份历史）；
 *  - 日期：模块加载（即插件启动）时若文件最后修改时间超过 KEEP_DAYS 天，直接清空重建。
 * 两者都必须做在写入路径上 —— 日志是 appendFileSync 同步写的，进程随时可能被 uTools 结束，
 * 独立定时器并不可靠（定时器还没触发进程就没了）。
 *
 * 为什么超限是「轮转」而不是「截断只留末尾」：触发超限的往往是密集报错（某处高频失败
 * 瞬间刷满 1MB），截断会把出错之前的正常日志连同第一现场一起冲掉。轮转把整份旧日志
 * 存成 .1 保住上下文，用户报问题时「上一次会话的完整尾巴」还在。
 *
 * 重复日志抑制（P2）：同一处代码（level + 归一化后的消息）在短时间内反复失败会刷出上千行几乎相同的
 * 记录，既撑爆体积又淹没其它线索。故对相同键在 SUPPRESS_WINDOW 内只写首条，窗口过去后
 * 再补一行「（上次同键又重复 N 次，已折叠）」。这样「业务失败必须留痕」与「不刷爆日志」不再冲突。
 *
 * 日志脱敏（P4，2026-10-09）：日志是要被用户**直接发给我们**的（插件数据目录下的 whale-debug.log），
 * 里面免不了带上家目录绝对路径（含 Windows 用户名）与各式凭据 —— dsh 装着 pnpm / 各种 registry，
 * 失败输出里出现 token、Bearer 头是常态。所以落盘前统一过一遍 sanitize：
 *   · 家目录折叠成 ~（去掉用户名，同时保留「是哪台机器/哪个位置」的可读性）；
 *   · 控制字符剔除（\n 等）—— 否则一条消息里夹的换行会把日志**伪造成多行**，
 *     读日志时无法分辨哪行是插件真写的（日志注入）；
 *   · 常见凭据形态掩码（sk- / gh?_ / npm_ / Bearer / authorization|token|apikey|password）。
 * 顺序必须在「归一化抑制键」之前：反过来的话，同一处失败会因为 token 每次不同而算作不同键，
 * 抑制直接失效（等于把 P2 的折叠机制废掉）。这也正是 sanitize 放在 write 里、而不是放在
 * log/logErr 里的原因 —— write 是唯一落盘出口，console 不受影响（本机调试要看得见原样）。
 */
// 单文件体积上限 1MB，超出后轮转成 .1（保留一份历史）并重建主文件。
const MAX_BYTES = 1024 * 1024
// 启动时按日期清理：最后修改时间超过 7 天视为陈旧日志，清空重建（长期不用再打开的场景）
const KEEP_DAYS = 7
const KEEP_MS = KEEP_DAYS * 24 * 3600 * 1000
// 重复抑制窗口：同一键在此毫秒数内只写首条，之后补一行重复计数。
// 取 5 秒 —— 高频轮询（如 250ms 的 watchTick）会落进同一窗口被折叠，
// 而真正的「不同次故障」之间通常间隔更久，不会被误折叠
const SUPPRESS_WINDOW = 5000
// 同键在窗口内被折叠的次数上限：极高频下也不让计数无界增长（到顶就固定在这个数）
const SUPPRESS_MAX_COUNT = 10000

// 是否开发态。只用于「开发者入口要不要露出来」，不再决定是否落盘（见 shouldPersist）
const DEV = (function () {
  try { return !!(utools && typeof utools.isDev === 'function' && utools.isDev()) } catch (err) { return false }
})()

// 日志目录 = 插件数据目录下的 logs/（与 disk-cache 共用 data-dir 的兜底链）。
// ⚠️ 必须 lazy 到「真正要写」时再算：data-dir 依赖 log（取不到目录时 logErr 留痕），
//    顶层 require 会成环。这里只在第一次 shouldPersist 为真时求一次并缓存。
let logDirMemo = ''
function logDir() {
  if (logDirMemo) return logDirMemo
  try {
    const dir = require('./data-dir').dataDir('logs')
    try { require('fs').mkdirSync(dir, { recursive: true }) } catch (err) {}
    logDirMemo = dir
  } catch (err) { logDirMemo = '' }
  return logDirMemo
}
function logFile() {
  const dir = logDir()
  return dir ? require('path').join(dir, 'whale-debug.log') : ''
}

// 落盘开关。模块加载时读一次配置（log 是高频路径，不能每次写都读存储），
// 设置页切换时调 setPersist() 立即生效，不必重启插件。
// 正式安装版默认**不落盘**：只留控制台。开发版默认打开。
let persistOn = DEV
function readPersistFlag() {
  try {
    const raw = utools.dbStorage.getItem('whale:config')
    return !!(raw && typeof raw === 'object' && raw.debugLogOn === true)
  } catch (err) { return false }
}
try { persistOn = persistOn || readPersistFlag() } catch (err) {}
function shouldPersist() { return persistOn }
// 设置页写 debugLogOn 后调用；开发版强制打开（调试时不该出现「日志被用户关掉」的困惑）
function setPersist(on) {
  persistOn = !!on || DEV
  return persistOn
}
// 诊断入口展示用：当前日志文件的绝对路径（未开启落盘时也返回路径，只是文件可能不存在）
function logPath() { return logFile() }

let fsMod = null
try { fsMod = require('fs') } catch (err) { fsMod = null }

// 时间戳：ISO 8601 的「本地钟面 + 时区偏移」，而不是 toISOString() 的 UTC 钟面。
// 为什么改：这份日志是用户自己也会打开对时间的取证材料（插件数据目录 logs/whale-debug.log）。
// 纯 UTC 钟面在东八区会让「凌晨 02:16 的reload」写成「前一天 18:16」，读的人会把它当成
// 昨晚发生的事，进而误判某条路径没跑过——本轮排查置顶时就真的被它带偏过一次。
// 尾巴上的偏移保证瞬间仍可精确还原（Date.parse 可逆），同一时区内字典序也等于时间序。
function pad(n, w) {
  let s = String(n)
  while (s.length < w) s = '0' + s
  return s
}
function stamp(ms) {
  const d = new Date(ms === undefined ? Date.now() : ms)
  const offMin = -d.getTimezoneOffset()
  const abs = Math.abs(offMin)
  return d.getFullYear() + '-' + pad(d.getMonth() + 1, 2) + '-' + pad(d.getDate(), 2) +
    'T' + pad(d.getHours(), 2) + ':' + pad(d.getMinutes(), 2) + ':' + pad(d.getSeconds(), 2) +
    '.' + pad(d.getMilliseconds(), 3) +
    (offMin < 0 ? '-' : '+') + pad(Math.floor(abs / 60), 2) + ':' + pad(abs % 60, 2)
}

// 已写入字节数的乐观计数：避免每次 log() 都 statSync（磁盘 IO + 大文件时开销明显）。
// 只在计数逼近上限时才真去 stat 复核，防止长时间运行后计数与磁盘实际值漂移。
let bytesWritten = 0

// 启动时按日期清理：陈旧日志直接清空（保留文件本身，便于用户原地查看新日志）
function purgeIfStale() {
  const file = logFile();
  if (!file || !fsMod) return
  try {
    const st = fsMod.statSync(file)
    if (Date.now() - st.mtimeMs > KEEP_MS) {
      fsMod.writeFileSync(file, '')
      bytesWritten = 0
    } else {
      bytesWritten = st.size
    }
  } catch (err) {
    // 文件不存在（首次运行）属预期分支，静默跳过；其余失败也不该影响插件启动
  }
}

// 体积超限时轮转：把当前日志改名成 .1（覆盖上上次的 .1），主文件重建。
// 保留一份历史而非直接截断 —— 触发超限的常常是密集报错，截断会把第一现场一起冲掉。
// 只留一份 .1：再多份历史对「用户报一个问题」的场景没收益，反而占插件数据目录空间。
function rotateIfOversize() {
  const file = logFile();
  if (!file || !fsMod) return
  try {
    const st = fsMod.statSync(file)
    if (st.size <= MAX_BYTES) { bytesWritten = st.size; return }
    const prev = file + '.1'
    // 先删旧的 .1，再改名：Windows 下 rename 到已存在的目标会失败（与 POSIX 覆盖语义不同）
    try { fsMod.unlinkSync(prev) } catch (err) {}
    fsMod.renameSync(file, prev)
    const head = '[whale][log] 日志超过 ' + (MAX_BYTES / 1024) + 'KB，已轮转；上一份见 ' + prev + '\n'
    fsMod.writeFileSync(file, head)
    bytesWritten = Buffer.byteLength(head)
  } catch (err) {}
}

purgeIfStale()

function stringify(a) {
  if (typeof a === 'string') return a
  if (a instanceof Error) return a.stack || a.message || String(a)
  try { return JSON.stringify(a) } catch (err) { return String(a) }
}

// 家目录前缀，用于把绝对路径折叠成 ~。取进程启动时的值即可（运行中不会变）。
// 只算一次：homedir() 每次都碰环境变量，日志是高频路径。
const HOME_DIR = (function () {
  try { return require('os').homedir() || '' } catch (err) { return '' }
})()

// 把一行文本里的敏感内容抹掉。**只作用于落盘**，控制台不受影响（本机调试要看得见原样）。
// 五类掩码刻意写得「宁可漏杀不可错杀」：
//   · 只匹配有固定前缀/字段名的形态（sk- / gh?_ / npm_ / Bearer / 键名+分隔符），
//     不用「像密码的长随机串」这种揣测式规则 —— 那会把正常输出（hash、版本号）也吃掉；
//   · 长度下限（{8,} / {16,}）避免把 `sk-` 开头的普通单词误伤。
// ⚠️ 家目录替换必须**双向匹配** Windows 的 `\` 与 POSIX 的 `/`：本项目跑在 Windows，
//    path.join 产出的是反斜杠，但日志里也可能出现用户手敲的 / 形式路径，只替一种必然漏
function sanitize(text) {
  if (typeof text !== 'string' || text === '') return text
  let out = text
  try {
    if (HOME_DIR) {
      const variants = [HOME_DIR, HOME_DIR.replace(/\\/g, '/')]
      for (let i = 0; i < variants.length; i++) {
        const v = variants[i]
        if (v && out.indexOf(v) >= 0) out = out.split(v).join('~')
      }
    }
  } catch (err) {}
  return out
    // 控制字符（含 \n \r \t）剔除：一条消息里夹的换行会把日志伪造成多行 ——
    // 读日志时无法分辨哪行是插件真写的（日志注入）。放在掩码之前，先规整成单行更好读。
    // ⚠️ 这里用逐字符码点判断、不用正则字符类：`[\u0000-\u001f]` 会触发 eslint 的
    //    no-control-regex（默认配置把控制字符类视为易错写法），逐字符扫既避开 lint 又等价
    .replace(/[\s\S]/g, (ch) => {
      const c = ch.charCodeAt(0)
      return c <= 0x1f || c === 0x7f ? ' ' : ch
    })
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***')
    .replace(/gh[pousr]_[A-Za-z0-9]{16,}/g, 'gh*_***')
    .replace(/npm_[A-Za-z0-9]{16,}/g, 'npm_***')
    .replace(/bearer\s+\S+/gi, 'Bearer ***')
    .replace(/(authorization|token|apikey|api-key|password)(["':=\s]+)\S+/gi, '$1$2***')
    // 键值对形态的凭据键（2026-11-29 审计补漏）：SMTP 授权码 / 通用 secret / authCode 这三类键
    // 名不在上面的白名单里，却能在错误消息里跟着对象序列化出来（如 notify.js 的 mailPass）。
    // 沿用「只匹配固定键名 + 分隔符」的保守规则，不揣测无键的裸值。
    .replace(/(mailpass|authcode|secret)(["':=\s]+)\S+/gi, '$1$2***')
    // dsh 认证 Cookie：`dsh-auth-<nonce>=v1.<payload>.<sig>` —— 值本身就是会话凭据，
    // 而且 payload 是 JWT（`.eyJ…` 形态），上面的键值对规则只匹配 `=` 前是固定键名，匹配不到它。
    // 单独一行按「cookie 名 + = 值」整段吃掉。锚点用值的 `v1.` 前缀（dsh 签名格式，
    // 见 dsh-cookie.js 注释）而不是 nonce 长度 —— `dsh-auth-` 前缀本身已足够特异，
    // 不会误伤自然语言；nonce 长短不一，靠长度判断必然漏短的。
    .replace(/(^|[\s;,])dsh-auth-[A-Za-z0-9_-]+=v1\.[^\s;,]+/gi, '$1dsh-auth-***')
}

// 重复抑制表：key（level + 归一化后的消息）→ { at: 本窗口起点时间戳, count: 本窗口已折叠条数,
// pendingRepeat: 上一窗口折叠的条数（待下一次放行时补一行计数后清零） }。
// 只对**日志行**生效，控制台照样每条都打 —— 调试时能看见完整序列，落盘才需要收敛。
// 键里带上 level：同一条消息既有 LOG 又有 ERR 时不应互相折叠（含义不同）。
// 键里的时间戳 / 数字要归一化，否则「同一处失败但耗秒数不同」会被当成不同键，抑制失效
const suppressed = new Map()
// 抑制表条目上限：日志消息种类理论上可无限（如带用户名/URL 的报错），不能让它无界增长。
// 超限时清空整表（而不是 LRU 淘汰单条）—— 抑制是「省日志」的优化，失忆一秒无碍，
// 而清空是最省事、无需维护链表的做法，符合这里的收益量级
const SUPPRESS_MAX_KEYS = 500

// 把一行归一成抑制键：抹掉易变的时间戳与数字，只留「是谁、在哪、说了什么」。
// 不用整行原文当键，是因为 duration_ms / 行号 / 计时值每次都可能变，原文比较必然失效
function suppressKey(level, joined) {
  return level + '|' + joined
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, '')   // ISO 时间戳
    .replace(/\b\d+(\.\d+)?(ms|s|KB|MB)?\b/g, '#') // 裸数字与其单位
    .slice(0, 400)
}

// 同键抑制窗口内的重复：返回 true 表示「本条应被折叠、不落盘」。
// 窗口到期后放行首条，并在首条后补一行「上次同键又重复 N 次」——
// 这样既能看到「问题还在持续」，又不会为每次重复都写一行。
function isSuppressed(level, joined, now) {
  const key = suppressKey(level, joined)
  const rec = suppressed.get(key)
  if (!rec) {
    if (suppressed.size >= SUPPRESS_MAX_KEYS) suppressed.clear()
    suppressed.set(key, { at: now, count: 0, pendingRepeat: 0 })
    return false
  }
  if (now - rec.at <= SUPPRESS_WINDOW) {
    if (rec.count < SUPPRESS_MAX_COUNT) rec.count++
    return true
  }
  // 窗口已过：先记下「折叠了多少次」，放行当前这条，由 write 负责补重复行
  rec.pendingRepeat = rec.count
  rec.at = now
  rec.count = 0
  return false
}

// 同步写：进程随时可能被 uTools 结束，异步写会丢
function write(level, args) {
  // 控制台：开发版恒打。正式版只打错误，且仅在用户打开了诊断日志时 ——
  // 正式版没有 DevTools，控制台输出只会占内存，真正要看的是落盘那份
  if (DEV || (level === 'ERR' && persistOn)) {
    try {
      const fn = level === 'ERR' ? console.error : console.log
      fn.apply(console, args)
    } catch (err) {}
  }
  // 落盘受开关控制；关着时连字符串拼装都省掉（logErr 在高频路径上也会被调用）
  if (!shouldPersist()) return
  const file = logFile()
  if (!file || !fsMod) return
  try {
    const parts = []
    for (let i = 0; i < args.length; i++) parts.push(stringify(args[i]))
    // ⚠️ 顺序固定：stringify → sanitize → suppressKey → 落盘。
    //    sanitize 必须在归一化抑制键**之前** —— 否则同一处失败会因为 token / 路径每次不同
    //    而被算成不同键，抑制失效（等于废掉 P2）。反过来把它挪到 isSuppressed 之后，
    //    首条会带着未脱敏的原文参与建键，仍然漏
    const joined = sanitize(parts.join(' '))
    const now = Date.now()
    if (isSuppressed(level, joined, now)) return
    // 上一窗口折叠过同键 → 在当前这条之前补一行计数，时间戳用本次，
    // 让读者知道「在两次落盘之间它其实又失败了 N 次」，不至于以为只发生了一次
    const key = suppressKey(level, joined)
    const rec = suppressed.get(key)
    const repeat = rec && rec.pendingRepeat
    if (repeat) {
      rec.pendingRepeat = 0
      const note = '[' + stamp(now) + '][' + level + '] （上次同键又重复 ' + repeat + ' 次，已折叠）\n'
      fsMod.appendFileSync(file, note)
      bytesWritten += Buffer.byteLength(note)
    }
    const line = '[' + stamp(now) + '][' + level + '] ' + joined + '\n'
    fsMod.appendFileSync(file, line)
    bytesWritten += Buffer.byteLength(line)
    // 只有逼近上限才走统计/轮转，常态写入零额外 IO
    if (bytesWritten > MAX_BYTES) rotateIfOversize()
  } catch (err) {}
}

function log() { write('LOG', Array.prototype.slice.call(arguments)) }
function logErr() { write('ERR', Array.prototype.slice.call(arguments)) }

// LOG_FILE 改为函数：路径要到「真正写」时才解析（data-dir 与 log 互不顶层依赖）。
// 其它模块一律调 logPath() 取当前路径，不要在自己模块加载时缓存
module.exports = { DEV, log, logErr, sanitize, stamp, logPath, shouldPersist, setPersist }
