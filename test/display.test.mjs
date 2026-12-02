/*
 * 自定义显示（src/constants/display.ts）的纯函数单测（node --test）。
 *
 * 阈值为什么这么测：
 *   - sortByOrder / isCardHidden / pinnedInTab 都是 App.vue 与 DisplayManager 共用的判定，
 *     两处若各写一份必然漂移（历史上 Tab 可见性就写过三套），所以这里把口径钉死。
 *   - pinnedInTab 是「置顶区标题」与「置顶计数」的唯一来源，顺序必须等于用户点击顺序，
 *     隐藏的卡（自身被藏 / 分组被藏）必须被剔除 —— 否则标题里会冒出看不见的卡片名。
 *   - 最后一条把「SEARCH_INDEX 的组内声明序 == 模板里卡片的先后」钉死：DisplayManager 的卡片列表
 *     与搜索命中顺序都按 SEARCH_INDEX 声明序输出，漂移后弹窗里的顺序会和主界面实际顺序对不上，
 *     用户按弹窗里的位置去找卡会找错；这类错位肉眼极难发现。
 *
 * 用 Node 原生类型剥离直接 import .ts（Node 24+），不引入额外依赖。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import {
  CARD_FOLDS, CORE_CARDS, CORE_TABS, FOLD_DEFAULTS, MERGED_CARD_ROOT, SEARCH_INDEX, TABS,
  allFoldDefaults, cardRootKey, isCardHidden, pinnedInTab, sortByOrder, sortCardsByOrder,
} from '../src/constants/display.ts'

// Tab 默认顺序是产品决策（高频组靠前），不是随手排的：
// 外观固定第一（冷启动落点），用量承载余额 / 模型 / 通知 / 专注，资源次之；
// 数据含凭据与备份，排在低频的窗口之前。改顺序就一起改本测试与 README / 规格。
test('Tab 默认顺序：外观 → 用量 → 资源 → 数据 → 窗口 → 帮助 → 开发者', () => {
  assert.deepEqual(TABS.map((t) => t.key), ['look', 'usage', 'assets', 'data', 'window', 'help', 'dev'])
})

test('CORE_TABS 由 CORE_CARDS 反查得出，不另抄名单', () => {
  const expect = [...new Set(CORE_CARDS.map((k) => SEARCH_INDEX[k].tab))].sort()
  assert.deepEqual([...CORE_TABS].sort(), expect)
})

test('isCardHidden：卡片自藏 / 所在分组被藏都算看不见', () => {
  assert.equal(isCardHidden([], [], 'models'), false)
  assert.equal(isCardHidden([], ['models'], 'models'), true)
  // 分组被藏：组内每张卡都算看不见
  assert.equal(isCardHidden(['usage'], [], 'notify'), true)
  assert.equal(isCardHidden(['usage'], [], 'window'), false)
  // 未知 key 不被误判
  assert.equal(isCardHidden(['usage'], ['usage'], 'no-such-card'), false)
})

test('sortByOrder：order 内按 order 排，order 外的补在后面且保持原序', () => {
  const items = ['a', 'b', 'c', 'd']
  assert.deepEqual(sortByOrder(items, ['c', 'a'], (x) => x), ['c', 'a', 'b', 'd'])
  // 空 order / 未定义 = 原样返回（默认顺序）
  assert.deepEqual(sortByOrder(items, [], (x) => x), items)
  assert.deepEqual(sortByOrder(items, undefined, (x) => x), items)
  // 不修改入参
  assert.deepEqual(items, ['a', 'b', 'c', 'd'])
})

test('pinnedInTab：只留本组、可见的置顶卡，顺序 = 用户点击顺序', () => {
  // models / notify / usage 同属 usage 组：全可见时顺序与 pinnedCards 一致
  assert.deepEqual(pinnedInTab(['models', 'notify', 'usage'], 'usage', [], []), ['models', 'notify', 'usage'])
  // 跨组卡不出现在别的组里（window 卡不会跑到 usage 组的置顶区）
  assert.deepEqual(pinnedInTab(['models', 'window'], 'usage', [], []), ['models'])
  // 卡片自己被藏 → 剔除
  assert.deepEqual(pinnedInTab(['models', 'usage'], 'usage', [], ['usage']), ['models'])
  // 分组被整体藏 → 全剔除（置顶仍保留在配置里，恢复显示后自动回到组首）
  assert.deepEqual(pinnedInTab(['models', 'usage'], 'usage', ['usage'], []), [])
  // 空 / 未定义 = 无置顶
  assert.deepEqual(pinnedInTab([], 'usage', [], []), [])
  assert.deepEqual(pinnedInTab(undefined, 'usage', [], []), [])
  // 不修改入参
  const pinned = ['models', 'usage']
  pinnedInTab(pinned, 'usage', [], ['usage'])
  assert.deepEqual(pinned, ['models', 'usage'])
})

test('pinnedInTab：合并卡按卡根去重并归一（focus / timer 只算一张）', () => {
  // 历史配置可能把合并卡存成 timer，甚至两个键都在：置顶区只能出现一次，且统一成卡根代表键
  assert.deepEqual(pinnedInTab(['timer'], 'usage', [], []), ['focus'])
  assert.deepEqual(pinnedInTab(['focus', 'timer'], 'usage', [], []), ['focus'])
  assert.deepEqual(pinnedInTab(['timer', 'models'], 'usage', [], []), ['focus', 'models'])
  // 藏掉任一同根键都等于这张合并卡被藏（不能只藏半张卡）
  assert.deepEqual(pinnedInTab(['timer'], 'usage', [], ['focus']), [])
  assert.deepEqual(pinnedInTab(['focus'], 'usage', [], ['timer']), [])
})

// 「恢复默认」把配置里的默认值删掉时，只遍历新表会漏掉被移除的键：
// 两个方向都不能少 —— 要推送回组件代码默认值（不能写 undefined），也要清掉旧缓存
test('useFold.setFoldPrefs 恢复默认：按新旧键并集处理', () => {
  const src = readFileSync(path.join(root, 'src/composables/useFold.ts'), 'utf8')
  assert.match(src, /new Set\(\[\.\.\.Object\.keys\(prev\),\s*\.\.\.Object\.keys\(next\.defaults\)\]\)/)
  assert.match(src, /it\.state\.open = has \? !!open : it\.defaultOpen/)
})

// —— 模板顺序 == SEARCH_INDEX 组内声明序 ——
// 做法：按出现顺序扫 App.vue 模板里的「卡片锚点 + 视图组件」，视图组件再展开成它内部的卡片锚点
// （资源组 4 张卡在 AssetsView 里，AccelView / AssetsView 还是 defineAsyncComponent 引入的）。
// 得到真实模板顺序后，按 Tab 分组与 SEARCH_INDEX 的声明序逐组比对。
const root = path.resolve(import.meta.dirname, '..')
const readSrc = (p) => readFileSync(path.join(root, p), 'utf8')
const stripComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '')
// 一次扫出「<section ... data-search="key">」与「<PascalCase 组件」
const CARD_TOKEN = /<section\b[^>]*\bdata-search="([A-Za-z0-9_]+)"[^>]*>|<([A-Z][A-Za-z0-9]*)\b/g

function templateOf(appSrc) {
  const noCode = appSrc.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '')
  const m = noCode.match(/<template>([\s\S]*)<\/template>/)
  assert.ok(m, 'App.vue 里找不到根 <template>')
  return stripComments(m[1])
}

// 组件名 → views 下的文件名：静态 import 与 defineAsyncComponent 两种写法都要认
function viewMapOf(appSrc) {
  const map = new Map()
  for (const m of appSrc.matchAll(/import\s+(\w+)\s+from\s+'\.\/views\/(\w+)\.vue'/g)) map.set(m[1], m[2])
  for (const m of appSrc.matchAll(/const\s+(\w+)\s*=\s*defineAsyncComponent\([^;]*?import\('\.\/views\/(\w+)\.vue'\)/g)) map.set(m[1], m[2])
  return map
}

function templateCardOrder() {
  const appSrc = readSrc('src/App.vue')
  const views = viewMapOf(appSrc)
  // 视图文件只取 SFC 的 <template> 段：<script> 里的 import 注释与类型名（SoundRole / MediaItem…）
  // 会被 PascalCase 规则误认成组件，展开后扫进并不存在的「卡片」，顺序断言便失真。
  // 与 gen-search-index.mjs 的 templateOf 同口径。
  const viewTemplate = (file) => {
    const raw = readSrc(file)
    const m = raw.match(/<template>([\s\S]*)<\/template>/)
    return stripComments(m ? m[1] : raw)
  }
  // 视图内部也可能有「整卡组件」（如 AssetsView 里的 MediaCard），故递归展开：
  // 显式相对路径 import 的按同目录解析，不存在则视为纯 UI 组件跳过
  const walk = (file, cards) => {
    const dir = path.posix.dirname(file)
    for (const m of viewTemplate(file).matchAll(CARD_TOKEN)) {
      if (m[1]) { cards.push(m[1]); continue }
      let target = views.has(m[2]) ? `src/views/${views.get(m[2])}.vue` : null
      if (!target && existsSync(path.join(root, dir, `${m[2]}.vue`))) target = `${dir}/${m[2]}.vue`
      if (target) walk(target, cards)
    }
    return cards
  }
  const cards = []
  for (const m of templateOf(appSrc).matchAll(CARD_TOKEN)) {
    if (m[1]) { cards.push(m[1]); continue }
    const file = views.get(m[2])
    if (!file) continue // 纯 UI 组件（DisplayManager / SkinCropper 等），不含卡片锚点
    walk(`src/views/${file}.vue`, cards)
  }
  return cards
}

test('SEARCH_INDEX 的组内声明序 == 模板里卡片的先后（弹窗列表 / 搜索顺序与界面一致）', () => {
  const order = templateCardOrder()
  // 每张卡在模板里只出现一次，且与 SEARCH_INDEX 的键集合完全一致
  assert.equal(new Set(order).size, order.length, `模板里卡片锚点重复：${order.join(', ')}`)
  assert.deepEqual([...order].sort(), Object.keys(SEARCH_INDEX).sort(), '模板里的卡片集合与 SEARCH_INDEX 键集合不一致')
  // 逐 Tab 比对：排序只在同组内比较，所以只要求组内相对顺序一致
  const byTab = new Map()
  for (const k of order) {
    const tab = SEARCH_INDEX[k].tab
    if (!byTab.has(tab)) byTab.set(tab, [])
    byTab.get(tab).push(k)
  }
  for (const [tab, keys] of byTab) {
    const declared = Object.keys(SEARCH_INDEX).filter((k) => SEARCH_INDEX[k].tab === tab)
    assert.deepEqual(keys, declared, `${tab} 组：模板顺序与 SEARCH_INDEX 声明序不一致`)
  }
})

// —— 卡片自定义顺序 / 默认折叠 ——
test('CARD_FOLDS 覆盖全部卡片，合并卡共用同一个折叠键', () => {
  assert.deepEqual(Object.keys(CARD_FOLDS).sort(), Object.keys(SEARCH_INDEX).sort(), '每张卡都要有折叠键，否则弹窗里设不了默认展开态')
  assert.equal(CARD_FOLDS.focus, CARD_FOLDS.timer, '合并卡（专注 / 计时）必须共用一个折叠键')
  assert.equal(MERGED_CARD_ROOT.timer, 'focus')
  assert.equal(cardRootKey('timer'), 'focus', 'timer 的顺序必须归一到 focus 的卡根')
  assert.equal(cardRootKey('focus'), 'focus')
  assert.equal(cardRootKey('models'), 'models')
})

test('sortCardsByOrder：按自定义顺序排，未列出的补尾，合并卡按卡根归一', () => {
  const items = [{ key: 'a' }, { key: 'b' }, { key: 'timer' }, { key: 'c' }]
  assert.deepEqual(sortCardsByOrder(items, ['c', 'a']).map((i) => i.key), ['c', 'a', 'b', 'timer'])
  // 只写了 timer 也能把 focus 那张卡排进去（两者同一个卡根）
  assert.deepEqual(sortCardsByOrder([{ key: 'focus' }, { key: 'a' }], ['timer']).map((i) => i.key), ['focus', 'a'])
  // 空 / 未定义 = 原样返回（默认顺序）
  assert.deepEqual(sortCardsByOrder(items, []).map((i) => i.key), ['a', 'b', 'timer', 'c'])
  assert.deepEqual(sortCardsByOrder(items, undefined).map((i) => i.key), ['a', 'b', 'timer', 'c'])
  // 不修改入参
  assert.deepEqual(items.map((i) => i.key), ['a', 'b', 'timer', 'c'])
})

test('allFoldDefaults：一键收起/展开覆盖每个折叠键，合并卡只写一份', () => {
  const keys = [...new Set(Object.values(CARD_FOLDS))]
  const closed = allFoldDefaults(false)
  const opened = allFoldDefaults(true)
  assert.deepEqual(Object.keys(closed).sort(), [...keys].sort(), '收起要覆盖所有折叠键（含合并卡共用的那一个）')
  assert.deepEqual(Object.keys(opened).sort(), [...keys].sort(), '展开要覆盖所有折叠键')
  for (const k of keys) {
    assert.equal(closed[k], false, `${k} 收起值错`)
    assert.equal(opened[k], true, `${k} 展开值错`)
  }
  // CARD_FOLDS 里 focus/timer 两个卡片键映射到同一个折叠键，批量表只应有一个键
  assert.equal(Object.keys(closed).length, keys.length)
  assert.ok(keys.includes('focusTimer'), '合并卡的折叠键 focusTimer 必须在批量表里')
})

// FOLD_DEFAULTS 是「管理显示内容」弹窗展示默认值的唯一来源，而真正生效的默认值在
// 各组件 useFold(key, defaultOpen) 的第二参 —— 两处各写一份必然漂移（改了一边忘了另一边，
// 弹窗写着「默认展开」、实际打开是收起的）。这里扫源码逐条比对，并顺带查出「表里有、
// 但没人用的键」这种陈旧项。
test('FOLD_DEFAULTS 与各 useFold(key, defaultOpen) 调用点逐条一致', () => {
  const srcDir = path.join(root, 'src')
  const files = []
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name)
      if (ent.isDirectory()) walk(p)
      else if (/\.(ts|vue)$/.test(ent.name)) files.push(p)
    }
  }
  walk(srcDir)
  const actual = new Map()
  for (const file of files) {
    for (const m of readFileSync(file, 'utf8').matchAll(/useFold\('([^']+)',\s*(true|false)\)/g)) {
      const [, key, val] = m
      const open = val === 'true'
      if (actual.has(key)) assert.equal(actual.get(key), open, `折叠键 ${key} 在不同调用点的默认值不一致`)
      else actual.set(key, open)
    }
  }
  assert.ok(actual.size > 0, '没扫到任何 useFold 调用点，正则或目录变了')
  for (const [key, open] of actual) {
    assert.equal(FOLD_DEFAULTS[key] ?? false, open, `折叠键 ${key}：FOLD_DEFAULTS 与 useFold 第二参不一致`)
  }
  for (const key of Object.keys(FOLD_DEFAULTS)) {
    assert.ok(actual.has(key), `FOLD_DEFAULTS 里的 ${key} 没有任何 useFold 调用点，是陈旧项`)
  }
})

// 「一键默认收起/展开」的动作处理链路（composable 相对 import 缺扩展名，Node 无法直接加载，
// 沿用本仓库静态钉契约的惯例）：三个环节的约定一旦被改坏，用户就会看到「点了没反应」或
// 「存储没存上却假装收起了」，都是静默的用户可见错误，必须有闸门。
test('foldAll 动作链路：批量写盘成功才推 live，失败不改界面', () => {
  const manager = readFileSync(path.join(root, 'src/composables/useDisplayManager.ts'), 'utf8')
  const fold = readFileSync(path.join(root, 'src/composables/useFold.ts'), 'utf8')
  const vis = readFileSync(path.join(root, 'src/composables/useCardVisibility.ts'), 'utf8')
  const dlg = readFileSync(path.join(root, 'src/components/DisplayManager.vue'), 'utf8')

  // ① 动作处理：saveHidden 的返回值必须作为是否推 live 的闸门（写盘失败不能假装生效）
  assert.match(manager, /if \(act\.type === 'foldAll'\)/,
    'useDisplayManager 缺少 foldAll 分支：弹窗按钮点了不会写 foldDefaults')
  assert.match(manager, /if \(saveHidden\(\{ foldDefaults: defaults \}\)\) applyFoldAll\?\.\(defaults\)/,
    'applyFoldAll 必须挂在 saveHidden 成功分支上：写盘失败时推 live 会让界面假装收起、重启又变回')
  assert.match(manager, /allFoldDefaults\(act\.open === true\)/,
    'foldAll 必须用 allFoldDefaults 生成整份默认值，不能只改单张')

  // ② saveHidden 必须返回落盘结果（否则上面的成功闸门恒为假/恒为真）
  assert.match(vis, /function saveHidden\(patch: Record<string, any>\): boolean/,
    'saveHidden 必须声明返回 boolean，供 foldAll 判断落盘是否成功')
  assert.match(vis, /return ok/, 'saveHidden 必须把 patchCfg 的结果返回出去')

  // ③ applyAllFoldDefaults：无条件清缓存 + 推 live（同值重复点也必须生效），且不动 remember 开关
  assert.match(fold, /export function applyAllFoldDefaults/,
    'useFold 缺少批量应用入口：配置回推在值没变时不会动界面，重复点「全部收起」看起来像坏了')
  const applyBody = fold.slice(fold.indexOf('export function applyAllFoldDefaults'))
  assert.match(applyBody, /safeRemove\(FOLD_STORAGE_PREFIX \+ key\)/,
    '批量应用必须清掉旧记忆缓存，否则「记住上次状态」开着时旧展开态会压住新默认值')
  assert.match(applyBody, /it\.state\.open = open/,
    '批量应用必须推给已挂载的 useFold 实例，否则当前会话界面不会变')
  assert.ok(!/FOLD_REMEMBER_KEY/.test(applyBody.slice(0, applyBody.indexOf('\n}'))),
    '批量应用不能动 foldRemember：它只改每张卡的默认值，不改「是否记忆」这个总开关')

  // ④ 弹窗按钮必须发 foldAll 且带 open 标志（不是复用单张的 foldDefault）
  assert.equal((dlg.match(/type: 'foldAll'/g) || []).length, 2,
    '弹窗必须有「全部默认收起」与「全部默认展开」两个 foldAll 按钮')
})

// 单卡「默认展开 / 收起」的动作链路（2026-12-01 补）。
// 背景：批量路径一直有「清旧缓存 + 推 live」这层防呆，单卡路径原先只改了配置就 return，
// 于是用户在弹窗里把某张卡设成「默认收起」，只要那张卡被手动展开过，localStorage 里的
// whale-fold-* 就会在下次挂载时把新默认值压回去 —— 表现为「设了默认收起，切走切回还是不收」。
// 两条路径对同一个需求必须同一套待遇，故这里把单卡也钉死。
test('foldDefault 动作链路：单卡设默认值同样要清缓存并推 live', () => {
  const manager = readFileSync(path.join(root, 'src/composables/useDisplayManager.ts'), 'utf8')
  const fold = readFileSync(path.join(root, 'src/composables/useFold.ts'), 'utf8')

  // ① useFold 必须提供单键入口，且与批量共用同一段「清缓存 + 推 live」实现（不许各写一份）
  assert.match(fold, /export function applyFoldDefault\(key: string, open: boolean\)/,
    'useFold 缺少单键入口 applyFoldDefault：单卡设默认值无法清掉该卡旧记忆缓存')
  const singleBody = fold.slice(fold.indexOf('export function applyFoldDefault'))
  assert.match(singleBody.slice(0, singleBody.indexOf('\n}') + 2), /pushToLive\(key, !!(open|true)\)/,
    'applyFoldDefault 必须走共用的 pushToLive，否则清缓存 / 推 live 会与批量路径漂移')
  const pushBody = fold.slice(fold.indexOf('function pushToLive'))
  assert.match(pushBody.slice(0, pushBody.indexOf('\n}') + 2), /safeRemove\(FOLD_STORAGE_PREFIX \+ key\)/,
    'pushToLive 必须无条件清掉该键的记忆缓存（这正是「默认值被旧缓存压住」的修法）')
  assert.match(pushBody.slice(0, pushBody.indexOf('\n}') + 2), /it\.state\.open = open/,
    'pushToLive 必须推给已挂载的 useFold 实例，否则当前会话界面不会变')

  // ② 动作处理：单卡分支也要有「写盘成功才推」的闸门（与 foldAll 同口径，失败不许假装生效）
  assert.match(manager, /applyFoldDefault\?: \(key: string, open: boolean\) => void/,
    'useDisplayManager 的注入类型缺少 applyFoldDefault')
  const singleBranch = manager.slice(manager.indexOf("act.type === 'foldDefault'"))
  assert.match(singleBranch.slice(0, singleBranch.indexOf("act.type === 'foldAll'")),
    /if \(saveHidden\(\{ foldDefaults: \{ \.\.\.cfg\.foldDefaults, \[act\.key\]: open \} \}\)\) \{\s*\n?\s*applyFoldDefault\?\.\(act\.key, open\)/,
    'foldDefault 必须挂在 saveHidden 成功分支上调用 applyFoldDefault：写盘失败时清缓存会让界面与存储不一致')

  // ③ App 必须把入口真的接进去（否则上面两条只是摆设）
  const app = readFileSync(path.join(root, 'src/App.vue'), 'utf8')
  assert.match(app, /import \{[^}]*applyFoldDefault[^}]*\} from '\.\/composables\/useFold'/,
    'App.vue 没从 useFold 引入 applyFoldDefault')
  assert.match(app, /useDisplayManager\(\{[^}]*applyFoldDefault[^}]*\}\)/,
    'App.vue 没把 applyFoldDefault 注入 useDisplayManager')

  // ④ credentials 卡也必须走 useFold：它的折叠态若自持在组件里，弹窗里那排按钮推不进它
  assert.match(app, /useFold\('credentials', false\)/,
    'App.vue 的凭据卡折叠态没走 useFold：显示管理里给它渲染的默认值按钮会点了没反应')
  const cred = readFileSync(path.join(root, 'src/views/CredentialsView.vue'), 'utf8')
  assert.match(cred, /emit\('toggle-open',/,
    'CredentialsView 必须把折叠切换上抛给父级（受控 prop），不能自持展开态')
  assert.ok(!/^\s*const credentialsFold = reactive\(/m.test(cred),
    'CredentialsView 不能再用 reactive 自持折叠态：那样注册不进 useFold 的 live 表')
})

// 合并卡次要行（「计时设置」）的折叠按钮（2026-12-01 补）。
// 背景：那个按钮原先用 hasFoldDefault 做 v-if，对次要行恒为 false —— 整行在弹窗里只剩「置顶」，
// 用户对着「计时设置」反复点却什么都没发生（同弹窗的拖拽手柄好歹还有「跟着主卡走」的禁用提示）。
// 现在改成「有折叠键就渲染，次要行 disabled + title 指路」。这条断言钉住三件事：
// 按钮不能再被条件吞掉、次要行必须真的不可点、必须给出「去主行设置」的说明。
test('合并卡次要行：折叠按钮要显示、置灰、并指路主行', () => {
  const dlg = readFileSync(path.join(root, 'src/components/DisplayManager.vue'), 'utf8')
  const foldDefaults = readFileSync(path.join(root, 'src/composables/useDisplayFoldDefaults.ts'), 'utf8')

  // ① 渲染条件必须是「有折叠键」（foldKeyOf），不能再是 hasFoldDefault —— 后者对次要行恒 false
  assert.match(dlg, /v-if="foldKeyOf\(card\.key\)"/,
    '折叠按钮必须按「有折叠键」渲染：用 hasFoldDefault 会把合并卡次要行整个吞掉')
  assert.ok(!/v-if="hasFoldDefault\(/.test(dlg),
    'DisplayManager 不应再用 hasFoldDefault 决定按钮是否存在（它会把次要行过滤掉）')

  // ② 次要行必须 disabled（视觉与可点性都断开），并绑定 mergedOf
  assert.match(dlg, /:disabled="mergedOf\(card\.key\)"/,
    '合并卡次要行的折叠按钮必须 disabled：它和主行共用同一个折叠键，放开等于两个入口改同一状态')
  // title 由域内 foldDefaultTitle 统一产出（模板里那段嵌套三目已抽出，省 DisplayManager 的行数）
  assert.match(dlg, /:title="foldDefaultTitle\(card\.key\)"/,
    '折叠按钮 title 必须走 foldDefaultTitle，不要在模板里再写一份分支')
  assert.match(foldDefaults, /if \(mergedOf\(cardKey\)\) return '这张卡和「专注与待办」是同一张卡[\s\S]{0,40}请在那一行设置/,
    '次要行按钮必须有 title 指路「去主行设置」：否则用户看不出为什么点不动')

  // ③ 域内对次要行也要兜一层：按钮 disabled 之外，程序化调用同样不许改配置
  const toggleBody = foldDefaults.slice(foldDefaults.indexOf('function onFoldDefaultToggle'))
  assert.match(toggleBody.slice(0, toggleBody.indexOf('\n  }') + 4), /if \(mergedOf\(cardKey\)\) return/,
    'onFoldDefaultToggle 必须直接拒绝合并卡次要行')

  // ④ hasFoldDefault 已无调用方，不该再以导出形式留着（留着会诱使后来者继续用它做 v-if）
  assert.ok(!/function hasFoldDefault/.test(foldDefaults),
    'hasFoldDefault 已无调用方，应删除：留着会让「按钮被吞掉」的写法再次回流')
})
