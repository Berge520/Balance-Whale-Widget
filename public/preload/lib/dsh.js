/*
 * DeepSeek Harness（dsh）进程管理（CommonJS）。
 *
 * 面向开发者用户：在挂件菜单/设置页里 启动 / 重启 / 结束 / 更新 dsh，并打开它的 Web UI。
 *  - 插件把 dsh 装在自己的数据目录（<userData>/dsh，npm install --prefix，不污染全局），
 *    启动时直接用 node 跑那份 CLI：既不会被 PATH 上的全局 dsh 抢先，也不受 npx 缓存哈希/清理影响，
 *    因此「已安装 / 实际使用 / 设置里选的版本」三者始终一致
 *  - 「更新」＝结束正在运行的 dsh → 重新安装指定版本 → 原本在跑就用新版重新启动
 *  - --no-open 可在设置页勾选（默认勾选＝启动不自动弹浏览器，用「打开页面」按钮打开）
 *  - 监听端口可在设置页「高级选项」改（默认 3080）：3080 落在 Windows/Hyper-V 的动态端口保留段里，
 *    被系统预留时 dsh 会 bind 失败，上游 `dsh web --port <n>` 支持换端口，这里透传下去
 * Node.js 目录：优先用户自定义目录，其次 PATH，最后常见安装位置（含 nvm）。
 */
const { spawn, execFile, execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const os = require('os')
const { log, logErr } = require('./log')
const { readConfig } = require('./store')
const { NEWEST_VERSION, DSH_PORT_DEFAULT } = require('./constants')
const { homeDir, writeFileAtomicSync, errMsg, decodeOutput, incompleteUtf8Tail } = require('./util')
const diskCache = require('./disk-cache') // 版本缓存落本地磁盘（uTools 审核 1.16.0：派生数据不进同步库）
const { getNotes } = require('./dsh-notes')
const { quoteCmdArg } = require('./dsh-cmd')
// 「打开 Web UI」建窗 / 回退细节拆在叶子模块（见其文件头：为何用 ubrowser 而非 createBrowserWindow）
const dshWeb = require('./dsh-web')
const DSH_TAIL = 'web' // dsh 的 Web UI 子命令
const DSH_HOST = '127.0.0.1'
const DSH_PKG = '@deepseek-ai/dsh'
const LOG_MAX = 160 // 内存里保留的日志行数
// pnpm 子进程的硬超时：卡在锁等待 / 网络黑洞时它会永不退出，Promise 不 resolve
// 界面就会永远停在「正在安装…」。到点强制结束并按失败上报（见 runPnpm 的注释）
const PNPM_TIMEOUT_MS = 30 * 60 * 1000
const WIN = process.platform === 'win32'

const state = {
  child: null,
  pid: 0,
  startedAt: 0,
  stopping: false,
  nodeDir: '',        // 用户自定义 Node.js 目录；'' = 自动探测
  keepAlive: false,   // true = uTools 退出后不结束 dsh
  busy: '',           // '' | 'update'
  error: '',
  exitCode: null,
  exitAt: 0,
  log: [],
  lastCmd: '',        // 最近执行的命令（界面展示 + 日志里以 $ 开头记一行）
  registry: '',       // npm 注册源（'' = 官方 registry.npmjs.org）
  version: '',        // '' = 自动（安装/更新时取 latest）；否则固定版本号
  reinstall: false,   // 更新前先删掉插件目录里的 dsh，强制重装
  noOpen: true,       // 启动时带 --no-open（不自动开浏览器，用「打开页面」按钮打开）
  openIn: 'builtin',  // 「打开页面」弹在哪儿：builtin 内置浏览器 / external 系统浏览器（dshOpenIn）
  // 以管理员身份启动（配置 dshElevated，默认关）。**仅 Windows 生效**：非 Windows 一律普通启动，
  // 设置页那个开关也只在 Windows 显示（见 startMode）
  elevated: false,
  elevating: false,   // 正在请求 UAC（异步过程，用来挡住重复点击导致的第二次弹窗）
  runElevated: false, // 本次运行的进程是否经 runas 提权启动（stop 据此决定要不要提权结束）
  port: DSH_PORT_DEFAULT, // Web UI 监听端口（可在设置页改；改动要重启 dsh 才生效）
  // 「查询版本」结果（落本地磁盘缓存，重载插件后仍在）。
  // times 是「版本号 → 发布时间戳(ms)」，从 npm 的 time 字段取。**这是判定版本先后的唯一依据**：
  // dsh 官方并不按 semver 递增发布 —— 实测 0.1.5-rc.3 发布于 0.1.6-alpha.2 **之后**、
  // 还大量跳号（无 0.1.4），semver 比较会把后发的旧分支补丁判成「更旧」。list 保持 npm 返回顺序（即发布序）。
  versions: { at: 0, latest: '', list: [], times: {} },
  versionsLoaded: false,
  versionsQueried: false, // 「查过版本」：与版本列表同存一份磁盘缓存文件，随手可重建
  // 版本说明（区间聚合 / 单版本，见 dsh-notes.js）。notes 是 tag → markdown 的内存缓存，
  // 只补区间里缺的那几个版本；上游固定吐 380KB 全量、往返 ~2.9s，正文不可变，故另存持久副本
  // （cache/dsh-notes.json）供重载后秒开。聚合结果（data）只活在内存 —— 它随区间变，存下来会自相矛盾。
  notes: { at: 0, data: null, notes: new Map() },
  notesBusy: false,
  notesDirty: false, // 取数在飞期间又被请求过一次 → settle 后按**当前**版本补跑一趟（详见 loadNotes）
  // 本次 listVersions 的结论：'hit' 真打了一次 npm 并拿到版本 | 'empty' 查到了但没版本。
  // 界面靠它判定「本次查询已收尾」，不能用「提示文案被清掉」当信号 —— dshFlash 与启停动作共用
  versionsCode: '',
  installed: '',      // 插件目录里实际安装的 dsh 版本（所见即所跑）
  prefix: '',         // 插件自己那份 dsh 的安装目录（懒解析）
  globalWritable: null, // 全局安装目录当前用户可写？null=还没测过（只在需要时试写一次）
  extPid: 0,          // 监听 state.port 的外部 dsh 进程（非本插件启动）
  extName: '',
  // 外部 dsh「实际在哪个端口上跑」。probe 只描述**当前配置端口**（单例、与 state.port 绑定），
  // 换端口时 probe 必须清空重探（否则快照自相矛盾）；但清空后若不留档，界面会在重探完成前
  // 落进「未运行」，而旧端口上的外部进程明明还活着（2026-09-26 实测反馈：「外部 dsh · pid 25696」
  // 改端口后直接变「未运行」，3081 却还在跑，连「结束」按钮都被禁用）。
  // 与 runPort 是同一类信息，只是主体从「本插件启的进程」换成「外部进程」——两者都要能被改端口绕过。
  extRunPort: 0,
  extRunPid: 0,
  extRunName: '',
  ready: false,       // 本次启动后 state.port 是否已就绪（首次安装要下载，起来要一会儿）
  readyAt: 0,
  readyTimer: null,
  webUrl: '',         // dsh 打印的带 token 的页面地址（浏览器认证用），停止后失效
  runVersion: '',     // 本次启动实际用的版本（用于判断更新后是否要重启）
  // 本次启动实际监听的端口。与 state.port（配置值）分开存，因为端口随时可改：
  // 改了配置不等于在跑的进程换了端口（它还在旧端口上监听，必须重启才切过去）。
  // ⚠️ 不记下来就会出现「running 为 true + ready 为 false」的错觉：界面把
  //    「配置端口还没就绪」误读成「新端口正在启动…」，而用户根本没点启动。
  runPort: 0,
  tail: '',           // 输出滚动缓冲：token 地址可能被拆到两个 data 事件里
  versionCache: {},   // dir → node -v 结果
  resolveCache: { key: '\u0000', value: null },
  pnpmCache: { key: '\u0000', value: '' }, // pnpm 可执行文件路径缓存（探测要扫多个目录）
}

const crashGuard = require('./dsh-crash').createCrashGuard({
  getState: () => state, start, pushLog, logErr, isRestarting: () => !!restartWatch,
})

// 记一条「要执行的命令」：既进日志，也作为状态暴露给界面
function setCmd(text) {
  state.lastCmd = String(text == null ? '' : text)
  pushLog('$ ' + state.lastCmd)
}

function pushLog(text) {
  // 去掉 ANSI 转义（dsh 可能带颜色/光标控制），并给每行加时间戳，便于回看「什么时候执行的」
  const cleaned = String(text == null ? '' : text)
    .replace(/\r/g, '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '')
  const d = new Date()
  const prefix = '[' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0') + '] '
  for (const p of cleaned.split('\n')) {
    const line = p.trimEnd()
    if (!line) continue
    const one = prefix + (line.length > 400 ? line.slice(0, 400) + '…' : line)
    // 同时落盘：pushLog 只进内存 state.log（只给界面快照），卡住时磁盘日志会一片空白
    state.log.push(one); log(one)
  }
  if (state.log.length > LOG_MAX) state.log.splice(0, state.log.length - LOG_MAX)
}

// ──────────────────────────────────────────────
// 状态变更广播
// 挂件菜单只在点击操作时拉一次快照，而端口就绪 / 进程退出 / 安装完成 / 版本查完
// 都是稍后才发生的异步事件 —— 不主动广播，挂件状态会一直停在「启动中…」「正在结束…」
// （设置页靠每 4s 轮询能自愈，挂件不轮询）。由 IPC 层订阅后转发给挂件窗口。
// ──────────────────────────────────────────────
const changeListeners = []
function onChange(cb) { if (typeof cb === 'function') changeListeners.push(cb) }
function broadcast() {
  if (!changeListeners.length) return
  let s = null
  // 空 catch 会把 snapshot() 抛错与推送失败一起吞掉：界面停在旧状态且磁盘上毫无痕迹，必须留痕
  for (const cb of changeListeners) try { cb(s || (s = snapshot())) } catch (err) { logErr('[whale][dsh] 状态广播失败', errMsg(err)) }
}

// ──────────────────────────────────────────────
// Node.js 目录解析
// ──────────────────────────────────────────────
function exeNames(base) {
  return WIN ? [base + '.cmd', base + '.exe', base + '.bat', base] : [base]
}
function findExe(dir, base) {
  if (!dir) return ''
  for (const n of exeNames(base)) {
    const p = path.join(dir, n)
    try { if (fs.statSync(p).isFile()) return p } catch (err) {}
  }
  return ''
}
function hasNode(dir) { return !!findExe(dir, 'node') }
// PATH 里常带结尾分隔符（D:\nodejs\;…），去掉后再用，避免界面显示成 D:\nodejs\
function trimDir(d) {
  const s = String(d == null ? '' : d)
  return s.length > 3 ? s.replace(/[\\/]+$/, '') : s
}

function pathDirs() {
  return String(process.env.PATH || '').split(WIN ? ';' : ':').filter(Boolean)
}
function commonDirs() {
  const out = []
  if (WIN) {
    const pf = process.env.ProgramFiles
    const pf86 = process.env['ProgramFiles(x86)']
    const la = process.env.LOCALAPPDATA
    const ad = process.env.APPDATA
    if (pf) out.push(path.join(pf, 'nodejs'))
    if (pf86) out.push(path.join(pf86, 'nodejs'))
    if (la) out.push(path.join(la, 'Programs', 'nodejs'))
    if (process.env.NVM_SYMLINK) out.push(process.env.NVM_SYMLINK) // nvm-windows 当前版本软链
    if (process.env.NVM_HOME) out.push(process.env.NVM_HOME)
    if (ad) out.push(path.join(ad, 'nvm')) // nvm-windows 版本目录（下面会扫子目录）
  } else {
    out.push('/usr/local/bin', '/usr/bin', '/opt/homebrew/bin')
    if (process.env.NVM_DIR) out.push(path.join(process.env.NVM_DIR, 'current', 'bin'))
  }
  return out.filter(Boolean)
}
// nvm 目录下按 版本号 取最新的一个子目录
function newestVersionDir(dir) {
  let subs = []
  try { subs = fs.readdirSync(dir).filter((n) => /^v?\d+\./.test(n)) } catch (err) { return '' }
  subs.sort((a, b) => {
    const pa = a.replace(/^v/, '').split('.').map(Number)
    const pb = b.replace(/^v/, '').split('.').map(Number)
    return (pb[0] - pa[0]) || (pb[1] - pa[1]) || (pb[2] - pa[2])
  })
  for (const s of subs) {
    const sd = path.join(dir, s)
    if (hasNode(sd)) return sd
    if (hasNode(path.join(sd, 'bin'))) return path.join(sd, 'bin')
  }
  return ''
}
// → { dir, node, npm, npx } 或 null
function resolveNode(custom) {
  const key = String(custom || '') + '\u0000' + String(process.env.PATH || '').length
  if (state.resolveCache.key === key) return state.resolveCache.value
  const dirs = []
  if (custom) dirs.push(custom)
  for (const d of pathDirs()) dirs.push(d)
  for (const d of commonDirs()) dirs.push(d)
  let found = null
  for (const d of dirs) {
    if (!d) continue
    if (hasNode(d)) { found = { dir: trimDir(d), node: findExe(d, 'node'), npm: findExe(d, 'npm'), npx: findExe(d, 'npx') }; break }
    const nv = newestVersionDir(d)
    if (nv) { found = { dir: trimDir(nv), node: findExe(nv, 'node'), npm: findExe(nv, 'npm'), npx: findExe(nv, 'npx') }; break }
  }
  // macOS/Linux 的 GUI 进程不执行 ~/.zshrc / ~/.bash_profile，PATH 里可能根本没有 node
  // （nvm / homebrew 装的 node 都只写在 rc 文件里）。这里只在常规探测**全部失败**后才兜底，
  // 且结果一并进 resolveCache —— 兜底要起一个交互 shell（可能几百毫秒），不能每次都跑。
  if (!found && !WIN) found = resolveNodeViaLoginShell()
  state.resolveCache = { key: key, value: found }
  return found
}

// 找 pnpm：profile 的依赖树由 pnpm 维护（node_modules/.modules.yaml 里逐条记着 pnpm 的
// hoistPattern / allowBuilds / virtualStoreDir），所以装插件**必须**也走 pnpm，
// 否则 pnpm 下次一同步就会把我们用 npm 改出来的树整个改回去。
//
// ⚠️ 为什么不用 `node.npm exec pnpm`：Electron 里的 process.execPath 是 uTools 自己，
//    取不到 npm 前缀，这条兜底其实是死的。pnpm 在本机是**全局包**（D:\nodejs\npm-global\pnpm.cmd
//    或 ~/AppData/Local/pnpm/pnpm.CMD），落在 Node 目录与 npm 全局目录两处，直接按这两个位置找即可。
//    找不到就让调用方**明确报错**（提示用户装 pnpm）—— 不偷偷退回 npm：
//    退回 npm 正是这次 ERESOLVE 的根源，静默降级只会把同一个错换个地方再报一次。
function resolvePnpm(node) {
  const key = (node && node.dir ? node.dir : '') + '\u0000' + String(process.env.PATH || '').length
  if (state.pnpmCache.key === key) return state.pnpmCache.value
  const found = findPnpm(node)
  state.pnpmCache = { key: key, value: found }
  return found
}
// → 可执行文件绝对路径，或 ''
function findPnpm(node) {
  const dirs = []
  if (node && node.dir) dirs.push(node.dir)
  for (const d of pathDirs()) dirs.push(d)
  // npm 全局目录：pnpm 多半是 `npm i -g pnpm` 装的，落在全局 bin 里，而全局 bin 常常不在 PATH
  if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, 'npm'))
  if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, 'pnpm', 'bin'))
  for (const d of commonDirs()) dirs.push(d)
  for (const d of dirs) {
    if (!d) continue
    const p = findExe(d, 'pnpm')
    if (p) return p
  }
  return ''
}

// 登录 shell 兜底：`$SHELL -i -c 'command -v node'`，解析出 node 所在目录后按常规布局补齐 npm/npx。
// 取**最后一行**：`-i` 会加载用户 rc 文件，可能先打印欢迎语 / nvm 提示 / 版本横幅，
// 真正的路径在末尾。整段拿去当路径必然失败，所以只认最后一行里像绝对路径的那条。
function resolveNodeViaLoginShell() {
  const shell = String(process.env.SHELL || '')
  if (!shell) return null
  let out = ''
  try {
    // 同步执行：调用方（resolveNode）本身是同步契约，改成异步会波及所有调用点。
    // 5s 超时兜住 rc 文件卡住的情况（timeout 选项会 kill 子进程）
    out = decodeOut(execFileSync(shell, ['-i', '-c', 'command -v node'], { timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }))
  } catch (err) {
    return null
  }
  const p = lastPathLine(out)
  if (!p) return null
  // command -v 可能给的是 node 本身，也可能是 nvm 的 shim；取它所在目录后按常规布局找三个可执行文件
  const dir = path.dirname(p)
  if (!hasNode(dir)) return null
  return { dir: trimDir(dir), node: findExe(dir, 'node'), npm: findExe(dir, 'npm'), npx: findExe(dir, 'npx') }
}

// 从 shell 输出里挑出「像 node 绝对路径」的最后一行。
// 纯字符串处理，便于单测：不碰 fs、不碰进程。
function lastPathLine(out) {
  const lines = String(out == null ? '' : out).split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const s = lines[i].trim().replace(/^['"]|['"]$/g, '')
    if (!s) continue
    // 必须看起来是绝对路径且以 node 结尾，避免把欢迎语里的普通单词当路径
    // 绝对路径的三形态：POSIX `/x`、UNC `\\x`、Windows 盘符 `C:\x` / `C:/x`
    if (!/^([\\/]|[a-zA-Z]:[\\/])/.test(s)) continue
    if (!/[\\/]node(\.exe)?$/i.test(s)) continue
    return s
  }
  return ''
}
function nodeVersion(node) {
  if (!node) return ''
  if (state.versionCache[node.dir] !== undefined) return state.versionCache[node.dir]
  let v = ''
  try {
    v = String(execFileSync(node.node, ['-v'], { timeout: 5000, windowsHide: true })).trim()
  } catch (err) { v = '' }
  state.versionCache[node.dir] = v
  return v
}

// ──────────────────────────────────────────────
// 子进程（cmd 参数引号规则在 dsh-cmd.js 叶子模块）
// ──────────────────────────────────────────────
function childEnv(node) {
  const extra = []
  if (node) {
    extra.push(node.dir)
    if (process.env.APPDATA) extra.push(path.join(process.env.APPDATA, 'npm'))
    if (process.env.LOCALAPPDATA) extra.push(path.join(process.env.LOCALAPPDATA, 'npm'))
  }
  const env = Object.assign({}, process.env)
  env.PATH = extra.concat([process.env.PATH || '']).join(path.delimiter)
  env.FORCE_COLOR = '0'
  return env
}
function spawnCmd(exe, args, node) {
  const options = { cwd: os.homedir(), env: childEnv(node), windowsHide: true }
  if (WIN) {
    // npm/dsh 都是 .cmd，必须经 cmd.exe 执行；但**不能**用 shell:true —— 它会把读写管道挂在 cmd 上，
    // 实测在 uTools（Electron，GUI 子系统、无控制台）下会闪出黑窗口，windowsHide 挡不住。
    // 改为自己起 cmd.exe 且 stdio 显式设为管道，cmd 就没有可附加的控制台，窗口不出现、输出照常回父进程。
    // ⚠️ 用 quoteCmdArg 而不是 quote()：cmd /s /c 这条线上用 POSIX 式引号会错配（见上面注释）
    return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', quoteCmdArg(exe) + ' ' + args.map(quoteCmdArg).join(' ')],
      Object.assign(options, { stdio: ['ignore', 'pipe', 'pipe'] }))
  }
  // POSIX 下独立进程组，结束时可整组杀掉（dsh 会有子进程）
  return spawn(exe, args, Object.assign(options, { detached: true }))
}
// 子进程输出统一入口：日志流 + token 地址识别。
// 普通启动从 stdout/stderr 管道喂进来，提权启动从日志文件喂进来（见 monitorElevated）。
function feedOutput(d) {
  const text = String(d == null ? '' : d)
  if (!text) return
  pushLog(text)
  // token 地址可能被拆分到两次输出里，用滚动缓冲拼起来再匹配
  state.tail = (state.tail + text).slice(-500)
  captureWebUrl(state.tail)
}
function bindOutput(child) {
  const onData = (d) => feedOutput(d)
  // 管道读出错也要监听：不挂 'error' 时 Node 会抛未捕获异常，且输出断了没人知道（token 地址这条证据会静默失效）
  const onErr = (err) => log('[whale][dsh] 输出管道异常', (err && err.message) || String(err))
  try { child.stdout && child.stdout.on('data', onData).on('error', onErr) } catch (err) {}
  try { child.stderr && child.stderr.on('data', onData).on('error', onErr) } catch (err) {}
}

