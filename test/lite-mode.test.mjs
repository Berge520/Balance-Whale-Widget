/*
 * 极简模式（liteMode）的接线单测（node --test，静态检查）。
 *
 * 目标：低配机上「只显示余额与形象」。它同时依赖三处约定，缺一处就会「开关打开了但照样耗」：
 *   ① 宿主下发给挂件页的配置视图强制关掉重功能（widget-config.js，不落盘）；
 *   ② 挂件页据此停掉两处重定时器 / 素材预取 / 金额动画，菜单只留逃生行；
 *   ③ 宿主 250ms 轮询降频到 1s，并清掉落库计时。
 * 配置键本身（默认值 / 读 / 写 / patch 四处）由 config.test.mjs 的夹具覆盖，这里只钉接线。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadLib, withStub } from './helpers/lib.mjs'

const read = (rel) => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8')
const store = read('public/preload/lib/store.js')
const widgetConfig = read('public/preload/lib/widget-config.js')
const widget = read('public/preload/lib/widget.js')
// P1 第二十九域：saveConfig 的副作用编排整段沉到 settings/config.js
const configDomain = read('public/preload/lib/settings/config.js')
const services = read('public/preload/services.js')
const settings = read('public/preload/lib/settings.js')
const page = read('public/floating-page.js')
const lite = read('public/floating-lite.js')
const pool = read('public/floating-shared-pool.js')
const html = read('public/floating.html')
const css = read('public/floating.css')
const windowView = read('src/views/WindowView.vue')
const lookView = read('src/views/LookView.vue')
const app = read('src/App.vue')
// 2026-11-20：极简过滤 / 卡片显隐判定整域沉到该 composable（App.vue 有行数棘轮），
// 判定实现读域文件，App.vue 侧只钉「解构出了这几个名字」
const cardVis = read('src/composables/useCardVisibility.ts')
// P2 第三十四批：applyConfig 整段沉到该 composable，回填断言改读域文件
const applySrc = read('src/composables/useConfigApply.ts')
const display = read('src/constants/display.ts')

test('配置键 liteMode：默认关，读写与 patch 四处都有', () => {
  assert.match(store, /menuBtn: true, liteMode: false,/)
  assert.match(store, /menuBtn: p\.menuBtn !== false, liteMode: p\.liteMode === true,/)
  assert.match(store, /menuBtn: cfg\.menuBtn !== false, liteMode: cfg\.liteMode === true,/)
  assert.match(store, /if \(p\.liteMode !== undefined\) cfg\.liteMode = p\.liteMode === true/)
})

test('宿主下发视图：lite 时强制关掉重功能，且不改用户配置', () => {
  // lite 字段必须**始终**下发布尔：只在极简时下发 true，退出极简页面收不到 false，
  // 会一直停在极简视图（菜单功能组不恢复、轮询不回到 60s）
  assert.match(widgetConfig, /cfg\.lite = cfg\.liteMode === true/)
  const at = widgetConfig.indexOf('if (cfg.liteMode === true) {')
  assert.ok(at >= 0, 'widget-config 缺少极简模式分支')
  const block = widgetConfig.slice(at, widgetConfig.indexOf('return cfg', at))
  for (const line of [
    'cfg.bubbleOn = false',
    'cfg.menuBtn = false',
    'cfg.soundOn = false',
    'cfg.timeBubbleOn = false',
    "cfg.timerMode = 'off'",
    'cfg.todoOn = false',
    'cfg.offworkOn = false',
    // 气泡关掉后自定义气泡图没人取，别再随 init 搬 base64
    'cfg.bubbles = []',
  ]) {
    assert.ok(block.includes(line), `极简模式漏了「${line}」`)
  }
  // 只改视图：分支里不许出现写配置（patchConfig / dbStorage）
  assert.doesNotMatch(block, /patchConfig|dbStorage/)
})

test('宿主轮询：极简模式降频到 1s，切换后立即重建定时器', () => {
  assert.match(widget, /const WATCH_MS = 250, LITE_WATCH_MS = 1000/)
  assert.match(widget, /lite \? LITE_WATCH_MS : WATCH_MS/)
  assert.match(configDomain, /cfg\.avoidTaskbar !== prev\.avoidTaskbar \|\| cfg\.liteMode !== prev\.liteMode\) deps\.syncTaskbarWatch\(\)/)
  // 打开极简模式顺手清掉落库计时，避免重开挂件又恢复出一个每秒定时器
  assert.match(configDomain, /cfg\.liteMode === true && prev\.liteMode !== true\)\) deps\.clearTimer\(\)/)
  // 30s 到点扫描：lite 下待办 / 计时都被强制关掉，直接跳过（每拍现读配置，关掉 lite 后自动恢复）
  assert.match(services, /if \(readConfig\(\)\.liteMode === true\) return/)
})

test('挂件页：lite 时停掉重定时器 / 预取 / 动画，并只留菜单逃生行', () => {
  assert.match(page, /var liteMode = false;/)
  assert.match(page, /menuBox\.classList\.toggle\('dshwv-lite', liteMode\)/)
  assert.match(page, /liteMode && \(timerRunning \|\| timerPaused \|\| timerFinished\)\) resetTimer\('off'\)/)
  // 两处 1s / 2.5s 定时器交给 WhaleLite 调度，lite 时一个都不建
  assert.match(page, /window\.WhaleLite\.sync\(liteMode, \[\[bubbleTtlSweep, 1000\], \[probeCursorSoon, 2500\]\]\)/)
  assert.doesNotMatch(page, /setInterval\(bubbleTtlSweep, 1000\)/)
  assert.doesNotMatch(page, /setInterval\(probeCursorSoon, 2500\)/)
  // 共享素材预取（最多 12MB）与金额滚动动画
  assert.match(pool, /if \(!deps\.isLite\(\)\) prefetchSharedImgs\(\);/)
  assert.match(page, /if \(liteMode \|\| from === to\)/)
  // 菜单打开时的模型网络刷新
  assert.match(page, /if \(!liteMode\) whaleApi\.refreshModels\(null, false\);/)
  // 不恢复落库计时
  assert.match(page, /function restoreTimer\(t\) \{\s*if \(liteMode\) return;/)
})

test('WhaleLite 调度器：lite 清空全部定时器，否则按表重建', () => {
  assert.match(lite, /function clearAll\(\)/)
  assert.match(lite, /if \(lite\) return/)
  assert.match(lite, /timers\.push\(setInterval\(fn, ms\)\)/)
  assert.match(html, /floating-lite\.js[\s\S]*floating-page\.js/, '脚本要在 floating-page 之前加载')
})

test('极简切换：余额轮询按新模式重建间隔（不会停在旧模式的值）', () => {
  // pollTimer 只在 startPolling 时按当时的 liteMode 决定 60s / 20s，建立后不会自己改间隔。
  // 切换极简模式必须 stop + start 一次，否则「开极简仍 60s、关极简仍 20s」。
  assert.match(page, /if \(wasLite !== liteMode\) \{ stopPolling\(\); if \(!document\.hidden\) startPolling\(\); \}/)
  assert.match(page, /pollTimer = setInterval\(function \(\) \{ refresh\(false\); \}, liteMode \? LITE_REFRESH_MS : REFRESH_MS\)/)
})

// 行为级：极简开 → 视图强制关；退出极简 → 必须回到用户原值（菜单按钮 / 功能组随之恢复）
function stubConfig(data) {
  const store = new Map([['whale:config', data]])
  return {
    getPath: () => '',
    isDev: () => false,
    dbStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, v) },
      removeItem: (k) => { store.delete(k) },
    },
    dbCryptoStorage: { getItem: () => null, setItem: () => true, removeItem: () => true },
  }
}

test('widget-config：lite 始终下发布尔，退出极简能恢复菜单按钮与功能组', () => {
  const widgetConfig = loadLib('widget-config')
  const on = withStub({ utools: stubConfig({ liteMode: true, menuBtn: true, bubbleOn: true }) }, () => widgetConfig())
  assert.equal(on.lite, true)
  assert.equal(on.menuBtn, false)
  assert.equal(on.bubbleOn, false)
  const off = withStub({ utools: stubConfig({ liteMode: false, menuBtn: true, bubbleOn: true }) }, () => widgetConfig())
  assert.equal(off.lite, false, '退出极简必须下发 lite:false，否则页面停在极简视图')
  assert.equal(off.menuBtn, true, '退出极简菜单按钮要恢复')
  assert.equal(off.bubbleOn, true)
})

test('退出极简：补推待办 / 专注 / 共享角色清单 / 气泡图 / 音效', () => {
  // 极简启动时 pushInit 按视图关闭跳过了这几份数据，而用户配置 todoOn 没变，
  // saveConfig 原有的差异补推不会触发 —— 不显式补一次，菜单待办组与自定义素材会一直空着
  assert.match(configDomain, /prev\.liteMode === true && cfg\.liteMode !== true/)
  assert.match(configDomain, /deps\.pushSharedSkins\(\)/)
  assert.match(configDomain, /deps\.pushBubbles\(\)/)
  assert.match(configDomain, /deps\.pushSounds\(\)/)
  assert.match(settings, /pushSharedSkins: \(\) => queueSharedSkinsPush\(\)/)
  assert.match(settings, /pushBubbles: \(\) => sendToWidget\('whale:bubbles'/)
  assert.match(settings, /pushSounds: \(\) => sendToWidget\('whale:sounds'/)
  assert.match(widget, /pushTodo, pushFocusStats, queueSharedSkinsPush,/)
  // 极简启动时不搬气泡图 / 音效本体（否则低配机照样要解析几 MB base64）
  assert.match(widget, /const sounds = cfg\.lite \? null : getSoundData\(\)/)
  assert.match(widget, /const bubbles = cfg\.lite \? \[\] : getBubbleData\(\)/)
})

test('WhaleModelsMenu：列表与主显示 id 收在闭包里，页面只推进去', () => {
  const menu = read('public/floating-models-menu.js')
  assert.match(menu, /window\.WhaleModelsMenu = \{ create: create \}/)
  assert.match(menu, /return \{ set: set, render: render \}/)
  // 三条行为锚点：只有内置一条时整组收起、当前项带勾与高亮、Codex 窗口进悬浮提示
  assert.match(menu, /var hasExtra = models\.length > 1/)
  assert.match(menu, /'dshwv-model-row' \+ \(on \? ' dshwv-model-on' : ''\)/)
  assert.match(menu, /m\.kind === 'codex' \? deps\.codexWin\(m\.codexWindows\) : ''/)
  // 点击当前行不重复下发：那是同一件事，发了只会多一轮无意义的推送
  assert.match(menu, /if \(on\) return/)
  // 页面侧不再有菜单渲染实现，只许经 modelsMenu.set 推数据
  assert.doesNotMatch(page, /function renderModelsMenu/)
  assert.match(page, /modelsMenu\.set\(models, mainModelId\)/)
  assert.match(html, /floating-models-menu\.js[\s\S]*floating-page\.js/, '脚本要在 floating-page 之前加载')
})

test('WhaleTimerHistory：状态封闭在闭包里，页面只接线', () => {
  const hist = read('public/floating-timer-history.js')
  // 契约：create({ host, fmtHm, max }) → { setStats, push, render }
  assert.match(hist, /window\.WhaleTimerHistory = \{ create: create \}/)
  assert.match(hist, /return \{ setStats: setStats, push: push, render: render \}/)
  // 三个行为的锚点：今日轮数文案、同 id 去重、超上限裁剪
  assert.match(hist, /'今日 ' \+ today\.r \+ ' 轮 · ' \+ today\.m \+ ' 分'/)
  assert.match(hist, /=== id\) return/)
  assert.match(hist, /if \(done\.length > max\) done\.length = max/)
  // 页面侧不再持有状态：focusStats / recentDone 只许出现在这个片里
  assert.doesNotMatch(page, /recentDone/, '「最近」会话列表必须收在 floating-timer-history.js 的闭包里')
  assert.doesNotMatch(page, /focusStats =/, '今日轮数快照只许经 setStats 写入')
  assert.match(page, /timerHistory\.setStats\(data\.focusStats \|\| null\)/)
  assert.match(page, /timerHistory\.setStats\(d \|\| null\)/)
  // 脚本引入顺序：本片必须在 floating-page.js 之前（否则 create 时 window.WhaleTimerHistory 还不存在）
  assert.match(html, /floating-timer-history\.js[\s\S]*floating-page\.js/, '脚本要在 floating-page 之前加载')
})

test('WhaleTodoMenu：折叠开合与组头收在闭包里，清单重画按三态分流', () => {
  const todoMenu = read('public/floating-todo-menu.js')
  assert.match(todoMenu, /window\.WhaleTodoMenu = \{ create: create \}/)
  assert.match(todoMenu, /return \{ render: render, expand: expand, isOpen: isOpen, inner: foldInner \}/)
  // 四条行为锚点：关掉整块隐藏 / 收起时标题仍写未做条数 / 只画未完成 + 刚勾掉的 / 编辑态跟条目走
  assert.match(todoMenu, /o\.block\.style\.display = deps\.on\(\) \? '' : 'none'/)
  assert.match(todoMenu, /var sum = left > 0 \? left \+ ' 条未做' : \(all\.length \? '都已做完' : '暂无'\)/)
  assert.match(todoMenu, /if \(!all\[i\]\.done \|\| deps\.justDone\(all\[i\]\.id\)\) items\.push\(all\[i\]\)/)
  assert.match(todoMenu, /if \(deps\.editId\(\) === it\.id\) listEl\.appendChild\(deps\.editor\(it\)\)/)
  // 开合状态只许活在这个片里：页面侧不再持有 todoFoldOpen / 组头 DOM
  assert.doesNotMatch(page, /todoFoldOpen/, '折叠开合必须收在 floating-todo-menu.js 的闭包里')
  assert.doesNotMatch(page, /todoFoldHead|todoFoldBody|todoFoldInner/, '组头 / 组体 DOM 只许在这个片里创建')
  // 页面侧不再需要 applyTodoFold 这层薄封装：组头的每次刷新都由 render 内部带走
  assert.doesNotMatch(page, /function applyTodoFold/, 'applyTodoFold 已并入 todoMenu.render')
  assert.match(page, /todoMenu\.render\(\)/)
  assert.match(page, /if \(menuOpen && !todoMenu\.isOpen\(\)\) todoMenu\.expand\(\);/)
  assert.match(html, /floating-todo-menu\.js[\s\S]*floating-page\.js/, '脚本要在 floating-page 之前加载')
})

test('WhaleBubbleMods：模块取值收在闭包里，页面只注入数据源', () => {
  const mods = read('public/floating-bubble-mods.js')
  // 契约：create({ deps }) → { text, imageSrc, style, pick }
  assert.match(mods, /window\.WhaleBubbleMods = \{ create: create \}/)
  assert.match(mods, /return \{ text: bubbleModText, imageSrc: bubbleModImageSrc, style: bubbleModStyle, pick: bubbleModPick \}/)
  // 四条行为锚点：长键优先替换 / random 一次抽签供文本与样式 / 峰谷按 isPeak 取两套配色 / 空模块不崩
  assert.match(mods, /return b\.length - a\.length/)
  assert.match(mods, /var pick = bubbleRandomPick\(mod\);\n\s*return deps\.renderPlaceholders/)
  assert.match(mods, /if \(!mod \|\| typeof mod !== 'object' \|\| mod\.type !== 'peak'\) return null/)
  assert.match(mods, /if \(type === 'quota' \|\| type === 'plan'\) return bubbleApplyTpl/)
  // 「上次抽中下标」只在片里：页面不许再有这张 WeakMap，也不许再有模块取值实现
  assert.match(mods, /var randModLast = new WeakMap\(\)/)
  assert.doesNotMatch(page, /randModLast/, '避重表必须收在 floating-bubble-mods.js 的闭包里')
  for (const fn of ['bubbleModText', 'bubbleModImageSrc', 'bubbleModStyle', 'bubbleModPick', 'bubbleApplyTpl']) {
    assert.doesNotMatch(page, new RegExp('function ' + fn + '\\('), `${fn} 已搬进分片，页面侧不该再有实现`)
  }
  // 页面侧只剩接线：create 一次 + 四个回调交给渲染器，数据源按名注入（全是取当前值的回调）
  assert.match(page, /var bubbleMods = window\.WhaleBubbleMods\.create\(\{\s*deps: \{/)
  assert.match(page, /isPeak: function \(\) \{ return !!state\.isPeak; \}/)
  assert.match(page, /modText: bubbleMods\.text,/)
  assert.match(page, /modImageSrc: bubbleMods\.imageSrc,/)
  assert.match(page, /modStyle: bubbleMods\.style,/)
  assert.match(page, /modPick: bubbleMods\.pick,/)
  assert.match(html, /floating-bubble-mods\.js[\s\S]*floating-page\.js/, '脚本要在 floating-page 之前加载')
})

test('WhaleSharedPool：池子与本体收在闭包里，页面只注入五个只读回调', () => {
  // 契约：create({ deps }) → { randImgSrc, applyPool, takeImg }
  assert.match(pool, /window\.WhaleSharedPool = \{ create: create \}/)
  assert.match(pool, /return \{ randImgSrc: randImgSrc, applyPool: applySharedPool, takeImg: takeSharedImg \}/)
  // 三条行为锚点：清单登记后逐张索取 / 死链剔除 / 12MB 字节预算
  assert.match(pool, /var SHARED_CACHE_BYTES = 12 \* 1024 \* 1024/)
  assert.match(pool, /sharedDead\[id\] = true/)
  assert.match(pool, /function requestSharedImg\(/)
  // 池子本体 / 在途 / 到手清单都只许活在片里：页面侧不许再有这些标识符
  for (const name of ['sharedPool', 'sharedImgs', 'sharedPending', 'sharedDead', 'sharedReady', 'sharedPrefetchTimer']) {
    assert.doesNotMatch(page, new RegExp('\\b' + name + '\\b'), `${name} 必须收在 floating-shared-pool.js 的闭包里`)
  }
  // 抽签去重同时服务台词池，故留在页面按名注入；极简 / 通道判定走回调
  assert.match(page, /var sharedPoolMod = window\.WhaleSharedPool\.create\(\{/)
  assert.match(page, /pickOne: pickOne,/)
  assert.match(page, /canSend: function \(\) \{ return !!whaleApi\.requestRandimg; \}/)
  assert.match(page, /sharedPoolMod\.applyPool\(data\)/)
  assert.match(page, /sharedPoolMod\.takeImg\(data\.id, data\.url\)/)
  assert.match(html, /floating-shared-pool\.js[\s\S]*floating-page\.js/, '脚本要在 floating-page 之前加载')
})

test('菜单与设置页：lite 隐藏功能组，设置页有开关', () => {
  assert.match(css, /\.dshwv-menu\.dshwv-lite \.dshwv-group \{ display: none; \}/)
  assert.match(windowView, /<span class="label">极简模式/)
  assert.match(windowView, /@change="onCheckChange\('liteMode', \$event\)"/)
  // 设置页默认值与回填：缺回填会让开关重开设置页后弹回去
  // P2 第四十一批：cfg 出厂默认值整段沉到 constants/config-defaults.ts
  assert.match(read('src/constants/config-defaults.ts'), /menuBtn: true,\n\s*\/\/[^\n]*\n\s*liteMode: false,/)
  assert.match(applySrc, /cfg\.liteMode = c\.liteMode === true/)
})
test('设置页：极简模式下不显示无关 Tab 与卡片', () => {
  // Tab 与卡片各一份白名单（在 constants/display.ts）；Tab 拦整组，卡片拦组内（含搜索结果）
  assert.match(display, /export const LITE_TABS: readonly string\[\] = \['usage', 'window', 'data', 'look', 'help'\]/)
  assert.match(display, /export const LITE_CARDS: readonly string\[\] = \[/)
  assert.match(cardVis, /LITE_TABS, LITE_CARDS, sortByOrder/, '显隐域没引入白名单')
  assert.match(cardVis, /const liteOn = computed\(\(\) => opts\.cfg\(\)\.liteMode === true\)/)
  assert.match(cardVis, /!\(liteOn\.value && !LITE_TABS\.includes\(t\.key\)\)/, 'Tab 行没按极简过滤')
  assert.match(cardVis, /if \(cfg\.liteMode === true && \(key === 'timer' \|\| !LITE_CARDS\.includes\(key\)\)\) return false/, '卡片没按极简过滤')
  // 接线：App.vue 必须构造显隐域并解构出 liteOn / cardOn（模板与显示管理都靠它们）
  assert.match(app, /} = useCardVisibility\(\{/, 'App.vue 未接入 useCardVisibility')
  assert.match(app, /const \{ liteOn, visibleTabs, cardOn, isCardHidden, saveHidden, watchVisibleTabs \} = useCardVisibility/, 'App.vue 未解构出显隐域导出')
  // 待办 / 计时是同一张合并卡，只挡 focus 会剩半张计时卡（已并入上一行断言）
  // 开发者卡与显示管理弹窗：前者绕开 cardOn，后者管的是已被挡掉的勾选
  assert.match(app, /v-if="!liteOn && devMode && !searchActive && activeTab === 'dev'"/)
  assert.match(app, /v-if="showDisplayManager && !liteOn"/)
  assert.match(app, /<button v-if="!liteOn" type="button" class="display-manager-btn"/)
})

test('设置页：极简下隐藏卡内已失效的开关，并跳过气泡 / 音效预读', () => {
  // 这几项都被 widget-config.js 强制关掉了，留着就是「勾了也没用」的无效控件
  assert.match(windowView, /<template v-if="!cfg\.liteMode">\s*<label class="field row">\s*<span class="label">窗口透明度/, '窗口透明度没隐藏')
  // 思考气泡的开关本体已收进 ThinkingBubbleField（与「按压气泡」卡共用），隐藏条件挂在组件上
  assert.match(lookView, /<ThinkingBubbleField v-if="!cfg\.liteMode"/, '思考气泡没隐藏')
  assert.match(lookView, /v-if="!cfg\.liteMode" class="field row check">\s*<span class="label">小鲸鱼报时/, '报时没隐藏')
  // 菜单按钮 + 「对话页」地址 2026-11-29 迁到「挂件菜单」卡（窗口分组）：极简下宿主强制关掉 menuBtn，
  // 这两块留着就是「勾了也没用」的无效控件，故整块隐藏并给一句说明
  const menuView = fs.readFileSync(new URL('../src/views/MenuView.vue', import.meta.url), 'utf8')
  assert.match(menuView, /<template v-if="!cfg\.liteMode">[\s\S]{0,600}挂件右上角菜单按钮/, '菜单按钮没隐藏')
  assert.match(menuView, /v-else class="hint">[\s\S]{0,120}极简模式/, '极简下菜单卡应给说明而非留空')
  assert.equal((lookView.match(/v-if="!cfg\.liteMode" class="fold"/g) || []).length, 2, '气泡配色 / 音效两个折叠区应整组隐藏')
  // 预读：listSounds / listBubbles 都要读盘 + 传 base64，极简下卡片都不渲染，纯白耗
  // 2026-11-21：启动顺序随生命周期下沉到 useAppLifecycle.ts，断言改读该文件
  const life = fs.readFileSync(new URL('../src/composables/useAppLifecycle.ts', import.meta.url), 'utf8')
  assert.match(life, /if \(deps\.cfg\.liteMode !== true\) \{ deps\.refreshSounds\(\); deps\.refreshBubbles\(\) \}/, '极简下仍预读气泡与音效')
})

test('宿主：极简下不推待办 / 专注 / 共享清单', () => {
  // 这三条都是「页面用不上但每次都要读盘 + 跨进程搬一遍」的推送
  assert.match(widget, /if \(readConfig\(\)\.liteMode === true\) return[^\n]*\n\s*sendToWidget\('whale:todo'/, '待办推送没拦')
  assert.match(widget, /if \(readConfig\(\)\.liteMode === true\) return\n\s*sendToWidget\('whale:focus-stats'/, '专注统计推送没拦')
  assert.match(widget, /if \(readConfig\(\)\.liteMode !== true\) queueSharedSkinsPush\(\)/, '共享角色清单没拦')
})

test('挂件页：极简下 20s 轮询、不刷第二模型、不接共享图', () => {
  assert.match(page, /LITE_REFRESH_MS = 20000/)
  assert.match(page, /liteMode \? LITE_REFRESH_MS : REFRESH_MS/, '轮询间隔没按极简放宽')
  assert.match(page, /if \(!liteMode && mainModelId !== 'deepseek'\) whaleApi\.refreshModels/, '极简下仍刷第二模型')
  assert.match(pool, /function applySharedPool\(data\) \{\n\s*if \(deps\.isLite\(\)\) return;/, '共享清单仍登记整池')
  assert.match(page, /onRandimgData\(function \(data\) \{[\s\S]*?\n\s*if \(liteMode\) return;\n\s*if \(!data/, '单张共享图仍接收')
})

test('页面不可见时不渲染（两种模式都省）：挂件余额 / 模型推送，设置页主题轮询与更新时间', () => {
  assert.match(page, /var pageHidden = function \(\) \{ return document\.visibilityState === 'hidden'; \};/)
  // 不可见时推送的是旧快照，恢复可见会 refresh 一次拿最新的，落地只会多一次重排
  assert.match(page, /onBalance\(function \(data\) \{\n\s*if \(pageHidden\(\)\) return;/)
  assert.match(page, /onModels\(function \(data\) \{ if \(!pageHidden\(\)\) handleModels\(data\); \}\)/)
  // 主题轮询要切类 → 整页样式重算，隐藏时看不到
  // P2 第三十三批：主题轮询整段沉到 composables/usePageTheme.ts，断言改读该文件
  assert.match(read('src/composables/usePageTheme.ts'), /window\.setInterval\(\(\) => \{ if \(document\.visibilityState !== 'hidden'\) applyUtoolsDark\(\) \}, 1000\)/)
  // 帮助页的「刚刚 / N 分钟前」每分钟重算一次，隐藏时没必要
  // 2026-11-21：状态卡与表龄心跳整段沉到 useGhAccelStatus（AccelView 有行数棘轮），断言改读域文件
  assert.match(read('src/composables/useGhAccelStatus.ts'), /setInterval\(\(\) => \{ if \(document\.visibilityState !== 'hidden'\) nowTick\.value = Date\.now\(\) \}, 60000\)/)
})
