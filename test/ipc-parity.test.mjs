/*
 * IPC / services 对等门禁测试（node --test，零依赖）。
 *
 * 盯的是一类**静默失效**：前端调了宿主没提供的方法（或往宿主没监听的通道发消息），
 * 运行时只表现为 undefined 调用报错 / 消息石沉大海，构建三关（lint / typecheck / test）
 * 照样全绿。这里把两侧的「名字集合」抽出来做契约断言，让不一致在 CI 上直接红。
 *
 * 只认**结构事实**，不认行号、不认注释里的示例（先剥注释与字符串再匹配）：
 *   1. 设置页 window.services.<name>：引用 ⊆ settings.js 的 module.exports
 *   2. 悬浮窗 preload api.<name>：引用 ⊆ floating.js 暴露的 api 成员
 *   3. 悬浮窗上报通道 whale:<x>：发送 ⊆ ipc.js 的 ipcRenderer.on
 *   4. 悬浮窗接收通道 whale:<x>：host 推送 ⊆ floating.js 的 ipcRenderer.on
 *   5. floating.js 里 api.onXxx(cb) → on('name', cb) 的 name：必须都是 handlers 里存在的键
 *      （否则 on() 静默丢弃注册，页面回调永远收不到推送 —— 四关全绿的静默失效）
 * 另有一份显式 ALLOW 清单（三处不同实现、但都确实是「动态、无静态引用」的成员），
 * 且断言清单里**不得有已不存在的条目** —— 否则清单会随代码漂移、慢慢失去意义。
 *
 * ⚠️ 只读源码文本，不 require 任何业务模块。所以不需要 utools / electron 桩，
 *    也不会因模块顶层副作用（写日志、建目录）而污染环境。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

// ── 先剥注释，再做任何匹配 ──
// 注释里的 `services.foo?.()` 是**示例/说明**，不是真实调用；把注释算进引用集合会造出
// 假阳性（要求宿主提供不存在的方法），故匹配前先剥掉注释。
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '') // 块注释
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1') // 行注释（`://` 是 URL，不是注释，用前缀排除）
}

// 收集 `obj.member` 形式的引用（如 services.xxx / whaleApi.xxx）
function refsOf(src, objName) {
  const src2 = stripComments(src)
  const re = new RegExp(`\\b${objName}\\.([A-Za-z_$][\\w$]*)`, 'g')
  const set = new Set()
  let m
  while ((m = re.exec(src2)) !== null) set.add(m[1])
  return set
}

// 收集 `ipcRenderer.<kind>('whale:x'` 里的 channel 名（kind = on / send）
function channelsOf(src, kind) {
  const src2 = stripComments(src)
  const re = new RegExp(`ipcRenderer\\.${kind}\\(\\s*['"]whale:([\\w-]+)['"]`, 'g')
  const set = new Set()
  let m
  while ((m = re.exec(src2)) !== null) set.add(m[1])
  return set
}

// 收集 `sendToWidget('whale:x'` 里的 channel 名（宿主 → 悬浮窗推送）
function sentToWidgetChannels(src) {
  const src2 = stripComments(src)
  const re = /sendToWidget\(\s*['"]whale:([\w-]+)['"]/g
  const set = new Set()
  let m
  while ((m = re.exec(src2)) !== null) set.add(m[1])
  return set
}

// settings.js 的 module.exports 对象体原文：只认 `module.exports = {` 到它**自己那个**闭合大括号
// （按括号深度配对，不靠「到文件末尾」—— 块后面还挂着注入域视图的几行代码）
function settingsExportsBody() {
  const src = stripComments(read('public/preload/lib/settings.js'))
  const m = src.match(/module\.exports\s*=\s*\{/)
  assert.ok(m, 'settings.js 里找不到 module.exports = {，解析契约失败')
  const open = m.index + m[0].length - 1
  let depth = 0
  let end = -1
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) { end = i; break }
  }
  assert.ok(end > open, 'settings.js 的 module.exports 对象没有闭合，解析契约失败')
  return src.slice(open + 1, end)
}

// settings.js 的 module.exports 对象键集：与顶层 require 无关，只需其导出契约
function settingsExports() {
  return new Set([...settingsExportsBody().matchAll(/(?:^|[\s,{])([A-Za-z_$][\w$]*)\s*(?:,|:|\(|$)/gm)].map((x) => x[1]))
}

// 取域命名空间视图（`key: { a: b, … }` 字面量，或 `exported.key = Object.fromEntries(Object.entries(K).map(...))`）
// 解析成 { 域内键 → 宿主平铺方法名 }
function domainView(domain) {
  const body = settingsExportsBody()
  const lit = body.search(new RegExp(`(?:^|[\\s,{])${domain}\\s*:\\s*\\{`))
  if (lit >= 0) {
    const open = body.indexOf('{', lit)
    const close = body.indexOf('}', open)
    assert.ok(open >= 0 && close > open, `${domain} 域视图的对象体不完整`)
    const seg = body.slice(open + 1, close)
    const map = new Map()
    for (const m of seg.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*([A-Za-z_$][\w$]*)/g)) map.set(m[1], m[2])
    return map
  }
  // 兼容写法：`exported.<域> = Object.fromEntries(Object.entries(<表>).map(...))`，表在文件里以字面量声明
  const src = stripComments(read('public/preload/lib/settings.js'))
  const asg = src.match(new RegExp(`exported\\.${domain}\\s*=\\s*Object\\.fromEntries\\(Object\\.entries\\(([A-Za-z_$][\\w$]*)\\)`))
  if (!asg) return null
  const tbl = src.match(new RegExp(`const ${asg[1]}\\s*=\\s*\\{([\\s\\S]*?)\\n\\}`))
  assert.ok(tbl, `${domain} 域视图的表 ${asg[1]} 找不到字面量声明`)
  const map = new Map()
  for (const m of tbl[1].matchAll(/([A-Za-z_$][\w$]*)\s*:\s*'([A-Za-z_$][\w$]*)'/g)) map.set(m[1], m[2])
  return map
}

// floating.js 的 `const api = { name(...) {...}, ... }` 成员集
function floatingApiMembers() {
  const src = stripComments(read('public/preload/floating.js'))
  const m = src.match(/const api\s*=\s*\{([\s\S]*?)\n\}/)
  assert.ok(m, 'floating.js 里找不到 `const api = { ... }`，解析契约失败')
  return new Set([...m[1].matchAll(/(?:^|[\s,{])([A-Za-z_$][\w$]*)\s*(?:\(|:|,)/gm)].map((x) => x[1]))
}

// floating.js 的 `const handlers = { init: [], … }` 键集：on(name)/emit(name) 只能往这些键里注册/投递
function floatingHandlers() {
  const src = stripComments(read('public/preload/floating.js'))
  const m = src.match(/const handlers\s*=\s*\{([^}]*)\}/)
  assert.ok(m, 'floating.js 里找不到 handlers 对象，解析契约失败')
  return new Set([...m[1].matchAll(/([\w$]+)\s*:\s*\[\]/g)].map((x) => x[1]))
}

// floating.js 里 on('x') / emit('x') 用到的字面量事件名。
// 负向后视排除 ipcRenderer.on('whale:…')（成员调用且通道名含冒号，本就不该算事件名）。
function floatingEventNames() {
  const src = stripComments(read('public/preload/floating.js'))
  const set = new Set()
  for (const m of src.matchAll(/(?<![.\w])(?:on|emit)\(\s*['"]([\w-]+)['"]/g)) set.add(m[1])
  return set
}

// 悬浮窗外发通道的**子集**：忽略 `__bridge` / `dev` 这两个非通道数据成员
function floatingSendChannels() {
  const src = stripComments(read('public/preload/floating.js'))
  return new Set([...src.matchAll(/send\(\s*['"]whale:([\w-]+)['"]/g)].map((m) => m[1]))
}

const SERVICES_SRC = read('src/App.vue')
// 宿主侧监听端：ipc.js 是装配层，三个域模块各自 register 自己的通道 —— 契约断言必须扫全部，
// 只扫 ipc.js 会把「搬到域模块里的通道」误判成「宿主没监听」。
const HOST_IPC_FILES = [
  'public/preload/lib/ipc.js',
  'public/preload/lib/ipc-window.js',
  'public/preload/lib/ipc-timer.js',
  'public/preload/lib/ipc-todo.js',
]
const HOST_IPC = HOST_IPC_FILES.map(read).join('\n')
const SETTINGS_EXPORTS = settingsExports()
const FLOAT_API = floatingApiMembers()

/*
 * 允许清单：前端有引用、但宿主确实不提供的预期例外（当前为空 —— 两侧已完全对等）。
 * 留这两个空集是为了日后出现「运行时按需拼出、静态扫描看不到实现」的成员时有地方登记，
 * 而不是被迫放宽整条断言。清单里不得出现已不存在的条目 —— 见最后一条用例。
 */