// ──────────────────────────────────────────────
// 端口占用探测：识别「在别的终端里跑的 dsh」，支持由本插件结束/重启
// ──────────────────────────────────────────────
// gen = 探测轮次号：force 允许两轮并存，只让**最新一轮**写结果，
// 否则先发起（但更旧）的那轮后回来会把新结果覆盖回去。
// webDsh = 配置端口 HTTP 指纹是否认出 dsh（走本机 socket，不受进程权限墙限制）。
const probe = { pid: 0, port: 0, name: '', cmdline: '', cmdlineKnown: false, webDsh: false, at: 0, busy: false, waiters: [], selfOwned: false, gen: 0 }
function isDshName(name) { return /^(node|dsh)(\.exe)?$/i.test(String(name || '').trim()) }
// 命令行里出现这些字样才算「这确实是 dsh」：只看进程名（node.exe）不够，任何 Node 程序都叫 node.exe。
// 本机实测（2026-09-22）一个裸 `node -e "net.createServer().listen(3080)"` 占住 dsh 端口，进程名同样是
// node.exe，旧判据把它报成「端口上已有外部 dsh 在运行」，用户按提示去「接管」必然失败。
// 真 dsh 长这样：`"D:\nodejs\node.exe" ...\@deepseek-ai\dsh\lib\bin.js web --no-open`
const DSH_CMDLINE_RE = /(@deepseek-ai[\\/]dsh|dsh[\\/](lib[\\/])?bin\.js|[\\/]dsh\.(cmd|exe|js)\b|@deepseek-ai[\\/]dsh-)/i
// 纯函数：命令行能否证明「这是 dsh」，三态 true/false/null（null=判不出来，D26 报「无法确认」）。
// 完整路径在此判；管理员终端的短命令（dsh web / dsh.cmd）在 dsh-web 判。
function looksLikeDsh(cmdline) {
  if (cmdline == null) return null
  const s = String(cmdline).trim()
  if (!s) return null
  return DSH_CMDLINE_RE.test(s) || dshWeb.looksLikeDshCli(s)
}
// netstat -ano（Windows）/ lsof（POSIX）输出 → 监听 state.port 的 pid
// ⚠️ 本地地址必须按最后一个冒号切出纯端口号再比：旧写法用 indexOf(':' + port) 做子串匹配，
//    会把 127.0.0.1:30800 也算成 3080 在监听 —— dsh 端口被系统顺延到「以配置端口开头」的端口时，
//    就绪检测当场认错。冒号后不是纯数字（IPv6 的 [::]:3080 切出来是 3080，可以）同样按精确值判
function parsePortPid(out) {
  const text = String(out || '').trim()
  if (!WIN) return /^\d+$/.test(text.split('\n')[0].trim()) ? Number(text.split('\n')[0].trim()) : 0
  for (const line of text.split('\n')) {
    if (!/LISTENING/i.test(line)) continue
    const parts = line.trim().split(/\s+/)
    if (parts.length >= 4 && Number(parts[1].slice(parts[1].lastIndexOf(':') + 1)) === state.port) return Number(parts[parts.length - 1]) || 0
  }
  return 0
}
// Windows 自带命令（taskkill/tasklist/netstat）在中文系统上按 GBK 输出，
// 直接当 UTF-8 会显示成乱码：解码顺序与「UTF-8 被切断 ≠ GBK」的判据见 util.decodeOutput。
// ⚠️ 不要在这里另写一份「见 U+FFFD 就整段按 GBK」——窗口从汉字中间开始时，
//    那会把本来完整的中文一起毁掉（实测见 util.decodeOutput 的注释）。
const decodeOut = decodeOutput
// 目录当前用户是否可写：Windows 上 fs.access 的 W_OK 不校验 ACL，只能真的建/删一个临时目录来试
function canWriteDir(dir) {
  if (!dir) return false
  let tmp = ''
  try {
    tmp = fs.mkdtempSync(path.join(dir, '.whale-write-'))
    return true
  } catch (err) {
    return false
  } finally {
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }) } catch (err) {} }
  }
}
// 提权用的 powershell 绝对路径（Windows）。找不到就退回 PATH 里的 powershell。
// ⚠️ 仅 Windows 有意义：非 Windows 没有 powershell，调用方一律先判 WIN 再走这里。
function psExe() {
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows'
  const p = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  try { if (fs.existsSync(p)) return p } catch (err) {}
  return 'powershell'
}
// 提权可执行文件（跨平台）：Windows 走 powershell（配合 -Verb RunAs 的 UAC 弹窗），
// macOS/Linux 走 sudo / pkexec。返回 { exe, kind }，kind ∈ 'uac' | 'posix'。
// 选 pkexec 而非 sudo 的判据见 elevateInstall 的注释：需要图形化提权弹窗时 sudo 会占终端。
function elevateTool() {
  if (WIN) return { exe: psExe(), kind: 'uac' }
  for (const cand of ['/usr/bin/pkexec', '/usr/local/bin/pkexec']) {
    try { if (fs.existsSync(cand)) return { exe: cand, kind: 'posix' } } catch (err) {}
  }
  return { exe: 'sudo', kind: 'posix' }
}
// 提权失败的原因：用户取消了弹窗（Windows 的 UAC「否」/ POSIX 的 sudo 输错密码）还是提权后 npm 仍失败
function elevateWhy(info) {
  if (info && info.canceled) return WIN
    ? '：UAC 提权被取消（弹窗里点了「否」），可重试并在弹窗点「是」'
    : '：提权被取消（sudo/pkexec 未授权），可重试并输入密码'
  return '：管理员权限下 npm 安装失败（原因见上方日志）'
}
// 以管理员权限跑一次 npm（UAC 弹窗）；用于全局安装目录只对管理员可写的情况
// 提权进程的输出不会回到父进程（npm 报错一闪而过，日志里只剩「提权未成功」），
// 所以用临时 .cmd 把输出重定向到文件，跑完读回来 —— 失败时才有据可查。
// -Wait -PassThru 拿 npm 的退出码，避免「提权被取消」却被当成成功
// ⚠️ 为什么走 wscript + VBS 这层「套娃」而不直接 Start-Process cmd.exe（2026-09-24 修）：
//    `Start-Process -Verb RunAs` 创建的是**全新进程**，拿不到父进程的无窗口属性 ——
//    powershell 自己的 windowsHide 管不到它派生的 cmd.exe，于是提权后必弹一个控制台黑窗。
//    -WindowStyle Hidden 不够：它对控制台程序只是「启动后立刻隐藏」，
//    conhost 仍会创建并闪一下（用户实测能看见）。
//    可靠做法是让新进程**一开始就不带控制台**：经 VBS 的 WScript.Shell.Run，
//    第 2 个参数直接指定窗口模式 0（隐藏），由它来拉起 cmd。
//    实测（Windows 10/11 中文版、uTools 打包版）：UAC 弹窗照常，cmd 与 conhost 全程不可见，
//    退出码经 VBS 的 WScript.Quit 透传给 powershell，再经 -Wait -PassThru 回到这里。
//    ⚠️ 别退回 `cmd /c start /min`：/min 只是最小化，仍会在任务栏闪出一个窗口。
function elevateInstall(npmExe, args, onDone) {
  // 非 Windows：走 sudo / pkexec 直接跑 npm。没有 UAC 的黑窗问题（提权器自己接管交互），
  // 也不需要 VBS 那层「套娃」规避 —— 直接 spawn 提权器 + npm 参数即可。
  if (!WIN) {
    const tool = elevateTool()
    pushLog('改用 ' + tool.exe + ' 提权安装（可能需要在系统弹窗 / 终端里授权）')
    execFile(tool.exe, [npmExe].concat(args), { timeout: 30 * 60 * 1000, encoding: 'buffer' }, (err, so, se) => {
      const t = (decodeOut(so) + decodeOut(se)).trim()
      if (t) pushLog(t)
      const canceled = !!t && /cancel|incorrect password|no password|not authorized|dismissed|已取消|授权失败/i.test(t)
      const code = err && err.code !== undefined ? err.code : 0
      if (err) pushLog('提权安装未成功（退出码 ' + code + (canceled ? '，提权被取消' : '，管理员权限下 npm 仍失败') + '）')
      if (onDone) onDone(err, { code: code, canceled: canceled })
    })
    return
  }
  const q = (s) => "'" + String(s).replace(/'/g, "''") + "'"
  const cq = (s) => '"' + String(s) + '"'
  const fileTag = 'whale-elev-' + process.pid + '-' + Date.now()
  const bat = path.join(os.tmpdir(), fileTag + '.cmd')
  const vbs = path.join(os.tmpdir(), fileTag + '.vbs')
  const outFile = path.join(os.tmpdir(), fileTag + '.log')
  let ps = ''
  try {
    fs.writeFileSync(bat, '@echo off\r\n' + [npmExe].concat(args).map(cq).join(' ')
      + ' > ' + cq(outFile) + ' 2>&1\r\nexit /b %ERRORLEVEL%\r\n')
    // VBS 里的字符串字面量用双引号，路径里的双引号需成对转义；本文件路径由我们生成，
    // 只可能含 os.tmpdir() 与固定片段，但转义仍照规矩做，免得用户改了 TEMP 到带引号的位置。
    const vq = (s) => '"' + String(s).replace(/"/g, '""') + '"'
    // 0 = 隐藏窗口；True = 等待 cmd 退出，退出码才能被 VBS 拿到
    fs.writeFileSync(vbs, 'Set sh = CreateObject("WScript.Shell")\r\n'
      + 'code = sh.Run("cmd.exe /d /s /c " & ' + vq(vq(bat)) + ', 0, True)\r\n'
      + 'WScript.Quit code\r\n')
    ps = '$p = Start-Process -FilePath "wscript.exe" -ArgumentList ' + q(vbs)
      + ' -Verb RunAs -Wait -PassThru; exit $p.ExitCode'
  } catch (err) {
    pushLog('提权安装未成功（无法创建临时脚本）：' + errMsg(err))
    if (onDone) onDone(err, { code: 0, canceled: false })
    return
  }
  const cleanup = () => {
    try { fs.rmSync(bat, { force: true }) } catch (err) {}
    try { fs.rmSync(vbs, { force: true }) } catch (err) {}
    try { fs.rmSync(outFile, { force: true }) } catch (err) {}
  }
  execFile(psExe(), ['-NoProfile', '-Command', ps], { windowsHide: true, encoding: 'buffer' }, (err, so, se) => {
    let npmOut = ''
    try { npmOut = decodeOut(fs.readFileSync(outFile)).trim() } catch (err2) {}
    if (npmOut) pushLog(npmOut)
    cleanup()
    const own = (decodeOut(so) + decodeOut(se)).trim()
    if (own) pushLog(own)
    // 取消 UAC 时 powershell 自己会报错（stderr 非空）；npm 失败则是它的退出码 + 上面读回来的输出
    const canceled = !!own && /cancel|取消|拒绝访问|access is denied/i.test(own)
    const code = err && err.code !== undefined ? err.code : 0
    if (err) pushLog('提权安装未成功（退出码 ' + code + (canceled ? '，UAC 被取消' : '，管理员权限下 npm 仍失败') + '）')
    if (onDone) onDone(err, { code: code, canceled: canceled })
  })
}
// ──────────────────────────────────────────────
// 以管理员身份启动（Windows runas）
// ──────────────────────────────────────────────
// 为什么不在运行时给已启动的进程提权：Windows 的进程令牌在 CreateProcess 时就固定了，
// 已跑起来的进程**无法**变成管理员（Elevation 是创建时的事）。正规路径只有一条：
// 用 runas 拉起一个**新的**管理员实例 → 旧实例退出（start/restart/update 都走这条线）。
//
// 判定口径（纯函数，单测钉边界）：
//   非 Windows        → 'plain'（不提权；设置页那个开关也只在 Windows 显示）
//   开关关闭          → 'plain'
//   当前已是管理员     → 'plain'（再 runas 没有意义，且对已是管理员的进程 UAC 不会弹）
//   其余              → 'runas'
function startMode(info) {
  const i = info || {}
  if (!i.win) return 'plain'
  if (!i.want) return 'plain'
  if (i.admin) return 'plain'
  return 'runas'
}
// 提权结果 → 后续动作：成功就采用新进程；被取消 / 失败**一律回落普通启动**，
// 绝不停在「以为在提权、其实没启动」的半启动状态（也不重试，避免连环 UAC 弹窗）。
function elevateOutcome(res) {
  const r = res || {}
  return r.ok ? 'elevated' : 'plain'
}
let adminCache = null
// 当前进程（= uTools 宿主）是否已是管理员。Windows 用 .NET 的 WindowsPrincipal 查令牌，退出码 0/1；
// 结果缓存：snapshot 会被界面每 4 秒拉一次，不能每次都起一个 powershell。
// 查不准（powershell 缺失 / 超时）按「不是管理员」处理：最多白走一次 runas 链路（那时 UAC 也不会弹）。
function isAdmin() {
  if (adminCache !== null) return adminCache
  if (!WIN) {
    adminCache = typeof process.getuid === 'function' && process.getuid() === 0
    return adminCache
  }
  const ps = '$p = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent();'
    + ' if ($p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 0 } else { exit 1 }'
  adminCache = false
  try {
    execFileSync(psExe(), ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 5000, stdio: 'ignore' })
    adminCache = true
  } catch (err) { adminCache = false }
  return adminCache
}
// PowerShell 单引号字符串（内部单引号按 PS 规则重复一次转义）
function psSingle(s) { return "'" + String(s).replace(/'/g, "''") + "'" }
// VBS 双引号字符串（内部双引号重复一次转义）
function vbsDouble(s) { return '"' + String(s).replace(/"/g, '""') + '"' }
function winExe(name) {
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows'
  const p = path.join(root, 'System32', name)
  try { if (fs.existsSync(p)) return p } catch (err) {}
  return name
}
// 用 runas 拉起一个 VBS。选 wscript 而不是 cmd/powershell 的理由与 elevateInstall 一致：
// wscript 属于 GUI 子系统，提权后不会连带创建控制台（否则必闪一个黑窗）。
// -PassThru（不带 -Wait）拿进程对象；用户点「否」时 Start-Process 抛错 → catch 里用 1223
// （ERROR_CANCELLED）退出，调用方据此判定「提权被取消」。wait=true 时等 VBS 跑完并透传它的退出码。
function runasVbs(vbs, wait, onDone) {
  const ps = 'try { $p = Start-Process -FilePath ' + psSingle(winExe('wscript.exe'))
    + ' -ArgumentList ' + psSingle(vbs) + ' -Verb RunAs -PassThru' + (wait ? ' -Wait' : '')
    + ' -ErrorAction Stop; ' + (wait ? 'exit $p.ExitCode' : 'exit 0')
    + ' } catch { exit 1223 }'
  execFile(psExe(), ['-NoProfile', '-Command', ps], { windowsHide: true, encoding: 'buffer', timeout: 10 * 60 * 1000 }, (err, so, se) => {
    const code = err && typeof err.code === 'number' ? err.code : 0
    onDone(code, decodeOut(so) + decodeOut(se))
  })
}
// 生成提权链路的两段脚本（纯函数，单测直接钉转义）：
//   · ps1 —— 提权侧真正干活的那段：① 把自己的 pid 写盘（父进程拿不到提权进程的 pid）；
//            ② 用 & 调 node，stdout/stderr 合并进日志文件（父进程也拿不到它的输出）。
//            写完 pid 的这个 powershell 就是整棵树的根：结束时 taskkill /T 连 node 一起收掉。
//   · vbs —— 以窗口模式 0 隐藏拉起 ps1：提权后既没有 cmd 黑窗，也不会闪控制台。
// BOM 是给 PowerShell 5.1 的：不带 BOM 时它按 ANSI 读 .ps1，路径里有中文就会乱码。
function buildElevateScripts(o) {
  const body = [
    '$pid | Set-Content -LiteralPath ' + psSingle(o.pidFile) + ' -Encoding ascii',
    '& ' + psSingle(o.exe) + ' ' + o.args.map(psSingle).join(' ') + ' 2>&1 | Out-File -LiteralPath ' + psSingle(o.logFile) + ' -Encoding utf8',
    'exit $LASTEXITCODE',
  ].join('\r\n')
  const ps1 = '\uFEFF' + body + '\r\n'
  const cmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + o.ps1 + '"'
  const vbs = 'Set sh = CreateObject("WScript.Shell")\r\n'
    + 'code = sh.Run(' + vbsDouble(cmd) + ', 0, False)\r\n'
    + 'WScript.Quit code\r\n'
  return { ps1, vbs }
}
// 提权启动 dsh，结果经 onDone 回：{ ok, pid, logFile, canceled, why }
// pid 靠提权侧自己写盘拿（提权进程是全新的进程，父进程既拿不到它的 pid 也拿不到它的输出），
// dsh 的输出改成落日志文件，由 monitorElevated 轮询读回 —— 「打开页面」要用的带 token 地址就在里面。
function startElevated(exe, args, onDone) {
  if (!WIN) { onDone({ ok: false, canceled: false, why: '非 Windows 平台不支持提权启动' }); return }
  const tag = 'whale-run-' + process.pid + '-' + Date.now()
  const pidFile = path.join(os.tmpdir(), tag + '.pid')
  const logFile = path.join(os.tmpdir(), tag + '.log')
  const ps1 = path.join(os.tmpdir(), tag + '.ps1')
  const vbs = path.join(os.tmpdir(), tag + '.vbs')
  let done = false
  const finish = (info) => {
    if (done) return
    done = true
    for (const f of [ps1, vbs, pidFile]) { try { fs.rmSync(f, { force: true }) } catch (err) {} }
    onDone(info)
  }
  try {
    const scripts = buildElevateScripts({ exe, args, pidFile, logFile, ps1 })
    fs.writeFileSync(ps1, scripts.ps1, 'utf8')
    fs.writeFileSync(vbs, scripts.vbs, 'utf8')
  } catch (err) {
    finish({ ok: false, canceled: false, why: '无法创建提权脚本：' + errMsg(err) })
    return
  }
  // pid 写盘与进程启动是并发的，轮询最多等 ~5 秒
  const readPid = (left) => {
    let pid = 0
    try { pid = Number(String(fs.readFileSync(pidFile, 'utf8')).replace(/[^\d]/g, '')) } catch (err) {}
    if (pid > 0) { finish({ ok: true, pid, logFile, canceled: false }); return }
    if (left <= 0) { finish({ ok: false, canceled: false, why: '提权进程没有写出 pid（可能被安全软件拦下）' }); return }
    setTimeout(() => readPid(left - 1), 300)
  }
  runasVbs(vbs, false, (code) => {
    if (code === 1223) { finish({ ok: false, canceled: true, why: 'UAC 提权被取消' }); return }
    readPid(16)
  })
}
// 提权实例的「子进程替身」：真实进程不是我们的子进程（runas 拉起的全新进程），
// 但上层（start/stop/snapshot/keepAlive）都按 child 的语义工作，这里把最小子集补齐：
// pid + on('exit')。stdout/stderr 恒为 null（bindOutput 对其做了保护），输出改由日志文件喂进来。
function makeElevatedChild(pid, logFile) {
  const listeners = {}
  const child = {
    pid,
    stdout: null,
    stderr: null,
    logFile,
    on(ev, cb) {
      (listeners[ev] || (listeners[ev] = [])).push(cb)
      return child
    },
    emit(ev, code, signal) {
      for (const cb of (listeners[ev] || []).slice()) {
        try { cb(code, signal) } catch (err) { logErr('[whale][dsh] 提权子进程回调异常', err && err.message) }
      }
    },
  }
  return child
}
// 从日志文件的 from 偏移往后读一小段（提权进程的输出没有管道可用，只能靠这个）
function readLogChunk(file, from) {
  try {
    const size = fs.statSync(file).size
    if (size <= from) return { text: '', next: from }
    const fd = fs.openSync(file, 'r')
    try {
      const len = Math.min(size - from, 64 * 1024)
      const buf = Buffer.alloc(len)
      fs.readSync(fd, buf, 0, len, from)
      // 窗口末尾可能切在一个汉字中间：把这 1–3 个字节留给下一次读。
      // 否则下一窗以续字节开头，decodeOut 会把它整段判成 GBK —— 提权进程的中文报错全变乱码。
      // usable=0（整窗都不完整）时 next 不动，等文件继续写。
      const usable = len - incompleteUtf8Tail(buf)
      if (usable <= 0) return { text: '', next: from }
      // PS 的 Out-File -Encoding utf8 会带 BOM，读第一段时顺手啃掉
      return { text: decodeOut(buf.subarray(0, usable)).replace(/\uFEFF/g, ''), next: from + usable }
    } finally { fs.closeSync(fd) }
  } catch (err) { return { text: '', next: from } }
}
// 轮询两件事：① 日志增量（token 地址 / 报错）② 提权进程是否已退出。
// 提权进程的退出拿不到 exit 事件（不是我们的子进程），只能按 pid 判活；
// pidAliveState 对 EPERM 判 alive，正好符合「还能看到这个 pid」的口径。
function monitorElevated(child) {
  let from = 0
  const timer = setInterval(() => {
    const chunk = readLogChunk(child.logFile, from)
    if (chunk.text) { from = chunk.next; feedOutput(chunk.text) }
    if (state.child !== child) { clearInterval(timer); return }
    if (pidAliveState(child.pid) === 'dead') { clearInterval(timer); child.emit('exit', null, null) }
  }, 1500)
  child.__stopMonitor = () => clearInterval(timer)
}
// 结束提权实例：普通权限的 taskkill 会被「拒绝访问」，只能再走一次 runas（会弹 UAC）。
// 复用 runasVbs + VBS 的隐藏窗口，避免结束动作闪黑窗。
function killElevated(pid, done) {
  if (!WIN) { if (done) done(new Error('非 Windows 平台不支持提权结束')); return }
  const vbs = path.join(os.tmpdir(), 'whale-kill-' + process.pid + '-' + Date.now() + '.vbs')
  try {
    fs.writeFileSync(vbs, 'Set sh = CreateObject("WScript.Shell")\r\n'
      + 'code = sh.Run("cmd.exe /d /s /c taskkill /pid ' + Number(pid) + ' /T /F", 0, True)\r\n'
      + 'WScript.Quit code\r\n', 'utf8')
  } catch (err) {
    if (done) done(new Error('无法创建提权脚本：' + errMsg(err)))
    return
  }
  runasVbs(vbs, true, (code, text) => {
    try { fs.rmSync(vbs, { force: true }) } catch (err) {}
    if (code === 1223) { if (done) done(new Error('UAC 提权被取消（弹窗里点了「否」）')); return }
    if (code !== 0) { if (done) done(new Error(text.trim() || ('taskkill 退出码 ' + code))); return }
    if (done) done(null)
  })
}
function processName(pid, cb) {
  if (WIN) {
    execFile('tasklist', ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'], { timeout: 5000, windowsHide: true, encoding: 'buffer' }, (err, out) => {
      const m = /^"([^"]+)"/.exec(decodeOut(out).trim())
      cb(err ? '' : (m ? m[1] : ''))
    })
    return
  }
  execFile('ps', ['-p', String(pid), '-o', 'comm='], { timeout: 5000, encoding: 'buffer' }, (err, out) => cb(err ? '' : decodeOut(out).trim()))
}
// 某个 pid 的完整命令行（用于区分「真 dsh」与「别的 node 程序」，见 looksLikeDsh）。
// Windows 优先 wmic（Win11 起已从部分系统移除，失败就换 powershell CIM），
// 两条都拿不到 → 返回 ''，调用方按「判不出来」处理（D26），绝不瞎猜。
// ⚠️ 不能用 tasklist：它只给进程名，拿不到命令行 —— 本 bug 的根因就是「只有名字」。
function processCmdline(pid, cb) {
  const fail = () => cb('')
  if (!WIN) {
    execFile('ps', ['-p', String(pid), '-o', 'args='], { timeout: 5000, encoding: 'buffer' }, (err, out) => {
      if (err) return fail()
      cb(decodeOut(out).trim())
    })
    return
  }
  execFile('wmic', ['process', 'where', 'processid=' + pid, 'get', 'commandline', '/value'], { timeout: 5000, windowsHide: true, encoding: 'buffer' }, (err, out) => {
    const text = err ? '' : decodeOut(out)
    // 输出形如 `CommandLine=<完整命令行>`（含路径里的 `=` 也照取），取第一行有效值
    const m = /^\s*CommandLine=(.*)$/im.exec(text)
    const v = m ? m[1].trim() : ''
    if (v) { cb(v); return }
    // wmic 不可用（新版 Windows 已移除）→ 退回 powershell CIM，多花约 300ms，只在探测端口归属时走一次
    execFile(psExe(), ['-NoProfile', '-Command', '(Get-CimInstance Win32_Process -Filter "ProcessId=' + pid + '").CommandLine'], { timeout: 6000, windowsHide: true, encoding: 'buffer' }, (err2, out2) => {
      cb(err2 ? '' : decodeOut(out2).trim())
    })
  })
}
// 插件进程真正结束（isKill）时复位探测状态。为什么需要：probe.busy 是「同一时刻只跑一轮」的闸门，
// 若退出时那一轮的 execFile 回调还没回来，闸门就一直关着 —— 后续 probePort 的调用全被压进 waiters，
// 只有 8s 超时兜底才会被唤醒（表现为「重载插件后诊断卡 8 秒」）。
// 注意：probePort 自带的 execFile timeout 已经能兜住真实的进程，这里只是把状态复位，
// 不做 kill（子进程由 execFile 的 timeout 收尾）。
function resetProbe() {
  probe.busy = false
  probe.waiters = []
  probe.gen++ // 在飞的那一轮回来时 stale() 判真，不会把结果写回已复位的状态
  probe.pid = 0
  probe.port = state.port
  probe.name = ''; probe.cmdline = ''; probe.cmdlineKnown = false; probe.webDsh = false
  probe.at = 0; probe.selfOwned = false
}
// 让本轮结束：最新的轮次清空队列并发通知；旧轮只回调自己那个 cb（给旧值也比永不回调好）。
// ⚠️ 回放前必须 probe.busy = false：否则闸门还关着，被回放的调用方（watchReady 每 1.2s 一轮）若在
//    回调里再调 probePort，会把自己重新压回 waiters 而本轮 flush 已结束 —— 队列越积越长、probe.pid
//    再也不更新（「一直显示启动中」最隐蔽的一条路径）。
function flushProbe(cb, gen) {
  if (gen === probe.gen) {
    probe.busy = false
    for (const w of probe.waiters) { try { w(probe.pid) } catch (err) {} }
    probe.waiters = []
  }
  if (cb) { try { cb(probe.pid) } catch (err) {} }
}
// 探测结果缓存在 probe 里供同步的 snapshot()/stop() 用；cb(pid) 探测完成后回调。
// force=true 时即使有探测在跑也另起一轮：此时 busy 被新一轮接管、旧轮因 gen 不等不再放行 waiters，
// 所以排队必须再挂兜底计时器，保证调用方 8s 内一定能拿到回调，闸门不会永久关闭。
function probePort(cb, force) {
  if (probe.busy && !force) {
    if (cb) {
      probe.waiters.push(cb)
      setTimeout(() => { // 兜底：队列没被回放（新一轮异常 / resetProbe 清空）时到点回调当前缓存值
        const i = probe.waiters.indexOf(cb)
        if (i >= 0) { probe.waiters.splice(i, 1); try { cb(probe.pid) } catch (err) {} }
      }, 8000)
    }
    return
  }
  probe.busy = true
  const myGen = ++probe.gen
  const stale = () => __isStale(myGen, probe.gen) // 已有更新的轮次 → 本轮作废，不写 probe
  const exe = WIN ? 'netstat' : 'lsof'
  const args = WIN ? ['-ano', '-p', 'tcp'] : ['-nP', '-iTCP:' + state.port, '-sTCP:LISTEN', '-t']
  execFile(exe, args, { timeout: 6000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
    const pid = err ? 0 : parsePortPid(stdout)
    if (!pid) {
      if (!stale()) {
        probe.pid = 0; probe.port = state.port; probe.name = ''; probe.cmdline = ''; probe.cmdlineKnown = false; probe.webDsh = false; probe.at = Date.now(); probe.selfOwned = false
        probe.busy = false
      }
      flushProbe(cb, myGen)
      return
    }
    // 名字/命令行/父链各一次 execFile + 第四路本机 HTTP 指纹（不受管理员权限墙限制），并行发起
    let left = 4
    const done = () => {
      if (--left > 0) return
      if (!stale()) { probe.busy = false; probe.pid = pid; probe.port = state.port; probe.at = Date.now() }
      flushProbe(cb, myGen)
    }
    processName(pid, (name) => {
      if (!stale()) probe.name = name
      done()
    })
    processCmdline(pid, (cmdline) => {
      if (!stale()) { probe.cmdline = cmdline; probe.cmdlineKnown = !!cmdline }
      done()
    })
    isSelfOwnedPort(pid, (self) => {
      if (!stale()) probe.selfOwned = self
      done()
    })
    dshWeb.probeDshWeb(DSH_HOST, state.port, 1200).then(
      (yes) => { if (!stale()) probe.webDsh = yes; done() },
      () => { if (!stale()) probe.webDsh = false; done() })
  })
}
// 结束外部 dsh：命令返回码 + 复查，如实反馈；
// 普通权限被拒（拒绝访问）时自动改用管理员权限再杀一次：Windows 弹 UAC，macOS/Linux 走 sudo/pkexec
//
// probePort 复查只认**配置端口**：改过端口后，要结束的外部进程停在旧端口上（留档 extRun*），
// 拿配置端口探当然探不到，会被误判成「已结束」。所以复查分两种口径：
//   · 目标端口 == 配置端口（常规场景）→ 探端口，最可靠（能区分「进程换了」与「端口彻底空了」）
//   · 目标端口 ≠ 配置端口（改端口后结束留档）→ 只能按 pid 判活
function stopExternal(pid, done, runPort) {
  setCmd(WIN ? 'taskkill /pid ' + pid + ' /T /F' : 'kill -TERM ' + pid)
  const opts = { windowsHide: true, encoding: 'buffer' }
  const byPid = !!(runPort && runPort !== state.port)
  let elevated = false
  const report = (still) => {
    if (still) {
      state.error = '结束失败：' + (byPid ? 'pid ' + pid : state.port) + ' 仍在监听（pid ' + still + '）。可能是权限不足（可尝试以管理员身份运行 uTools），'
        + '或 dsh 有守护进程把它拉了起来（在它自己的终端里按 Ctrl+C 更可靠）'
      pushLog(state.error)
    } else {
      state.error = ''
      probe.pid = 0
      probe.name = ''
      // 留档也要清：结束的就是它，留着会让状态卡继续显示「外部 dsh 在跑」
      state.extRunPort = 0
      state.extRunPid = 0
      state.extRunName = ''
      pushLog('已结束外部启动的 dsh（pid=' + pid + '）')
    }
    broadcast() // 复查/可能的 UAC 提权要 1.5–15s，结束后主动推一次
    if (done) done(snapshot())
  }
  // 复查：还在返回 pid，已结束返回 0
  const recheck = (cb) => {
    if (!byPid) return probePort(cb)
    // 进程还活着 → 回它自己；pidAliveState 说不准（unknown）也当还活着，避免误报「已结束」
    cb(pidAliveState(pid) === 'dead' ? 0 : pid)
  }
  // 等 waitMs 后复查；还没起来就再等 rounds 轮（每轮 1.5s，用于等用户点 UAC）
  const verify = (waitMs, rounds) => {
    setTimeout(() => {
      recheck((still) => {
        if (!still) { report(0); return }
        if (!elevated) {
          elevated = true
          // 普通权限杀不掉 → 提权再杀一次。Windows 走 UAC（User 点「是」），
          // macOS/Linux 走 sudo/pkexec（可能要输密码）。
          if (WIN) {
            pushLog('普通权限被拒绝（拒绝访问），改用管理员权限结束：请在 UAC 弹窗中点「是」')
            const ps = 'Start-Process -FilePath taskkill -ArgumentList \'/pid\',\'' + still + '\',\'/T\',\'/F\' -Verb RunAs'
            execFile(psExe(), ['-NoProfile', '-Command', ps], opts, (err, so, se) => {
              const out = (decodeOut(so) + decodeOut(se)).trim()
              if (out) pushLog(out)
              if (err) pushLog('提权结束命令返回错误（可能取消了 UAC）：' + ((err && err.code) !== undefined ? err.code : '未知'))
              verify(1500, 10)
            })
            return
          }
          const tool = elevateTool()
          pushLog('普通权限被拒绝（拒绝访问），改用 ' + tool.exe + ' 提权结束：请授权后重试')
          execFile(tool.exe, ['kill', '-TERM', String(still)], opts, (err, so, se) => {
            const out = (decodeOut(so) + decodeOut(se)).trim()
            if (out) pushLog(out)
            if (err) pushLog('提权结束命令返回错误（可能取消了提权）：' + ((err && err.code) !== undefined ? err.code : '未知'))
            verify(1500, 10)
          })
          return
        }
        if (rounds > 0) { verify(1500, rounds - 1); return }
        report(still)
      })
    }, waitMs)
  }
  const onDone = (err, stdout, stderr) => {
    const out = (decodeOut(stdout) + decodeOut(stderr)).trim()
    if (out) pushLog(out)
    if (err) pushLog('结束命令退出码：' + ((err && err.code) !== undefined ? err.code : '未知'))
    verify(700, 0)
  }
  if (WIN) execFile('taskkill', ['/pid', String(pid), '/T', '/F'], opts, onDone)
  else execFile('kill', ['-TERM', String(pid)], opts, onDone)
}
// 某 pid 的父进程 pid（拿不到返回 0）。
// 用于「沿父链上溯」，判断监听 dsh 端口的进程是不是本插件 spawn 出来的后代。
// ⚠️ 不能只看 state.pid === probe.pid：Windows 下 spawn 用了 shell:true，插件拿到的是
// cmd.exe 的 pid，真正监听端口的是它的子进程 node.exe（cmd 是中间层）。
// 本机实测（2026-09-22）进程链：插件 → cmd.exe(28260) → node.exe(12488 监听 3080)，
// 于是 probe.pid(12488) !== state.pid(28260)，externalPid() 判定成「外部 dsh」，
// 状态卡说「运行中」而诊断卡说「外部进程在跑」，自相矛盾。必须上溯祖辈才能认出自己人。
function processParent(pid, cb) {
  const fail = () => cb(0)
  if (!WIN) {
    execFile('ps', ['-p', String(pid), '-o', 'ppid='], { timeout: 5000, encoding: 'buffer' }, (err, out) => {
      if (err) return fail()
      const v = Number(decodeOut(out).trim())
      cb(Number.isFinite(v) && v > 0 ? v : 0)
    })
    return
  }
  execFile('wmic', ['process', 'where', 'processid=' + pid, 'get', 'parentprocessid', '/value'], { timeout: 5000, windowsHide: true, encoding: 'buffer' }, (err, out) => {
    const text = err ? '' : decodeOut(out)
    const m = /^\s*ParentProcessId=(\d+)/im.exec(text)
    if (m) { cb(Number(m[1]) || 0); return }
    // wmic 不可用（新版 Windows 已移除）→ 退回 powershell CIM
    execFile(psExe(), ['-NoProfile', '-Command', '(Get-CimInstance Win32_Process -Filter "ProcessId=' + pid + '").ParentProcessId'], { timeout: 6000, windowsHide: true, encoding: 'buffer' }, (err2, out2) => {
      if (err2) return fail()
      const v = Number(decodeOut(out2).trim())
      cb(Number.isFinite(v) && v > 0 ? v : 0)
    })
  })
}
// 纯函数（便于单测）：从 `pid → 父pid` 的邻接表上溯，判断 from 是否为 self 的后代。
// depth 限量 + seen 防环：Windows 的父 pid 会被复用，且拿不到父时返回 0，
// 若不设界可能一直追下去；遇到 0 或环即停。
function isDescendantOf(from, self, parents, depth) {
  const max = depth || 8
  if (!from || !self) return false
  let cur = from
  const seen = {}
  for (let i = 0; i < max; i++) {
    if (!cur || seen[cur]) return false
    seen[cur] = true
    const p = parents && parents[cur]
    if (!p) return false
    if (p === self) return true
    cur = p
  }
  return false
}
// 纯函数（便于单测）：某轮探测是否已被更新的轮次取代 —— 取代后不许再写 probe，
// 也不许放行 waiters（否则调用方拿到的是旧值）。force 让两轮能并存，靠它定唯一写口。
function __isStale(myGen, latestGen) { return myGen !== latestGen }
// 监听 dsh 端口的进程是不是本插件启动的那份（含「它是插件子进程的后代」）。
// 快路径是同 pid 相等；慢路径才去查父链（要跑 execFile，有成本）。
function isSelfOwnedPort(pid, cb) {
  if (!pid) { cb(false); return }
  if (pid === state.pid) { cb(true); return }
  if (!state.pid) { cb(false); return }
  // 只上溯 probe.pid 的祖辈，逐层取父；层级少（实测 2 层：node → cmd → 插件），
  // 每次 processParent 一次 execFile，为省开销串行走到命中或到头
  const parents = {}
  const step = (cur, left) => {
    if (!cur || left <= 0) { cb(false); return }
    processParent(cur, (p) => {
      parents[cur] = p
      if (p && p === state.pid) { cb(true); return }
      if (!p) { cb(false); return }
      step(p, left - 1)
    })
  }
  step(pid, 8)
}
// 外部 dsh：dsh 端口被占用、不是本插件的子进程（含后代）、且**命令行能证明它是 dsh**。
// ⚠️ 光看进程名（node.exe）不算数：任何 Node 程序都叫 node.exe，本机实测一个裸 node 探针
// 占着该端口时会被旧判据说成「外部 dsh」（漏报真占用）。命令行拿不到时保守返回 0 ——
// 宁可报「无法确认」也不能把别的程序说成 dsh（会让用户去点「接管」，然后失败）。
function externalPid() {
  if (!probe.pid || probe.pid === state.pid) return 0
  // 本插件启动时 probe.pid 是 state.pid 的后代（cmd 中间层），父链归属在快照阶段
  // 已由 probe.selfOwned 异步算好；这里同步读结果，未算好时保守当「不是自己的」
  if (probe.selfOwned) return 0
  if (!isDshName(probe.name)) return 0
  // 命令行（常规终端）或 HTTP 指纹（管理员终端，命令行受权限墙读不到）任一证明是 dsh 即可。
  // 名字仍须像 node/dsh，避免把端口上随便一个能吐 HTML 的程序说成 dsh。
  return looksLikeDsh(probe.cmdline) === true || probe.webDsh === true ? probe.pid : 0
}
// 非 dsh 进程占着 dsh 端口时不允许结束（避免误杀别的程序）。
// 分两种「非 dsh」：
//   · 名字就不像 dsh（chrome.exe / nginx…）→ 直接给出进程名
//   · 名字像（node.exe）但命令行证明不是 dsh → 也说成占用，且带上名字 + 明示「非 dsh 的 node 程序」
// 命令行拿不到（null）时返回 '' —— 这是「判不出来」，交给 C5 报「无法确认是不是 dsh」
function portOccupiedByOther() {
  if (!probe.pid || probe.pid === state.pid) return ''
  // 与 externalPid 同理：本插件启动的那份监听着 dsh 端口时，不能算「别人占用」
  if (probe.selfOwned) return ''
  if (!isDshName(probe.name)) return probe.name || '未知进程'
  if (probe.webDsh === true) return '' // HTTP 指纹认出是 dsh → 不是「别人占用」
  return looksLikeDsh(probe.cmdline) === false ? (probe.name || 'node') : ''
}
// ── 插件自己那份 dsh：装在插件数据目录，不依赖全局安装，也不受 npx 缓存影响 ──
function dshPrefix() {
  if (!state.prefix) {
    let base = ''
    try { base = utools.getPath('userData') || '' } catch (err) {}
    if (!base) base = path.join(os.homedir(), '.balance-whale-widget')
    state.prefix = path.join(base, 'dsh')
  }
  return state.prefix
}
function dshPkgDir() { return path.join(dshPrefix(), 'node_modules', DSH_PKG) }
function readPkgVersion(p) {
  try {
    const j = JSON.parse(fs.readFileSync(p, 'utf8'))
    return j && j.version ? String(j.version) : ''
  } catch (err) { return '' }
}
// 读某个包目录的 package.json 全量字段（读不到返回 null）。
// ⚠️ 为什么不能复用 readPkgVersion：那个函数把「读不到」和「没有 version 字段」都压成 ''，
//    而这里要知道「目录里装的是哪个包」—— name 是判定改名换姓的唯一线索。
function readPkgManifest(pkgDir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'))
    return j && typeof j === 'object' ? j : null
  } catch (err) { return null }
}
// 某个 dsh 包目录的 CLI 入口：package.json 的 bin 字段（字符串，或 { dsh: 'lib/bin.js' }）
function cliEntryIn(pkgDir) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'))
    const b = pkg.bin
    const rel = typeof b === 'string' ? b : (b && (b.dsh || b[Object.keys(b)[0]]))
    if (!rel) return ''
    const p = path.join(pkgDir, String(rel))
    if (fs.statSync(p).isFile()) return p
  } catch (err) {}
  return ''
}
// 插件目录里的 dsh（CLI 入口 / 版本）
function cliEntry() { return cliEntryIn(dshPkgDir()) }
function installedVersion() {
  const v = readPkgVersion(path.join(dshPkgDir(), 'package.json'))
  state.installed = v
  return v
}
// 全局安装的 dsh 可能落在哪儿：Node 目录附近的各种布局 + npm 默认 prefix + PATH 里有 dsh 的目录
function globalPkgDirs() {
  const out = []
  const add = (d) => { if (d && out.indexOf(d) < 0) out.push(d) }
  const node = resolveNode(state.nodeDir)
  if (node && node.dir) {
    add(path.join(node.dir, 'node_modules'))
    add(path.join(node.dir, '..', 'node_modules'))
    add(path.join(node.dir, '..', 'lib', 'node_modules'))
    add(path.join(node.dir, 'node_global', 'node_modules'))  // nvm-windows
    add(path.join(node.dir, 'npm-global', 'node_modules'))   // 自定义 prefix（如 D:\nodejs\npm-global）
  }
  if (process.env.APPDATA) add(path.join(process.env.APPDATA, 'npm', 'node_modules'))
  if (process.env.LOCALAPPDATA) add(path.join(process.env.LOCALAPPDATA, 'npm', 'node_modules'))
  if (process.env.PREFIX) add(path.join(process.env.PREFIX, 'lib', 'node_modules'))
  add(path.join(os.homedir(), '.npm-global', 'lib', 'node_modules'))
  add('/usr/local/lib/node_modules')
  add('/usr/lib/node_modules')
  // PATH 里带着 dsh 命令的目录，它旁边的 node_modules 就是那份全局安装
  for (const d of pathDirs()) {
    if (!d) continue
    for (const n of WIN ? ['dsh.cmd', 'dsh.exe', 'dsh'] : ['dsh']) {
      try {
        if (fs.statSync(path.join(d, n)).isFile()) { add(path.join(d, 'node_modules')); break }
      } catch (err) {}
    }
  }
  return out
}
// 全局有没有装 dsh（装了就用它，省一份重复下载）
function globalDsh() {
  for (const base of globalPkgDirs()) {
    const pkgDir = path.join(base, DSH_PKG)
    const version = readPkgVersion(path.join(pkgDir, 'package.json'))
    if (!version) continue
    const entry = cliEntryIn(pkgDir)
    if (entry) return { source: 'global', pkgDir: pkgDir, version: version, entry: entry }
  }
  return null
}
// 实际会用哪一份：全局优先，其次插件目录
function activeDsh() {
  const g = globalDsh()
  if (g) return g
  const entry = cliEntry()
  if (!entry) return null
  return { source: 'plugin', pkgDir: dshPkgDir(), version: installedVersion(), entry: entry }
}
// 「更新前重新下载」：删掉插件目录里的 dsh，强制重装（不动全局安装）
function removeInstalled() {
  const dir = path.join(dshPrefix(), 'node_modules')
  try {
    fs.rmSync(dir, { recursive: true, force: true })
    pushLog('已删除插件目录里的 dsh（将重新下载）：' + dir)
  } catch (err) {
    pushLog('删除插件目录失败（文件被占用？）：' + errMsg(err))
  }
  state.installed = ''
  return true
}
// ──────────────────────────────────────────────
// 安装结果的「后置判据」：退出码 0 不等于装成功。
//
// ⚠️ 踩坑结论（借鉴 dsh-market #676 / #694）：
//    1. 命令退出码 0 只说明**这一步**没报错。宿主（dsh / 官方 manager）在后续阶段
//       （写 manifest、enable、组装 profile）失败时，前面那步 npm/pnpm 的退出码**仍是 0**，
//       整条链路都会把它读成成功 —— 所以成败必须由**磁盘上的现状**判定，不能由退出码判定。
//    2. 上游包改名换姓时，`npm install <旧名>` 能成功退出、目录也在，但目录里装的是**另一个包**。
//       下次启动按依赖名去 import 就炸，且现场（目录存在、版本号看着也对）极像成功。
//       所以装完必须回读 `package.json` 的 `name` 与依赖键比对。
//    返回 { ok, version, name, why }；why 是给用户看的短句（可照抄下一步）。
function verifyInstalledPkg(pkgDir, expectedName) {
  const man = readPkgManifest(pkgDir)
  if (!man) {
    return { ok: false, version: '', name: '', why: '：安装后在磁盘上读不到它的 package.json（安装未完成或目录被回滚）' }
  }
  const name = man.name ? String(man.name) : ''
  const version = man.version ? String(man.version) : ''
  if (!version) {
    return { ok: false, version: '', name: name, why: '：磁盘上的 package.json 没有 version 字段（安装不完整）' }
  }
  // 目录名 = 依赖键。装进来的是别的包 → 上游改名了，这份装好也用不了
  if (expectedName && name && name !== expectedName) {
    return { ok: false, version: version, name: name, why: '：安装到 ' + expectedName + ' 下的实际是 ' + name + '（上游已改名），下次启动会加载失败' }
  }
  return { ok: true, version: version, name: name, why: '' }
}
// 安装/更新会同时改写 package.json 与 npm-shrinkwrap/package-lock：中途失败就留下
// 「清单里写着、磁盘上没有」的幽灵依赖，下次启动组装失败（dsh-market #663 的 ghost dependency）。
// 所以失败时把这两份持久状态**尽量**恢复原样。先快照、失败时写回。
// ⚠️ 不抛错：这是在「已经出错」之后跑的补偿动作，它自己失败不该把主流程也带崩（#662 的教训）。
function snapshotManifests(pkgDir) {
  const out = []
  for (const f of ['package.json', 'package-lock.json', 'npm-shrinkwrap.json']) {
    const p = path.join(pkgDir, f)
    try { out.push({ path: p, name: f, data: fs.readFileSync(p, 'utf8') }) } catch (err) { /* 本来就没有这份，跳过 */ }
  }
  return out
}
function restoreManifests(snaps) {
  const restored = []
  for (const s of snaps || []) {
    try {
      // ⚠️ 原子写（2026-10-09）：这里是安装/更新失败后的补偿回滚。非原子写时进程被杀会留下
      //    半份 package.json —— 那是「回滚到一半」，比不回滚更糟：dsh 下次组装会按半份清单走。
      // ⚠️ 仍不抛错：整个函数的契约是「已经出错了才跑」的补偿动作，
      //    写失败只留痕、不升级成异常，否则会把主流程的原始报错顶掉（#662 的教训）。
      const w = writeFileAtomicSync(s.path, s.data)
      if (!w.ok) throw new Error(w.error)
      restored.push(s.name)
    } catch (err) { logErr('[whale][dsh] 恢复清单失败', s.name + '：' + errMsg(err)) }
  }
  return restored
}
// 启动前自检插件目录：清单里声明了、磁盘上却没有的依赖 = 幽灵依赖（ghost dependency，dsh-market #663）。
// ⚠️ 为什么安装期回滚还不够：installDsh 的回滚只管**本次**安装。历史上装到一半失败/被外力改过
//    的目录不会自己好，一直躺到下次启动组装时才炸 —— 那时报错在 dsh 的输出里，用户看不出是缺依赖。
//    所以在 start() 里提前扫一遍，用插件自己的话把「缺了什么、该点哪个按钮」说清楚。
// 只查 dsh 包自身的 package.json（不含它的依赖），够用且开销小：真正的幽灵依赖就出在顶层这份清单。
// 返回 { ok, missing: string[], why }；why 是给用户看的短句。
function checkGhostDeps(pkgDir) {
  const man = readPkgManifest(pkgDir)
  if (!man) return { ok: false, missing: [], why: '：读不到 dsh 的 package.json（安装目录不完整）' }
  const deps = Object.assign({}, man.dependencies, man.optionalDependencies)
  const missing = []
  for (const name of Object.keys(deps)) {
    // 可选依赖（optionalDependencies）允许装不上，缺失不算异常；只有 dependencies 缺了才是幽灵依赖
    if (man.optionalDependencies && man.optionalDependencies[name] && !(man.dependencies && man.dependencies[name])) continue
    try { fs.statSync(path.join(pkgDir, 'node_modules', name)) } catch (err) { missing.push(name) }
    if (missing.length >= 8) break // 缺到 8 个就没必要枚举完，报错只会更长
  }
  if (missing.length) {
    return { ok: false, missing: missing, why: '：清单里声明了但磁盘上缺少 ' + missing.length + ' 个依赖（' + missing.slice(0, 3).join('、') + (missing.length > 3 ? ' 等' : '') + '）' }
  }
  return { ok: true, missing: [], why: '' }
}
// latest 是否比当前更新（数字段逐位比较；预发布后缀按「数字 > 字母」粗略处理，够用）
function isNewer(a, b) {
  const pa = String(a || '').split(/[.\-+]/), pb = String(b || '').split(/[.\-+]/)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i], y = pb[i]
    if (x === undefined) return false
    if (y === undefined) return true
    const ix = parseInt(x, 10), iy = parseInt(y, 10)
    const sx = isNaN(ix), sy = isNaN(iy)
    if (sx && sy) { if (x !== y) return x > y; continue }
    if (sx !== sy) return sx // 数字段 > 字母段
    if (ix !== iy) return ix > iy
  }
  return false
}

