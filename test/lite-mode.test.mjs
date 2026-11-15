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

const read = (rel) => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8')
const store = read('public/preload/lib/store.js')
const widgetConfig = read('public/preload/lib/widget-config.js')
const widget = read('public/preload/lib/widget.js')
const settings = read('public/preload/lib/settings.js')
const services = read('public/preload/services.js')
const page = read('public/floating-page.js')
const lite = read('public/floating-lite.js')
const html = read('public/floating.html')
const css = read('public/floating.css')
const windowView = read('src/views/WindowView.vue')
const lookView = read('src/views/LookView.vue')
const app = read('src/App.vue')
const display = read('src/constants/display.ts')
const accelView = read('src/views/AccelView.vue')

test('配置键 liteMode：默认关，读写与 patch 四处都有', () => {
  assert.match(store, /menuBtn: true, liteMode: false,/)
  assert.match(store, /menuBtn: p\.menuBtn !== false, liteMode: p\.liteMode === true,/)
  assert.match(store, /menuBtn: cfg\.menuBtn !== false, liteMode: cfg\.liteMode === true,/)
  assert.match(store, /if \(p\.liteMode !== undefined\) cfg\.liteMode = p\.liteMode === true/)
})

test('宿主下发视图：lite 时强制关掉重功能，且不改用户配置', () => {
  const at = widgetConfig.indexOf('if (cfg.liteMode === true) {')
  assert.ok(at >= 0, 'widget-config 缺少极简模式分支')
  const block = widgetConfig.slice(at, widgetConfig.indexOf('return cfg', at))
  for (const line of [
    'cfg.lite = true',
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
  assert.match(settings, /cfg\.avoidTaskbar !== prev\.avoidTaskbar \|\| cfg\.liteMode !== prev\.liteMode\) syncTaskbarWatch\(\)/)
  // 打开极简模式顺手清掉落库计时，避免重开挂件又恢复出一个每秒定时器
  assert.match(settings, /cfg\.liteMode === true && prev\.liteMode !== true\)\) clearTimer\(\)/)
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
  assert.match(page, /if \(!liteMode\) prefetchSharedImgs\(\);/)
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

test('菜单与设置页：lite 隐藏功能组，设置页有开关', () => {
  assert.match(css, /\.dshwv-menu\.dshwv-lite \.dshwv-group \{ display: none; \}/)
  assert.match(windowView, /<span class="label">极简模式/)
  assert.match(windowView, /@change="onCheckChange\('liteMode', \$event\)"/)
  // 设置页默认值与回填：缺回填会让开关重开设置页后弹回去
  assert.match(app, /menuBtn: true,\n\s*\/\/[^\n]*\n\s*liteMode: false,/)
  assert.match(app, /cfg\.liteMode = c\.liteMode === true/)
})

test('设置页：极简模式下不显示无关 Tab 与卡片', () => {
  // Tab 与卡片各一份白名单（在 constants/display.ts）；Tab 拦整组，卡片拦组内（含搜索结果）
  assert.match(display, /export const LITE_TABS: readonly string\[\] = \['usage', 'window', 'data', 'look', 'help'\]/)
  assert.match(display, /export const LITE_CARDS: readonly string\[\] = \[/)
  assert.match(app, /LITE_TABS, LITE_CARDS, sortByOrder/, 'App.vue 没引入白名单')
  assert.match(app, /const liteOn = computed\(\(\) => cfg\.liteMode === true\)/)
  assert.match(app, /!\(liteOn\.value && !LITE_TABS\.includes\(t\.key\)\)/, 'Tab 行没按极简过滤')
  assert.match(app, /if \(cfg\.liteMode === true && \(key === 'timer' \|\| !LITE_CARDS\.includes\(key\)\)\) return false/, '卡片没按极简过滤')
  // 待办 / 计时是同一张合并卡，只挡 focus 会剩半张计时卡（已并入上一行断言）
  // 开发者卡与显示管理弹窗：前者绕开 cardOn，后者管的是已被挡掉的勾选
  assert.match(app, /v-if="!liteOn && devMode && !searchActive && activeTab === 'dev'"/)
  assert.match(app, /v-if="showDisplayManager && !liteOn"/)
  assert.match(app, /<button v-if="!liteOn" type="button" class="display-manager-btn"/)
})

test('设置页：极简下隐藏卡内已失效的开关，并跳过气泡 / 音效预读', () => {
  // 这几项都被 widget-config.js 强制关掉了，留着就是「勾了也没用」的无效控件
  assert.match(windowView, /<template v-if="!cfg\.liteMode">\s*<label class="field row">\s*<span class="label">窗口透明度/, '窗口透明度没隐藏')
  assert.match(lookView, /v-if="!cfg\.liteMode" class="field row check">\s*<span class="label">思考气泡/, '思考气泡没隐藏')
  assert.match(lookView, /v-if="!cfg\.liteMode" class="field row check">\s*<span class="label">小鲸鱼报时/, '报时没隐藏')
  assert.match(lookView, /v-if="!cfg\.liteMode" class="field row check">\s*<span class="label">挂件右上角菜单按钮/, '菜单按钮没隐藏')
  assert.equal((lookView.match(/v-if="!cfg\.liteMode" class="fold"/g) || []).length, 2, '气泡配色 / 音效两个折叠区应整组隐藏')
  // 预读：listSounds / listBubbles 都要读盘 + 传 base64，极简下卡片都不渲染，纯白耗
  assert.match(app, /if \(cfg\.liteMode !== true\) \{ refreshSounds\(\); refreshBubbles\(\) \}/, '极简下仍预读气泡与音效')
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
  assert.match(page, /function applySharedPool\(data\) \{\n\s*if \(liteMode\) return;/, '共享清单仍登记整池')
  assert.match(page, /onRandimgData\(function \(data\) \{[\s\S]*?\n\s*if \(liteMode\) return;\n\s*if \(!data/, '单张共享图仍接收')
})

test('页面不可见时不渲染（两种模式都省）：挂件余额 / 模型推送，设置页主题轮询与更新时间', () => {
  assert.match(page, /var pageHidden = function \(\) \{ return document\.visibilityState === 'hidden'; \};/)
  // 不可见时推送的是旧快照，恢复可见会 refresh 一次拿最新的，落地只会多一次重排
  assert.match(page, /onBalance\(function \(data\) \{\n\s*if \(pageHidden\(\)\) return;/)
  assert.match(page, /onModels\(function \(data\) \{ if \(!pageHidden\(\)\) handleModels\(data\); \}\)/)
  // 主题轮询要切类 → 整页样式重算，隐藏时看不到
  assert.match(app, /window\.setInterval\(\(\) => \{ if \(document\.visibilityState !== 'hidden'\) applyUtoolsDark\(\) \}, 1000\)/)
  // 帮助页的「刚刚 / N 分钟前」每分钟重算一次，隐藏时没必要
  assert.match(accelView, /setInterval\(\(\) => \{ if \(document\.visibilityState !== 'hidden'\) nowTick\.value = Date\.now\(\) \}, 60000\)/)
})