const ALLOW_SERVICES = new Set([])
const ALLOW_FLOAT_API = new Set([])

/*
 * 域命名空间视图（docs/spec/13-evolution.md §13.3「契约先行」）：
 * `services.<域>.<键>` 是宿主平铺方法 `services.<方法>` 的**同引用折叠**，不新建实现。
 * 登记一张「域内键 → 宿主平铺方法名」表，用来验证三件事：域视图确实存在、域内每个键都
 * 指向真方法（避免指向拼错的名字 → 运行时 undefined 调用）、域内键名与前端用一致。
 * 新增域时在这里加一条即可；表外的域视图不会被断言覆盖。
 */
const DOMAIN_VIEWS = {
  dsh: [
    // 用量 / 只读诊断 / 配置转储
    ['usageSummary', 'dshUsageSummary'], ['clearUsageCache', 'clearDshUsageCache'],
    ['diagnose', 'diagnoseDsh'], ['clearDiagnoseCache', 'clearDshDiagnoseCache'],
    ['dumpConfig', 'dumpDshConfig'], ['clearDumpCache', 'clearDshDumpCache'],
    // 进程与安装
    ['status', 'dshStatus'], ['progress', 'dshProgress'], ['start', 'dshStart'], ['stop', 'dshStop'],
    ['restart', 'dshRestart'], ['update', 'dshUpdate'], ['openWeb', 'dshOpenWeb'], ['openHome', 'dshOpenHome'],
    ['listVersions', 'dshListVersions'], ['loadNotes', 'dshLoadNotes'], ['clearLog', 'dshClearLog'],
    ['removePlugin', 'dshRemovePlugin'], ['cleanNpxCache', 'dshCleanNpxCache'],
    // 插件市场
    ['marketCatalog', 'dshMarketCatalog'], ['marketRegistries', 'dshMarketRegistries'],
    ['marketPing', 'dshMarketPing'], ['marketStatus', 'dshMarketStatus'],
    ['marketInstall', 'dshMarketInstall'], ['marketUninstall', 'dshMarketUninstall'],
    ['marketCheckUpdates', 'dshMarketCheckUpdates'], ['marketRegistryLatest', 'dshMarketRegistryLatest'],
    ['marketUpdate', 'dshMarketUpdate'],
    ['hostCompatCheck', 'dshHostCompatCheck'], ['hostVersion', 'dshHostVersion'],
    // 写锁 / Node 目录 / patch / 隔离
    ['lockStale', 'dshLockStale'], ['lockClear', 'dshLockClear'], ['pickNodeDir', 'dshPickNodeDir'],
    ['patchList', 'dshPatchList'], ['patchToggle', 'dshPatchToggle'],
    ['isolateCandidates', 'dshIsolateCandidates'], ['isolateApply', 'dshIsolateApply'],
    // 快照备份 / 全量导出
    ['backupList', 'dshBackupList'], ['backupCreate', 'dshBackupCreate'], ['backupRestore', 'dshBackupRestore'],
    ['backupRemove', 'dshBackupRemove'], ['backupSetMeta', 'dshBackupSetMeta'],
    ['backupPrune', 'dshBackupPrune'], ['backupSetKeep', 'dshBackupSetKeep'],
    ['exportPreview', 'dshExportPreview'], ['exportCreate', 'dshExportCreate'], ['exportReveal', 'dshExportReveal'],
  ],
}