// 「a 是否比 b 更新」——**优先按发布时间**，时间拿不到才退回 semver（isNewer）。
//
// 为什么不能只靠 semver：dsh 官方不按 semver 递增发布。实测（npm time 字段，2026-09-29 查）：
//   0.1.6-alpha.2  发布于 09-17
//   0.1.5-rc.3     发布于 09-22  ← 时间上**晚于**上面那版，版本号却更低
// 这是给旧分支补发补丁的产物。semver 会判 0.1.6-alpha.2 更新（0.1.6 > 0.1.5），与事实相反 ——
// 后果：用户实装 0.1.6-alpha.2 时，插件会把后发的 0.1.5-rc.3 当成「更旧」而拒绝更新 / 算错区间。
// 官方还大量跳号（0.0.1-rc.5 前无 rc.3/rc.4、整个 0.1.4 不存在），semver 的单调假设根本不成立。
//
// 回退的意义：老版本缓存（times 为空）或上游没给 time 时不能判崩，退回 semver 至少保持原行为。
function newerByTime(a, b) {
  const x = String(a || '').trim(), y = String(b || '').trim()
  if (!x) return false
  if (!y) return true
  const t = state.versions && state.versions.times
  const tx = t && t[x], ty = t && t[y]
  if (tx && ty) return tx > ty        // 两个都有发布时间 → 按时间
  if (tx && !ty) return true          // 有时间的那个更新（另一方查不到，视作更旧）
  if (!tx && ty) return false
  return isNewer(x, y)                // 都没有 → 退回 semver
}

