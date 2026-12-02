/*
 * store.js 配置读写的「键集完整性」单测（node --test，零依赖）。
 *
 * 为什么单独测这个：配置走的是**三个平行的手写键表**（defaultConfig / readConfig /
 * writeConfig）+ 一个手写的 patchConfig 分支表，四份都是逐键罗列、谁都不引用谁。
 * 漏一处的后果不是抛错，而是**静默的**：
 *   · 加进 defaultConfig 却忘了 patchConfig → 设置页保存后该键永远是默认值（用户改了没反应）
 *   · 加进 readConfig 却忘了 writeConfig → 该键写盘时被丢掉（重启后变回去）
 *   · 加进 writeConfig 却忘了 readConfig → 存了但读不回来（等同没存）
 * 历史实例：defaultConfig 补 ghAccelSrc 时正是靠人工比对才没漏。这里用机器把四份钉在一起。
 *
 * 覆盖：
 *   1. defaultConfig / readConfig（空存储）/ writeConfig 落盘 / patchConfig 回读，四处键集完全一致
 *   2. patchConfig 的逐键分支表覆盖全部配置键 —— 用 fixtures 表强制「加键必须同时加 fixture」
 *   3. patchConfig 只打补丁的键，未传的键保持现值（不是被打回默认）
 *   4. 配置 schema 版本（cfgVersion）：只写盘不回读、老数据补版本号不改值、已最新不重写
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { loadLib } from './helpers/lib.mjs'

// ── 日志目录隔离（2026-11-29）：log.js 模块加载时取 getPath('temp') 当落盘位，
//    旧写法写进用户真实 %TEMP%\whale-debug.log。每文件独占 mkdtemp 目录并清理。──
const LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-log-config-'))
test.after(() => { try { fs.rmSync(LOG_DIR, { recursive: true, force: true }) } catch (_) {} })

// ── utools 桩：store.js 全程用属性访问 utools.dbStorage，挂全局即可（不需要重载模块）──
const store = new Map()
globalThis.utools = {
  getPath: () => LOG_DIR, // log.js 取临时目录
  dbStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, v) },
    removeItem: (k) => { store.delete(k) },
  },
}

const S = loadLib('store')
const { K } = loadLib('constants')

const { defaultConfig, readConfig, writeConfig, patchConfig } = S

// ── 夹具的键集：空存储下 readConfig 应当落回 defaultConfig ──
function clearCfg() { store.delete(K.config) }
function keysOf(o) { return Object.keys(o).sort() }

test('四处键集一致：defaultConfig / readConfig(空存储) / writeConfig(落盘) / readConfig(回读)', () => {
  clearCfg()
  const dft = defaultConfig()
  const dftKeys = keysOf(dft)

  // 空存储：readConfig 必须给出与 defaultConfig 完全相同的键集（键不能少，也不能凭空多）
  assert.deepEqual(keysOf(readConfig()), dftKeys, 'readConfig(空存储) 与 defaultConfig 键集不一致')

  // 落盘：writeConfig 会把 cfgVersion + updatedAt 一并写进去，这时存储里的键 = 配置键 + 这两个元数据
  clearCfg()
  assert.equal(writeConfig(S.patchConfig({})), true)
  const persisted = store.get(K.config)
  assert.deepEqual(
    keysOf(persisted),
    [...dftKeys, 'cfgVersion', 'updatedAt'].sort(),
    'writeConfig 落盘的键集与 defaultConfig 不一致（漏写或多写）',
  )

  // 回读：readConfig 会把 cfgVersion / updatedAt 去掉，键集回到与 defaultConfig 一致
  assert.deepEqual(keysOf(readConfig()), dftKeys, 'readConfig(有存储) 与 defaultConfig 键集不一致')
})

// ── 配置 schema 版本（docs/spec/13-evolution.md §13.5 · P4）──
test('cfgVersion：只写盘不读回，版本元数据不进用户设置', () => {
  clearCfg()
  patchConfig({ scale: 1.3 })
  assert.equal(store.get(K.config).cfgVersion, S.CFG_VERSION, '落盘必须带当前 schema 版本')
  assert.equal(readConfig().cfgVersion, undefined, 'cfgVersion 是存储元数据，不该进 readConfig 返回值')
  assert.equal('cfgVersion' in readConfig(), false)
})

test('cfgVersion：老数据（无版本号）读一次即补写版本，且不改动任何用户值', () => {
  clearCfg()
  // 模拟升级上来的老盘：没有 cfgVersion 键，值都是当前语义
  store.set(K.config, { scale: 1.55, soundOn: false, skin: 'DSniang5' })
  // 先断言「读之前盘上没有版本号」，再读：readConfig 一被调用就会补写版本号
  assert.equal(S.storedCfgVersion(), 0, '无版本号应视为初版之前（0）')
  const before = readConfig()
  const after = readConfig()
  assert.equal(store.get(K.config).cfgVersion, S.CFG_VERSION, '读一次后必须把版本号补上并落盘')
  // 迁移只补版本号，用户值一个都不许变。注意不能拿「首次读」与「再读」比：bubbleOn 的升降级
  // 归一要看盘上的 bubble.on，首次读时盘上还是老形态，写回后才是稳定态 —— 故取第二、三次读比
  assert.deepEqual(readConfig(), after, '补版本号不该改动任何配置值')
  assert.equal(after.scale, before.scale)
  assert.equal(after.soundOn, false, '老值必须原样保留')
  assert.equal(after.skin, 'DSniang5')
})

test('cfgVersion：已是当前版本的配置不再重写（避免每次读都触发一次写盘）', () => {
  clearCfg()
  patchConfig({ scale: 1.3 })
  const stamp = store.get(K.config).updatedAt
  readConfig()
  assert.equal(store.get(K.config).updatedAt, stamp, '版本已是最新时 readConfig 不该触发写盘')
})

test('cfgVersion：非法版本号按 0 处理，空存储不写盘', () => {
  clearCfg()
  for (const bad of ['abc', -1, null, {}, NaN]) {
    store.set(K.config, { scale: 1.3, cfgVersion: bad })
    assert.equal(S.storedCfgVersion(), 0, `非法版本号应视为 0：${String(bad)}`)
    readConfig()
    assert.equal(store.get(K.config).cfgVersion, S.CFG_VERSION, '非法版本号也要被迁到当前版本')
  }
  // 空存储：readConfig 走默认值分支，不落盘（首次保存由 patchConfig / 设置页触发）
  clearCfg()
  readConfig()
  assert.equal(store.has(K.config), false, '空存储读配置不该凭空写盘')
})

// ── patchConfig 逐键覆盖：每个配置键都必须有一份「能让它变」的夹具 ──
// 值和当前默认不同即可，不追求语义正确（patchConfig 会把非法值归一，只要结果不等于原值就说明这条分支生效）。
// models / mainModelId 需要成对出现（mainModelId 要指向 models 里存在的 id），见下面的 special 处理。
const PATCH_FIXTURES = {
  scale: { scale: 2 }, vol: { vol: 0.1 }, soundOn: { soundOn: false }, soundSet: { soundSet: 'custom' },
  usageMode: { usageMode: 'token' }, peakMode: { peakMode: 'liangwen' }, peakRemindOn: { peakRemindOn: false },
  bubbleOn: { bubbleOn: false }, menuBtn: { menuBtn: false }, onTop: { onTop: false },
  hideAmounts: { hideAmounts: true },
  // 极简模式：默认 false，夹具取反
  liteMode: { liteMode: true },
  lowAlertOn: { lowAlertOn: false }, lowAlertAmount: { lowAlertAmount: 123 }, budgetOn: { budgetOn: true },
  budgetAmount: { budgetAmount: 55 }, dropAlertOn: { dropAlertOn: true }, dropAlertAmount: { dropAlertAmount: 66 },
  remindSec: { remindSec: 5 }, quietOn: { quietOn: true },
  quietFrom: { quietFrom: '01:02' }, quietTo: { quietTo: '03:04' }, timeBubbleOn: { timeBubbleOn: false },
  updateCheckOn: { updateCheckOn: true }, dragLock: { dragLock: true }, enterMode: { enterMode: 'widget' },
  timerNotifyOn: { timerNotifyOn: false }, timerMailOn: { timerMailOn: false }, timerPersistOn: { timerPersistOn: false },
  timerMode: { timerMode: 'down' }, timerSec: { timerSec: 300 }, timerAt: { timerAt: '06:07' },
  timerNote: { timerNote: '打个招呼' }, timerBreakMin: { timerBreakMin: 9 }, timerRemindSec: { timerRemindSec: 15 },
  timerBubblePin: { timerBubblePin: false }, timerBubbleOnly: { timerBubbleOnly: false },
  // 快捷时长四档：默认 [15,25,45,60]，夹具给一组全不同的合法值
  timerPresets: { timerPresets: [10, 20, 30, 40] },
  // 番茄循环：默认 timerPomoOn=false，夹具取反；数值键给合法范围内的非默认值
  timerPomoOn: { timerPomoOn: true }, timerLongBreakMin: { timerLongBreakMin: 20 },
  timerLongEvery: { timerLongEvery: 6 },
  // 到点自动衔接下一条待办：默认 false，夹具取反
  todoAutoNext: { todoAutoNext: true },
  // 专注与待办：唯一总开关，默认 todoOn=false，夹具取反
  todoOn: { todoOn: true },
  // 每日专注目标：默认 0（关闭），夹具给一个合法值
  focusGoal: { focusGoal: 8 },
  // 下班倒计时十二键：默认关闭 / 09:00–18:00 / 周一至周五 / 显示秒 / 外圈进度圈 / 上班倒计时圈关 / 12 小时制关 / 发薪日 10 号 / 时薪未配置
  offworkOn: { offworkOn: true }, offworkStart: { offworkStart: '08:30' },
  offworkEnd: { offworkEnd: '19:00' }, offworkDays: { offworkDays: [0, 6] },
  offworkShowSec: { offworkShowSec: false }, offworkRing: { offworkRing: false },
  offworkBeforeRing: { offworkBeforeRing: true },
  // 倒计时页时钟 12 小时制：默认 false，夹具取反
  offworkClock12: { offworkClock12: true },
  offworkWeekendOn: { offworkWeekendOn: true },
  offworkPaydayOn: { offworkPaydayOn: true }, offworkPaydayDay: { offworkPaydayDay: 25 },
  offworkHourlyWage: { offworkHourlyWage: 50 },
  guideDone: { guideDone: true },
  dshNodeDir: { dshNodeDir: 'C:\\node' }, dshKeepAlive: { dshKeepAlive: true },
  // 崩溃自动重启（默认 false，夹具取 true 才算「改过」）
  dshAutoRestart: { dshAutoRestart: true },
  // 以管理员身份启动（默认 false，夹具取 true 才算「改过」）
  dshElevated: { dshElevated: true },
  dshPort: { dshPort: 4080 },
  dshRegistry: { dshRegistry: 'https://example.com/npm' }, dshVersion: { dshVersion: '1.2.3' },
  dshReinstall: { dshReinstall: true }, dshNoOpen: { dshNoOpen: false },
  // 「打开 Web UI」用哪个浏览器：默认 builtin，夹具取 external 才算「改过」
  dshOpenIn: { dshOpenIn: 'external' },
  dshMarketUrl: { dshMarketUrl: 'https://example.com/cat' }, dshMarketMirror: { dshMarketMirror: false },
  dshMarketRegistry: { dshMarketRegistry: 'https://example.com/reg' }, dshMarketOfficial: { dshMarketOfficial: true },
  dshExportCred: { dshExportCred: true }, dshExportNoMod: { dshExportNoMod: false },
  avoidTaskbar: { avoidTaskbar: false }, edgeTop: { edgeTop: 11 }, edgeRight: { edgeRight: 12 },
  edgeBottom: { edgeBottom: 13 }, edgeLeft: { edgeLeft: 14 }, scrollGapOn: { scrollGapOn: true },
  scrollGapPx: { scrollGapPx: 33 }, snapMode: { snapMode: 'off' }, snapRatio: { snapRatio: 40 },
  opacity: { opacity: 66 }, passThrough: { passThrough: true }, skin: { skin: 'custom' },
  theme: { theme: 'dark' }, uiMode: { uiMode: 'light' }, bgMode: { bgMode: 'deep' },
  bootIntroOn: { bootIntroOn: true }, bootIntroClean: { bootIntroClean: true },
  bgMediaId: { bgMediaId: 'mabc' }, bgScrim: { bgScrim: 20 }, bgBlur: { bgBlur: 8 },
  bgVignette: { bgVignette: 60 }, bgFit: { bgFit: 'contain' }, bgFocusX: { bgFocusX: 30 },
  bgFocusY: { bgFocusY: 70 }, bgZoom: { bgZoom: 120 },
  bgBrightness: { bgBrightness: 110 }, bootIntroSource: { bootIntroSource: 'css' },
  bootIntroMediaId: { bootIntroMediaId: 'mxyz' },
  // 拖拽台词：默认 null（用内置文案），随便给一条非空串即可判为「改过」
  bubbleDwell: { bubbleDwell: 12 }, dragLines: { dragLines: ['改过的拖拽台词'] }, tapAdvance: { tapAdvance: true },
  // 新按压气泡模型：默认 { v:1, on:false, items:[], lib:[] ... }，随便开一个总开关即可判为「改过」
  bubble: { bubble: { v: 1, on: true, items: [], lib: [], tapAdvance: true, dwell: 9, dragLines: '改过的拖拽台词' } },
  alerts: { alerts: { low: '改过的低额模板' } },
  // 0 是合法音量（静音），夹具特意用 0 而不是随便一个非默认值，防止解析侧用 || 兜底把 0 吃掉
  alertVols: { alertVols: { low: { vol: 0, volSet: true }, peak: { vol: 0.25 } } },
  quotaTotal: { quotaTotal: 88 },
  quotaReset: { quotaReset: 'never' }, tokenPrice: { tokenPrice: { on: true, cur: 'USD', rate: 7.5, hit: 1, miss: 2, out: 3 } },
  historyKeepDays: { historyKeepDays: 400 }, dshBackupKeep: { dshBackupKeep: 33 },
  ghAccelOn: { ghAccelOn: true }, ghAccelIps: { ghAccelIps: [{ domain: 'github.com', ip: '1.2.3.4' }] },
  ghAccelRefreshedAt: { ghAccelRefreshedAt: 1700000000000 }, ghAccelSrc: { ghAccelSrc: { doh: false } },
  skinPackSrc: { skinPackSrc: 'https://example.com/' },
  randomIncludeBuiltin: { randomIncludeBuiltin: false },
  notifySystemOn: { notifySystemOn: false }, notifyMailOn: { notifyMailOn: true },
  notifyFeedbackMailOn: { notifyFeedbackMailOn: true },
  debugTools: { debugTools: true },
  // 诊断日志落盘开关（v1.19.0，默认关：正式版不再长期留日志文件）
  debugLogOn: { debugLogOn: true },
  mailFrom: { mailFrom: 'a@b.c' }, mailTo: { mailTo: 'd@e.f' },
  mailFromName: { mailFromName: '改过的发件名' }, mailSubjectPrefix: { mailSubjectPrefix: '[改]' },
  // DeepSeek 对话页（挂件菜单入口）：默认都是空串（= 内置裸地址），夹具给非空才算「改过」
  dsChatUrl: { dsChatUrl: 'https://chat.deepseek.com/?search=1' },
  dsChatPrompt: { dsChatPrompt: '改过的预设问题' },
  // models / mainModelId 必须一起给：mainModelId 指向不存在的 id 会被判失效回默认
  models: {
    models: [{ id: 'zzz', vendor: 'x', name: '测试模型', base: 'https://x.example', key: '' }],
    mainModelId: 'zzz',
  },
  // 自定义显示：隐藏的 Tab 和卡片 + Tab 顺序 + 置顶卡片
  hiddenTabs: { hiddenTabs: ['dev'] },
  hiddenCards: { hiddenCards: ['help', 'about'] },
  tabOrder: { tabOrder: ['help', 'dev'] },
  pinnedCards: { pinnedCards: ['models', 'notify'] },
  // 卡片自定义顺序 / 每卡默认折叠 / 折叠记忆开关：前两者默认空对象，后者默认 true
  cardOrder: { cardOrder: { usage: ['models', 'notify'] } },
  foldDefaults: { foldDefaults: { look: false } },
  foldRemember: { foldRemember: false },
  // 切分组记忆滚动位置：默认 false，夹具取反
  tabScrollKeep: { tabScrollKeep: true },
  // 外圈画法：默认 standard / 跟随主题开，夹具取另一档才能验证分支真的改动
  ringWidth: { ringWidth: 'thick' }, ringFollowTheme: { ringFollowTheme: false },
}

test('patchConfig 的逐键分支表覆盖全部配置键（加键必须同时加夹具）', () => {
  // mainModelId 的夹具与 models 合并成一条（mainModelId 必须指向 models 里存在的 id 才生效），
  // 所以 fixtures 里有 models 无独立的 mainModelId —— 两边都按「去掉 mainModelId」比较
  const dftKeys = keysOf(defaultConfig()).filter((k) => k !== 'mainModelId')
  const fixtureKeys = keysOf(PATCH_FIXTURES).filter((k) => k !== 'mainModelId')
  const missing = dftKeys.filter((k) => !fixtureKeys.includes(k))
  const extra = fixtureKeys.filter((k) => !dftKeys.includes(k))
  assert.deepEqual(missing, [], `这些配置键还没有 patchConfig 夹具（多半是忘了在 patchConfig 里加分支）：${missing}`)
  assert.deepEqual(extra, [], `这些夹具没有对应的配置键（键被删了但夹具没删）：${extra}`)
})

test('patchConfig 逐键生效：每个夹具都能真的改动对应配置键', () => {
  for (const key of keysOf(PATCH_FIXTURES)) {
    clearCfg()
    const before = readConfig()
    const after = patchConfig(PATCH_FIXTURES[key])
    if (key === 'models' || key === 'mainModelId') {
      assert.equal(after.mainModelId, 'zzz', '同时传 models + mainModelId 时主显示模型未生效')
      assert.equal(after.models.length, 1, 'models 未写入')
      continue
    }
    assert.notDeepEqual(after[key], before[key], `patchConfig 对 ${key} 的补丁没有生效`)
    // 只打补丁的键，其余键保持现值（不是被打回默认）
    assert.deepEqual(before[key], defaultConfig()[key], `夹具前置假设失效：${key} 的默认值变了，请同步 PATCH_FIXTURES`)
  }
})

test('skin 归一化：共享角色 / 历史内置 id 原样保留，非法值才回默认', () => {
  // 换电脑场景：dbStorage 跟着账号同步了，userData/whale-skins 却不会 ——
  // 配置里的形象 id 若被打回默认，等于把用户的选择悄悄改掉。所以「本机没有这张图」
  // 不属于归一化该管的事，只要 id 形态合法就保留（缺图提示由设置页负责）
  for (const id of ['DSniang1', 'DSniang5', 's34330e4aba', 'Q1', 'k1a2b3c4d', 'custom']) {
    clearCfg()
    assert.equal(patchConfig({ skin: id }).skin, id, `合法形象 id 被改写了：${id}`)
  }
  // 老配置的两个别名仍要映射过去（否则升级后形象自己变了）
  clearCfg()
  assert.equal(patchConfig({ skin: 'whale' }).skin, 'DSniang1')
  clearCfg()
  assert.equal(patchConfig({ skin: 'whale2' }).skin, 'DSniang02')
  // 会拼进文件名的字符一律不放过：含路径分隔符 / 点 / 空串 / 超长都回默认
  for (const bad of ['../evil', 'a/b', 'x.png', '', null, 123, 'x'.repeat(41)]) {
    clearCfg()
    assert.equal(patchConfig({ skin: bad }).skin, 'DSniang1', `非法形象 id 应回默认：${String(bad)}`)
  }
})

test('patchConfig 只改传入的键，未传的键保持现值', () => {
  clearCfg()
  // 1.6 不是整档倍率（15 档步长 (2.5-0.6)/14 ≈ 0.13571，档位 8 才是 1.55），会被吸附到最近档
  patchConfig({ scale: 1.6, quietOn: true, mailTo: 'x@y.z' })
  const cfg = readConfig()
  // 打过的键是新值
  assert.equal(cfg.scale, S.normScale(1.6, 1.3))
  assert.equal(cfg.quietOn, true)
  assert.equal(cfg.mailTo, 'x@y.z')
  // 没打过的键 = 默认值（尤其别被 patchConfig 顺手清零）
  assert.equal(cfg.opacity, defaultConfig().opacity)
  assert.equal(cfg.vol, defaultConfig().vol)
  assert.equal(cfg.timerSec, defaultConfig().timerSec)
  assert.equal(cfg.mailSubjectPrefix, defaultConfig().mailSubjectPrefix)
})

test('alertVols 逐槽归一化：0 是合法音量、volSet 严格布尔位、非法值回现值', () => {
  clearCfg()
  // 独立音量：vol 钳 0–1，volSet 只认 === true；部分槽位缺省回现值（首次 patch 时是默认值）
  let after = patchConfig({ alertVols: { low: { vol: 0, volSet: true }, budget: { vol: 2.5 }, peak: { vol: 'abc' }, pass: { volSet: 'yes' } } })
  assert.deepEqual(after.alertVols.low, { vol: 0, volSet: true }, 'vol=0 必须保留（|| 兜底会把它吃掉）')
  assert.equal(after.alertVols.budget.vol, 1, 'vol 越上界应钳到 1')
  assert.equal(after.alertVols.peak.vol, 1, 'vol 非数值应回兜底值')
  assert.equal(after.alertVols.pass.volSet, false, 'volSet 非 true 一律视为未设置')
  // volSet:true 会话间持久；已知现值上做「只给 vol 不给 volSet」的补丁，volSet 回落到 false 而不是沿用
  clearCfg()
  patchConfig({ alertVols: { low: { vol: 0.3, volSet: true } } })
  after = patchConfig({ alertVols: { low: { vol: 0.6 } } })
  assert.deepEqual(after.alertVols.low, { vol: 0.6, volSet: false }, 'volSet 缺省应回 false（补丁未整槽给 volSet 就不算独立生效）')
})

test('patchConfig 非法值不写入（保持现值），不抛错', () => {
  clearCfg()
  const before = readConfig()
  const after = patchConfig({ remindSec: 7, timerRemindSec: 3, timerAt: '99:99', timerMode: 'bogus', snapMode: 'bogus', scale: 9999 })
  assert.equal(after.remindSec, before.remindSec, 'remindSec 非法档位应保持现值')
  assert.equal(after.timerRemindSec, before.timerRemindSec, 'timerRemindSec 非法档位应保持现值')
  assert.equal(after.timerAt, before.timerAt, 'timerAt 非法格式应保持现值')
  assert.equal(after.timerMode, before.timerMode, 'timerMode 非法值应保持现值')
  assert.equal(after.snapMode, before.snapMode, 'snapMode 非法值应保持现值')
  assert.equal(after.scale, 2.5, 'scale 越界应夹到 MAX_SCALE(2.5)')
})

test('scale 归一到整数档：越界夹取 + 非整档吸附到最近档（1.3 这类旧值不再落盘）', () => {
  clearCfg()
  const { MIN_SCALE, MAX_SCALE, SCALE_STEPS } = loadLib('constants')
  const step = (MAX_SCALE - MIN_SCALE) / (SCALE_STEPS - 1)
  // 档位 k 的倍率 = MIN_SCALE + (k-1)*step，第 6 档才是「1.3」这位数的家
  assert.equal(S.normScale(3, 1), MAX_SCALE, '越上界夹到 MAX_SCALE')
  assert.equal(S.normScale(0.1, 1), MIN_SCALE, '越下界夹到 MIN_SCALE')
  // 恰好落在档位上的值原样保留（含浮点累积误差影响不到整数档）
  assert.equal(S.normScale(MIN_SCALE + 5 * step, 1), MIN_SCALE + 5 * step)
  // 非整档（1.3 是档位 6.15…）吸附到最近档，且结果必是某个整数档倍率
  for (const v of [1.3, 1.6, 0.75, 2.11]) {
    const snapped = S.normScale(v, 1)
    const k = Math.round((snapped - MIN_SCALE) / step) + 1
    assert.ok(Math.abs((snapped - MIN_SCALE) / step + 1 - k) < 1e-9, `normScale(${v}) 未落在整数档上`)
    assert.ok(Math.abs(snapped - v) <= step / 2 + 1e-9, `normScale(${v}) 偏离超过半档`)
  }
  // 旧存储里躺着非整档倍率时，readConfig 读出来也必须是整档
  clearCfg()
  store.set(K.config, { ...defaultConfig(), scale: 1.3 })
  const cfg = readConfig()
  const k = Math.round((cfg.scale - MIN_SCALE) / step) + 1
  assert.equal(cfg.scale, MIN_SCALE + (k - 1) * step, 'readConfig 未把旧的非整档 scale 吸附到整档')
})

test('timerAt 必须是合法的 24 小时时刻（99:99 曾能一路写进配置）', () => {
  clearCfg()
  // 越界的时 / 分必须被拒（挂件把它塞进 <input type="time">，非法值会让 .value 清空、定时刻静默失效）
  for (const bad of ['99:99', '24:00', '12:60', '7:5', 'abc', '', '07:30:00']) {
    clearCfg()
    assert.equal(patchConfig({ timerAt: bad }).timerAt, '07:30', `timerAt=${JSON.stringify(bad)} 应回默认`)
  }
  // 合法值保留，且补零成两位（与 quietFrom / quietTo 同一口径）
  assert.equal(patchConfig({ timerAt: '06:07' }).timerAt, '06:07')
  assert.equal(patchConfig({ timerAt: '6:07' }).timerAt, '06:07')
  assert.equal(patchConfig({ timerAt: '23:59' }).timerAt, '23:59')
})

test('timerPresets 归一化：固定 4 档、1–600 分钟、缺项补默认、多项截断', () => {
  clearCfg()
  assert.deepEqual(readConfig().timerPresets, [15, 25, 45, 60], '默认应为四档 15/25/45/60')
  // 合法值原样保留（取整后）
  let cfg = patchConfig({ timerPresets: [5, 30, 90, 120] })
  assert.deepEqual(cfg.timerPresets, [5, 30, 90, 120])
  // 越界夹到 1–600、小数取整、非法项回该位置默认（挂件把每档都渲染成按钮，不能出现 0 分 / NaN）
  cfg = patchConfig({ timerPresets: [0, 601, 12.6, 'abc'] })
  assert.deepEqual(cfg.timerPresets, [1, 600, 13, 60])
  // 缺项补默认、多项截掉：永远 4 个，挂件 chips 不会换行或变少
  cfg = patchConfig({ timerPresets: [10, 20] })
  assert.deepEqual(cfg.timerPresets, [10, 20, 45, 60])
  cfg = patchConfig({ timerPresets: [10, 20, 30, 40, 50] })
  assert.deepEqual(cfg.timerPresets, [10, 20, 30, 40])
  // 非数组不写入（保持现值）——与 tabOrder / pinnedCards 同一条坑
  cfg = patchConfig({ timerPresets: '15,25' })
  assert.deepEqual(cfg.timerPresets, [10, 20, 30, 40])
})

test('tabOrder 归一化：去空串 / 去重 / 只留字符串 / 上限 32 条', () => {
  clearCfg()
  // 去空串与纯空白、去重（保留首次出现的位置）、非字符串一律丢
  let cfg = patchConfig({ tabOrder: ['dev', '', '  ', 'help', 'dev', 3, null, 'dev'] })
  assert.deepEqual(cfg.tabOrder, ['dev', 'help'])
  // 首尾空白会被 trim
  cfg = patchConfig({ tabOrder: [' dev ', '\thelp\n'] })
  assert.deepEqual(cfg.tabOrder, ['dev', 'help'])
  // 条数上限 32：超出部分截掉（防手改配置塞出超长数组）
  const many = Array.from({ length: 50 }, (_, i) => `t${i}`)
  cfg = patchConfig({ tabOrder: many })
  assert.equal(cfg.tabOrder.length, 32)
  // 非数组不写入（保持现值）；空数组 = 恢复默认顺序
  cfg = patchConfig({ tabOrder: 'dev' })
  assert.equal(cfg.tabOrder.length, 32, '非数组应保持现值')
  cfg = patchConfig({ tabOrder: [] })
  assert.deepEqual(cfg.tabOrder, [])
})

test('pinnedCards 归一化：与 tabOrder 同一套口径（去空 / 去重 / 上限 32 / 非数组不写）', () => {
  clearCfg()
  let cfg = patchConfig({ pinnedCards: ['models', '', '  ', 'notify', 'models', 5, null] })
  assert.deepEqual(cfg.pinnedCards, ['models', 'notify'])
  cfg = patchConfig({ pinnedCards: [' models ', '\tnotify\n'] })
  assert.deepEqual(cfg.pinnedCards, ['models', 'notify'])
  const many = Array.from({ length: 50 }, (_, i) => `c${i}`)
  assert.equal(patchConfig({ pinnedCards: many }).pinnedCards.length, 32)
  // 非数组不写入（保持现值）——与 tabOrder 同一条坑：传字符串曾被当成空数组清空
  assert.equal(patchConfig({ pinnedCards: 'models' }).pinnedCards.length, 32)
  assert.deepEqual(patchConfig({ pinnedCards: [] }).pinnedCards, [])
  // 与 tabOrder 互不干扰：置顶不改分组顺序，分组顺序也不改置顶
  cfg = patchConfig({ pinnedCards: ['usage'], tabOrder: ['help'] })
  assert.deepEqual(cfg.pinnedCards, ['usage'])
  assert.deepEqual(cfg.tabOrder, ['help'])
})

test('cardOrder 归一化：只留字符串 / 去空去重 / 空组丢弃 / 组数与组内长度都有上限', () => {
  clearCfg()
  let cfg = patchConfig({ cardOrder: { usage: ['models', '', '  ', 'notify', 'models', 5, null] } })
  assert.deepEqual(cfg.cardOrder, { usage: ['models', 'notify'] })
  // 空数组的组直接丢弃，不留「这组自定义过」的假记录
  cfg = patchConfig({ cardOrder: { usage: [], look: ['pageVisual'] } })
  assert.deepEqual(cfg.cardOrder, { look: ['pageVisual'] })
  // 组内上限 64
  const many = Array.from({ length: 80 }, (_, i) => `c${i}`)
  assert.equal(patchConfig({ cardOrder: { usage: many } }).cardOrder.usage.length, 64)
  // 组数上限 16
  const tabs = {}
  for (let i = 0; i < 30; i++) tabs[`t${i}`] = ['a']
  assert.equal(Object.keys(patchConfig({ cardOrder: tabs }).cardOrder).length, 16)
  // 非对象 / 数组不写入（保持现值），与 tabOrder / pinnedCards 同一条坑
  cfg = patchConfig({ cardOrder: { usage: ['models'] } })
  assert.deepEqual(patchConfig({ cardOrder: 'usage' }).cardOrder, { usage: ['models'] })
  assert.deepEqual(patchConfig({ cardOrder: ['usage'] }).cardOrder, { usage: ['models'] })
  assert.deepEqual(patchConfig({ cardOrder: {} }).cardOrder, {})
})

test('foldDefaults / foldRemember 归一化：值必须布尔、非布尔不写入、缺键按开启', () => {
  clearCfg()
  assert.equal(readConfig().foldRemember, true, 'foldRemember 默认开')
  let cfg = patchConfig({ foldDefaults: { look: false, usage: 'no', '  ': true, models: true } })
  assert.deepEqual(cfg.foldDefaults, { look: false, models: true }, '非布尔值与空键要剔掉')
  // 非对象不写入（保持现值）
  cfg = patchConfig({ foldDefaults: { look: false } })
  assert.deepEqual(patchConfig({ foldDefaults: true }).foldDefaults, { look: false })
  assert.deepEqual(patchConfig({ foldDefaults: [] }).foldDefaults, { look: false })
  // foldRemember 只认布尔：字符串 / 数字都不翻面
  assert.equal(patchConfig({ foldRemember: false }).foldRemember, false)
  assert.equal(patchConfig({ foldRemember: 'false' }).foldRemember, false)
  assert.equal(patchConfig({ foldRemember: true }).foldRemember, true)
})

test('patchConfig 写失败时抛错（不让调用方以为保存成功）', () => {
  clearCfg()
  const savedSet = globalThis.utools.dbStorage.setItem
  globalThis.utools.dbStorage.setItem = () => { throw new Error('quota exceeded') }
  try {
    assert.throws(() => patchConfig({ vol: 0.5 }), /写配置失败/)
  } finally {
    globalThis.utools.dbStorage.setItem = savedSet
  }
})

test('patchConfig 传非对象当空补丁：不抛错，键集与默认一致', () => {
  clearCfg()
  for (const bad of [null, undefined, 42, 'x', []]) {
    clearCfg()
    const cfg = patchConfig(bad)
    assert.deepEqual(keysOf(cfg), keysOf(defaultConfig()))
  }
})