test('设置页引用的每个 services.<name>，宿主 module.exports 都要提供', () => {
  const used = refsOf(SERVICES_SRC, 'services')
  const missing = [...used].filter((n) => !SETTINGS_EXPORTS.has(n) && !ALLOW_SERVICES.has(n))
  assert.deepEqual(
    missing.sort(),
    [],
    '前端调了宿主没提供的方法，运行时会 undefined 调用报错；缺口：\n' + missing.join('\n'),
  )
})

test('悬浮窗引用的每个 whaleApi.<name>，floating.js 暴露的 api 都要有', () => {
  const PAGE = read('public/floating-page.js')
  const used = refsOf(PAGE, 'whaleApi')
  const missing = [...used].filter((n) => !FLOAT_API.has(n) && !ALLOW_FLOAT_API.has(n))
  assert.deepEqual(
    missing.sort(),
    [],
    '悬浮窗调了 preload 没暴露的成员；缺口：\n' + missing.join('\n'),
  )
})

test('悬浮窗上报的每个 whale:<x> 通道，主窗 ipc.js 都要监听', () => {
  const sent = floatingSendChannels()
  const listened = channelsOf(HOST_IPC, 'on')
  const missing = [...sent].filter((c) => !listened.has(c))
  assert.deepEqual(
    missing.sort(),
    [],
    '悬浮窗发了宿主没监听的通道，消息会石沉大海；缺口：\n' + missing.join('\n'),
  )
})