// ──────────────────────────────────────────────
// 对外操作
// ──────────────────────────────────────────────
function configure(cfg) {
  const c = cfg && typeof cfg === 'object' ? cfg : {}
  const nodeDir = typeof c.dshNodeDir === 'string' ? c.dshNodeDir.trim() : ''
  const registry = typeof c.dshRegistry === 'string' ? c.dshRegistry.trim() : ''
  const version = typeof c.dshVersion === 'string' ? c.dshVersion.trim() : ''
  if (nodeDir !== state.nodeDir) state.resolveCache = { key: '\u0000', value: null }
  // pnpm 的候选目录里也有 node.dir，Node 目录一换就得重找
  if (nodeDir !== state.nodeDir) state.pnpmCache = { key: '\u0000', value: '' }
  if (nodeDir !== state.nodeDir) log('[whale][dsh] 配置变更', { nodeDir: nodeDir || '(自动)' })
  state.nodeDir = nodeDir
  state.keepAlive = c.dshKeepAlive === true
  crashGuard.configure(c.dshAutoRestart === true)
  state.registry = registry
  state.version = version
  state.noOpen = c.dshNoOpen !== false
  state.openIn = c.dshOpenIn === 'builtin' ? 'builtin' : 'external'
  state.elevated = c.dshElevated === true
  state.reinstall = c.dshReinstall === true
  // 端口是新的（store 的 normDshPort 保证 1–65535）。换了端口就得把「端口相关」的缓存（probe / ext*）
  // 全部复位：它们描述的是**旧端口**上的状态，留着会污染新端口判定 —— 典型误判是 start() 拿旧 extPid
  // 说「已被另一个 dsh 占用」把启动挡掉。runVersion / webUrl 不参与端口判定，不动（免得抹掉「需重启」
  // 提示与 token 地址）。⚠️ 若本插件启的进程还活着，它监听 state.runPort（旧端口），改配置只标「需重启」：
  // **不能**让 ready 落到「新端口未就绪」，否则界面把「旧进程仍在跑」误显示成「新端口正在启动…」
  // （2026-09-26 实测）。故按进程是否活着分两条路：活着 → ready 仍表示运行端口的就绪。
  const port = Number.isFinite(c.dshPort) ? Math.round(c.dshPort) : DSH_PORT_DEFAULT
  if (port !== state.port) {
    log('[whale][dsh] 端口变更', { from: state.port, to: port, runningOn: state.runPort })
    // ⚠️ 必须在 state.port 被改写**之前**把外部进程信息搬进 extRun*：
    //    probe 里那份（probe.pid/name）描述的正是「旧配置端口」上的占用，改完 state.port
    //    它们就成了「上一次探测的残留」，不能直接丢 —— 旧端口上的外部 dsh 还在跑，
    //    界面要靠 extRun* 才能在重探完成前继续显示「外部 dsh · pid N（现监听旧端口）」。
    //    与 state.child 分支同理：进程没停，它占着旧端口这个事实就仍然成立。
    const ext = externalPid()
    if (ext) {
      state.extRunPort = state.port
      state.extRunPid = ext
      state.extRunName = probe.name || ''
    } else if (!state.child) {
      // 既没有本插件启的进程、也没有已确认的外部 dsh：旧端口上没人在跑，清掉留档
      state.extRunPort = 0
      state.extRunPid = 0
      state.extRunName = ''
    }
    // 有本插件启的进程时保留 extRun*（外部进程留档与它是否在跑无关，别顺手抹掉）
    state.port = port
    // ext* / probe 描述的都是「旧配置端口」上的外部占用，与新配置端口无关，一律清掉重探
    state.extPid = 0
    state.extName = ''
    probe.pid = 0
    probe.name = ''; probe.cmdline = ''; probe.cmdlineKnown = false; probe.webDsh = false
    probe.selfOwned = false
    // probe.port 记「这份结果属于哪个端口」：不清就会残留旧端口，按它比对的判定换端口后恒假
    probe.port = port
    if (!state.child) {
      // 没有本插件启动的进程：ready 归零，等下次 start 去探新端口
      state.ready = false
      state.readyAt = 0
      state.runPort = 0
    }
    // 有进程在跑则**保持 ready 与 readyAt 不动**：它们描述的是 runPort（旧端口）上的事实，
    // 旧进程没停就仍然成立；界面据 needsPortRestart 提示「需重启切到新端口」。
  }
}
// 每次操作前从配置同步（设置页/挂件菜单都可能改），避免漏掉某个调用点
function syncConfig() {
  try { configure(readConfig()) } catch (err) { logErr('[whale][dsh] 读取配置失败', err && err.message) }
}
// 「要安装的版本」：配置固定了就用它；'newest' 取列表里最大的；否则 latest（「更新」用这个）
function installVersion() {
  if (state.version === NEWEST_VERSION) return maxVersion(state.versions && state.versions.list) || 'latest'
  return state.version || 'latest'
}
// 已查到的版本列表里最新的那个（含 alpha / rc 等预发布）。
// 「最新」按**发布时间**判定，与 newerByTime 同口径 —— 不能用 semver：dsh 给旧分支补发补丁时，
// 版本号更低的反而更晚发布（0.1.5-rc.3 晚于 0.1.6-alpha.2），semver 最大值会选错。
// 有 times 时直接取发布时间最晚的那个；没有（旧缓存 / 上游无 time）退回 semver 最大值。
function maxVersion(list) {
  const arr = Array.isArray(list) ? list : []
  const t = state.versions && state.versions.times
  let best = ''
  for (const v of arr) { if (!best || newerByTime(v, best)) best = v }
  // times 存在但 arr 里一个都命中（异常数据）：退回纯 semver，至少给出一个结果
  if (best && t && !t[best]) {
    let s = ''
    for (const v of arr) { if (!s || isNewer(v, s)) s = v }
    return s || best
  }
  return best
}
// 目标版本：'newest' 看列表最大值，固定版本就用它自己，否则看 latest 标签。
// 与 installVersion 同一个口径 —— 两处必须一致：installVersion 决定「更新时装哪一版」，
// targetVersion 决定「版本说明算哪一段」，若前者认固定版本而后者不认，用户选了 0.1.7-rc.1，
// 说明却按 latest（0.1.7-rc.2）算，界面拿 cfg.dshVersion 算出的键与宿主对不上 → 永远「正在获取说明…」。
// ⚠️ 这里曾经写成 `return (state.versions && state.versions.latest) || ''`，把**固定版本整个丢掉**：
//    实装 0.1.7-alpha.2、下拉选 0.0.1-rc.1 时，界面按 0.0.1-rc.1 算键、宿主按 latest 算，
//    两边必然不同 —— 只有恰好选到 latest 那一版（0.1.7-rc.2）才碰巧对上，
//    所以现象是「只有 rc.2 能取到说明，其他版本全卡在正在获取说明…」（2026-09-28 用户实测）。
function targetVersion() {
  if (state.version === NEWEST_VERSION) return maxVersion(state.versions && state.versions.list)
  return state.version || ((state.versions && state.versions.latest) || '')
}
// 包名（@版本）
function pkgSpec(v) { return DSH_PKG + '@' + (v || installVersion()) }
function regArgs() { return state.registry ? ['--registry=' + state.registry] : [] }
// 子命令：默认带 --no-open（不自动弹浏览器，用「打开页面」打开）；
// --port 显式下发监听端口 —— 不写就跟着 dsh 自己的默认值走，改了设置也不生效
function webArgs() {
  return [DSH_TAIL, '--port', String(state.port)].concat(state.noOpen ? ['--no-open'] : [])
}
// 不带 token 的页面地址（见 pageUrl）
function webUrl() { return 'http://' + DSH_HOST + ':' + state.port }
// npm 提速参数：跳过审计与赞助请求
// 不能加 --prefer-offline：它会跳过缓存新鲜度校验，用旧的 packument 解析依赖树，
// 于是「刚发布的版本 / 它新带的子包」会被判成 ETARGET（选固定版本时最容易踩，缓存里的 tarball 本来就会命中）
function fastArgs() {
  return ['--no-audit', '--no-fund']
}
// 就绪判定：三条正面证据任一成立即可 —— ① 本机 HTTP 探活（服务能应答就已 listen，最直接，
// 也不排 probe 的 busy 闸门）；② 监听者属于本插件进程树（⚠️ 不能比 probe.port：probe 忙时
// 回放的是缓存值，端口换过就恒假，正是「一直显示启动中」的成因）；③ stdout 里的 token 地址。
function confirmReady() {
  // 进程已退出 / 正在结束：交给 exit 清理，别再置就绪（clearReady 已跑过，stopping 时置真会让界面从
  // 「正在结束…」跳回「运行中」）
  if (!state.child || state.stopping) return
  if (!state.ready) {
    state.ready = true
    state.readyAt = Date.now()
    const sec = state.startedAt ? ((state.readyAt - state.startedAt) / 1000).toFixed(1) + 's' : '未知'
    pushLog(state.port + ' 已就绪（启动用时 ' + sec + '）')
    broadcast() // 关键推送：挂件状态从「启动中…（端口未就绪）」变「运行中 · pid」
  }
  if (state.readyTimer) { clearInterval(state.readyTimer); state.readyTimer = null }
}
function watchReady() {
  if (state.readyTimer) clearInterval(state.readyTimer)
  const tick = () => {
    const child = state.child; if (child && !state.ready) broadcast() // 启动期每拍补推快照：推送丢一次挂件就永久停在「启动中…」（ready 后清表即停）
    if (!child) { clearInterval(state.readyTimer); state.readyTimer = null; return } // exit 已广播并停轮询
    // 303 / 401 / 404 都算「有人应答」；超时与拒绝由 alive 吞成 false。不读 probe 缓存判归属 —— 那正是
    // 要绕开的闸门；端口真被别家抢占时我们的 dsh 会 EADDRINUSE 退出，exit 里 clearReady 会清掉，不会误置就绪。
    dshWeb.alive(DSH_HOST, state.runPort || state.port, 800).then((ok) => { if (ok && state.child === child) confirmReady() }, () => {})
    probePort((pid) => { if (pid && (pid === state.pid || probe.selfOwned)) confirmReady() })
  }
  tick() // 旧实现首轮要等 1200ms，慢启动时白显示一段「启动中」
  state.readyTimer = setInterval(tick, 1200)
}
function clearReady() {
  state.ready = false
  state.readyAt = 0
  state.webUrl = ''
  state.tail = ''
  if (state.readyTimer) { clearInterval(state.readyTimer); state.readyTimer = null }
}
// dsh web 打印的带 token 地址：首次访问必须带 token，不带则页面能渲染但接口全 401
const LOCAL_TOKEN_URL_RE = /https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])[^\s"'`]*[?&]token=[A-Za-z0-9._~%-]+/i
const ANY_TOKEN_URL_RE = /https?:\/\/[^\s"'`]*[?&]token=[A-Za-z0-9._~%-]+/i
function captureWebUrl(text) {
  const s = String(text || '')
  const m = LOCAL_TOKEN_URL_RE.exec(s) || ANY_TOKEN_URL_RE.exec(s)
  if (!m) return
  const url = m[0].replace(/[)\]},.;'"]+$/, '')
  if (!url || url === state.webUrl) return
  state.webUrl = url
  pushLog('已捕获带 token 的页面地址')
  confirmReady() // 该行只在服务 listen 后才打，是最强的「已就绪」证据：端口探测失手时靠它兜住
  broadcast()
}
// 「打开页面」的地址：带 token 原文；没抓到时退回裸地址（首页能开、接口全失败）
function pageUrl() {
  try {
    if (/^https?:$/.test(new URL(state.webUrl).protocol)) return state.webUrl
  } catch (err) { pushLog('没捕获到带 token 的地址：打开裸地址，接口会全失败') }
  return webUrl()
}
function start(opts) {
  syncConfig()
  if (state.child) { state.error = ''; return snapshot() }
  // state.port 已被别的进程占着时不重复启动（外部 dsh 可先用「结束」处理）
  const ext = externalPid()
  if (ext) {
    state.error = '端口 ' + state.port + ' 已被另一个 dsh（pid ' + ext + '）占用：请先「结束」或「重启」它'
    pushLog(state.error)
    return snapshot()
  }
  const other = portOccupiedByOther()
  if (other) {
    state.error = '端口 ' + state.port + ' 被 ' + other + ' 占用（不是 dsh），已停止启动'
    pushLog(state.error)
    return snapshot()
  }
  const node = resolveNode(state.nodeDir)
  if (!node) {
    state.error = '未找到 Node.js：请在设置页「DeepSeek Harness」里指定 Node.js 目录'
    pushLog(state.error)
    return snapshot()
  }
  const act = activeDsh()
  if (!act) {
    // 全局和插件目录都没有：先装再启动（装到插件目录，不动全局）
    pushLog('还没有可用的 dsh，先安装：' + pkgSpec())
    installDsh(() => start(), 'install')
    return snapshot()
  }
  // 启动前自检：插件目录里若有幽灵依赖，这里就拦下并给出「怎么修」，不让它走到组装时才炸
  if (act.source === 'plugin') {
    const g = checkGhostDeps(act.pkgDir)
    if (!g.ok) {
      state.error = 'dsh 安装不完整' + g.why + '：点「更新」重新安装即可修复'
      pushLog(state.error)
      // 只读自检，不改磁盘：修不修由用户点「更新」决定（自动重装会在用户没预期时下载）
      return snapshot()
    }
  }
  const exe = node.node
  state.runVersion = act.version // 本次实际跑的版本（用于判断「更新后是否要重启」）
  // node <dsh 包目录>/lib/bin.js web [--no-open]（全局安装优先，其次插件目录）
  const args = [act.entry].concat(webArgs())
  state.error = ''
  state.exitCode = null
  crashGuard.onStart(!!(opts && opts.fromCrash))
  // 以管理员身份启动（仅 Windows）：判定口径见 startMode。
  // 「开关刚打开、实例还在跑」时这里不会自动重启 —— 与其它启动参数一样，改完要用户点「重启」才生效。
  const mode = startMode({ win: WIN, admin: isAdmin(), want: state.elevated })
  if (mode === 'runas') {
    if (state.elevating) {
      pushLog('正在等待上一次 UAC 授权结果，请稍候')
      return snapshot()
    }
    state.elevating = true
    state.runElevated = true
    setCmd('runas: ' + exe + ' ' + args.join(' '))
    pushLog('以管理员身份启动：正在请求管理员权限（会弹 UAC，点「否」则回落普通权限启动）')
    startElevated(exe, args, (res) => {
      state.elevating = false
      if (elevateOutcome(res) === 'elevated') {
        // 提权启动的落地是在异步回调里，上层早已返回，必须自己推一次快照
        const child = makeElevatedChild(res.pid, res.logFile)
        adoptChild(child, node, res.pid)
        monitorElevated(child)
        broadcast()
        return
      }
      // 提权被取消 / 失败：**回落普通启动**，保证不会停在半启动状态，也不会重复起进程
      state.runElevated = false
      pushLog((res.canceled ? 'UAC 提权已取消' : '提权启动未成功（' + (res.why || '未知原因') + '）')
        + '：改用普通权限启动（dsh 不会拿到管理员权限）')
      startPlain(exe, args, node)
    })
    return snapshot()
  }
  state.runElevated = false
  return startPlain(exe, args, node)
}

// 普通权限启动（原有路径）
function startPlain(exe, args, node) {
  setCmd(exe + ' ' + args.join(' '))
  let child = null
  try { child = spawnCmd(exe, args, node) } catch (err) {
    state.error = '启动失败：' + errMsg(err)
    pushLog(state.error)
    return snapshot()
  }
  return adoptChild(child, node, child.pid || 0)
}

// 接管一个「本次启动起来的进程」：普通 spawn 的与提权实例的替身都走这里，
// 保证 running / pid / ready / 退出清理只有一份口径。
function adoptChild(child, node, pid) {
  state.child = child
  state.pid = pid || 0
  state.startedAt = Date.now()
  state.stopping = false
  // 记下本次真正监听的端口：之后用户改配置端口时，靠它才能说清「在跑的仍是哪个端口」
  state.runPort = state.port
  clearReady()
  watchReady()
  bindOutput(child)
  child.on('error', (err) => {
    state.error = '启动失败：' + errMsg(err)
    pushLog(state.error)
    logErr('[whale][dsh] 启动失败', err && err.message)
    if (state.child === child) { state.child = null; state.pid = 0; state.runVersion = ''; state.runPort = 0 }
    broadcast()
  })
  child.on('exit', (code, signal) => {
    const wasStopping = state.stopping // 退出瞬间的意图：下面会清 stopping，判定要用退出前的值
    const ranMs = Date.now() - (state.startedAt || Date.now())
    pushLog('dsh 已退出（code=' + code + (signal ? '，signal=' + signal : '') + '）')
    clearReady()
    // 端口被别的 dsh 占着时给个明确的处置提示（本插件只能结束自己启动的进程）
    if (code !== 0 && /EADDRINUSE|address already in use|端口|占用/i.test(state.log.slice(-6).join('\n'))) {
      state.error = '端口 ' + state.port + ' 已被占用：dsh 可能已在别处运行，请先结束它再启动'
      pushLog(state.error)
    }
    if (state.child === child) {
      state.child = null
      state.pid = 0
      state.stopping = false
      state.runVersion = ''
      state.runPort = 0
      // 提权实例的日志是临时文件，进程没了就删（普通启动的 logFile 不存在，rmSync 静默失败）
      if (child.logFile) { try { fs.rmSync(child.logFile, { force: true }) } catch (err) {} }
      if (child.__stopMonitor) child.__stopMonitor()
    }
    state.exitCode = code
    state.exitAt = Date.now()
    crashGuard.onExit({ code, wasStopping, ranMs, logTail: state.log.slice(-6).join('\n') })
    // 关键推送：taskkill 完成后进程真正退出在这里发生，不广播挂件会一直显示「正在结束…」。
    // Windows 下 shell 包了一层 cmd，probe 缓存的监听 pid 与 state.pid 不同，
    // 先重新探测再推，避免把刚结束的进程短暂误报成「外部 dsh」（端口此刻若被真·外部 dsh
    // 接住，探测结果也会如实显示它）
    probePort(() => broadcast())
  })
  log('[whale][dsh] 已启动', { pid: state.pid, node: node.dir, elevated: state.runElevated })
  return snapshot()
}

function stop(done) {
  syncConfig()
  const child = state.child
  if (!child) {
    // 正在等 UAC 结果：此时「结束」没有可结束的对象，而授权一旦通过就会起进程 ——
    // 让用户等结果再操作，避免出现「点了结束却又起来一个」的错位
    if (state.elevating) {
      state.error = ''
      pushLog('正在等待管理员权限授权（UAC），等弹窗出结果后再操作')
      if (done) done(snapshot())
      return snapshot()
    }
    // 没有本插件启动的进程：看 state.port 上是不是别人（别的终端）跑的 dsh
    const other = portOccupiedByOther()
    if (other) {
      state.error = '端口 ' + state.port + ' 被 ' + other + ' 占用（不是 dsh），已中止结束操作'
      pushLog(state.error)
      if (done) done(snapshot())
      return snapshot()
    }
    const ext = externalPid()
    if (ext) {
      state.error = ''
      stopExternal(ext, done)
      return snapshot()
    }
    // 改过端口后的外部 dsh：它停在旧端口（extRun*）上，externalPid() 按新配置端口探不到。
    // 留档还在就说明进程没被结束，用户点「结束」应当结束它 —— 否则这个进程既结束不掉、
    // 状态卡又显示它在跑。
    if (state.extRunPid > 0) {
      state.error = ''
      stopExternal(state.extRunPid, done, state.extRunPort)
      return snapshot()
    }
    state.error = ''
    pushLog('dsh 未在运行')
    if (done) done(snapshot())
    return snapshot()
  }
  const pid = state.pid
  // 提权实例只能由提权进程结束（普通权限的 taskkill 会被「拒绝访问」挡下），会再弹一次 UAC
  const needElevatedKill = WIN && state.runElevated && !isAdmin()
  setCmd(needElevatedKill
    ? 'runas: taskkill /pid ' + pid + ' /T /F'
    : (WIN ? 'taskkill /pid ' + pid + ' /T /F' : 'kill -TERM -' + pid + '（进程组）'))
  state.stopping = true
  crashGuard.cancel() // 用户主动结束：取消在飞的崩溃重启
  clearReady()
  const onKillErr = (err) => {
    if (!err) return
    pushLog('结束命令返回错误：' + ((err && err.code !== undefined) ? err.code : errMsg(err)))
    // 进程可能已经自己退了 —— 那种情况 exit 事件会清状态并广播；确实没退掉才解除 stopping 报错，
    // 否则界面会永远停在「正在结束…」
    if (state.child === child) {
      state.stopping = false
      state.error = '结束失败：' + errMsg(err) + '（可重试，或以管理员身份运行 uTools）'
      broadcast()
    }
  }
  try {
    if (needElevatedKill) {
      pushLog('结束管理员实例需要管理员权限：会再弹一次 UAC')
      killElevated(pid, (err) => onKillErr(err)) // 成功后由 monitorElevated 发现进程已死，走正常 exit 清理
    } else if (WIN) execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, (err) => onKillErr(err))
    else {
      // 进程组整体结束（spawnCmd 用了 detached: true）
      try { process.kill(-pid, 'SIGTERM') } catch (err) { child.kill('SIGTERM') }
    }
  } catch (err) {
    logErr('[whale][dsh] 结束失败', err && err.message)
    state.stopping = false
    state.error = '结束失败：' + errMsg(err)
    broadcast()
  }
  if (done) done(snapshot())
  return snapshot()
}

// ── 旧实例「退出后再补启 / 再安装」的等待 ────────────────────────────────
// 为什么需要：结束提权实例本身要走 runas（UAC 弹窗），慢的时候旧进程还在跑；此刻 start()
// 会因 state.child 非空而静默 no-op，旧实例随后才退出 → 界面停在「未运行」且没有任何提示。
// 这里轮询等到「自己启动的 child 真的清空」再补一次动作；只补一次（定时器触发前先清掉）。
// 新一次重启/更新会取消上一次等待，保证不会同时有两个等待各起一个实例。
// tickMs / graceMs 可注入，单测用短间隔跑，不依赖真实 UAC 与真实时钟。
let restartWatch = null
function watchChildGone(o) {
  if (restartWatch) { restartWatch.cancel(); restartWatch = null }
  const tick = o.tickMs || 500
  const grace = o.graceMs || 30000
  let elapsed = 0
  let finished = false
  function stop() {
    if (finished) return
    finished = true
    clearInterval(timer)
    restartWatch = null
  }
  const timer = setInterval(() => {
    if (finished) return
    elapsed += tick
    // 结束提权实例失败（含 UAC 点「否」的 1223）会先把原因写进 state.error：
    // 旧实例这时不会退出，别干等到 grace 超时，立刻把真实原因交回调用方。
    // 只认「结束失败：」前缀：exit 事件也会写其它错误（如端口被占用），
    // 那种错误下进程确实退了，应该继续走 onGone 补启，而不是中止。
    if (typeof state.error === 'string' && state.error.indexOf('结束失败') === 0) {
      stop()
      if (o.onAbort) o.onAbort(state.error)
      return
    }
    if (!state.child) { stop(); o.onGone(); return }
    if (elapsed >= grace) { stop(); o.onTimeout(); }
  }, tick)
  restartWatch = { cancel: stop }
  return restartWatch
}

// 重启：先结束（自己的或外部终端启的），等端口真正释放后再用当前配置启动
function restart(done) {
  syncConfig()
  const ext = externalPid()
  // ⚠️ 「要先结束」的判据必须含留档：改过端口后 externalPid() 按新端口探不到那份外部 dsh，
  //    只看它就会直接 start()，结果旧端口上的实例没被结束、两个 dsh 并存
  //    （用户已确认期望：改端口后点重启＝结束旧端口的进程，再在新端口启动）。
  if (!state.child && !ext && !state.extRunPid) { const s = start(); if (done) done(s); return }
  stop(() => {
    if (state.error) { broadcast(); if (done) done(snapshot()); return }
    // 结束的是旧端口上的进程时，probePort 探新配置端口必然「一开始就空」，等不出旧进程退出。
    // 但 taskkill 已由 stop() 同步发起，这里仍按 pid 确认旧进程真的没了再启动，避免抢端口。
    const waitPid = !state.child && !externalPid() ? state.extRunPid : 0
    let tries = 0
    const timer = setInterval(() => {
      tries++
      const check = waitPid
        ? (cb) => cb(pidAliveState(waitPid) === 'dead' ? 0 : waitPid)
        : probePort
      check((pid) => {
        if (!pid || tries > 20) {
          clearInterval(timer)
          // 端口已释放、但自己的提权实例还没被 monitorElevated 判死（它 1.5s 才查一次，
          // 慢 UAC 下 taskkill 也可能还没真正执行）：直接 start() 会因 state.child 非空静默
          // no-op → 用户看到「已结束但没重启」。改为等 child 真正清空后再补启一次。
          if (!state.child) {
            const s = start()
            broadcast() // 重启的启动发生在数秒后，原来的请求回调早已结束，必须主动推
            if (done) done(s)
            return
          }
          pushLog('旧 dsh 仍在退出中：退出后会自动启动')
          watchChildGone({
            onGone: () => {
              const s = start()
              broadcast()
              if (done) done(s)
            },
            // stop() 已把真实原因（UAC 取消 / 结束失败）写进 state.error，这里只补一次推送
            onAbort: () => { broadcast(); if (done) done(snapshot()) },
            onTimeout: () => {
              state.error = '重启中止：旧 dsh 仍未退出（可能在等 UAC 或已取消）。请再点一次「重启」'
              pushLog(state.error)
              broadcast()
              if (done) done(snapshot())
            },
          })
        }
      })
    }, 350)
  })
}

// ⚠️ 本函数 / installDsh / start 的 pushLog 文案被设置页进度阶段判定当判据读（DSH_CORE_PHASE_RULES 按关键词匹配），改措辞要同步改两侧。
function update() {
  syncConfig()
  if (state.busy) { state.error = '正在' + (state.busy === 'versions' ? '查询版本' : state.busy === 'install' ? '安装' : '更新') + '中，请稍候'; return snapshot() }
  const node = resolveNode(state.nodeDir)
  if (!node) {
    state.error = '未找到 Node.js：请在设置页「DeepSeek Harness」里指定 Node.js 目录'
    pushLog(state.error)
    return snapshot()
  }
  if (!node.npm) {
    state.error = 'Node.js 目录里没有 npm（' + node.dir + '），请重新指定目录'
    pushLog(state.error)
    return snapshot()
  }
  state.error = ''
  // 已经是所选版本就别白跑一次 npm（固定版本可以直接判断；「更新前重新下载」时除外）。
  // 'newest' 不是真实版本号、不能直接比，要先解析成列表最大值；列表还没查过就解析不出，
  // 此时不拦（宁可白跑一次 npm，也不要误判成「已是最新」而什么都不装）。
  const cur = activeDsh()
  const want = state.version === NEWEST_VERSION ? maxVersion(state.versions && state.versions.list) : state.version
  if (state.version && want && cur && cur.version === want && !state.reinstall) {
    pushLog('已是最新：当前用 ' + cur.version + '，与所选版本一致，无需更新')
    return snapshot()
  }
  // 更新＝结束当前 dsh（含别的终端里启动的）→ 重新安装指定版本 → 原本在跑就用新版拉起来
  const wasRunning = !!state.child || !!externalPid()
  const doInstall = () => installDsh(() => {
    if (!wasRunning) return
    pushLog('正在用 ' + (installedVersion() || '新版') + ' 重新启动 dsh')
    start()
  }, 'update')
  if (!wasRunning) { doInstall(); return snapshot() }
  state.busy = 'update'
  pushLog('更新：先结束正在运行的 dsh（否则文件被占用，装不上）')
  stop(() => {
    if (state.error) {
      state.busy = ''
      pushLog('更新中止：' + state.error)
      broadcast()
      return
    }
    // 等端口真正释放（刚 taskkill 完可能还没退干净，文件也还被占用）。
    // ⚠️ 到点不能无条件 doInstall()：慢 UAC 下旧提权实例还在跑，npm install 会与它抢
    //    node_modules（文件被占用导致装坏）。等 child 真退出再装；等不到就明确中止。
    let tries = 0
    const timer = setInterval(() => {
      tries++
      probePort((pid) => {
        if (!pid) { clearInterval(timer); doInstall(); return }
        if (tries <= 20) return
        clearInterval(timer)
        if (!state.child) {
          // 端口仍被外部 dsh 占着：同样不能装
          state.busy = ''
          state.error = '更新中止：端口 ' + state.port + ' 仍被另一个 dsh 占用，请先结束它再更新'
          pushLog(state.error)
          broadcast()
          return
        }
        pushLog('旧 dsh 仍在退出中：退出后再开始安装')
        watchChildGone({
          onGone: () => probePort((still) => {
            // child 退了、端口却被别的 dsh 抢走：仍然不能装
            if (still) {
              state.busy = ''
              state.error = '更新中止：旧 dsh 已退出，但端口 ' + state.port + ' 被另一个进程占用，请先结束它再更新'
              pushLog(state.error)
              broadcast()
              return
            }
            doInstall()
          }),
          // stop() 的失败原因已在 state.error 里（UAC 取消 / 结束失败），这里只清 busy 并推送
          onAbort: (msg) => {
            state.busy = ''
            pushLog('更新中止：' + msg)
            broadcast()
          },
          onTimeout: () => {
            state.busy = ''
            state.error = '更新中止：旧 dsh 仍未退出（可能在等 UAC 或已取消）。请再点一次「更新」'
            pushLog(state.error)
            broadcast()
          },
        })
      })
    }, 350)
  })
  return snapshot()
}