test('宿主推给悬浮窗的每个 whale:<x> 通道，floating.js 都要接收', () => {
  // 宿主侧推送散落多处（ipc.js / widget.js / settings.js），全部扫一遍
  const hosts = [...HOST_IPC_FILES, 'public/preload/lib/widget.js', 'public/preload/lib/settings.js']
  const pushed = new Set(hosts.flatMap((f) => [...sentToWidgetChannels(read(f))]))
  const received = channelsOf(read('public/preload/floating.js'), 'on')
  const missing = [...pushed].filter((c) => !received.has(c))
  assert.deepEqual(
    missing.sort(),
    [],
    '宿主往悬浮窗推了它没接收的通道，推送会被静默丢弃；缺口：\n' + missing.join('\n'),
  )
})

test('floating.js 里 on()/emit() 的事件名必须是 handlers 里存在的键', () => {
  const handlers = floatingHandlers()
  const names = floatingEventNames()
  const missing = [...names].filter((n) => !handlers.has(n))
  assert.deepEqual(
    missing.sort(),
    [],
    '事件名没有对应的 handlers 键，on() 会静默丢弃注册、emit() 找不到订阅者；缺口：\n' + missing.join('\n'),
  )
})

test('允许清单里不得有已不存在于两侧的条目（清单不能随代码漂移）', () => {
  const usedSvc = refsOf(SERVICES_SRC, 'services')
  for (const n of ALLOW_SERVICES) {
    assert.ok(usedSvc.has(n), `ALLOW_SERVICES 里的 ${n} 前端已不再引用，应从清单删除`)
  }
  // ALLOW_FLOAT_API 同理：既要在页面被引用，又要真的不在 floating.js 的 api 里
  const usedFloat = refsOf(read('public/floating-page.js'), 'whaleApi')
  for (const n of ALLOW_FLOAT_API) {
    assert.ok(usedFloat.has(n), `ALLOW_FLOAT_API 里的 ${n} 页面已不再引用，应从清单删除`)
    assert.ok(!FLOAT_API.has(n), `ALLOW_FLOAT_API 里的 ${n} 已在 floating.js 暴露，应从清单删除`)
  }
})

test('域命名空间视图存在，且每个键都指向宿主真实提供的平铺方法', () => {
  for (const domain of Object.keys(DOMAIN_VIEWS)) {
    // 域视图允许两种落地写法：module.exports 字面量内的 `dsh: { … }`，或块外的
    // `exported.dsh = Object.fromEntries(...)` 注入。两种都不在 SETTINGS_EXPORTS 键集里时才算缺失
    const injected = new RegExp(`exported\\.${domain}\\s*=`).test(stripComments(read('public/preload/lib/settings.js')))
    assert.ok(SETTINGS_EXPORTS.has(domain) || injected, `宿主 module.exports 缺少域命名空间 ${domain}`)
    const view = domainView(domain)
    assert.ok(view, `settings.js 里找不到 ${domain}: { ... } 域视图，解析契约失败`)
    assert.ok(view.size > 0, `${domain} 域视图为空`)
    const missing = []
    for (const [key, target] of view) {
      // 指向的平铺方法必须真的在 module.exports 上（拼错即运行时 undefined 调用）
      if (!SETTINGS_EXPORTS.has(target)) missing.push(`${domain}.${key} → ${target}（宿主无此方法）`)
    }
    assert.deepEqual(missing.sort(), [], '域视图指向了宿主不提供的方法，运行时会 undefined 调用报错；缺口：\n' + missing.join('\n'))
  }
})

test('域视图的键与登记表完全一致（不漏、不多、不错指）', () => {
  for (const [domain, table] of Object.entries(DOMAIN_VIEWS)) {
    const view = domainView(domain) || new Map()
    const want = new Map(table)
    const got = [...view.keys()].sort()
    const expect = [...want.keys()].sort()
    assert.deepEqual(got, expect, `${domain} 域视图的键与 DOMAIN_VIEWS 登记表不一致 —— 改了视图就要同步登记表`)
    const wrong = [...want].filter(([k, v]) => view.get(k) !== v).map(([k, v]) => `${domain}.${k} 应为 ${v}，实为 ${view.get(k)}`)
    assert.deepEqual(wrong.sort(), [], '域视图指错了宿主方法：\n' + wrong.join('\n'))
  }
})