// 把 dsh 装到插件自己的目录（npm install --prefix <userData>/dsh）
// done：装成功后回调；busyKind：界面文案（'install' 首次安装 / 'update' 更新）
function installDsh(done, busyKind) {
  syncConfig()
  const node = resolveNode(state.nodeDir)
  if (!node) {
    state.busy = ''
    state.error = '未找到 Node.js：请在设置页「DeepSeek Harness」里指定 Node.js 目录'
    pushLog(state.error)
    broadcast() // 多为「启动 → 自动安装」链路里走到这，原始请求回复的是「安装中」，这里要再推
    return snapshot()
  }
  if (!node.npm) {
    state.busy = ''
    state.error = 'Node.js 目录里没有 npm（' + node.dir + '），请重新指定目录'
    pushLog(state.error)
    broadcast()
    return snapshot()
  }
  // 已有全局安装就更新它（省一份重复下载），否则装到插件目录
  const g = globalDsh()
  const target = g ? 'global' : 'plugin'
  const before = g ? g.version : installedVersion()
  if (target === 'plugin' && state.reinstall) removeInstalled()
  const spec = pkgSpec()
  const args = target === 'global'
    ? ['install', '-g'].concat(fastArgs(), regArgs(), [spec])
    : ['install', '--prefix', dshPrefix()].concat(fastArgs(), regArgs(), [spec])
  state.busy = busyKind || 'install'
  setCmd(node.npm + ' ' + args.join(' '))
  pushLog((state.busy === 'update' ? '开始更新：' : '开始安装：') + spec + '（' + (target === 'global' ? '全局安装' : '插件目录') + '）')
  let triedElevate = false
  // 失败时要恢复的持久状态：装到插件目录时快照我们自己那份 prefix 的清单
  const targetPkgDir = target === 'global' ? g.pkgDir : dshPkgDir()
  const manifestSnaps = target === 'plugin' ? snapshotManifests(dshPrefix()) : []
  // ⚠️ 成败判据 = 回读磁盘（verifyInstalledPkg），不是退出码。
  //    「退出码 0 但盘上是别的包 / 读不到 package.json」这套失败形式，靠退出码看不出来（见函数头注释）。
  const afterVersion = () => (target === 'global' ? ((globalDsh() || {}).version || '') : installedVersion())
  const verify = () => verifyInstalledPkg(targetPkgDir, DSH_PKG)
  const succeed = (after) => {
    state.busy = ''
    state.globalWritable = null // 装过之后重新判定可写性
    if (before && after !== before) pushLog('安装完成：' + before + ' → ' + after)
    else pushLog('安装完成：' + after)
    // done 通常是「用新版启动 dsh」：先跑回调再广播，推出去的快照就是「启动中/已运行」
    if (done) done()
    broadcast()
  }
  // 退出码 0 之后仍要回读校验；校验不过就按失败处理（并回滚），不报「安装完成」
  const succeedIfVerified = (code, after) => {
    const v = verify()
    if (v.ok) { succeed(after || v.version); return true }
    // 回读发现不完整：先恢复清单再报错，避免留下幽灵依赖让下次启动组装失败
    const restored = restoreManifests(manifestSnaps)
    if (restored.length) pushLog('已回滚清单到安装前：' + restored.join('、'))
    failInstall(code || 0, v.why)
    return false
  }
  // 全局安装目录常只对管理员可写：先探测，不可写就直接提权，免得白跑一遍再抛 EPERM
  const globalBase = target === 'global' ? path.dirname(path.dirname(g.pkgDir)) : ''
  if (target === 'global' && !canWriteDir(globalBase)) {
    triedElevate = true
    pushLog('全局安装目录 ' + globalBase + ' 普通用户不可写（需要管理员权限），改用管理员权限安装：'
      + (WIN ? '请在 UAC 弹窗点「是」' : '请在系统弹窗 / 终端里授权'))
    elevateInstall(node.npm, args, (elevErr, info) => {
      const v2 = afterVersion()
      // 提权分支同样不能只看「没报错 + 读得到版本」：必须回读校验（可能是别的包）
      if (!elevErr && v2) succeedIfVerified(0, v2)
      else failInstall(info && info.code, elevateWhy(info))
    })
    return snapshot()
  }
  let child = null
  try { child = spawnCmd(node.npm, args, node) } catch (err) {
    state.busy = ''
    state.error = '安装失败：' + errMsg(err)
    pushLog(state.error)
    broadcast()
    return snapshot()
  }
  bindOutput(child)
  const fail = failInstall
  const finish = (code) => {
    const after = afterVersion()
    // ⚠️ 退出码 0 不再是「成功」的充分条件：还要回读磁盘确认装的是对的包、且读得到版本
    if (code === 0 && after) { succeedIfVerified(code, after); return }
    // npm 的 EPERM/EACCES：多半是「目录只对管理员可写」或「文件正被占用」
    const denied = /EPERM|EACCES|operation not permitted|拒绝访问/i.test(state.log.slice(-30).join('\n'))
    if (target === 'global' && denied && !triedElevate) {
      triedElevate = true
      state.busy = busyKind || 'install'
      pushLog('全局安装目录 ' + globalBase + ' 普通用户不可写，改用管理员权限重试：'
        + (WIN ? '请在 UAC 弹窗点「是」' : '请在系统弹窗 / 终端里授权'))
      elevateInstall(node.npm, args, (elevErr, info) => {
        const v2 = afterVersion()
        if (!elevErr && v2) succeedIfVerified(0, v2)
        else fail(info && info.code ? info.code : code, elevateWhy(info))
      })
      return
    }
    // 非 0 退出：回滚清单，避免「清单里写着、磁盘上没有」的幽灵依赖害下次启动组装失败
    const restored = restoreManifests(manifestSnaps)
    if (restored.length) pushLog('已回滚清单到安装前：' + restored.join('、'))
    if (denied && target === 'global') {
      fail(code, '：全局安装目录需要管理员权限。'
        + (WIN ? '可在 UAC 弹窗点「是」重试、以管理员身份运行 uTools，' : '可用 sudo 运行 uTools / 授权提权弹窗重试，')
        + '或先卸载全局 dsh（npm uninstall -g ' + DSH_PKG + '）并删掉它，让插件装到插件数据目录')
      return
    }
    if (denied) fail(code, '：目标文件被占用或权限不足（可先「结束」dsh 再重试）')
    else fail(code, '')
  }
  function failInstall(code, why) {
    state.busy = ''
    state.error = '安装失败' + (code ? '（退出码 ' + code + '）' : '') + (why || '') + '：详见设置页日志'
    pushLog(state.error)
    broadcast()
  }
  child.on('error', (err) => {
    state.busy = ''
    // spawn 失败同样是「装了一半」：一并回滚清单，别留幽灵依赖
    const restored = restoreManifests(manifestSnaps)
    if (restored.length) pushLog('已回滚清单到安装前：' + restored.join('、'))
    state.error = '安装失败：' + errMsg(err)
    pushLog(state.error)
    broadcast()
  })
  child.on('exit', (code) => finish(code))
  return snapshot()
}

// ──────────────────────────────────────────────
// 插件市场要用的 npm 原语（装 / 卸单个第三方插件、列出装了哪些）
//
// ⚠️ 为什么不做成「一次装多个」：npm install a b c 里任何一个解析失败都会整批回滚，
//    而插件市场是逐个点的动作，逐条装才好把失败精确归到某个包上。
// ──────────────────────────────────────────────
// 包名白名单：只可能是 npm 包名，绝不允许 `-` 开头（否则会被当 npm 参数）、
// 也不允许带路径分隔符/空格/引号。目录是我们信任的来源，但它终究是远端数据 ——
// 这里挡住的是「被篡改的目录把 `--prefix` 之类的开关当包名塞进来」。
const PKG_NAME_RE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i
function validPkgName(name) {
  const n = String(name == null ? '' : name).trim()
  if (!n || n.length > 214) return ''
  return PKG_NAME_RE.test(n) ? n : ''
}
// ⚠️ install spec 白名单 —— 比包名宽，但**绝不是「放行任意字符串」**。
//    市场目录里实测有 48.6% 的条目 install spec 不是裸包名（github: / 远端 tgz），
//    只认包名等于把这近一半目录判死；但目录终究是远端数据，进命令行的关口必须收窄。
//    三种形态：npm 包名 / `github:owner/repo` / 远端 https 地址。
//    仍然禁止：`-` 开头（会被当开关）、空白与换行（拆成多个参数）、
//    引号与 shell 元字符（&& | ; ` $ ( ) < > 等）、反斜杠。
//    ⚠️ 不禁止 URL 里的 `?` 与 `=`（合法的 tgz 查询串），但用白名单字符集把它们限制在 URL 参数位置。
//    ⚠️ 裸包名分支必须**带可选 `@版本`**（2026-09-25 修，真实 bug）：精确安装走的就是
//       `dshmarket@1.65.1` 这种形式，而早先的写法的字符集里没有 `@`，一律判成非法 →
//       installPluginPkg 静默返回 code -1（连日志都不打），界面只显示
//       「安装失败（退出码 -1）：详见「日志」卡」而日志卡空白。
//       版本段与 github 分支同款字符集（允许 `-` / `+` 的预发布与构建元数据），
//       并允许尾部 `#` 片段（npm 别名与 registry 片段语法）。
const PKG_SPEC_RE = /^(github:[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*(#[a-z0-9._/-]+)?|https?:\/\/[a-z0-9.-]+(:\d+)?\/[a-z0-9._~/-]*(\.tgz|\.tar\.gz)?(\?[a-z0-9._~%&=+-]*)?|(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(@[a-z0-9][a-z0-9._+-]*(#[a-z0-9._/-]+)?)?)$/i
function validPkgSpec(spec) {
  const s = String(spec == null ? '' : spec).trim()
  if (!s || s.length > 214) return ''
  return PKG_SPEC_RE.test(s) ? s : ''
}
// profile 与包名一样会进命令行，用同一条白名单（profile 名不允许 @ 与 /）
const PROFILE_RE = /^[a-z0-9][a-z0-9._-]*$/i
function validProfile(p) {
  const n = String(p == null ? '' : p).trim()
  return PROFILE_RE.test(n) ? n : ''
}
// profile 里的 package.json：npm 装进 profile 的结果就落在这里
// ⚠️ $DSH_HOME 的定位口径必须与 dsh-backup / diagnostics / dsh-dump 一致
// （env 优先 + 回退 ~/.dsh，且都要求目录实际存在）—— 不一致会出现
// 「快照备的是这个目录、npm 装的是那个目录」这种静默错位
function profileDir(profile) {
  const home = homeDir({ env: 'DSH_HOME', fallback: '.dsh' })
  const pf = validProfile(profile)
  if (!home || !pf) return ''
  return path.join(home, 'profiles', pf)
}
function profilePkgFile(profile) {
  const dir = profileDir(profile)
  return dir ? path.join(dir, 'package.json') : ''
}
// ──────────────────────────────────────────────
// dsh 的 profile 写锁（孤儿锁检测与清理）
// ──────────────────────────────────────────────
//
// ⚠️ 为什么需要这段（2026-09-24 实测，排查了一整轮才定位）：dsh 每次改 profile
//    （装/卸/更新插件、改 patch、market 的多数操作）都要先拿一把写锁
//    `<profile>/package.json.lock`，实现见 dsh-atomic-write 的 withFileLock。
//    那把锁**把持有者的 pid 写进文件，却从不读它**，也没有任何过期/存活检查 ——
//    上游注释明确写着「contender never removes an existing lock; orphan recovery is
//    an operator action」（0.1.7-alpha.2 与 0.1.7-rc.1 逐字相同，26 个版本都没变）。
//    于是进程被强杀 / 取消更新时 finally 里的释放不执行，锁就永久残留。
//
//    后果不是「慢」，是**整个 profile 死锁**：之后每条 dsh 命令都在 withFileLock 里
//    空转到 deadline 才抛 timeout，用户看到的是「卸载失败（退出码 1）」「更新失败」
//    「market 卡片一张都不渲染」，而真实报错只有那句 timed out waiting for the writer lock。
//    （本机实锤：锁里 pid=22536 早已不存在，锁从 15:57 一直挂到人工删除为止。）
//
// ⚠️ 定位口径必须与本模块其它 profile 相关函数一致（都走 profileDir → homeDir），
//    否则会出现「检测的是这个目录、dsh 锁的是那个目录」这种静默错位。
function profileLockFile(profile) {
  const dir = profileDir(profile)
  return dir ? path.join(dir, 'package.json.lock') : ''
}
// 判断 pid 指向的进程是否还活着。
// ⚠️ 用 `kill(pid, 0)`（信号 0 = 只做存在性/权限检查，不真发信号）而不是 tasklist/netstat：
//    这是唯一的**同步**判据，不起子进程、不占端口探测，能直接用在只读检测里。
//    返回三态而非布尔 —— 「进程在」与「查不了」必须分开：ESRCH 才是「确实不存在」，
//    EPERM 表示进程存在但不归我们管，其它错误（参数非法等）属未知。只有确证不存在才允许清理，
//    含糊时一律按「不清理」处理（宁可让用户看到提示，也不能误删活动锁）。
function pidAliveState(pid) {
  const n = Number(pid)
  if (!isFinite(n) || n <= 0 || Math.floor(n) !== n) return 'unknown'
  try {
    process.kill(n, 0)
    return 'alive'
  } catch (err) {
    const code = err && err.code
    if (code === 'ESRCH') return 'dead'
    if (code === 'EPERM') return 'alive'
    return 'unknown'
  }
}
// 只读检测某个 profile 的写锁是否已成孤儿。**不修改任何东西**，供界面先提示、用户再决定。
//
// 判据三重全部满足才算孤儿，任一条不满足都返回 stale:false：
//   ① 锁文件存在   ② 内容是纯数字 pid   ③ 该 pid 确证不存在（ESRCH）
// 第②条是保守收口：内容读不懂（空文件、被写坏、不是我们认识的格式）时**不猜**，
// 因为「猜错」的代价是删掉一把可能有效的锁。
//
// 返回 { ok, stale, pid, lockPath, profile, reason }，reason 说明为何判 stale:false
// （absent / bad-content / alive / unknown），界面据此给不同文案：
// 「锁被其它进程持有」与「锁内容读不懂」对用户是两回事。
function dshLockStale(profile) {
  const pf = validProfile(profile)
  if (!pf) return { ok: false, stale: false, reason: 'bad-profile', error: 'profile 名不合法：' + profile }
  const lockPath = profileLockFile(pf)
  if (!lockPath) {
    return { ok: false, stale: false, reason: 'no-profile-dir', lockPath: '', profile: pf, error: '找不到 profile 目录（DSH_HOME 未配置或目录不存在）' }
  }
  let raw = ''
  try {
    raw = fs.readFileSync(lockPath, 'utf8')
  } catch (err) {
    // 预期分支：文件不存在 = 没有锁，这是最常见的正常态（不需要 logErr 留痕）
    if (err && err.code === 'ENOENT') return { ok: true, stale: false, reason: 'absent', lockPath: lockPath, profile: pf, pid: 0 }
    // 真故障：文件在但读不了（权限等），必须留痕
    logErr('[whale][dsh] 读 profile 写锁失败', lockPath, err && err.message)
    return { ok: false, stale: false, reason: 'read-error', lockPath: lockPath, profile: pf, error: (err && err.message) || String(err) }
  }
  // 上游写的是 `<pid>\n`，宽容掉首尾空白后再要求整串是数字
  const txt = String(raw == null ? '' : raw).trim()
  if (!/^\d+$/.test(txt)) {
    return { ok: true, stale: false, reason: 'bad-content', lockPath: lockPath, profile: pf, pid: 0 }
  }
  const pid = Number(txt)
  const state = pidAliveState(pid)
  if (state === 'dead') {
    let age = 0
    try { age = Math.max(0, Date.now() - fs.statSync(lockPath).mtimeMs) } catch (err) { age = 0 }
    return { ok: true, stale: true, reason: 'orphan', lockPath: lockPath, profile: pf, pid: pid, age: age }
  }
  // alive（锁被真进程持有）/ unknown（查不出存活）都算「不是孤儿」，交给界面区分文案
  return { ok: true, stale: false, reason: state, lockPath: lockPath, profile: pf, pid: pid }
}
// 清理孤儿锁：**用户确认后**由界面调用的显式动作，不做任何后台静默清理。
//
// ⚠️ 这里必须**重新做一遍三重判据**，不能信任调用方传来的检测结果：
//    从「检测」到「用户点确认」之间可能隔了几十秒，期间真进程完全可能重新拿到锁。
//    直接按上次结论删 = 删掉一把活动锁，会把别人正在写的 profile 破坏掉。
function dshLockClear(profile) {
  const st = dshLockStale(profile)
  // 只有确证是孤儿才删；absent 也报 ok（等价于「已经是干净的了」，用户目标已达成）
  if (st.ok && st.stale) {
    try {
      fs.rmSync(st.lockPath, { force: true })
      log('[whale][dsh] 已清理孤儿的 profile 写锁', st.lockPath, 'pid=' + st.pid)
      return { ok: true, cleared: true, lockPath: st.lockPath, profile: st.profile, pid: st.pid, age: st.age }
    } catch (err) {
      logErr('[whale][dsh] 清理 profile 写锁失败', st.lockPath, err && err.message)
      return { ok: false, cleared: false, lockPath: st.lockPath, profile: st.profile, pid: st.pid, error: (err && err.message) || String(err) }
    }
  }
  if (st.reason === 'absent') {
    return { ok: true, cleared: false, already: true, lockPath: st.lockPath, profile: st.profile, reason: 'absent' }
  }
  return {
    ok: false,
    cleared: false,
    lockPath: st.lockPath,
    profile: st.profile,
    pid: st.pid,
    reason: st.reason,
    error: st.error || '锁当前不属于孤儿状态（原因：' + st.reason + '），未做删除',
  }
}
// ⚠️ npm 装第三方包**不建快照也安全**：它只动 profile/package.json，
//    而 dsh-backup 的 PROFILE_FILES 白名单里正好有这个文件（见 lib/dsh-backup.js）。
// 已装映射：直接读 profile/package.json 的 dependencies。
// 读不到（文件不存在 = 还没装过任何插件）返回空表，这是正常空态不是错误。
function installedDeps(profile) {
  const file = profilePkgFile(profile)
  if (!file) return {}
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'))
    const d = j && j.dependencies && typeof j.dependencies === 'object' ? j.dependencies : {}
    const out = {}
    for (const k of Object.keys(d)) out[String(k)] = String(d[k] == null ? '' : d[k])
    return out
  } catch (err) { return {} }
}
// 实装版本表：node_modules/<name>/package.json 的 version（**不是** package.json 里的声明范围）。
//
// ⚠️ 为什么要单独读：profile/package.json 的 dependencies 存的是**声明范围**（`^0.5.11`），
//    拿它比「有没有新版」只能答「目录版本是否超出范围」——`^0.5.11` 装到 0.5.13 时
//    目录出 0.5.13 明明该提示，却因为「范围允许」被判成已最新。要比就得比实装版本。
//
// ⚠️ 为什么可以直接拼路径（不处理软链、不用 pnpm 的 .pnpm 目录）：本机实测 dsh 底层虽是 pnpm，
//    但 `node_modules/.modules.yaml` 里 `nodeLinker: hoisted`，包被**硬链接成实体目录**平铺在
//    顶层 `node_modules/<name>/`（`.pnpm` 下只有一个 lock.yaml，没有包目录）。所以
//    `<dir>/node_modules/<name>/package.json` 直读即可 —— 作用域包照写 `@scope/name`。
//    若将来 dsh 改用默认的 isolated 模式（顶层是软链），这里仍能读通：软链解引用后照样是实体文件。
//
// 返回 { [目录名]: version }。读不到的包**不编造**：调用方拿不到就退回范围判定。
function installedVersions(profile) {
  const dir = profileDir(profile)
  if (!dir) return {}
  const root = path.join(dir, 'node_modules')
  const out = {}
  const readOne = (name) => {
    const n = String(name == null ? '' : name).trim()
    // 目录名同样进路径，用包名白名单挡掉 `../` 这类穿越（目录名来自我们自己的代码，但仍收口）
    if (!n || !validPkgName(n)) return
    if (out[n] !== undefined) return
    try {
      const j = JSON.parse(fs.readFileSync(path.join(root, n, 'package.json'), 'utf8'))
      const v = j && j.version != null ? String(j.version).trim() : ''
      if (v) out[n] = v
    } catch (err) { /* 预期分支：包没装 / 没读权限，跳过即可 */ }
  }
  // 以 dependencies 的键为准（装了才有键），比遍历整个 node_modules 稳：
  // node_modules 里还有几百个传递依赖，全读一遍纯属浪费
  const deps = installedDeps(profile)
  for (const k of Object.keys(deps)) readOne(k)
  return out
}
// 跑一次 pnpm。返回 Promise<{ code, ok, out, err }>，**永不 reject**（调用方按 ok 判成败，
// 不必再包一层 catch）。输出同时进 dsh 的日志流，用户能在「日志」卡里看到 pnpm 到底说了什么。
//
// ⚠️ 为什么是 pnpm 而不是 npm（2026-09-24 实测）：profile 的依赖树是 pnpm 建的，
//    改动必须走同一条通道。用 npm 有两条死路：
//    ① `npm error code ERESOLVE`：`@openviking/dsh-memory-plugin@0.3.2` 声明了 3 个 peer
//       （dsh-llm / dsh-mcp-client / dsh-skill-filesystem），它们**由全局 dsh 提供**、不在
//       profile 的 node_modules 里。npm 只认 profile 自己的 node_modules → 判定 peer 不满足 → 直接中止。
//       报错信息具误导性（"Could not resolve dependency: @openviking/dsh-memory-plugin from the root project"），
//       根因不在那个包本身。
//    ② `--legacy-peer-deps` 能绕过①，但实测会**连带升/降 73 个无关包**（81 条变更行，
//       含 undici 8.10.2→7.29.0 降级、@antfu/install-pkg 2.0.1→1.1.0 降级）—— 绝不能用。
//    pnpm 走 `autoInstallPeers: false`（profile 的 pnpm-workspace.yaml 里写着），
//    peer 不满足只报 `[WARN] Issues with peer dependencies found`，不中止；实测只动目标包，其余 9 条依赖原封不动。
//
// ⚠️ 装什么由 spec 决定，`--dir` 只管目录：`pnpm add --dir <profile> <spec>` 与
//    `npm install --prefix <profile> <spec>` 语义一致，github: / tgz 两种形态 pnpm 同样原生支持。
function runPnpm(args) {
  return new Promise((resolve) => {
    syncConfig()
    const node = resolveNode(state.nodeDir)
    if (!node) {
      const why = '未找到 Node.js：请在设置页「DeepSeek Harness」里指定 Node.js 目录'
      pushLog('pnpm 调用失败：' + why)
      resolve({ code: -1, ok: false, out: '', err: why })
      return
    }
    const pnpm = resolvePnpm(node)
    if (!pnpm) {
      const why = '未找到 pnpm：profile 的依赖树由 pnpm 维护，装插件必须用它。'
        + '请先安装（npm i -g pnpm）或在设置页指定 Node.js 目录'
      pushLog('pnpm 调用失败：' + why)
      resolve({ code: -1, ok: false, out: '', err: why })
      return
    }
    setCmd(pnpm + ' ' + args.join(' '))
    let child = null
    try { child = spawnCmd(pnpm, args, node) } catch (err) {
      const why = (err && err.message) || String(err)
      pushLog('pnpm 调用失败：' + why)
      resolve({ code: -1, ok: false, out: '', err: why })
      return
    }
    let out = ''
    const grab = (d) => { out += String(d == null ? '' : d) }
    try { child.stdout && child.stdout.on('data', grab) } catch (err) {}
    try { child.stderr && child.stderr.on('data', grab) } catch (err) {}
    // 复用 bindOutput 让 pnpm 的输出进同一份日志（含 ANSI 清理与滚动缓冲）
    bindOutput(child)
    // ⚠️ 硬超时（2026-09-25 加）：pnpm 卡在锁等待 / 网络黑洞时会**永不退出**，
    //    而 Promise 不 resolve 就意味着界面上的「正在安装…」和计时器永远不会结束
    //    （实测出现 7 分 56 秒仍在「正在安装…」且日志空白）。到点先 taskkill 再按失败上报，
    //    把「卡住」变成一个用户看得懂的结论，而不是无限等待。
    //    30 分钟：github 来源要 clone + 装依赖 + 构建，正常慢路径也要十几分钟，不能扣太紧
    let done = false
    const finish = (r) => { if (done) return; done = true; clearTimeout(timer); resolve(r) }
    const timer = setTimeout(() => {
      pushLog('pnpm 超过 ' + Math.round(PNPM_TIMEOUT_MS / 60000) + ' 分钟未退出，已强制结束（可能是网络不通或 profile 锁被占用）')
      try { child.kill() } catch (err) {}
      // child.kill() 未必连子进程一起收：Windows 下 cmd 包了一层，POSIX 下 pnpm 会派生 node 子进程
      // —— 再按 pid 兜一次。Windows 用 taskkill /T，POSIX 用负 pid 杀整个进程组
      if (child.pid) {
        if (WIN) { try { execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {}) } catch (err) {} }
        else { try { execFile('kill', ['-TERM', '-' + child.pid], () => {}) } catch (err) {} }
      }
      finish({ code: -1, ok: false, out: out, err: 'pnpm 超时未退出' })
    }, PNPM_TIMEOUT_MS)
    child.on('error', (err) => {
      const why = (err && err.message) || String(err)
      pushLog('pnpm 调用失败：' + why)
      finish({ code: -1, ok: false, out: out, err: why })
    })
    child.on('exit', (code) => {
      // ⚠️ pnpm 在 stderr 上打 warning 是常态（peer 提示、deprecated），不能把 stderr 有内容当失败。
      // 唯一判据是退出码 —— dsh 主包安装那条链路也是这个口径
      finish({ code: code == null ? -1 : code, ok: code === 0, out: out, err: '' })
    })
  })
}
// pnpm add 的公共参数
// ⚠️ `--reporter=append-only`：默认的默认 TTY 报告器会打满进度条与光标控制字符，在日志里刷屏
//    （我们已经把 ANSI 清掉了，剩下的进度条残渣仍会把关键报错挤出视野）
// ⚠️ 不加 `--ignore-scripts`：github / tgz 来源的插件靠 `prepare` 脚本在安装时构建，
//    忽略脚本等于装出一个空壳。构建该不该跑由 pnpm 的 allowBuilds 白名单裁决（拦下时
//    pnpm 会给出要写进 pnpm-workspace.yaml 的 key，由 settings.js 的 parseAllowBuilds 解读）
function pnpmArgs(dir) {
  return ['--dir', dir, '--reporter=append-only'].concat(regArgs())
}
// 装一个插件到 profile（pnpm add --dir <profile> <spec>）
//
// ⚠️ 这里接受的是「install spec」而不是裸包名：市场目录近半数条目的 spec 是
//    `github:owner/repo` 或远端 tgz 地址，pnpm 原生就支持这两种形态（会自己去 clone / 下载）。
//
// ⚠️ github/tgz 来源多一道 pnpm 的坎：这类插件靠 `prepare` 脚本在安装时构建，
//    **pnpm 默认拦截构建脚本**，失败信息里会给出一把带 commit hash 的 allowBuilds key。
//    installPluginPkg 只负责把原始输出**如实**回传，怎么解读由 settings.js / 界面决定。
function installPluginPkg(profile, spec, extraArgs) {
  const pf = validProfile(profile)
  const s = validPkgSpec(spec)
  // ⚠️ 这两条早先是**静默返回**（不打日志），代价很实在：校验一失败，界面只显示
  //    「安装失败（退出码 -1）：详见「日志」卡」，而日志卡里一行都没有 ——
  //    用户照着提示去翻日志，只会看到空白（2026-09-25 实测踩到，根因是 PKG_SPEC_RE 不认 `pkg@版本`）。
  //    校验失败也是失败，必须留痕，否则「详见日志」是句空话。
  if (!pf) {
    const why = 'profile 名不合法：' + profile
    pushLog(why)
    return Promise.resolve({ code: -1, ok: false, out: '', err: why })
  }
  if (!s) {
    const why = '包名不合法：' + spec
    pushLog(why)
    return Promise.resolve({ code: -1, ok: false, out: '', err: why })
  }
  const dir = profileDir(pf)
  // extraArgs：settings.js 的一次性重试按失败分类追加的参数（如 root-add 补 `-w`）。
  // ⚠️ 只接受字符串数组 —— 调用方（settings.js）是可信内部代码，但仍白名单过滤，
  //    避免把 undefined/对象拼进 argv 让 pnpm 报一堆看不懂的用法错误
  const extra = Array.isArray(extraArgs) ? extraArgs.filter((x) => typeof x === 'string' && x) : []
  return runPnpm(['add'].concat(pnpmArgs(dir), extra, [s]))
}
// 从 profile 卸一个插件（pnpm remove --dir <profile> <pkg>）
// ⚠️ 卸载仍只认**已装依赖的键名**（validPkgName），不用 spec：
//    package.json 的 dependencies 键就是 pnpm 归一后的名字，用 spec 去 remove 反而匹配不上
function uninstallPluginPkg(profile, pkg, extraArgs) {
  const pf = validProfile(profile)
  const p = validPkgName(pkg)
  // 与 installPluginPkg 同理：校验失败必须留痕，否则「详见日志」是空话
  if (!pf) {
    const why = 'profile 名不合法：' + profile
    pushLog(why)
    return Promise.resolve({ code: -1, ok: false, out: '', err: why })
  }
  if (!p) {
    const why = '包名不合法：' + pkg
    pushLog(why)
    return Promise.resolve({ code: -1, ok: false, out: '', err: why })
  }
  const dir = profileDir(pf)
  const extra = Array.isArray(extraArgs) ? extraArgs.filter((x) => typeof x === 'string' && x) : []
  return runPnpm(['remove'].concat(pnpmArgs(dir), extra, [p]))
}

// 版本列表落盘缓存（cache/dsh-versions.json）：重载插件后无需重查也能在下拉里选到具体版本。
// queried 与列表同存一个文件 —— 它管「界面要不要自动重查」，与 list 有没有内容无关
function loadVersions() {
  if (state.versionsLoaded) return
  state.versionsLoaded = true
  const c = diskCache.readCache('dsh-versions')
  if (!c || typeof c !== 'object') return
  if (c.queried === true) state.versionsQueried = true
  if (!Array.isArray(c.list) || !c.list.length) return
  const times = c.times && typeof c.times === 'object' ? c.times : {}
  state.versions = { at: Number(c.at) || 0, latest: String(c.latest || ''), list: c.list.map(String).slice(-60), times: times }
}
// 合并写：queried 与列表共用同一个缓存文件，别让一次列表刷新把查询标记抹掉
function writeVersions(patch) {
  const c = diskCache.readCache('dsh-versions') || {}
  diskCache.writeCache('dsh-versions', Object.assign({}, c, patch))
}
function saveVersions() { writeVersions(state.versions) }
function saveVersionsQueried() { state.versionsQueried = true; writeVersions({ queried: true }) }

// 查询可用版本列表（npm view <pkg> versions --json），结果缓存在 state.versions
function listVersions() {
  syncConfig()
  if (state.busy) { state.error = '正在' + (state.busy === 'versions' ? '查询版本' : state.busy === 'install' ? '安装' : '更新') + '中，请稍候'; return snapshot() }
  // 每次查询先清掉上一次的结论码：界面若在查询途中读到 'empty'（上一轮），会把这一轮误判成已收尾
  state.versionsCode = ''
  const node = resolveNode(state.nodeDir)
  const exe = node && node.npm
  if (!exe) {
    state.error = '未找到 npm：请在设置页指定 Node.js 目录'
    pushLog(state.error)
    return snapshot()
  }
  state.error = ''
  state.busy = 'versions'
  // 一次拿到全部版本 + latest 标签（最新发布的不一定是 latest 标签指向的稳定版）+ 各版发布时间。
  // 必须带 time：dsh 不按 semver 递增发布（旧分支补发的补丁版本号更低却更晚），
  // 判定先后的唯一可靠依据是发布时间，见 newerByTime。
  const args = ['view', DSH_PKG, 'versions', 'dist-tags', 'time', '--json'].concat(regArgs())
  setCmd(exe + ' ' + args.join(' '))
  let out = ''
  let child = null
  try { child = spawnCmd(exe, args, node) } catch (err) {
    state.busy = ''
    state.error = '查询版本失败：' + errMsg(err)
    pushLog(state.error)
    return snapshot()
  }
  try { child.stdout && child.stdout.on('data', (d) => { out += String(d) }) } catch (err) {}
  bindOutput(child)
  child.on('error', (err) => {
    state.busy = ''; state.error = '查询版本失败：' + errMsg(err); pushLog(state.error)
    broadcast()
  })
  child.on('exit', (code) => {
    state.busy = ''
    if (code !== 0) {
      state.error = '查询版本失败（退出码 ' + code + '），详见设置页日志'
      pushLog(state.error)
      broadcast()
      return
    }
    let list = []
    let tag = ''
    let times = {}
    try {
      const j = JSON.parse(String(out).trim() || '{}')
      if (Array.isArray(j)) list = j.map(String)
      else {
        if (Array.isArray(j.versions)) list = j.versions.map(String)
        const tags = j['dist-tags'] && typeof j['dist-tags'] === 'object' ? j['dist-tags'] : {}
        tag = tags.latest ? String(tags.latest) : ''
        // time 形如 { created:.., modified:.., "1.0.0":"2026-..", .. }，只留「版本 → 时间戳」。
        // created / modified 这两个键不是版本号，跳过。解析失败的时间戳丢该项（newerByTime 会退回 semver）。
        const t = j.time && typeof j.time === 'object' ? j.time : {}
        for (const k of Object.keys(t)) {
          if (k === 'created' || k === 'modified') continue
          const ms = Date.parse(t[k])
          if (Number.isFinite(ms)) times[k] = ms
        }
      }
    } catch (err) { list = [] }
    if (!list.length && !tag) {
      // 命令成功但没解析出任何版本（上游下架 / 注册源返回空）：这同样是「查询已完成」的结论，
      // 落 queried 标记并报 'empty'，界面据此收掉「正在查询」、改挂一个「重试」
      state.versionsCode = 'empty'
      saveVersionsQueried()
      state.error = '没有查到可用版本'
      pushLog(state.error)
      broadcast()
      return
    }
    state.versions = {
      at: Date.now(),
      latest: tag || list[list.length - 1] || '',
      list: list.slice(-60),
      times: times,
    }
    state.versionsCode = 'hit'
    saveVersions()
    saveVersionsQueried()
    pushLog('可用版本 ' + list.length + ' 个，latest 标签：' + (state.versions.latest || '未知'))
    broadcast() // 版本列表 / 「有新版本」提示落库后推一次
    // 这里**不**顺手捞说明：说明是用户点开「版本说明」才需要的，查询版本本身不该带一趟网络。
    // 先前在这里调 loadNotes(true)，等于用户点一次「查询可用版本」就白打一趟 380KB 的 ungh.cc
    // （实测 2.9s），而多数时候他根本不展开那一块。改由前端 dshToggleNotes 在展开时按需发起。
  })
  return snapshot()
}

// 取版本说明并做聚合（见 dsh-notes.js）：所选比实装新时是「实装 → 目标」区间，否则只看所选那一版。
//
// 三个刻意的取舍：
//  · **与版本查询挂钩**：说明是针对「某个区间」算的，区间随 versions 变；versions.at 是
//    「上次查询版本的时刻」，说明缓存按它失效 —— 否则会出现「版本号是最新的、说明还是旧的」。
//  · **实装即最新时直接返回空、一个请求都不发**：没有将发生的变更就没有说明可看。
//    这在网络不稳的环境下是最有效的一省（大多数时间用户就处在这个状态）。
//  · 失败**不写 state.error**：说明只是附注，不能把版本行/更新按钮一起标红。
function loadNotes(force) {
  // 必须和其余对外操作一样先同步配置：target 取自 state.version（= cfg.dshVersion），
  // 而这个动作**不由版本下拉触发** —— 用户改完 cfg.dshVersion 就直接点展开，中间没有任何操作
  // 会顺带 syncConfig()，于是这里读到的是**上一次操作时的旧版本**。
  // 后果：界面拿 cfg.dshVersion 算 resolvedTarget、宿主拿旧 state.version 算另一个，两边对不上
  // → dshNotesFresh 恒 false → 卡在「正在获取说明…」（用户实测：每换一版都要重卡一次）。
  // 漏这一行的原因是 loadNotes 夹在 install / snapshot 之间，看着像内部函数 —— 它是 IPC 入口
  // （settings.js 的 dshLoadNotes），与 listVersions 同级，同步配置不能省。
  syncConfig()
  const act = globalDsh() || (cliEntry() ? { source: 'plugin', version: installedVersion() } : null)
  const installed = act ? act.version : ''
  const list = state.versions.list || []
  const target = targetVersion() || state.versions.latest || ''
  // 上界与实装取谁大（同 dsh-notes.js 的 hi）：所选版本比实装新时，说明覆盖整个区间，
  // 上界会随实装版本一起走 —— 那种情形下实装变了确实得重算，键里必须带上它；
  // 所选版本不高于实装时（单版本模式）上界恒定等于所选版本，实装变不变都一样。
  const resolvedTarget = newerByTime(target, installed) ? installed + '->' + target : target
  const n = state.notes
  // 说明是「所选版本那一版/那一段」的，实装版本变了没有不说**不能**当借口：
  // 实装 0.1.7-alpha.2、所选也是 0.1.7-alpha.2 时区间恒为空，但单版本模式要给这一版自己的说明。
  // 所以这里只认「有没有所选版本」，不再要求 installed 存在。
  if (!target) { n.data = null; return snapshot() }
  // 版本列表换过（重新查询过）→ 说明跟着重算，避免两者不同源。
  // 注意比较用的是 resolvedTarget 而不是 target：单版本模式下 target 就是所选版本、
  // 而看的是那一版自己，实装版本换了不影响这份说明，不该因为实装版本变了就重打一趟网络。
  // ⚠️ 字段名必须是 resolvedTarget —— 落库那两处写的就是这个名字（见下方 n.data = ...），
  //    这里写成 n.data.resolved 会恒取到 undefined、短路永不成立，等于每次调用都重打一趟网络
  if (!force && n.data && n.data.resolvedTarget === resolvedTarget && n.at >= state.versions.at) {
    return snapshot()
  }
  // 已经有一趟在飞：**记下「settle 后还要再核对一次」**，不能就这么丢掉这次请求。
  // 光 return 会造成一个静默死局（用户实测：选老版本后一直卡在「正在获取说明…」）：
  //   在飞的那趟是按**上一组**版本发的 → 落地后 n.data.target 仍是旧值 → 界面判定「过期」；
  //   而此刻目标版本已经稳定、watch 不会再触发 → 没有任何一方会再发起取数，永远停在「正在获取」。
  // 置位后由 settle 分支补一次 —— 届时 notesBusy 已清、新目标也读得到，正好补上被丢掉的那趟。
  if (state.notesBusy) { state.notesDirty = true; return snapshot() }
  state.notesBusy = true
  state.notesDirty = false
  broadcast()
  getNotes({ installed: installed, target: target, list: list, times: (state.versions && state.versions.times) || null, notes: n.notes })
    .then((r) => {
      state.notesBusy = false
      n.at = Date.now()
      // resolvedTarget 一并带上：它是「这份说明算的是哪一段」的稳定标识，
      // 界面拿它判新鲜度，从而不必再自己复刻一遍 isNewer 口径（宿主的口径只此一处）
      n.data = Object.assign({ installed: installed, target: target, resolvedTarget: resolvedTarget }, r)
      broadcast()
    })
    .catch((err) => {
      state.notesBusy = false
      logErr('[whale][dsh] 取版本说明失败', errMsg(err))
      n.at = Date.now()
      n.data = { ok: false, installed: installed, target: target, resolvedTarget: resolvedTarget, reason: (err && err.message) || String(err) }
      broadcast()
    })
    .then(() => {
      // 期间有请求被 busy 挡掉过 → 用**当前**的实装 / 目标版本补跑。传 false 是有意的：
      // 补跑只该补「刚才没发成的那趟」，若版本其实没变就不必再打一趟网络（新鲜度判定会拦住）
      if (state.notesDirty) { state.notesDirty = false; loadNotes(false) }
    })
  return snapshot()
}

// 打开 dsh 的 Web UI：成败异步，由回调写日志；细节全在叶子模块 dsh-web.js
function openWeb() {
  return dshWeb.openWebIn(pageUrl(), state.openIn, (r) => {
    pushLog('打开 Web UI：' + (r.ok ? '已用' + (r.mode === 'external' ? '系统浏览器' : '内置浏览器') + '打开 ' + r.url : '失败 ' + (r.err || '')))
  })
}

// ── 维护操作（设置页按钮）──
// 清空内存日志
function clearLog() {
  state.log = []
  state.error = ''
  pushLog('日志已清空')
  return snapshot()
}
// 删除插件目录里的那份 dsh（有全局安装时本来就用不到它）
function removePluginDsh() {
  const act = activeDsh()
  if (state.child && act && act.source === 'plugin') {
    state.error = '正在运行插件目录里的 dsh，请先「结束」再删除'
    pushLog(state.error)
    return snapshot()
  }
  const dir = path.join(dshPrefix(), 'node_modules')
  state.error = ''
  if (!fs.existsSync(dir)) {
    pushLog('插件目录里没有 dsh，无需删除')
    return snapshot()
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true })
    pushLog('已删除插件目录里的 dsh：' + dir)
  } catch (err) {
    state.error = '删除失败（文件被占用？）：' + errMsg(err)
    pushLog(state.error)
  }
  state.installed = ''
  return snapshot()
}
// npx 缓存根目录候选（只用于清理历史副本；插件自己已经不用 npx）
function npxCacheBases() {
  const out = []
  const add = (d) => { if (d && out.indexOf(d) < 0) out.push(d) }
  if (process.env.npm_config_cache) add(path.join(process.env.npm_config_cache, '_npx'))
  if (WIN && process.env.LOCALAPPDATA) add(path.join(process.env.LOCALAPPDATA, 'npm-cache', '_npx'))
  if (process.env.XDG_CACHE_HOME) add(path.join(process.env.XDG_CACHE_HOME, 'npm', '_npx'))
  add(path.join(os.homedir(), '.npm', '_npx'))
  add(path.join(os.homedir(), '.cache', 'npm', '_npx'))
  return out
}
// 清理 npx 缓存里含 @deepseek-ai/dsh 的 <hash> 目录（以前的版本留下的，一次性回收；不动其它包）
function cleanNpxCaches() {
  let n = 0
  state.error = ''
  for (const base of npxCacheBases()) {
    let names = []
    try { names = fs.readdirSync(base) } catch (err) { continue }
    for (const name of names) {
      const dir = path.join(base, name)
      const hasDsh = fs.existsSync(path.join(dir, 'node_modules', DSH_PKG, 'package.json'))
      // 之前测过、只剩锁文件的空目录也一并清掉
      const empty = !fs.existsSync(path.join(dir, 'node_modules')) && fs.existsSync(path.join(dir, 'concurrency.lock'))
      if (!hasDsh && !empty) continue
      try {
        fs.rmSync(dir, { recursive: true, force: true })
        n++
        pushLog('已删除 ' + dir)
      } catch (err) {
        pushLog('删除失败（可能正被 npx 使用）：' + dir + ' —— ' + errMsg(err))
      }
    }
  }
  pushLog(n ? ('已清理 ' + n + ' 个 npx 缓存目录') : '没有需要清理的 npx 缓存目录')
  return snapshot()
}

// uTools 退出（isKill=true）且用户没勾「保留」时结束 dsh，避免留下孤进程占着端口
function stopOnQuit() {
  syncConfig()
  crashGuard.onQuit() // 退出流程：exit 事件随后到达也不触发崩溃重启
  if (state.keepAlive || !state.child) return
  // 提权实例得再弹一次 UAC 才结束得掉；退出流程里弹窗会卡住 uTools 的退出，不如留着并说明
  if (WIN && state.runElevated && !isAdmin()) {
    pushLog('uTools 退出：管理员实例需要管理员权限才能结束，已保留运行（下次启动前可在设置页点「结束」，或开启「退出后保留 dsh」）')
    return
  }
  pushLog('uTools 退出，结束 dsh')
  stop()
}

// 面向 UI 的状态快照（含日志）
function snapshot() {
  syncConfig()
  loadVersions()
  const node = resolveNode(state.nodeDir)
  const gv = globalDsh() // 全局安装（有就用它，省一份重复下载）
  const act = gv || (cliEntry() ? { source: 'plugin', version: installedVersion() } : null)
  const installed = installedVersion()
  // 全局目录是否可写：只在第一次快照（以及安装后）真试一次，之后用缓存
  if (gv && state.globalWritable === null) {
    state.globalWritable = canWriteDir(path.dirname(path.dirname(gv.pkgDir)))
  }
  // 外部 dsh 的留档校验（见下方 external 字段的注释）：留档只对**旧端口**有意义（换了配置端口后
  // 探不到它了），所以在这里按 pid 判活，进程确证已死就清掉留档 —— 否则「外部 dsh 在跑」会永远挂着。
  // pidAliveState 是同步的（process.kill(pid,0)），快照里可以直接判；unknown（查不准）时保守保留，
  // 宁可多报一次「外部在跑」也不要把还在的进程说成没了（与该函数自身的保守口径一致）。
  if (state.extRunPid > 0 && state.extRunPort !== state.port && pidAliveState(state.extRunPid) === 'dead') {
    state.extRunPort = 0
    state.extRunPid = 0
    state.extRunName = ''
  }
  return {
    running: !!state.child,
    stopping: !!state.stopping,
    busy: state.busy,
    pid: state.pid,
    startedAt: state.startedAt,
    exitCode: state.exitCode,
    exitAt: state.exitAt,
    keepAlive: state.keepAlive,
    elevated: state.elevated,
    runElevated: state.runElevated,
    admin: !!isAdmin(),
    elevating: !!state.elevating,
    url: webUrl(),
    port: state.port,
    // 只回目录名（如 nodejs）：真实路径不出宿主，界面靠它对一下「自定义目录是否生效」
    nodeDir: node ? path.basename(node.dir) : '',
    nodeVersion: node ? nodeVersion(node) : '',
    nodeAuto: !state.nodeDir,
    found: !!node,
    error: state.error,
    lastCmd: state.lastCmd,
    log: state.log.join('\n'),
    // dsh 相关配置（界面回显）
    registry: state.registry,
    version: state.version,
    resolved: act ? act.version : '',
    // 已查询到 npm latest 且比当前用的新（界面提示「有新版本」）。
    // **只比 npm latest，不比 targetVersion()**：targetVersion() 会优先返回用户手选的固定版本，
    // 拿它比会得到「实装 0.1.7-alpha.2、下拉也选 0.1.7-alpha.2 → 没有新版」这种结论 ——
    // 而 npm latest 明明是 0.1.7-rc.2。用户选哪个版本只是「更新时装成哪一版」，
    // 不该反过来改写「npm 上有没有新版」这个事实（同 dsh-notes.js hi 的踩坑）。
    hasUpdate: !!(act && state.versions && state.versions.latest && newerByTime(state.versions.latest, act.version)),
    // 用哪一份：'global'（全局安装，优先）/ 'plugin'（插件目录）/ ''（都没有）
    source: act ? act.source : '',
    globalVersion: gv ? gv.version : '',
    globalDir: gv ? gv.pkgDir : '',
    // 全局安装目录是否可写（false 时「更新」会弹一次 UAC 提权）
    globalWritable: !!gv && state.globalWritable !== false,
    reinstall: state.reinstall,
    prefix: dshPrefix(),
    versions: state.versions,
    // 「查过版本」标记：缓存迁走后设置页读不到旧键，只能由快照带回
    versionsQueried: !!state.versionsQueried,
    // 版本说明（区间聚合 / 单版本结果，见 dsh-notes.js）。data 为 null = 还没取或没有可看的说明；
    // 界面据此决定要不要显示说明行 —— empty / ok:false 时整行不出现，不占位也不报错
    notes: state.notes.data,
    notesBusy: state.notesBusy,
    // 版本查询结论码（见 state.versionsCode）。每次 listVersions 覆盖一次，
    // 界面据此收掉「正在查询」并决定是否再挂「重试」入口
    versionsCode: state.versionsCode,
    installed: installed,
    // 本次启动用的版本 + 是否需要重启才生效（目录里已是另一个版本）
    runVersion: state.runVersion,
    needsRestart: !!state.child && !!state.runVersion && !!act && act.version !== state.runVersion,
    // 本次启动实际监听的端口（0 = 没在跑）。与 port（配置值）区分：
    // 在跑的进程停在 runPort 上，用户改了配置端口后只有「重启」才能切过去。
    runPort: state.child ? state.runPort : 0,
    // 配置端口与运行端口不一致 → 需重启才生效。
    // ⚠️ 用 >0 而不是 !!：端口是数字，只判断非零且不等。运行端口为 0（旧快照/未记）时不提示，
    //    避免把「刚启动、runPort 尚未写入」的瞬间误报成需重启。
    //    外部 dsh 同理：extRunPort 是「外部进程实际占的端口」，与 runPort 并列参与判定 ——
    //    否则外部 dsh 在跑时改端口会既丢了 running 语义、又不给「需重启」提示。
    needsPortRestart: (!!state.child && state.runPort > 0 && state.runPort !== state.port)
      || (state.extRunPid > 0 && state.extRunPort > 0 && state.extRunPort !== state.port),
    // dsh 端口上的进程探测：识别别的终端里跑的 dsh。
    // ⚠️ 不能再拿 `probe.busy` 当「外部实例存在」的判据：那是异步探测的工程状态，不是业务结论。
    // 2026-09-22 实测：插件自己启动 dsh 后，watchReady 每 1.2s 探一次端口，probe.busy 长期为 true，
    // 界面于是显示「外部 dsh · pid 0」——启动按钮被禁用、提示还写着「别的终端启动的」。
    // externalPid() 读的是已算好的 probe 结果（未算好时保守返回 0），是否 busy 交给 extBusy 表达。
    // ⚠️ 改配置端口会把 probe 清空重探（探的是**新**端口），此时 probe 上那份「旧端口有外部 dsh」
    //    的结论会暂时消失。extRun* 就是为此留的档：只要留档还有效（旧端口上的进程没被结束），
    //    就仍然按「外部 dsh 在跑」报告 —— 否则用户改个端口，状态卡直接变「未运行」、
    //    「结束」按钮一并禁用，而 3081 上的进程明明还在（2026-09-26 实测反馈）。
    //    留档只对**旧端口**有意义（探不到），所以在这里按 pid 校验它是否还活着：
    //    进程已退（在别处 Ctrl+C / 被杀）就清掉留档，免得永远误报「外部 dsh 在跑」。
    //    pidAliveState 是同步的（process.kill(pid,0)），快照里可以直接判；unknown 时保守保留，
    //    宁可多报一次「外部在跑」也不要把还在的进程说成没了（与 pidAliveState 的保守口径一致）。
    external: !!externalPid() || state.extRunPid > 0,
    externalPid: externalPid() || state.extRunPid || 0,
    // 外部 dsh 实际监听的端口（0 = 没有留档在跑）。界面在「配置端口 ≠ 它」时说明「现监听哪个」
    externalRunPort: state.extRunPid > 0 ? state.extRunPort : 0,
    externalName: probe.pid && probe.pid !== state.pid && !probe.selfOwned ? probe.name : (state.extRunPid > 0 ? state.extRunName : ''),
    // 监听该端口的进程是本插件启动的那份（含父链上溯：Windows 下 spawn 有 cmd 中间层，
    // 监听者是插件子进程的**子进程**，单比 pid 会认不出来）
    selfOwned: !!probe.selfOwned,
    // 占端口的进程命令行能否证明「是 dsh」：true/false/null（null = 拿不到命令行，判不出来）。
    // C5 靠它决定报 error（确认是别的程序）还是 warning（无法确认）—— D26
    portDsh: looksLikeDsh(probe.cmdline),
    // **谁在监听这个端口**（本插件启的 / 外部的 / 别的程序，都算）。
    // ⚠️ 不能拿 externalPid 代替它：那是「外部 dsh」的 pid，本插件自己启的那份恒为 0。
    // 2026-09-22 实测：插件启动 dsh 后 externalPid=0、portOther=''，C5 于是把 pid 当 0
    // 判成「端口空闲（无进程监听）」—— 状态卡同时显示「运行中 · pid 26916」，自相矛盾。
    // 区分「有没有人占」与「占的人是不是外人」是两件事，必须两个字段。
    portPid: (probe.busy ? 0 : probe.pid) || 0,
    portName: probe.busy ? '' : probe.name,
    portCmdlineKnown: !!probe.cmdlineKnown,
    extBusy: !!probe.busy,
    portOther: portOccupiedByOther(),
    // 本插件启动的进程是否已经能提供服务（dsh 端口开始监听）
    ready: state.ready,
    readyAt: state.readyAt,
    webUrl: state.webUrl, // dsh 打印的带 token 页面地址（浏览器认证用）
  }
}

// 轻量进度快照：只回「当前命令行 + 日志尾部」，专供安装/更新这类**长跑操作**做进度回显。
//
// ⚠️ 为什么不复用 snapshot()：那个函数会顺带跑 resolveNode / globalDsh / canWriteDir，
//    还得靠 setCmd 之后的状态；更要紧的是**它不探端口**，但界面若走 dshStatus() 那条通道，
//    每次调用都会触发一次 probePort（起一个 netstat 子进程）。安装期间前端要 1Hz 刷新，
//    等于几分钟内白起几百次 netstat —— 与进度显示毫无关系。
//    这里只读两块内存里的数据（state.lastCmd / state.log），零子进程、零磁盘。
function progress() {
  return {
    lastCmd: state.lastCmd || '',
    log: state.log.join('\n'),
  }
}

// 播一条阶段说明进日志流（走 pushLog，与子进程输出同一份缓冲，便于按时间顺序观看）。
//
// ⚠️ 为什么需要它：日志流原先只由子进程输出喂养 —— 而「建快照」「起 pnpm」这两段
//    根本没有子进程，用户看到的就是一片空白，误以为卡死（2026-09-25 实测反馈）。
//    这条通道让调用方（插件市场的安装/更新链路）能把自己的阶段播进去。
//    文案**不加** `$ 前缀**：那种行是「正在执行的命令」，这里只是旁白，混在一起会误导。
function note(text) {
  const s = String(text == null ? '' : text).trim()
  if (!s) return ''
  pushLog(s)
  broadcast()
  return s
}

module.exports = {
  DSH_PKG,
  configure,
  start,
  // 提权启动的判定口径（纯函数，单测直接钉边界：已提权跳过 / 开关关闭 / 非 Windows / UAC 取消回落）
  startMode,
  elevateOutcome,
  isAdmin,
  // 提权链路的脚本生成（纯函数）。仅供单测：转义错了运行时才发现（UAC 弹出来却起不来），
  // 这里把「带空格 / 中文 / 单引号」的路径喂进去，断言 ps1 与 vbs 的引号规则
  __buildElevateScripts: buildElevateScripts,
  // 旧实例「退出后补启」等待：单测用短 tick / 短 grace 摆出「慢 UAC 下重启」的时序，
  // 不需要真的拉 UAC，也不需要真等 30 秒（见 test/dsh-lifecycle.test.mjs）
  __watchChildGone: watchChildGone,
  stop,
  restart,
  update,
  listVersions,
  loadNotes,
  clearLog,
  removePluginDsh,
  cleanNpxCaches,
  // profile 写锁的孤儿检测与清理（2026-09-24 新增）。dsh 的锁在进程被强杀后会永久残留，
  // 之后整个 profile 死锁；上游 26 个版本都不做回收，只能这边兜底。
  // 导出：单测要钉住三重判据的边界（内容不是数字 → 不清理；pid 还活着 → 不清理）
  dshLockStale,
  dshLockClear,
  openWeb,
  stopOnQuit,
  // 退出清理（services.js 的 onPluginOut(isKill) 调，与 stopOnQuit 并列）：
  // 复位端口探测闸门，避免在飞的一轮把 probe.busy 永久卡住
  resetProbe,
  probePort,
  snapshot,
  // 内部状态本体。仅供单测：端口/版本这几对「配置值 vs 运行值」的语义光看快照判不全，
  // 需要一个能直接摆状态、再断言 configure/snapshot 结论的入口（不对外暴露给页面）
  // ⚠️ 别删：test/dsh-port-change.test.mjs 靠它摆出「进程在跑」的内存态。删掉不会有构建/三关
  //    报错（测试少了入口只是抛 require 错误，或更糟：被改成断言不到东西的假绿），
  //    但「改端口误报启动中」这条回归就此失守。
  __state: state,
  // 端口探测结果的缓存本体。仅供单测：external / portOther 这些结论全从它派生，
  // 要复现「外部 dsh 在跑时改端口」就得能直接把它摆成那个样子（不对外暴露给页面）
  // ⚠️ 同上，别删：外部进程那条用例靠它构造 probe.pid/name/cmdline。
  __probe: probe,
  // 配置读取。仅供单测：端口变更的真实路径是 syncConfig → readConfig → configure，
  // 测试要按同一条路走，才不会出现「喂了半份配置所以没生效」的假绿
  readConfig,
  // 轻量进度（安装/更新期间前端 1Hz 刷新用），只读内存、不起子进程
  progress,
  // 往 dsh 的日志流里播一条「阶段说明」。给插件市场的安装/更新链路用：
  // 建快照、起 pnpm 这些阶段本身不产生子进程输出，没有这条用户就只看到一片空白
  note,
  onChange,
  resolveNode,
  // 定位 pnpm 可执行文件（profile 的依赖树由 pnpm 维护，装/卸插件必须走它）。
  // 导出：单测要验证「找不到 pnpm 时返回空串、不偷偷退回 npm」这条边界
  resolvePnpm,
  // 提权用 powershell 绝对路径（仅 Windows；hosts.js 的 UAC 写 hosts 复用）
  psExe,
  // 提权可执行文件（跨平台）：Windows=powershell/UAC，macOS/Linux=pkexec 或 sudo。
  // 与 psExe 一样被 hosts.js 复用（那边非 Windows 已由 !WIN 门禁挡在前面，暂不接）
  elevateTool,
  // 校验某个目录里是否有 node 可执行文件（设置页选择目录时用）
  nodeInDir(dir) { return !!hasNode(dir) },
  // 一次性 CLI 读取（lib/dsh-dump.js）复用的底层能力：这些都是通用工具，
  // 不是 dsh 的进程管理语义，单独复制一份只会造成 decodeOut/spawnCmd 两处漂移
  decodeOut,
  spawnCmd,
  // cmd /s /c 这条线的参数引号规则（纯函数）。导出来单测：
  // 2026-09-24 命令名被引号错配吃掉的 bug 就出在这里，必须有回归钉住
  quoteCmdArg,
  // dsh CLI 入口与「实际用哪一份」的定位（dump 要拿 bin.js 绝对路径）
  activeDsh,
  // 安装结果的「后置判据」：退出码 0 不证明装成功（可能是别的包 / 读不到 package.json）。
  // 导出：这是纯函数（只读磁盘上的 package.json），单测喂样例目录即可 —— 它挡的是
  // 「npm 退出码 0 但其实装成了另一个包」这种假成功，必须有回归钉住
  verifyInstalledPkg,
  snapshotManifests,
  restoreManifests,
  // 启动前的幽灵依赖自检（清单声明 vs 磁盘实际）。导出：纯函数、只读磁盘，
  // 单测喂样例目录即可 —— 它挡的是「历史上装了一半、启动时才炸在组装阶段」
  checkGhostDeps,
  // 插件市场复用的 pnpm 原语（settings.js 编排安装/卸载）：
  // 包名/profile 白名单是纯函数，单测直接喂样例 —— 它们挡的是「远端目录里的字符串进命令行」
  validPkgName,
  validPkgSpec,
  validProfile,
  profilePkgFile,
  installedDeps,
  // 实装版本表（node_modules 里的真实 version，与声明范围区分）——市场「检查更新」用它比对
  installedVersions,
  installPluginPkg,
  uninstallPluginPkg,
  // pnpm add 的公共参数（纯函数，单测钉住 --dir/--reporter 与 --registry 的拼装顺序）
  pnpmArgs,
  // 登录 shell 输出的路径行提取（纯函数，单测直接喂样例）
  lastPathLine,
  // 命令行能否证明「这是 dsh」（纯函数，三态：true/false/null）。
  // 单测直接喂样例 —— 这条判据的错法很隐蔽（旧版只看进程名，任何 node.exe 都算 dsh），
  // 必须钉住「裸 node 命令行 → false」而不是等线上漏报真占用
  looksLikeDsh,
  // 父链上溯（纯函数，单测喂邻接表）：判断 pid 是否为 self 的后代。
  // 修的是「插件启动的 dsh 被误报成外部进程」—— Windows 下 spawn 有 cmd 中间层，
  // 监听 dsh 端口的是插件的**孙进程**，单比 pid 认不出自己人
  isDescendantOf,
  // 探测轮次号的白盒入口（仅供单测）：诊断点「强制重跑」时若蹭上 watchReady 正在跑的旧轮，
  // 会拿到 dsh 尚未 bind 时的空结果 —— 这两个钩子钉住「旧轮不许写 probe」
  __probeState() { return { gen: probe.gen, busy: probe.busy, pid: probe.pid, port: probe.port, selfOwned: probe.selfOwned, waiters: probe.waiters.length } },
  __isStale,
  parsePortPid, // 端口精确匹配（纯函数，单测喂 netstat 文本）：旧实现用子串匹配，127.0.0.1:30800 会被当成 3080
}
